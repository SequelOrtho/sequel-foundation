import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bypassOnSignOut, holdSignOut, recordSignOut, signOutRoute, type EndedSession } from "../session/policy";
import { NEWEST_SIGN_IN_COOKIE, keepNewestSignIn, newerSignIn } from "../session/newest-sign-in";

// Rules of "a newer sign-in wins" (v0.57.1) that tests/newest-sign-in.test.ts
// runs through without holding: each test here fails when its rule is taken out
// of session/newest-sign-in.ts, or out of the three files that use it.
//
// In next/headers' place, the current request's cookies, as in that file.

const SESSION = "__Secure-authjs.session-token";
const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 26, 15);
const PERSON = "person@example.test";
type Claims = Record<string, unknown>;

const request = vi.hoisted(() => ({ cookies: new Map() as Map<string, string>, set: [] as [string, string, Record<string, unknown>][] }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (request.cookies.has(name) ? { name, value: request.cookies.get(name)! } : undefined),
    getAll: () => [...request.cookies].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string, options: Record<string, unknown>) => void request.set.push([name, value, options]),
  }),
}));

let now = START;
const errors: unknown[] = [];
const report = (error: unknown) => void errors.push(error);
/** A request whose browser holds these cookies. */
const send = (cookies: Record<string, string>) => void ((request.cookies = new Map(Object.entries(cookies))), (request.set = []));
/** The copy a sign-in with these claims leaves, made by a browser that held a session cookie. */
async function copyOf(claims: Claims): Promise<string> {
  send({ [SESSION]: "x" });
  await keepNewestSignIn(claims, null, report);
  return request.set[0][1];
}
/** An opened session cookie: signed in at `signedInAt`, last sealed at `sealed`, with an eight-hour idle limit. */
const session = (signedInAt: number, sealed: number, more: Claims = {}): Claims => ({
  email: PERSON,
  signedInAt,
  iat: sealed / 1000,
  exp: sealed / 1000 + 8 * 3600,
  ...more,
});

beforeEach(() => {
  now = START;
  errors.length = 0;
  send({});
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.stubEnv("AUTH_SECRET", "for-this-test-only");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("when a sign-in leaves a copy", () => {
  it("a Sign Out less than ten minutes before it counts, with no session cookie left; one ten minutes before does not", async () => {
    await keepNewestSignIn({ email: PERSON, signedInAt: now }, now - 10 * MINUTE + 1, report);
    expect(request.set.map(([name]) => name)).toEqual([NEWEST_SIGN_IN_COOKIE]);
    send({});
    await keepNewestSignIn({ email: PERSON, signedInAt: now }, now - 10 * MINUTE, report);
    expect(request.set).toEqual([]);
    expect(errors).toEqual([]);
  });

  it("a marker too far ahead to act on is no Sign Out: a first sign-in beside it leaves no copy", async () => {
    const marker = String(now + 6 * MINUTE);
    const jwt = holdSignOut({ readCookie: async (name) => (name === "sequel.signed-out-at" ? marker : undefined), onError: report }, ({ token }: { token: Claims; account?: object }) => token);
    const token = await jwt({ token: { email: PERSON }, account: { provider: "x" } });
    expect(token).toMatchObject({ signedInAt: now, signedOutSeen: now + 6 * MINUTE }); // recorded all the same
    expect(request.set).toEqual([]);
    // One within reach is a Sign Out, so the copy is kept.
    const near = String(now + 4 * MINUTE);
    const again = holdSignOut({ readCookie: async (name) => (name === "sequel.signed-out-at" ? near : undefined), onError: report }, ({ token }: { token: Claims; account?: object }) => token);
    await again({ token: { email: PERSON }, account: { provider: "x" } });
    expect(request.set.map(([name]) => name)).toEqual([NEWEST_SIGN_IN_COOKIE]);
  });

  it("a session that fills the cookie exactly is kept; one size larger is not, and is reported", async () => {
    // The sealed value is 12 bytes, the claims as text and 16 more, in base64 with no padding.
    const filling = (bytes: number) => ({ pad: "x".repeat(bytes - 12 - 16 - '{"pad":""}'.length) });
    send({ [SESSION]: "x" });
    await keepNewestSignIn(filling(2925), null, report);
    expect(request.set).toHaveLength(1);
    expect(request.set[0][1]).toHaveLength(3900);
    expect(errors).toEqual([]);
    send({ [SESSION]: "x" });
    await keepNewestSignIn(filling(2926), null, report);
    expect(request.set).toEqual([]);
    expect(errors.map(String)).toEqual(["Error: the session is too large to keep a copy of (3902 characters)"]);
  });

  it("a hub that passes no onError: a copy that can't be kept is logged, and the sign-in goes on", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubEnv("AUTH_SECRET", undefined);
    vi.stubEnv("NEXTAUTH_SECRET", undefined);
    send({ [SESSION]: "x" });
    const jwt = holdSignOut({ readCookie: () => undefined }, ({ token }: { token: Claims; account?: object }) => token);
    expect(await jwt({ token: { email: PERSON }, account: { provider: "x" } })).toEqual({ email: PERSON, signedInAt: now });
    expect(request.set).toEqual([]);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0][0]).toBe("[session] this sign-in could not be kept beside the one it follows");
  });

  it("with both names of the secret set, it is sealed under the one the library uses first", async () => {
    vi.stubEnv("NEXTAUTH_SECRET", "the older name");
    const at = now;
    const copy = await copyOf({ email: PERSON, signedInAt: at, who: "after" });
    vi.stubEnv("NEXTAUTH_SECRET", undefined);
    now += 1000;
    expect(await newerSignIn(session(at - MINUTE, at - 1000), copy, now)).toMatchObject({ who: "after" });
    vi.stubEnv("AUTH_SECRET", undefined);
    vi.stubEnv("NEXTAUTH_SECRET", "the older name");
    expect(await newerSignIn(session(at - MINUTE, at - 1000), copy, now)).toBeNull();
  });
});

describe("what counts as a late answer's cookie", () => {
  it("one sealed up to five minutes after the new sign-in, and not a moment later", async () => {
    // The library seals to the second, so the new sign-in is put 5 ms before one.
    const at = START + 995;
    const copy = await copyOf({ email: PERSON, signedInAt: at, who: "after" });
    now = at + 6 * MINUTE;
    const sealedAt = (ms: number) => newerSignIn(session(at - MINUTE, ms), copy, now);
    expect(await sealedAt(at + 5 * MINUTE - 995)).toMatchObject({ who: "after" });
    expect(await sealedAt(at + 5 * MINUTE + 5)).toBeNull();
    expect(await sealedAt(at + 6 * MINUTE + 5)).toBeNull();
  });
});

describe("the proxy and the copy", () => {
  const copy = `${NEWEST_SIGN_IN_COOKIE}=kept`;
  const through = (cookie: string, answer: Response, waits = false) => {
    const req = { nextUrl: { pathname: "/page" }, headers: new Headers({ cookie }) };
    return bypassOnSignOut((_req: typeof req) => (waits ? Promise.resolve(answer) : answer))(req);
  };

  it("an answer that deletes some other cookie leaves the copy: only the session cookie's end takes it", async () => {
    for (const waits of [false, true]) {
      for (const other of ["theme=; Max-Age=0; Path=/", "sequel.signed-out-at=; Max-Age=0; Path=/", "authjs.csrf-token=; Max-Age=0; Path=/", "x-authjs.session-token=; Path=/"]) {
        const answer = await through(`${SESSION}=x; ${copy}`, new Response(null, { headers: { "set-cookie": other } }), waits);
        expect(answer!.headers.getSetCookie(), other).toEqual([other]);
      }
      // The session cookie's own end, under any of the names the library uses, does take it.
      for (const name of [SESSION, "authjs.session-token", "__Secure-next-auth.session-token.1"]) {
        const answer = await through(`${name}=x; ${copy}`, new Response(null, { headers: { "set-cookie": `${name}=; Max-Age=0; Path=/` } }), waits);
        expect(answer!.headers.getSetCookie(), name).toHaveLength(2);
      }
    }
  });

  it("a proxy that answers at once is still answered at once: the answer itself, never a promise of it", async () => {
    const live = new Response(null, { headers: { "set-cookie": `${SESSION}=x; Path=/` } });
    expect(through(`${SESSION}=x; ${copy}`, live)).toBe(live);
    const ended = new Response(null, { headers: { "set-cookie": `${SESSION}=; Max-Age=0; Path=/` } });
    expect(through(`${SESSION}=x; ${copy}`, ended)).toBe(ended);
    expect(ended.headers.getSetCookie()).toHaveLength(2);
    // And one that waits is waited for.
    const later = through(`${SESSION}=x; ${copy}`, live, true);
    expect(later).toBeInstanceOf(Promise);
    expect(await later).toBe(live);
  });
});

describe("Sign Out and the copy", () => {
  const signOut = async (cookie: string, url: string, cookieSameSite?: "lax" | "none") => {
    const { POST } = signOutRoute({ endSession: async () => undefined, cookieSameSite });
    const res = await POST(new Request(url, { method: "POST", headers: { cookie } }));
    return res.headers.getSetCookie().filter((c) => c.startsWith(`${NEWEST_SIGN_IN_COOKIE}=`));
  };

  it("a framed hub's Sign Out deletes the copy as it writes its other cookies: SameSite=None; Secure", async () => {
    const cookie = `${SESSION}=x; ${NEWEST_SIGN_IN_COOKIE}=kept`;
    expect(await signOut(cookie, "https://hub.example/auth/sign-out", "none")).toEqual([expect.stringMatching(/^sequel\.newest-sign-in=; .*Max-Age=0; .*SameSite=None; Secure$/)]);
    expect(await signOut(cookie, "http://localhost:3000/auth/sign-out")).toEqual([expect.stringMatching(/^sequel\.newest-sign-in=; .*Max-Age=0; .*SameSite=Lax$/)]);
  });

  describe("the hub's list", () => {
    let rows: EndedSession[] = [];
    const store = { end: async (added: readonly EndedSession[]) => void rows.push(...added), find: async () => [] };
    beforeEach(() => {
      rows = [];
    });
    /** Signs out with the older sign-in's cookie back in the browser, beside the newer one's copy. */
    async function signOutOfBoth(olderId: string, newerId: string) {
      const copy = await copyOf({ email: PERSON, signedInAt: now, sid: newerId });
      send({ [SESSION]: "x", [NEWEST_SIGN_IN_COOKIE]: copy });
      now += 1000;
      await recordSignOut(store)({ token: session(START - MINUTE, START - 1000, { sid: olderId }) });
      return rows.map(({ key }) => key);
    }

    it("both sign-ins are written in the order of their keys, whichever the browser sent", async () => {
      expect(await signOutOfBoth("b", "a")).toEqual(["session:a", "session:b"]);
      rows = [];
      now = START;
      expect(await signOutOfBoth("a", "b")).toEqual(["session:a", "session:b"]);
    });

    it("two that go by the same key are written once", async () => {
      expect(await signOutOfBoth("a", "a")).toEqual(["session:a"]);
    });
  });
});
