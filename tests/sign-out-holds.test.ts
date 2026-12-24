import { appendMutableCookies, MutableRequestCookiesAdapter } from "next/dist/server/web/spec-extension/adapters/request-cookies";
import { RequestCookies } from "next/dist/compiled/@edge-runtime/cookies";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SIGNED_IN_AT_CLAIM,
  SIGNED_OUT_AT_COOKIE,
  SIGNED_OUT_AT_MAX_AGE_SECONDS,
  SIGNED_OUT_CLOCK_TOLERANCE_MS,
  SIGNED_OUT_SEEN_CLAIM,
  bypassOnSignOut,
  endedBySignOut,
  holdSignOut,
  parseSignedOutAt,
  signOutRoute,
  signOutStamp,
  signedOutAtCookie,
  signedOutAtFrom,
  type SignOutSameSite,
} from "../session/policy";

const T = Date.UTC(2026, 11, 24, 15, 0, 0);
const MIN = 60_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the marker's value", () => {
  it("reads a plain time", () => {
    expect(parseSignedOutAt(String(T), T)).toBe(T);
    expect(parseSignedOutAt("1", T)).toBe(1);
  });
  it.each([undefined, null, "", " ", "abc", "-5", "+5", "1.5", "1e12", "0x10", `${T} `, `${T};x`, "NaN", "Infinity", "0", "1".repeat(16)])(
    "ignores %j",
    (raw) => {
      expect(parseSignedOutAt(raw, T)).toBeNull();
    },
  );
  it("ignores a time more than five minutes ahead, and only that", () => {
    expect(parseSignedOutAt(String(T + SIGNED_OUT_CLOCK_TOLERANCE_MS), T)).toBe(T + SIGNED_OUT_CLOCK_TOLERANCE_MS);
    expect(parseSignedOutAt(String(T + SIGNED_OUT_CLOCK_TOLERANCE_MS + 1), T)).toBeNull();
  });
  it("is found on a Cookie header by its exact name, the latest if it is there twice", () => {
    const n = SIGNED_OUT_AT_COOKIE;
    expect(signedOutAtFrom(null, T)).toBeNull();
    expect(signedOutAtFrom("a=1; flag; b=2", T)).toBeNull();
    expect(signedOutAtFrom(`x${n}=${T}; ${n}x=${T}`, T)).toBeNull();
    expect(signedOutAtFrom(`a=1; ${n}=${T - 5}; ${n}=junk; ${n}=${T - 9}`, T)).toBe(T - 5);
    expect(signedOutAtFrom(`${n}=${T - 9}; ${n}=${T - 5}`, T)).toBe(T - 5);
  });
});

describe("is the session over?", () => {
  const LIMIT = SIGNED_OUT_CLOCK_TOLERANCE_MS;
  it("another marker than its own ends it, up to five minutes of clock difference, over generated times", () => {
    const steps = [-86_400_000, -LIMIT, -1000, -1, 0, 1, 1000, LIMIT - 1, LIMIT, LIMIT + 1, LIMIT + 2, 86_400_000];
    for (const out of [1, 1000, T - 7, T, T + MIN]) {
      for (const signedOutSeen of [undefined, out - 1, out + 1, String(out)]) {
        for (const d of steps) expect(endedBySignOut({ signedInAt: out + d, signedOutSeen }, out)).toBe(d <= LIMIT);
      }
      for (const d of steps) expect(endedBySignOut({ signedInAt: out + d, signedOutSeen: out }, out)).toBe(false);
    }
  });
  it("never ends a session where there is no marker, whatever it says about its sign-in", () => {
    for (const signedInAt of [undefined, null, 0, T, "x", NaN]) expect(endedBySignOut({ signedInAt, signedOutSeen: 5 }, null)).toBe(false);
  });
  it("ends a session with no readable sign-in time where there is a marker", () => {
    for (const signedInAt of [undefined, null, "", String(T + LIMIT + 1), NaN, Infinity, {}]) expect(endedBySignOut({ signedInAt }, T)).toBe(true);
  });

  // Three servers, clocks up to five minutes apart: `a` wrote the marker the
  // person signs in with (or there was none), `b` signs them in, `c` signs them
  // out `stay` later. The clock `d` that judges the next request is any of them.
  it("a sign-in is never refused by the marker it presented, and its own Sign Out always ends it, over every clock difference", () => {
    const skews = [-5 * MIN, -MIN, -1000, -1, 0, 1, 1000, MIN, 5 * MIN];
    let cases = 0;
    for (const a of [null, ...skews]) for (const b of skews) for (const c of skews) {
      const clocks = [a ?? b, b, c];
      if (Math.max(...clocks) - Math.min(...clocks) > 5 * MIN) continue; // the next two tests hold what lies beyond
      cases++;
      const presented = a === null ? null : signOutStamp(T + a, null);
      const record = { signedInAt: T + b, signedOutSeen: presented ?? undefined };
      for (const stay of [0, 1, 10_000, 60 * MIN]) {
        for (const d of clocks) expect(endedBySignOut(record, parseSignedOutAt(presented === null ? null : String(presented), T + stay + d))).toBe(false);
        const next = signOutStamp(T + stay + c, parseSignedOutAt(presented === null ? null : String(presented), T + stay + c));
        // The next request is at least a millisecond after the sign-out it follows.
        for (const d of clocks) expect(endedBySignOut(record, parseSignedOutAt(String(next), T + stay + 1 + d))).toBe(true);
      }
    }
    expect(cases).toBe(465 + 67); // 465 with a marker already there, 67 first sign-ins
  });
  it("the limit: signed in on a clock ahead by more than five minutes plus the stay, a session is NOT ended, marker recorded or not", () => {
    let notEnded = 0;
    for (const ahead of [LIMIT, LIMIT + 1, 6 * MIN, 60 * MIN]) {
      for (const stay of [0, 1, 10_000, MIN - 1, MIN, 55 * MIN]) {
        for (const signedOutSeen of [undefined, T - 1000]) {
          const marker = signOutStamp(T + stay, signedOutSeen ?? null);
          const ended = endedBySignOut({ signedInAt: T + ahead, signedOutSeen }, marker);
          expect(ended).toBe(ahead <= LIMIT + stay);
          if (!ended) notEnded++;
        }
      }
    }
    expect(notEnded).toBe(20);
  });
  it("the limit: a marker from a server more than five minutes ahead ends nothing until the reader's clock comes within reach", () => {
    const raw = String(signOutStamp(T + 6 * MIN, null));
    const session = { signedInAt: T - MIN };
    expect(endedBySignOut(session, parseSignedOutAt(raw, T + MIN - 1))).toBe(false);
    expect(endedBySignOut(session, parseSignedOutAt(raw, T + MIN))).toBe(true);
  });
});

describe("the marker cookie", () => {
  it("is HttpOnly, for this host and every path, 31 days, Lax", () => {
    expect(signedOutAtCookie(T, { secure: true })).toBe(
      `sequel.signed-out-at=${T}; Path=/; Max-Age=2678400; HttpOnly; SameSite=Lax; Secure`,
    );
    expect(signedOutAtCookie(T, { secure: false })).toBe(`sequel.signed-out-at=${T}; Path=/; Max-Age=2678400; HttpOnly; SameSite=Lax`);
    // Longer than the longest session a hub can set.
    expect(SIGNED_OUT_AT_MAX_AGE_SECONDS).toBeGreaterThan(720 * 3600);
  });
  it("is Secure whenever it is SameSite=None", () => {
    for (const secure of [true, false]) expect(signedOutAtCookie(T, { secure, sameSite: "none" })).toMatch(/; SameSite=None; Secure$/);
  });
});

describe("signOutRoute sets the marker", () => {
  const post = (url: string, headers: Record<string, string> = {}, options: Partial<Parameters<typeof signOutRoute>[0]> = {}) =>
    signOutRoute({ endSession: async () => undefined, ...options }).POST(new Request(url, { method: "POST", headers }));
  const marker = (res: Response) => res.headers.getSetCookie().filter((c) => c.startsWith(`${SIGNED_OUT_AT_COOKIE}=`));

  it("on https, on a forwarded https, and without Secure on plain http", async () => {
    expect(marker(await post("https://hub.example/auth/sign-out"))).toEqual([signedOutAtCookie(T, { secure: true })]);
    expect(marker(await post("http://hub.example/auth/sign-out", { "x-forwarded-proto": "https,http" }))).toEqual([
      signedOutAtCookie(T, { secure: true }),
    ]);
    expect(marker(await post("http://localhost:3000/auth/sign-out", { "x-forwarded-proto": "http" }))).toEqual([
      signedOutAtCookie(T, { secure: false }),
    ]);
  });
  it("also when endSession throws", async () => {
    const res = await post("https://hub.example/auth/sign-out", {}, { endSession: () => Promise.reject(new Error("boom")) });
    expect(res.status).toBe(303);
    expect(marker(res)).toHaveLength(1);
  });
  it("with the time the request arrived, however long ending the session takes", async () => {
    const res = await post("https://hub.example/auth/sign-out", {}, { endSession: async () => vi.setSystemTime(T + 9000) });
    expect(marker(res)[0]).toContain(`=${T};`);
  });
  it("later than the marker it replaces, and never past a bad one", async () => {
    const withMarker = (at: number) => post("https://hub.example/auth/sign-out", { cookie: `${SIGNED_OUT_AT_COOKIE}=${at}` });
    expect(marker(await withMarker(T + 2000))[0]).toContain(`=${T + 2001};`);
    expect(marker(await withMarker(T - 2000))[0]).toContain(`=${T};`);
    expect(marker(await withMarker(T + 60 * MIN))[0]).toContain(`=${T};`);
  });
  it("not on a refused cross-site POST, and not on a GET", async () => {
    expect(marker(await post("https://hub.example/auth/sign-out", { "sec-fetch-site": "cross-site" }))).toEqual([]);
    expect(marker(signOutRoute({ endSession: async () => undefined }).GET())).toEqual([]);
  });
  it("matches a framed hub's cookies: the marker and the deletions by hand are SameSite=None; Secure", async () => {
    const res = await post(
      "http://hub.example/auth/sign-out",
      { cookie: "__Secure-authjs.session-token=x" },
      { cookieSameSite: "none", endSession: () => Promise.reject(new Error("boom")), onError: () => {} },
    );
    expect(res.headers.getSetCookie()).toHaveLength(2);
    for (const c of res.headers.getSetCookie()) expect(c).toMatch(/SameSite=None; Secure$/);
  });
  it("survives Next's own merge of the cookies endSession wrote through cookies()", async () => {
    const res = await post("https://hub.example/auth/sign-out");
    const jar = MutableRequestCookiesAdapter.wrap(new RequestCookies(new Headers()));
    jar.set("__Secure-authjs.session-token", "", { maxAge: 0, path: "/", httpOnly: true, secure: true, sameSite: "lax" });
    appendMutableCookies(res.headers, jar);
    // Both are there. Their order is Next's business: look a cookie up by name.
    const names = res.headers.getSetCookie().map((c) => c.split("=")[0]);
    expect(names).toHaveLength(2);
    expect(new Set(names)).toEqual(new Set(["__Secure-authjs.session-token", SIGNED_OUT_AT_COOKIE]));
    const kept = marker(res)[0];
    for (const part of [`${SIGNED_OUT_AT_COOKIE}=${T};`, "Path=/", "Max-Age=2678400", "HttpOnly", "Secure"]) expect(kept).toContain(part);
    expect(kept).toMatch(/SameSite=lax/i);
  });
});

describe("holdSignOut", () => {
  type Claims = Record<string, unknown>;
  type Args = { token: Claims; account?: object | null; trigger?: "signIn" | "signUp" | "update"; session?: unknown };
  const wrap = (marker: string | undefined, jwt: (a: Args) => Claims | null | Promise<Claims | null> = ({ token }) => token) =>
    holdSignOut({ readCookie: (name) => (name === SIGNED_OUT_AT_COOKIE ? marker : "wrong cookie") }, jwt);

  it("records a sign-in, and carries the record on without moving it", async () => {
    const signedIn = await wrap(undefined)({ token: { email: "a" }, account: {}, trigger: "signIn" });
    expect(signedIn).toEqual({ email: "a", [SIGNED_IN_AT_CLAIM]: T });
    vi.setSystemTime(T + 60 * MIN);
    expect(await wrap(undefined)({ token: signedIn! })).toEqual(signedIn);
    const again = await wrap(String(T))({ token: {}, account: {} });
    expect(again).toEqual({ [SIGNED_IN_AT_CLAIM]: T + 60 * MIN, [SIGNED_OUT_SEEN_CLAIM]: T });
    expect(await wrap(String(T))({ token: again! })).toEqual(again);
  });
  it.each([{ account: {} }, { trigger: "signIn" as const }, { trigger: "signUp" as const }])("knows a sign-in by %j", async (how) => {
    expect(await wrap(String(T))({ token: {}, ...how })).toEqual({ [SIGNED_IN_AT_CLAIM]: T, [SIGNED_OUT_SEEN_CLAIM]: T });
  });
  it("never refuses a sign-in because of the marker it presented: same millisecond, any clock, even one that is a bad value now and readable later", async () => {
    for (const at of [1, T - 1, T, T + 4 * MIN, T + 6 * MIN, T + 600 * MIN]) {
      vi.setSystemTime(T);
      const token = await wrap(String(at))({ token: {}, account: {}, trigger: "signIn" });
      for (const later of [0, 1, 2 * MIN, 599 * MIN, 24 * 60 * MIN]) {
        vi.setSystemTime(T + later);
        expect(await wrap(String(at))({ token: token! })).toEqual(token);
      }
    }
  });
  it("a sign-in whose marker was not sent is refused for five minutes when clocks agree, ten at worst, not for the marker's month", async () => {
    // Real minutes after Sign Out; the marker's server is `fast` ahead of the one signing in.
    for (const [fast, bound] of [[0, 5 * MIN], [MIN, 6 * MIN], [5 * MIN, 10 * MIN]]) {
      const marker = String(signOutStamp(T + fast, null));
      const signInAfter = async (elapsed: number) => {
        vi.setSystemTime(T + elapsed);
        const token = await wrap(undefined)({ token: {}, account: {} });
        return wrap(marker)({ token: token! });
      };
      for (const elapsed of [1, MIN, bound - 1, bound]) expect(await signInAfter(elapsed)).toBeNull();
      for (const elapsed of [bound + 1, 60 * MIN]) expect(await signInAfter(elapsed)).not.toBeNull();
    }
  });
  it("refuses a session that did not sign in with the marker, without running the hub's callback", async () => {
    const jwt = vi.fn(({ token }: Args) => token);
    for (const at of [T - 1, T, T + MIN]) expect(await wrap(String(T), jwt)({ token: { [SIGNED_IN_AT_CLAIM]: at } })).toBeNull();
    expect(jwt).not.toHaveBeenCalled();
    expect(await wrap(String(T), jwt)({ token: { [SIGNED_IN_AT_CLAIM]: T + 1, [SIGNED_OUT_SEEN_CLAIM]: T } })).not.toBeNull();
  });
  it("keeps a session from before the release until its holder signs out", async () => {
    const old = { email: "a" };
    expect(await wrap(undefined)({ token: old })).toEqual(old);
    expect(await wrap(String(T))({ token: old })).toBeNull();
  });
  it("ignores a marker it cannot use", async () => {
    for (const raw of ["junk", "", String(T + 6 * MIN)]) {
      expect(await wrap(raw)({ token: { [SIGNED_IN_AT_CLAIM]: T - 1 } })).not.toBeNull();
    }
  });
  it("keeps the hub's own null, at sign-in and later", async () => {
    expect(await wrap(undefined, () => null)({ token: {}, account: {} })).toBeNull();
    expect(await wrap(undefined, async () => null)({ token: { [SIGNED_IN_AT_CLAIM]: T } })).toBeNull();
  });
  it("lets an error from the hub's callback out, so a failed sign-in is not taken for a refused one", async () => {
    const throws = () => { throw new Error("hub"); };
    await expect(wrap(undefined, throws)({ token: {}, account: {} })).rejects.toThrow("hub");
    await expect(wrap(undefined, async () => throws())({ token: {} })).rejects.toThrow("hub");
  });
  it("keeps the record when the hub builds a new token, and lets no update move or add one", async () => {
    expect(await wrap(undefined, () => ({ fresh: 1 }))({ token: { [SIGNED_IN_AT_CLAIM]: T - 5 } })).toEqual({ fresh: 1, [SIGNED_IN_AT_CLAIM]: T - 5 });
    const merges = ({ token, session }: Args) => Object.assign(token, session);
    const update = { trigger: "update" as const, session: { [SIGNED_IN_AT_CLAIM]: T + 9e9, [SIGNED_OUT_SEEN_CLAIM]: 7 } };
    expect(await wrap(undefined, merges)({ token: { [SIGNED_IN_AT_CLAIM]: T - 5 }, ...update })).toEqual({ [SIGNED_IN_AT_CLAIM]: T - 5 });
    expect(await wrap(undefined, merges)({ token: {}, ...update })).toEqual({});
  });
  it("signs nobody out when the cookie cannot be read, and says so", async () => {
    const onError = vi.fn();
    const broken = holdSignOut({ readCookie: () => Promise.reject(new Error("no request")), onError }, ({ token }: Args) => token);
    expect(await broken({ token: { [SIGNED_IN_AT_CLAIM]: 1 } })).toEqual({ [SIGNED_IN_AT_CLAIM]: 1 });
    expect(await broken({ token: {}, account: {} })).toEqual({ [SIGNED_IN_AT_CLAIM]: T });
    expect(onError).toHaveBeenCalledTimes(2);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const quiet = holdSignOut({ readCookie: () => { throw new Error("x"); } }, ({ token }: Args) => token);
    expect(await quiet({ token: {} })).toEqual({});
    expect(log).toHaveBeenCalledOnce();
  });
});

// The whole sequence, against a small model of what Auth.js and the host do.
// It is a model: @auth/core is not a dependency here. Its `session` step is
// lib/actions/session.js (jwt strategy) and its proxy wrapper is next-auth's
// handleAuth: call jwt, then re-issue the cookie, or delete it on null.
describe("a request answered after Sign Out", () => {
  const SESSION = "__Secure-authjs.session-token";
  type Claims = Record<string, unknown>;
  type Req = { nextUrl: { pathname: string }; method: string; cookies: Map<string, string>; signInAs?: string };
  type Answer = { who: string | null; setCookie: string[] };
  type Merge = "netlify" | "next start";

  // `guarded`: the hub's jwt callback is wrapped. `v0536`: none of the new
  // pieces (bare callback, the proxy skips the sign-out path only, no marker).
  function hub({ guarded, merge, sameSite = "lax", markerSameSite = sameSite, v0536 = false }: {
    guarded: boolean; merge: Merge; sameSite?: SignOutSameSite; markerSameSite?: SignOutSameSite; v0536?: boolean;
  }) {
    let request: Req;
    const attrs = `Path=/; HttpOnly; SameSite=${sameSite === "none" ? "None" : "Lax"}; Secure`;
    const own = ({ token }: { token: Claims; account?: object }) => token;
    const jwt = guarded ? holdSignOut({ readCookie: async (name) => request.cookies.get(name) }, own) : async (a: { token: Claims; account?: object }) => own(a);
    const issue = (claims: Claims) => `${SESSION}=${btoa(JSON.stringify(claims))}; ${attrs}`;
    const deletion = `${SESSION}=; Max-Age=0; ${attrs}`;
    const session = async (): Promise<Answer> => {
      const raw = request.cookies.get(SESSION);
      if (!raw) return { who: null, setCookie: [] };
      const token = await jwt({ token: JSON.parse(atob(raw)) as Claims });
      return token ? { who: token.name as string, setCookie: [issue(token)] } : { who: null, setCookie: [deletion] };
    };
    const route = async (): Promise<Answer> => {
      const { pathname } = request.nextUrl;
      if (pathname === "/auth/sign-out") {
        const cookie = [...request.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
        const res = await signOutRoute({ endSession: async () => undefined, cookieSameSite: markerSameSite }).POST(
          new Request("https://hub.example/auth/sign-out", { method: "POST", headers: { cookie } }),
        );
        return { who: null, setCookie: [deletion, ...(v0536 ? [] : res.headers.getSetCookie())] };
      }
      if (pathname.startsWith("/api/auth/callback/")) {
        const token = await jwt({ token: { name: request.signInAs }, account: {} });
        return { who: request.signInAs!, setCookie: token ? [issue(token)] : [] };
      }
      if (pathname === "/api/auth/session") return session();
      return { ...(await session()), setCookie: [] }; // a page reads the session and writes no cookie
    };
    const wrapper = (_req: Req) => session();
    const proxy = v0536 ? (r: Req) => (r.nextUrl.pathname === "/auth/sign-out" ? undefined : wrapper(r)) : bypassOnSignOut(wrapper);
    return async (r: Req): Promise<Answer> => {
      request = r;
      const fromProxy = (await proxy(r))?.setCookie ?? [];
      const answer = await route();
      return { who: answer.who, setCookie: merge === "netlify" ? [...answer.setCookie, ...fromProxy] : [...fromProxy, ...answer.setCookie] };
    };
  }

  // `framed`: a hub inside another site's page, where only SameSite=None travels.
  function browser(framed = false) {
    const jar = new Map<string, string>();
    return {
      jar,
      request: (pathname: string, extra: Partial<Req> = {}): Req => ({ nextUrl: { pathname }, method: "GET", cookies: new Map(jar), ...extra }),
      receive(answer: Answer) {
        for (const c of answer.setCookie) {
          const [, name, value] = /^([^=]+)=([^;]*)/.exec(c)!;
          if (framed && !/SameSite=None; Secure/.test(c)) continue;
          if (/Max-Age=0/.test(c)) jar.delete(name);
          else jar.set(name, value);
        }
        return answer;
      },
    };
  }
  const givesASession = (a: Answer) => a.setCookie.some((c) => c.startsWith(`${SESSION}=`) && !c.startsWith(`${SESSION}=;`));
  const signIn = (who: string) => ["/api/auth/callback/microsoft-entra-id", { signInAs: who }] as const;

  // Alex signs in, a request leaves, Alex signs out, the request's answer lands.
  async function race(options: Parameters<typeof hub>[0], framed = false) {
    const server = hub(options);
    const b = browser(framed);
    b.receive(await server(b.request(...signIn("Alex"))));
    vi.setSystemTime(Date.now() + 5000);
    const late = await server(b.request("/api/alerts"));
    vi.setSystemTime(Date.now() + 40);
    b.receive(await server(b.request("/auth/sign-out", { method: "POST" })));
    expect(b.jar.has(SESSION)).toBe(false);
    vi.setSystemTime(Date.now() + 40);
    b.receive(late);
    expect(b.jar.has(SESSION)).toBe(true); // it does land: no server can stop it
    vi.setSystemTime(Date.now() + 1000);
    return { server, b };
  }

  const orders: Merge[] = ["netlify", "next start"];

  it.each(orders)("v0.53.6 shows the hole: Alex is signed in again (%s cookie order)", async (merge) => {
    const { server, b } = await race({ guarded: false, merge, v0536: true });
    const next = b.receive(await server(b.request("/projects")));
    expect(next.who).toBe("Alex");
    expect(givesASession(next)).toBe(true);
  });

  it.each(orders)("the pin alone, with the callback not wrapped, changes nothing about it (%s)", async (merge) => {
    const { server, b } = await race({ guarded: false, merge });
    expect((await server(b.request("/projects"))).who).toBe("Alex");
  });

  it.each(orders)("wrapped: every next request is signed out, and its answer deletes the cookie (%s)", async (merge) => {
    for (const path of ["/projects", "/api/projects", "/auth/signin", "/api/auth/session"]) {
      const { server, b } = await race({ guarded: true, merge });
      const next = await server(b.request(path));
      expect(next.who).toBeNull();
      expect(givesASession(next)).toBe(false);
      b.receive(next);
      expect(b.jar.has(SESSION)).toBe(false);
    }
  });

  it.each(orders)("wrapped: the next person signs in over the dead cookie, first time, and stays signed in (%s)", async (merge) => {
    for (const who of ["Blake", "Alex"]) {
      const { server, b } = await race({ guarded: true, merge });
      b.receive(await server(b.request(...signIn(who))));
      expect(b.receive(await server(b.request("/projects"))).who).toBe(who);
      vi.setSystemTime(Date.now() + 60 * MIN);
      expect(b.receive(await server(b.request("/projects"))).who).toBe(who);
      b.receive(await server(b.request("/auth/sign-out", { method: "POST" })));
      expect((await server(b.request("/projects"))).who).toBeNull();
    }
  });

  it("v0.53.6 on Netlify's order: Blake signs in over the revived cookie and is Alex", async () => {
    const { server, b } = await race({ guarded: false, merge: "netlify", v0536: true });
    b.receive(await server(b.request(...signIn("Blake"))));
    expect((await server(b.request("/projects"))).who).toBe("Alex");
  });

  it("a hub in a frame: covered when the marker matches the session cookie, not covered when it is left Lax", async () => {
    const matched = await race({ guarded: true, merge: "netlify", sameSite: "none" }, true);
    expect((await matched.server(matched.b.request("/projects"))).who).toBeNull();
    const left = await race({ guarded: true, merge: "netlify", sameSite: "none", markerSameSite: "lax" }, true);
    expect((await left.server(left.b.request("/projects"))).who).toBe("Alex");
  });

  it.each(orders)("wrapped: ended also when the server that signed Alex in runs a minute fast (%s)", async (merge) => {
    const server = hub({ guarded: true, merge });
    const b = browser();
    vi.setSystemTime(T + MIN);
    b.receive(await server(b.request(...signIn("Alex"))));
    vi.setSystemTime(T + 10_000);
    const late = await server(b.request("/api/alerts"));
    b.receive(await server(b.request("/auth/sign-out", { method: "POST" })));
    b.receive(late);
    expect((await server(b.request("/projects"))).who).toBeNull();
  });

  it("a session from before the release goes on until its own sign-out", async () => {
    const server = hub({ guarded: true, merge: "netlify" });
    const b = browser();
    b.jar.set(SESSION, btoa(JSON.stringify({ name: "Alex" })));
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime(Date.now() + 60 * MIN);
      expect(b.receive(await server(b.request("/projects"))).who).toBe("Alex");
    }
    const late = await server(b.request("/api/alerts"));
    b.receive(await server(b.request("/auth/sign-out", { method: "POST" })));
    b.receive(late);
    expect((await server(b.request("/projects"))).who).toBeNull();
  });
});
