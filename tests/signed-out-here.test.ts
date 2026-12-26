import { describe, expect, it, vi } from "vitest";
import {
  SIGNED_OUT_CLOCK_TOLERANCE_MS,
  endedBySignOut,
  sessionCookieNames,
  signedOutAtFrom,
  signedOutHere,
  signedOutResponse,
  type SignInRecord,
} from "../session/policy";

// "Signed out here" (v0.58.0): lifted from four hubs' own file, which were the
// same text. This package does not depend on the sign-in library, so its reader
// is stood in for: a cookie under the library's two names, sealed with one of
// the hub's secrets. The hubs' own tests of their copy are ported below, and the
// lift is compared with that copy over generated requests.

const SECRET = ["new-secret", "older-secret"];
const seal = (claims: object, key = SECRET[0]) => `${key}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}`;

type Params = { req: { headers: Headers }; secret: string | string[]; secureCookie: boolean; logger: object };
/** The library's reader in miniature: the cookie named for `secureCookie`, opened with any of the secrets; null when it can't be. */
const getToken = vi.fn(async ({ req, secret, secureCookie }: Params): Promise<object | null> => {
  const name = `${secureCookie ? "__Secure-" : ""}authjs.session-token`;
  const value = (req.headers.get("cookie") ?? "").split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
  if (!value) return null;
  const [key, body] = value.split(".");
  if (![secret].flat().includes(key) || !body) throw new Error("could not be opened");
  return JSON.parse(Buffer.from(body, "base64url").toString()) as object;
});

/** The hubs' file as it was (lib/auth/signed-out-here.ts in each), with the reader above in the library's place. */
async function hubCopy(req: Pick<Request, "headers">, secret: string[] | undefined): Promise<boolean> {
  const cookie = req.headers.get("cookie");
  const signedOutAt = signedOutAtFrom(cookie, Date.now());
  if (signedOutAt === null || !secret) return false;
  const secureCookie = sessionCookieNames(cookie).some((name) => name.startsWith("__Secure-"));
  const token = await getToken({ req: { headers: req.headers }, secret, secureCookie, logger: { error() {}, warn() {}, debug() {} } }).catch(() => null);
  return token !== null && endedBySignOut(token as SignInRecord, signedOutAt);
}

const NOW = Date.now();
const request = (cookie: string | null) => ({ headers: new Headers(cookie === null ? {} : { cookie }) });
const here = (cookie: string | null, options: Partial<Parameters<typeof signedOutHere>[1]> = {}) =>
  signedOutHere(request(cookie), { getToken, secret: SECRET, ...options });

// A hub's proxy in one line, as ADOPTING.md gives it.
const landsOn = async (cookie: string) => {
  const req = new Request("https://hub.example/projects", { headers: { cookie, "sec-fetch-mode": "navigate" } });
  return new URL(signedOutResponse(req, { sayEnded: !(await signedOutHere(req, { getToken, secret: SECRET })) }).headers.get("location")!).search;
};
const ENDED = "?ended=1&callbackUrl=%2Fprojects";
const PLAIN = "?callbackUrl=%2Fprojects";

describe("a refused session this browser signed out of itself is a Sign Out, not an ended session (the hubs' tests, ported)", () => {
  it.each(["authjs.session-token", "__Secure-authjs.session-token"])("%s, with the mark of a Sign Out made after it signed in: the plain page", async (name) => {
    const mark = `sequel.signed-out-at=${NOW - 1000}`;
    // Sealed with either of the hub's two keys, the older one included.
    for (const key of SECRET) {
      const cookie = `${name}=${seal({ email: "person@example.test", signedInAt: NOW - 60_000 }, key)}`;
      expect(await landsOn(`${cookie}; ${mark}`)).toBe(PLAIN);
      expect(await landsOn(cookie), "no Sign Out here").toBe(ENDED);
    }
  });

  it("signed in again since that Sign Out, or a cookie that can't be read: the session was ended", async () => {
    const mark = `sequel.signed-out-at=${NOW - 60_000}`;
    expect(await landsOn(`authjs.session-token=${seal({ signedInAt: NOW - 50_000, signedOutSeen: NOW - 60_000 })}; ${mark}`)).toBe(ENDED);
    expect(await landsOn(`authjs.session-token=not-one; ${mark}`)).toBe(ENDED);
    expect(await landsOn(`authjs.session-token=${seal({ signedInAt: NOW - 120_000 }, "another-secret")}; ${mark}`), "sealed with another secret").toBe(ENDED);
    expect(await landsOn(mark), "no session at all").toBe(PLAIN);
  });
});

describe("signedOutHere", () => {
  const session = `authjs.session-token=${seal({ signedInAt: NOW - 60_000 })}`;
  const mark = `sequel.signed-out-at=${NOW - 1000}`;

  it("says yes only with a marker, a secret and a session that opens", async () => {
    expect(await here(`${session}; ${mark}`)).toBe(true);
    expect(await here(session)).toBe(false);
    expect(await here(mark)).toBe(false);
    expect(await here(null)).toBe(false);
    expect(await here(`${session}; ${mark}`, { secret: undefined })).toBe(false);
    expect(await here(`${session}; ${mark}`, { secret: "" })).toBe(false);
    expect(await here(`${session}; ${mark}`, { secret: [] })).toBe(false);
    expect(await here(`${session}; ${mark}`, { secret: "another-hub's" })).toBe(false);
  });

  it("does not open the session cookie when there is no marker, or no secret", async () => {
    getToken.mockClear();
    await here(session);
    await here(`${session}; sequel.signed-out-at=not-a-time`);
    await here(`${session}; ${mark}`, { secret: undefined });
    expect(getToken).not.toHaveBeenCalled();
    await here(`${session}; ${mark}`);
    expect(getToken).toHaveBeenCalledOnce();
  });

  it("never throws, and a reader that answers something other than claims is a no", async () => {
    for (const answer of [null, undefined, "raw-cookie-text", 7, true]) {
      expect(await here(`${session}; ${mark}`, { getToken: async () => answer })).toBe(false);
    }
    expect(await here(`${session}; ${mark}`, { getToken: () => Promise.reject(new Error("x")) })).toBe(false);
    expect(await here(`${session}; ${mark}`, { getToken: () => { throw new Error("x"); } })).toBe(false);
  });

  it("asks the reader for the secure cookie only when the browser sent one with a value", async () => {
    const secure = (cookie: string) => {
      getToken.mockClear();
      return here(`${cookie}; ${mark}`).then(() => (getToken.mock.calls[0][0] as Params).secureCookie);
    };
    expect(await secure(session)).toBe(false);
    expect(await secure(`__Secure-${session}`)).toBe(true);
    expect(await secure(`__Secure-authjs.session-token.0=a; __Secure-authjs.session-token.1=b`)).toBe(true);
    expect(await secure(`${session}; __Secure-authjs.session-token=`), "an emptied cookie is none").toBe(false);
    expect(await secure(`${session}; __Secure-other=1`), "another cookie's prefix says nothing").toBe(false);
  });

  it("hands the reader the request's headers, the hub's secret and a logger that says nothing", async () => {
    getToken.mockClear();
    const req = request(`${session}; ${mark}`);
    await signedOutHere(req, { getToken, secret: SECRET });
    const params = getToken.mock.calls[0][0] as Params & { logger: Record<string, () => void> };
    expect(params.req.headers).toBe(req.headers);
    expect(params.secret).toBe(SECRET);
    expect(Object.keys(params.logger).sort()).toEqual(["debug", "error", "warn"]);
    for (const say of Object.values(params.logger)) expect(say()).toBeUndefined();
  });

  it("a hub with a session cookie of its own names it; the time can be given", async () => {
    const own = /^(__Secure-)?hub\.session$/;
    const reader = vi.fn(async (_: Params) => ({ signedInAt: NOW - 60_000 }));
    expect(await here(`__Secure-hub.session=x; ${mark}`, { getToken: reader as never, sessionCookie: own })).toBe(true);
    expect(reader.mock.calls[0][0].secureCookie).toBe(true);
    await here(`__Secure-authjs.session-token=x; hub.session=y; ${mark}`, { getToken: reader as never, sessionCookie: own });
    expect(reader.mock.calls[1][0].secureCookie, "the library's cookie is not this hub's").toBe(false);
    // A marker more than five minutes ahead of the time given is no marker.
    const ahead = `sequel.signed-out-at=${NOW + SIGNED_OUT_CLOCK_TOLERANCE_MS + 60_000}`;
    expect(await here(`${session}; ${ahead}`, { now: NOW })).toBe(false);
    expect(await here(`${session}; ${ahead}`, { now: NOW + 120_000 })).toBe(true);
  });
});

// The lift against the copy it replaces, over generated requests: the same answer every time.
describe("the lift answers as the hubs' copy did", () => {
  let seed = 20261226;
  const next = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const pick = <T,>(of: readonly T[]): T => of[Math.floor(next() * of.length)];
  const time = () => NOW + Math.round((next() - 0.6) * 20 * 60_000);
  const claim = () => pick([undefined, time(), time(), String(time()), null, NaN]);
  const sessionPart = () => {
    const name = pick(["authjs.session-token", "__Secure-authjs.session-token", "next-auth.session-token", "authjs.session-token.0", "hub.other"]);
    const value = pick([
      () => seal({ email: "person@example.test", signedInAt: claim(), signedOutSeen: claim() }, pick([...SECRET, "not-ours"])),
      () => "not-one",
      () => "",
      // Claims are always an object: the library refuses to open anything else. (For a
      // reader that answers a bare string the copy said yes and the lift says no, above.)
      () => seal({}),
    ])();
    return `${name}=${value}`;
  };
  const markerPart = () => `sequel.signed-out-at=${pick([() => String(time()), () => String(time()), () => "", () => "soon", () => `${time()}.5`])()}`;
  const header = () => {
    const parts: string[] = [];
    for (let i = Math.floor(next() * 3); i > 0; i--) parts.push(sessionPart());
    for (let i = Math.floor(next() * 3); i > 0; i--) parts.push(markerPart());
    if (next() < 0.3) parts.push("theme=dark");
    return parts.sort(() => next() - 0.5).join(pick(["; ", ";", " ; "]));
  };

  it("4,000 generated requests, with the hub's secrets and with none", async () => {
    let yes = 0;
    for (let i = 0; i < 4000; i++) {
      const cookie = header();
      const secret = next() < 0.1 ? undefined : SECRET;
      const was = await hubCopy(request(cookie), secret);
      expect(await signedOutHere(request(cookie), { getToken, secret }), cookie).toBe(was);
      if (was) yes++;
    }
    // Both answers are well represented, or the comparison shows nothing.
    expect(yes).toBeGreaterThan(100);
    expect(yes).toBeLessThan(3800);
  });
});
