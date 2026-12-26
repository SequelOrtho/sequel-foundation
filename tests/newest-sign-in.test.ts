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
import { NEWEST_SIGN_IN_COOKIE, NEWEST_SIGN_IN_MAX_AGE_SECONDS } from "../session/newest-sign-in";

// A newer sign-in wins over an older one that is still good (v0.57.1). The wrong
// version: answers to requests sent before the new sign-in land after it, each
// with the older session's cookie, and the person is back on the older sign-in.
//
// The model: a browser's jar, and the library's session step as every hub runs
// it (open the cookie, ask the jwt callback, seal what it gives under the same
// name, or delete it). An answer is made when the request is sent and lands
// whenever the test says so. In next/headers' place, the current request's cookies.

const SESSION = "__Secure-authjs.session-token";
const MINUTE = 60_000;
const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 26, 15);
type Claims = Record<string, unknown>;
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
const own = vi.fn(({ token, profile }: { token: Claims; account?: object | null; profile?: { who: string; roles?: string[]; photo?: string } }): Claims | null =>
  profile ? { ...token, who: profile.who, email: `${profile.who}@example.test`, roles: profile.roles ?? ["reader"], ...(profile.photo && { picture: profile.photo }) } : token,
);
const callback = (endedSessions?: HoldSignOutOptions["endedSessions"]) =>
  holdSignOut({ readCookie: async (name) => request.cookies.get(name), onError: (e) => errors.push(e), endedSessions }, own);
const server = callback({ store, addresses: (t) => [t.email], perRequest: () => request.cookies });
const proxy = callback("proxy");
const plain = callback();
const setUps = { server, proxy, "a hub without the list": plain };
const IDLE = 8 * 60 * MINUTE;

const seal = (token: Claims) => JSON.stringify({ token, exp: now + IDLE });
const send = (jar: Jar) => void ((request.cookies = new Map(jar)), (request.set = []));
/** A request with this jar: who the hub says it is, and the answer still on its way. */
async function ask(jar: Jar, jwt: typeof server = server): Promise<{ session: Claims | null; answer: Answer }> {
  send(jar);
  const cookie = jar.get(SESSION);
  const opened = cookie && (JSON.parse(cookie) as { token: Claims; exp: number });
  if (!opened || opened.exp <= now) return { session: null, answer: [] }; // the library never calls the callback
  const token = await jwt({ token: opened.token });
  return { session: token, answer: [[SESSION, token && seal(token)]] };
}
/** The library's callback route: the new session's cookie, and what Next adds beside it. */
async function signIn(jar: Jar, who: string, jwt: typeof server = server, extra: object = {}): Promise<Answer> {
  send(jar);
  const token = await jwt({ token: { sub: crypto.randomUUID() }, account: {}, profile: { who, ...extra } });
  return token ? [...request.set.map(([name, value]): Answer[0] => [name, value]), [SESSION, seal(token)]] : [];
}
const land = (jar: Jar, answer: Answer) => {
  for (const [name, value] of answer) if (value === null) jar.delete(name);
    else jar.set(name, value);
};
/** The hub's real sign-out route, with the library's own part in it. */
async function signOut(jar: Jar): Promise<Answer> {
  send(jar);
  const { POST } = signOutRoute({
    endSession: async () => { if (jar.has(SESSION)) await recordSignOut(store)({ token: (JSON.parse(jar.get(SESSION)!) as { token: Claims }).token }); },
  });
  const res = await POST(new Request("https://hub.example/auth/sign-out", { method: "POST", headers: { cookie: [...jar].map(([n, v]) => `${n}=${encodeURIComponent(v)}`).join("; ") } }));
  const cookies = res.headers.getSetCookie().map((c): Answer[0] => {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(c)!;
    return [name, /Max-Age=0; Expires=Thu, 01 Jan 1970/.test(c) ? null : value];
  });
  return [...cookies, [SESSION, null]];
}
/** A browser signed in as `who` with this long left of the seven days, and an answer it still waits for. */
async function signedIn(who: string, left = 50 * MINUTE, jwt = server) {
  const jar: Jar = new Map();
  now = START - LONGEST_SESSION_SECONDS * 1000 + left;
  land(jar, await signIn(jar, who, jwt));
  now = START;
  const [[, cookie]] = [...jar];
  jar.set(SESSION, seal((JSON.parse(cookie) as { token: Claims }).token)); // kept in use until now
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
        now += 1 + pick(MINUTE);
        const doing = pick(10);
        if (doing < 5) {
          const { session, answer } = await ask(jar, pick(2) ? server : proxy);
          expect(session?.who ?? null, `round ${round}, step ${step}`).toBe(newest);
          for (const [, value] of answer) if (value) expect((JSON.parse(value) as { token: Claims }).token.who).toBe(newest);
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
    const jar: Jar = new Map([["authjs.callback-url", "/"], ["sequel.signed-out-at", String(START - DAY)]]);
    land(jar, await signIn(jar, "first"));
    expect([...jar.keys()].filter((name) => /newest/.test(name))).toEqual([]);
    expect(await who(jar)).toBe("first");
    expect(errors).toEqual([]);
  });
  it("the idle limit: the copy by itself is no session, and Stay Signed In rolls only the cookie the library writes", async () => {
    const { jar } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    const copy = jar.get(NEWEST_SIGN_IN_COOKIE);
    now += 7 * 60 * MINUTE;
    const stayed = await ask(jar);
    expect(stayed.answer.map(([name]) => name)).toEqual([SESSION]);
    expect(request.set).toEqual([]);
    land(jar, stayed.answer);
    now += 7 * 60 * MINUTE;
    expect(await who(jar)).toBe("after");
    now += IDLE;
    expect(jar.get(NEWEST_SIGN_IN_COOKIE)).toBe(copy);
    expect(await who(jar)).toBeNull();
    jar.delete(SESSION);
    expect(await who(jar)).toBeNull();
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
      jar.set(SESSION, answer[0][1]!);
    }
    expect(errors).toEqual([]);
  });
  it("a sign-in after the copied one: the copy is older and counts for nothing", async () => {
    const { jar } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    const copy = jar.get(NEWEST_SIGN_IN_COOKIE)!;
    now += MINUTE;
    jar.delete(SESSION);
    land(jar, await signIn(jar, "third"));
    expect(jar.get(NEWEST_SIGN_IN_COOKIE)).toBe(copy);
    expect(await who(jar)).toBe("third");
  });
  it("a copy lasts a day, whoever holds it", async () => {
    const { jar } = await signedIn("before", 3 * DAY);
    const old = jar.get(SESSION)!;
    land(jar, await signIn(jar, "after"));
    const good = JSON.parse(old) as { token: Claims };
    now += NEWEST_SIGN_IN_MAX_AGE_SECONDS * 1000 - 1;
    jar.set(SESSION, seal(good.token));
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
    expect(request.set[0][2]).toMatchObject({ sameSite: "none", secure: true });
    land(jar, late);
    for (const jwt of Object.values(setUps)) expect(await who(jar, jwt)).toBe("after");
  });
  it("signing out while the older cookie is back puts both sign-ins on the hub's list", async () => {
    const { jar, late } = await signedIn("before");
    land(jar, await signIn(jar, "after"));
    const newer = (await ask(jar)).session!;
    const older = JSON.parse(late[0][1]!) as { token: Claims };
    land(jar, late);
    await signOut(jar);
    expect(rows.map(({ key }) => key).sort()).toEqual([`session:${newer.sid}`, `session:${older.token.sid}`].sort());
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
    rows = [{ key: "person:after@example.test", endedAt: new Date(now), reason: "ended-by-admin" }];
    expect(await who(jar)).toBeNull();
  });
});

describe("the second cookie", () => {
  it("is HttpOnly, sealed, a day long, and says nothing of the person", async () => {
    const { jar } = await signedIn("before");
    await signIn(jar, "after");
    expect(request.set).toHaveLength(1);
    const [name, value, options] = request.set[0];
    expect(name).toBe("sequel.newest-sign-in");
    expect(options).toEqual({ httpOnly: true, path: "/", maxAge: 86_400, sameSite: "none", secure: true });
    expect(value).toMatch(/^[\w-]+$/);
    expect(atob(value.replaceAll("-", "+").replaceAll("_", "/"))).not.toMatch(/after|example|reader|signedInAt/);
    const again = (await signIn(jar, "after"), request.set[0][1]);
    expect(again).not.toBe(value);
  });
  it("on plain http it is Lax and not Secure, as the session cookie is", async () => {
    await signIn(new Map([["authjs.session-token.0", "x"]]), "after");
    expect(request.set[0][2]).toMatchObject({ sameSite: "lax", secure: false });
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
