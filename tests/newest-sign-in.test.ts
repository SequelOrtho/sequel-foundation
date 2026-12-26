import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LONGEST_SESSION_SECONDS,
  bypassOnSignOut,
  holdSignOut,
  recordSignOut,
  signInStartRoute,
  signOutRoute,
  withSecondsLeft,
  type EndedSession,
  type HoldSignOutOptions,
} from "../session/policy";
import { LATE_ANSWER_SEALED_WITHIN_MS, NEWEST_SIGN_IN_COOKIE, NEWEST_SIGN_IN_MAX_AGE_SECONDS, keepNewestSignIn } from "../session/newest-sign-in";

// A newer sign-in wins over the same person's older one that is still good
// (v0.57.1). The wrong versions: answers to requests sent before the new sign-in
// land after it, each with the older session's cookie, and the person is back on
// the older sign-in; and a copy of the newer one that opens it for somebody
// else's session, or after its own idle end.
//
// `who` names a sign-in. Its address is one person's unless a test says otherwise.
// The model: a browser's jar, and the library's session step as every hub runs
// it (open the cookie, ask the jwt callback, seal what it gives under the same
// name, or delete it). An answer is made when the request is sent and lands
// whenever the test says so. In next/headers' place, the current request's cookies.

const SESSION = "__Secure-authjs.session-token";
const MINUTE = 60_000;
const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 26, 15);
type Claims = Record<string, unknown>;
const PAT = "pat@example.test";
const LEE = "lee@example.test";
type Jar = Map<string, string>;
/** One answer's cookies, in the order the browser is given them: a value, or null to delete. */
type Answer = [name: string, value: string | null][];

const request = vi.hoisted(() => ({ cookies: new Map() as Map<string, string>, set: [] as [string, string, Record<string, unknown>][] }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (request.cookies.has(name) ? { name, value: request.cookies.get(name)! } : undefined),
    getAll: () => [...request.cookies].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string, options: Record<string, unknown>) => void request.set.push([name, value, options]),
  }),
}));

let now = START;
let rows: EndedSession[] = [];
const errors: unknown[] = [];
const store = {
  end: async (added: readonly EndedSession[]) => void rows.push(...added),
  find: async (keys: readonly string[]) => rows.filter(({ key }) => keys.includes(key)),
};
const own = vi.fn(({ token, profile }: { token: Claims; account?: object | null; profile?: { who: string; email?: string; roles?: string[]; photo?: string } }): Claims | null =>
  profile ? { ...token, who: profile.who, email: profile.email ?? PAT, roles: profile.roles ?? ["reader"], ...(profile.photo && { picture: profile.photo }) } : token,
);
const callback = (endedSessions?: HoldSignOutOptions["endedSessions"]) =>
  holdSignOut({ readCookie: async (name) => request.cookies.get(name), onError: (e) => errors.push(e), endedSessions }, own);
const server = callback({ store, addresses: (t) => [t.email], perRequest: () => request.cookies });
const proxy = callback("proxy");
const plain = callback();
const setUps = { server, proxy, "a hub without the list": plain };
const IDLE = 8 * 60 * MINUTE;

const seal = (token: Claims, idle = IDLE) => JSON.stringify({ token: { ...token, iat: Math.floor(now / 1000), exp: Math.floor((now + idle) / 1000) } });
const opened = (cookie: string) => (JSON.parse(cookie) as { token: Claims & { iat: number; exp: number } }).token;
const send = (jar: Jar) => void ((request.cookies = new Map(jar)), (request.set = []));
/** A request with this jar: who the hub says it is, and the answer still on its way. */
async function ask(jar: Jar, jwt: typeof server = server): Promise<{ session: Claims | null; answer: Answer }> {
  send(jar);
  const cookie = jar.get(SESSION);
  if (!cookie || opened(cookie).exp * 1000 <= now) return { session: null, answer: [] }; // the library never calls the callback
  const token = await jwt({ token: opened(cookie) });
  const { iat: _iat, exp: _exp, ...session } = token ?? {};
  return { session: token && session, answer: [...setByNext(), [SESSION, token && seal(session)]] };
}
const setByNext = () => request.set.map(([name, value]): Answer[0] => [name, value || null]);
/** The library's callback route: the new session's cookie, and what Next adds beside it. */
async function signIn(jar: Jar, who: string, jwt: typeof server = server, extra: object = {}, email: string = PAT): Promise<Answer> {
  send(jar);
  const token = await jwt({ token: { sub: crypto.randomUUID() }, account: { provider: "x" }, profile: { who, email, ...extra } });
  return token ? [...setByNext(), [SESSION, seal(token)]] : [];
}
const land = (jar: Jar, answer: Answer) => {
  for (const [name, value] of answer) if (value === null) jar.delete(name);
    else jar.set(name, value);
};
/** The hub's real sign-out route, with the library's own part in it. */
async function signOut(jar: Jar): Promise<Answer> {
  send(jar);
  const { POST } = signOutRoute({
    endSession: async () => { if (jar.has(SESSION)) await recordSignOut(store)({ token: opened(jar.get(SESSION)!) }); },
  });
  const res = await POST(new Request("https://hub.example/auth/sign-out", { method: "POST", headers: { cookie: [...jar].map(([n, v]) => `${n}=${encodeURIComponent(v)}`).join("; ") } }));
  const cookies = res.headers.getSetCookie().map((c): Answer[0] => {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(c)!;
    return [name, /Max-Age=0; Expires=Thu, 01 Jan 1970/.test(c) ? null : value];
  });
  return [...cookies, [SESSION, null]];
}
/** A browser signed in as `who` with this long left of the seven days, and an answer it still waits for. */
async function signedIn(who: string, left = 50 * MINUTE, jwt = server, email: string = PAT) {
  const jar: Jar = new Map();
  now = START - LONGEST_SESSION_SECONDS * 1000 + left;
  land(jar, await signIn(jar, who, jwt, {}, email));
  now = START;
  jar.set(SESSION, seal(opened(jar.get(SESSION)!))); // kept in use until now
  return { jar, late: (await ask(jar, jwt)).answer };
}
const who = async (jar: Jar, jwt = server) => (await ask(jar, jwt)).session?.who ?? null;

beforeEach(() => {
  now = START;
  rows = [];
  errors.length = 0;
  own.mockClear();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.stubEnv("AUTH_SECRET", "for-this-test-only");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a newer sign-in wins", () => {
  for (const [name, jwt] of Object.entries(setUps)) {
    it(`an answer from before it lands after it: still the newer one, and every later answer carries it (${name})`, async () => {
      const { jar, late } = await signedIn("before", undefined, jwt);
      now += 1000;
      land(jar, await signIn(jar, "after", jwt));
      const { signedInAt } = (await ask(jar, jwt)).session!;
      land(jar, late); // the browser holds the older session's cookie
      expect(jar.get(SESSION)).toContain('"who":"before"');
      const { session, answer } = await ask(jar, jwt);
      expect(session).toMatchObject({ who: "after", signedInAt });
      expect(answer).toEqual([[SESSION, expect.stringContaining('"who":"after"')]]);
      expect(answer[0][1]).not.toContain("before");
      land(jar, answer);
      expect(await who(jar, jwt)).toBe("after");
      expect(errors).toEqual([]);
    });
  }
  it("a session made by v0.57.0 is covered: nothing about it had to be recorded for this", async () => {
    const jar: Jar = new Map();
    // What v0.57.0's holdSignOut left in the cookie of a hub with the list: the hub's own claims and these.
    const older = { sub: "s", who: "before", email: PAT, roles: ["reader"], sid: "older-id", signedInAt: START - 7 * DAY + 50 * MINUTE };
    jar.set(SESSION, seal(older));
    const { session, answer: late } = await ask(jar);
    expect(session).toEqual(older); // and this release adds nothing to it
    land(jar, await signIn(jar, "after"));
    expect(Object.keys((await ask(jar)).session!).sort()).toEqual(Object.keys(older).sort()); // nor to a new one
    land(jar, late);
    for (const jwt of Object.values(setUps)) expect(await who(jar, jwt)).toBe("after");
  });
  it("each set-up of one hub reads it, whichever wrote it, and they agree within a request", async () => {
    const { jar, late } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    land(jar, late);
    const [inProxy, inPage] = [await ask(jar, proxy), await ask(jar, server)];
    expect(inProxy.session).toMatchObject({ who: "after" });
    expect(inProxy.session).toEqual(inPage.session);
  });
  it("it is the newer sign-in whole: its id, time, roles and seven days, never a mix", async () => {
    const { jar, late } = await signedIn("same", 50 * MINUTE);
    now += 1000;
    land(jar, await signIn(jar, "same", server, { roles: ["editor"] }));
    const right = (await ask(jar)).session;
    land(jar, late);
    now += 5 * MINUTE;
    const { session } = await ask(jar);
    expect(session).toEqual(right);
    expect(withSecondsLeft({}, session!).secondsLeft).toBe(LONGEST_SESSION_SECONDS - 5 * 60);
    // The hub's own callback was handed the newer one too, an update included.
    expect(own.mock.lastCall![0].token.roles).toEqual(["editor"]);
  });
  it("whatever the order of sending, landing, signing in and signing out in several tabs", async () => {
    // A small generator with a fixed seed, so a failure repeats.
    let seed = 7;
    const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    let stale = 0;
    for (let round = 0; round < 60; round++) {
      const { jar, late } = await signedIn("p0");
      const onTheWay: Answer[] = [late];
      let newest: string | null = "p0";
      for (let step = 1; step <= 25; step++) {
        now += 1 + pick(10_000); // the whole round within the copy's ten minutes
        const doing = pick(10);
        if (doing < 5) {
          const { session, answer } = await ask(jar, pick(2) ? server : proxy);
          expect(session?.who ?? null, `round ${round}, step ${step}`).toBe(newest);
          for (const [, value] of answer) if (value) expect(opened(value).who).toBe(newest);
          onTheWay.push(answer);
        } else if (doing < 8 && onTheWay.length) {
          land(jar, onTheWay.splice(pick(onTheWay.length), 1)[0]);
          if (newest && jar.get(SESSION) && !jar.get(SESSION)!.includes(`"who":"${newest}"`)) stale++;
        } else if (doing === 8) {
          land(jar, await signIn(jar, (newest = `p${step}`)));
        } else if (pick(3) === 0) {
          land(jar, await signOut(jar));
          newest = null;
        }
        if (newest && !jar.has(SESSION)) newest = null; // a late deletion: as before this release
      }
    }
    expect(stale).toBeGreaterThan(50); // the fault itself was there to be met
  });
});

describe("what it leaves alone", () => {
  it("the older sign-in, until the new one succeeds: starting one, a refusal and giving up change nothing", async () => {
    const { jar } = await signedIn("before");
    const kept = new Map(jar);
    const { POST } = signInStartRoute({ signIn: async () => "https://id.example/go", provider: "x" });
    const started = await POST(new Request("https://hub.example/auth/signin/start", { method: "POST", headers: { "sec-fetch-site": "same-origin" } }));
    expect(started.headers.getSetCookie()).toEqual([]);
    own.mockReturnValueOnce(null); // the hub refuses the account
    expect(await signIn(jar, "after")).toEqual([]);
    expect(request.set).toEqual([]);
    expect(jar).toEqual(kept);
    expect((await ask(jar)).session).toMatchObject({ who: "before" });
  });
  it("an ordinary first sign-in: no second cookie, and nothing reported", async () => {
    const jar: Jar = new Map([["authjs.callback-url", "/"], ["sequel.signed-out-at", String(START - 11 * MINUTE)], [`${SESSION}.0`, ""]]); // emptied: no session
    land(jar, await signIn(jar, "first"));
    expect([...jar.keys()].filter((name) => /newest/.test(name))).toEqual([]);
    expect(await who(jar)).toBe("first");
    expect(errors).toEqual([]);
  });
  it("the idle limit: the copy by itself is no session, and Stay Signed In rolls only the cookie the library writes", async () => {
    const { jar } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    const copy = jar.get(NEWEST_SIGN_IN_COOKIE)!;
    now += 7 * 60 * MINUTE;
    const stayed = await ask(jar);
    expect(stayed.answer.map(([name]) => name)).toEqual([SESSION]);
    expect(request.set).toEqual([]);
    land(jar, stayed.answer);
    now += 7 * 60 * MINUTE;
    expect(await who(jar)).toBe("after");
    now += IDLE;
    jar.set(NEWEST_SIGN_IN_COOKIE, copy);
    expect(await who(jar)).toBeNull();
    jar.delete(SESSION);
    expect(await who(jar)).toBeNull();
  });
  it("another person's session: answered as theirs, never as the copy's, before and after the copied sign-in idled out", async () => {
    for (const later of [0, MINUTE, 20 * 60 * MINUTE]) {
      const { jar } = await signedIn("lee", 3 * DAY, server, LEE);
      const lee = jar.get(SESSION)!;
      land(jar, await signIn(jar, "pat"));
      now += later;
      jar.set(SESSION, later ? seal(opened(lee)) : lee); // still in use somewhere
      for (const jwt of [proxy, plain, server]) expect(await who(jar, jwt), `${later} ms later`).toBe("lee");
    }
  });
  it("the same address in another case or with spaces round it is the same person; nothing else is", async () => {
    const answers = async (older: string, newer: string) => {
      const { jar, late } = await signedIn("before", 3 * DAY, server, older);
      land(jar, await signIn(jar, "after", server, {}, newer));
      land(jar, late);
      return who(jar);
    };
    for (const same of ["Pat@Example.TEST", " pat@example.test ", "\tPAT@example.test\n"]) {
      expect(await answers(same, PAT), same).toBe("after");
      expect(await answers(PAT, same), same).toBe("after");
    }
    for (const other of [
      LEE, "pat@example.tes", "pat@example.test.example", "xpat@example.test", "p.at@example.test", "pat+x@example.test", "pat @example.test",
      "p\u00e4t@example.test", "p\u0430t@example.test", // a dotted a, and a Cyrillic one
    ]) {
      expect(await answers(other, PAT), other).toBe("before");
      expect(await answers(PAT, other), other).toBe("before");
    }
    // Letters that lower case alone would turn into a plain k and i.
    expect("\u212aim@example.test".toLowerCase()).toBe("kim@example.test");
    expect(await answers("\u212aim@example.test", "kim@example.test")).toBe("before");
    expect(await answers("pat@example.test\u0130", "pat@example.testi\u0307")).toBe("before");
  });
  it("the same person's older session still in use long after the sign-in: it is no late answer, and an idled-out copy opens nothing", async () => {
    const { jar } = await signedIn("before", 3 * DAY);
    const older = opened(jar.get(SESSION)!);
    land(jar, await signIn(jar, "after"));
    now += LATE_ANSWER_SEALED_WITHIN_MS;
    jar.set(SESSION, seal(older));
    expect(await who(jar)).toBe("after");
    now += 1000;
    jar.set(SESSION, seal(older));
    expect(await who(jar)).toBe("before");
    now = START + 20 * 60 * MINUTE;
    jar.set(SESSION, seal(older));
    expect(await who(jar)).toBe("before");
  });
  it("a hub whose idle limit is shorter than the copy's ten minutes: the copy ends with it", async () => {
    const { jar } = await signedIn("before", 3 * DAY);
    const older = opened(jar.get(SESSION)!);
    land(jar, await signIn(jar, "after"));
    const idle = 4 * MINUTE;
    now += idle - 1000;
    jar.set(SESSION, seal(older, idle));
    expect(await who(jar)).toBe("after");
    now += 1000;
    jar.set(SESSION, seal(older, idle));
    expect(await who(jar)).toBe("before");
  });
  it("a session or a copy that lacks a time or an address, and one signed in at the same moment: the session's own", async () => {
    const { jar } = await signedIn("before", 3 * DAY);
    const older = opened(jar.get(SESSION)!);
    land(jar, await signIn(jar, "after"));
    const { signedInAt } = (await ask(jar)).session!;
    const says = async (change: Claims) => {
      jar.set(SESSION, JSON.stringify({ token: { ...older, ...change } }));
      return (await ask(jar, plain)).session?.who;
    };
    expect(await says({})).toBe("after");
    for (const change of [{ signedInAt: undefined }, { signedInAt }, { signedInAt: "1" }, { iat: undefined }, { email: undefined }, { email: "" }, { email: " " }, { email: [PAT] }]) {
      expect(await says(change), JSON.stringify(change)).toBe("before");
    }
    // Sealed by this hub, with one thing missing: the copy's side.
    for (const drop of ["signedInAt", "email"]) {
      const { [drop]: _gone, ...kept } = (await ask(new Map([[SESSION, seal({ ...older, who: "after", signedInAt })]]), plain)).session!;
      send(jar);
      await keepNewestSignIn(kept, null, (e) => errors.push(e));
      jar.set(NEWEST_SIGN_IN_COOKIE, request.set[0][1]);
      expect(await says({}), drop).toBe("before");
      expect(await says({ [drop]: undefined }), `${drop} on neither`).toBe("before");
    }
    expect(errors).toEqual([]);
  });
  it("no exp on the session: its idle limit is not known, and the copy counts for nothing", async () => {
    const { jar } = await signedIn("before", 3 * DAY);
    const { exp: _exp, ...older } = opened(jar.get(SESSION)!);
    land(jar, await signIn(jar, "after"));
    send(jar);
    expect(await plain({ token: older })).toMatchObject({ who: "before" });
  });
  it("a sign-in never starts from the last one's claims, though the browser holds a copy of it", async () => {
    const { jar, late } = await signedIn("before");
    land(jar, await signIn(jar, "after", server, { roles: ["editor"] }));
    land(jar, late);
    let given: Claims = {};
    own.mockImplementationOnce(({ token }) => ((given = { ...token }), { ...token, who: "lee" }));
    const answer = await signIn(jar, "lee", server, {}, LEE);
    expect(Object.keys(given)).toEqual(["sub"]);
    expect(opened(answer.at(-1)![1]!)).not.toHaveProperty("roles");
    // Nor when the sign-in's own token is one the copy would stand in for.
    const base = opened(jar.get(SESSION)!);
    own.mockImplementationOnce(({ token }) => ((given = { ...token }), token));
    send(jar);
    await server({ token: base, account: {} });
    expect(given).toEqual(base);
    expect(given.who).toBe("before");
  });
  it("the seven days: an older session's end never moves, with a copy that can't be used or none", async () => {
    const { jar } = await signedIn("before", 50 * MINUTE);
    for (const copy of [undefined, "", "x", "[object Object]", "A".repeat(80)]) {
      if (copy !== undefined) jar.set(NEWEST_SIGN_IN_COOKIE, copy);
      now = START;
      const { session, answer } = await ask(jar);
      expect(withSecondsLeft({}, session!).secondsLeft).toBe(50 * 60);
      land(jar, answer);
      now = START + 50 * MINUTE;
      expect(await who(jar)).toBeNull();
      jar.set(SESSION, answer.at(-1)![1]!);
    }
    expect(errors).toEqual([]);
  });
  it("a sign-in after the copied one replaces the copy, also with no session cookie left and a slow clock", async () => {
    const { jar } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    const second = jar.get(SESSION)!;
    const copy = jar.get(NEWEST_SIGN_IN_COOKIE)!;
    jar.delete(SESSION);
    now -= 2000; // this server's clock is behind the last one's
    land(jar, await signIn(jar, "third"));
    expect(jar.get(NEWEST_SIGN_IN_COOKIE)).not.toBe(copy);
    expect(await who(jar)).toBe("third");
    now += MINUTE;
    land(jar, await signIn(jar, "fourth"));
    jar.set(SESSION, second);
    expect(await who(jar)).toBe("fourth");
  });
  it("a sign-in that can't be kept clears the copy that was there", async () => {
    const { jar } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    expect(jar.has(NEWEST_SIGN_IN_COOKIE)).toBe(true);
    land(jar, await signIn(jar, "third", server, { roles: Array(400).fill("a role name") }));
    expect(jar.has(NEWEST_SIGN_IN_COOKIE)).toBe(false);
    expect(request.set.at(-1)).toEqual([NEWEST_SIGN_IN_COOKIE, "", { httpOnly: true, path: "/", expires: new Date(0), sameSite: "lax" }]);
    expect(await who(jar)).toBe("third");
  });
  it("a copy lasts ten minutes, though the browser kept the cookie longer", async () => {
    const { jar, late } = await signedIn("before", 3 * DAY);
    land(jar, await signIn(jar, "after"));
    land(jar, late);
    now += NEWEST_SIGN_IN_MAX_AGE_SECONDS * 1000 - 1;
    expect(await who(jar)).toBe("after");
    now += 1;
    expect(await who(jar)).toBe("before");
  });
  it("the proxy still adds nothing to the callback's answer, so one layer writes both cookies", () => {
    const inner = vi.fn();
    bypassOnSignOut(inner)({ nextUrl: { pathname: "/api/auth/callback/x" } });
    expect(inner).not.toHaveBeenCalled();
  });
});

describe("Sign Out and ended sessions", () => {
  it("Sign Out holds: it deletes the copy, and neither sign-in comes back with late answers or a copy put back", async () => {
    const { jar, late } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    const copy = jar.get(NEWEST_SIGN_IN_COOKIE)!;
    const lateNew = (await ask(jar)).answer;
    now += MINUTE;
    land(jar, await signOut(jar));
    expect(jar.has(NEWEST_SIGN_IN_COOKIE)).toBe(false);
    rows = []; // the browser's own marker is enough
    for (const answer of [late, lateNew]) {
      for (const put of [false, true]) {
        land(jar, answer);
        if (put) jar.set(NEWEST_SIGN_IN_COOKIE, copy);
        for (const jwt of Object.values(setUps)) expect(await who(jar, jwt)).toBeNull();
      }
    }
    now += MINUTE;
    land(jar, await signIn(jar, "next"));
    expect(await who(jar)).toBe("next");
  });
  it("signed out and in again at once: a late answer from before the Sign Out does not end the new sign-in", async () => {
    const { jar, late } = await signedIn("before");
    land(jar, await signOut(jar));
    expect([...jar.keys()]).toEqual(["sequel.signed-out-at"]);
    now += MINUTE;
    land(jar, await signIn(new Map([...jar, ["__Secure-authjs.state", "x"]]), "after"));
    expect(request.set[0][2]).toMatchObject({ secure: true });
    land(jar, late);
    for (const jwt of Object.values(setUps)) expect(await who(jar, jwt)).toBe("after");
  });
  it("signing out while the older cookie is back puts both sign-ins on the hub's list", async () => {
    const { jar, late } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    const newer = (await ask(jar)).session!;
    const older = opened(late[0][1]!);
    land(jar, late);
    await signOut(jar);
    expect(rows.map(({ key }) => key).sort()).toEqual([`session:${newer.sid}`, `session:${older.sid}`].sort());
  });
  it("and otherwise only the one signed out of", async () => {
    const { jar } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    const { sid } = (await ask(jar)).session!;
    await signOut(jar);
    expect(rows.map(({ key }) => key)).toEqual([`session:${sid}`]);
  });
  it("an administrator's end of the newer sign-in ends it, though the older cookie is back", async () => {
    const { jar, late } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    land(jar, late);
    rows = [{ key: "person:pat@example.test", endedAt: new Date(now), reason: "ended-by-admin" }];
    const { session, answer } = await ask(jar);
    expect(session).toBeNull();
    land(jar, answer);
    expect([...jar.keys()]).toEqual([]); // neither cookie is left
  });
  it("a refusal by the hub's own callback takes the copy with it, at a request or at a sign-in", async () => {
    const { jar } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    const both = new Map(jar);
    own.mockReturnValueOnce(null);
    land(jar, (await ask(jar)).answer);
    expect([...jar.keys()]).toEqual([]);
    own.mockReturnValueOnce(null);
    await signIn(both, "lee", plain, {}, LEE);
    expect(request.set.map(([name, value]) => [name, value])).toEqual([[NEWEST_SIGN_IN_COOKIE, ""]]);
  });
  it("in the proxy the callback sets no cookie: Next would put it in place of the answer's others", async () => {
    const { jar } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    now += 8 * DAY;
    jar.set(SESSION, seal(opened(jar.get(SESSION)!)));
    for (const jwt of [proxy, plain]) {
      if (jwt === plain) own.mockReturnValueOnce(null); // the seven days refuse it in the proxy
      expect((await ask(jar, jwt)).session).toBeNull();
      expect(request.set).toEqual([]);
    }
  });
  it("the proxy deletes it instead: when its answer ends the session, and when the browser has no session left", async () => {
    const { jar } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    const copy = `${NEWEST_SIGN_IN_COOKIE}=${jar.get(NEWEST_SIGN_IN_COOKIE)}`;
    const after = async (cookie: string, answer: Response | undefined, async_ = true) => {
      const req = { nextUrl: { pathname: "/page" }, headers: new Headers({ cookie }) };
      const got = await bypassOnSignOut((_req: typeof req) => (async_ ? Promise.resolve(answer) : answer))(req);
      return got?.headers.getSetCookie() ?? null;
    };
    const live = () => new Response(null, { headers: { "set-cookie": `${SESSION}=x; Path=/` } });
    const ended = () => new Response(null, { headers: { "set-cookie": `${SESSION}=; Max-Age=0; Path=/` } });
    const deleted = expect.stringMatching(/^sequel\.newest-sign-in=; .*Max-Age=0; Expires=Thu, 01 Jan 1970/);
    for (const waits of [true, false]) {
      expect(await after(`${SESSION}=x; ${copy}`, live(), waits)).toEqual([`${SESSION}=x; Path=/`]);
      expect(await after(`${SESSION}=x; ${copy}`, ended(), waits)).toEqual([`${SESSION}=; Max-Age=0; Path=/`, deleted]);
      expect(await after(copy, new Response(null), waits)).toEqual([deleted]);
      expect(await after(`${SESSION}=; ${copy}`, new Response(null), waits)).toEqual([deleted]);
      expect(await after(`${SESSION}=x`, ended(), waits)).toHaveLength(1);
      expect(await after(copy, undefined, waits)).toBeNull();
    }
    expect(await after(copy, Response.redirect("https://hub.example/"))).toEqual([]); // headers that can't be changed
  });
  it("the library's own sign-out address: its event deletes the copy", async () => {
    const { jar } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    send(jar);
    await recordSignOut(store)({ token: opened(jar.get(SESSION)!) });
    expect(setByNext()).toEqual([[NEWEST_SIGN_IN_COOKIE, null]]);
  });
});

describe("the second cookie", () => {
  it("is HttpOnly, sealed, ten minutes long, and says nothing of the person", async () => {
    const { jar } = await signedIn("before");
    await signIn(jar, "after");
    expect(request.set).toHaveLength(1);
    const [name, value, options] = request.set[0];
    expect(name).toBe("sequel.newest-sign-in");
    expect(options).toEqual({ httpOnly: true, path: "/", maxAge: 600, sameSite: "lax", secure: true });
    expect(value).toMatch(/^[\w-]+$/);
    expect(atob(value.replaceAll("-", "+").replaceAll("_", "/"))).not.toMatch(/after|example|reader|signedIn|pat/);
    const again = (await signIn(jar, "after"), request.set[0][1]);
    expect(again).not.toBe(value);
  });
  it("on plain http it is not Secure, as the session cookie is not", async () => {
    await signIn(new Map([["authjs.session-token.0", "x"]]), "after");
    expect(request.set[0][2]).toMatchObject({ secure: false });
  });
  it("altered, or sealed under another secret, it is passed over", async () => {
    const { jar, late } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    land(jar, late);
    const value = jar.get(NEWEST_SIGN_IN_COOKIE)!;
    jar.set(NEWEST_SIGN_IN_COOKIE, value.slice(0, 40) + (value[40] === "A" ? "B" : "A") + value.slice(41));
    expect(await who(jar)).toBe("before");
    jar.set(NEWEST_SIGN_IN_COOKIE, value);
    vi.stubEnv("AUTH_SECRET", "another");
    expect(await who(jar)).toBe("before");
  });
  it("can't be kept: the sign-in goes on and it is reported once", async () => {
    const { jar } = await signedIn("before");
    vi.stubEnv("AUTH_SECRET", undefined);
    vi.stubEnv("NEXTAUTH_SECRET", undefined);
    land(jar, await signIn(jar, "after"));
    expect(await who(jar)).toBe("after");
    expect(errors.map(String)).toEqual(["Error: AUTH_SECRET is not set"]);
    vi.stubEnv("AUTH_SECRET", "x");
    await signIn(jar, "after", server, { roles: Array(400).fill("a role name") });
    expect(request.set).toEqual([]);
    vi.stubEnv("AUTH_SECRET", undefined);
    vi.stubEnv("NEXTAUTH_SECRET", "the older name"); // enough by itself, as for the library
    const { jar: other, late } = await signedIn("before");
    land(other, await signIn(other, "after"));
    land(other, late);
    expect(await who(other)).toBe("after");
    expect(String(errors[1])).toMatch(/too large to keep a copy of/);
  });
  it("leaves out the library's photo, which could fill it by itself", async () => {
    const { jar, late } = await signedIn("before");
    land(jar, await signIn(jar, "after", server, { photo: `data:${"x".repeat(5000)}` }));
    land(jar, late);
    expect((await ask(jar)).session).toMatchObject({ who: "after" });
    expect(errors).toEqual([]);
  });
  it("browser code reaches this file by way of ./policy: next/headers is loaded only when called", () => {
    const source = readFileSync(new URL("../session/newest-sign-in.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/^import /m);
    expect(source).toContain('await import("next/headers")');
  });
});
