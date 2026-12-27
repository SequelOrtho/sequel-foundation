import { describe, expect, it, vi } from "vitest";
import { SIGNED_OUT_PATH, SIGN_OUT_AS_PAGE_WENT_PARAM, isSignOutPath, signOutRoute } from "../session/policy";
import { SIGNED_OUT_AT_COOKIE, signedOutAtFrom } from "../session/signed-out-marker";

// A sign-out sent as the page went (v0.58.3). An ordinary held Sign Out posts
// twice: the form's post, then the one the page sends as it goes, a moment
// later, with the session cookie already gone. The wrong version let that
// second one delete the session cookie and move the signed-out time: with a
// slow answer and a sign-in in between, the new session was ended without
// anybody pressing Sign Out.

const SESSION = "authjs.session-token=sealed";
const earlier = Date.now() - 2000;
const TIME = `${SIGNED_OUT_AT_COOKIE}=${earlier}`;
const post = (cookie: string, marked: boolean) =>
  new Request(`https://hub.example/auth/sign-out${marked ? `?${SIGN_OUT_AS_PAGE_WENT_PARAM}=1` : ""}`, {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin", ...(cookie ? { cookie } : {}) },
  });
const run = async (cookie: string, marked: boolean, options: Partial<Parameters<typeof signOutRoute>[0]> = {}) => {
  const endSession = vi.fn().mockResolvedValue(undefined);
  const res = await signOutRoute({ endSession, ...options }).POST(post(cookie, marked));
  const set = res.headers.getSetCookie();
  return { res, endSession, set, newTime: signedOutAtFrom(set.map((c) => c.split(";")[0]).join("; "), Date.now() + 1000) };
};

describe("signOutRoute: the table of cases", () => {
  // session cookie, signed-out time, marked, and whether the request acts.
  const cases: [string, string, boolean, boolean][] = [
    ["a first Sign Out", SESSION, false, true],
    ["a Sign Out with a session, a time already set", `${SESSION}; ${TIME}`, false, true],
    ["a press with no session and no time (a signed-out person, a crawler)", "", false, true],
    ["a press with no session, a time already set", TIME, false, true],
    ["sent as the page went, with a session (a tab closed during the wait)", SESSION, true, true],
    ["sent as the page went, with a session and a time", `${SESSION}; ${TIME}`, true, true],
    ["sent as the page went, no session and no time", "", true, true],
    ["sent as the page went, no session, a time already set (the second of a held Sign Out)", TIME, true, false],
  ];

  it.each(cases)("%s", async (_name, cookie, marked, acts) => {
    const { res, endSession, set, newTime } = await run(cookie, marked);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(SIGNED_OUT_PATH);
    expect(res.headers.get("cache-control")).toBe("no-store");
    if (acts) {
      expect(endSession).toHaveBeenCalledTimes(1);
      expect(newTime).not.toBeNull();
      expect(newTime!).toBeGreaterThan(earlier); // the time is this request's
    } else {
      expect(endSession).not.toHaveBeenCalled();
      expect(set).toEqual([]); // no cookie deleted, and the earlier time stands
    }
  });

  it("an unmarked request is answered exactly as before this release, cell by cell", async () => {
    // What v0.58.2 did, written out: always ends the session and always sets a new time.
    for (const cookie of ["", TIME, SESSION, `${SESSION}; ${TIME}`]) {
      const { endSession, set } = await run(cookie, false);
      expect(endSession).toHaveBeenCalledTimes(1);
      expect(set.filter((c) => c.startsWith(`${SIGNED_OUT_AT_COOKIE}=`))).toHaveLength(1);
    }
  });

  it("goes by the hub's own session cookie where the route was given one", async () => {
    const own = { sessionCookie: /^hub\.sid$/ };
    expect((await run(`hub.sid=abc; ${TIME}`, true, own)).endSession).toHaveBeenCalledTimes(1);
    expect((await run(TIME, true, own)).endSession).not.toHaveBeenCalled();
    // Auth.js's cookie is not this hub's session: with only that, there is none.
    expect((await run(`${SESSION}; ${TIME}`, true, own)).endSession).not.toHaveBeenCalled();
  });

  it("a hub whose own cookie was not named to the route still acts on every press", async () => {
    // Its session cookie is not seen, so a marked request is let through as "no session"; a press never is.
    const { endSession } = await run(`hub.sid=abc; ${TIME}`, false);
    expect(endSession).toHaveBeenCalledTimes(1);
  });

  it("takes a split session cookie for a session", async () => {
    const { endSession } = await run(`__Secure-authjs.session-token.0=a; __Secure-authjs.session-token.1=b; ${TIME}`, true);
    expect(endSession).toHaveBeenCalledTimes(1);
  });

  it("does not take a time it cannot read for a time", async () => {
    const { endSession, newTime } = await run(`${SIGNED_OUT_AT_COOKIE}=soon`, true);
    expect(endSession).toHaveBeenCalledTimes(1);
    expect(newTime).not.toBeNull();
  });

  it("a request from another site is refused before any of it, marked or not", async () => {
    const endSession = vi.fn();
    const res = await signOutRoute({ endSession }).POST(
      new Request(`https://hub.example/auth/sign-out?${SIGN_OUT_AS_PAGE_WENT_PARAM}=1`, { method: "POST", headers: { "sec-fetch-site": "cross-site", cookie: SESSION } }),
    );
    expect(endSession).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe("/");
  });

  it("the mark is on the address's query, so the proxy still lets the request by", () => {
    expect(isSignOutPath(new URL(`https://hub.example/auth/sign-out?${SIGN_OUT_AS_PAGE_WENT_PARAM}=1`).pathname)).toBe(true);
  });
});

// The sequence the rule is for, against the route as a browser would use it.
describe("a held Sign Out's second post, answered late, after somebody has signed in", () => {
  it("changes none of the new person's cookies", async () => {
    const jar = new Map<string, string>([["authjs.session-token", "first"]]);
    const cookieHeader = () => Array.from(jar, ([k, v]) => `${k}=${v}`).join("; ");
    const apply = (res: Response) => {
      for (const line of res.headers.getSetCookie()) {
        const [pair, ...attrs] = line.split(";");
        const eq = pair.indexOf("=");
        const gone = attrs.some((a) => /max-age=0|expires=thu, 01 jan 1970/i.test(a));
        if (gone) jar.delete(pair.slice(0, eq));
        else jar.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
    };
    // The hub's sign-in library deletes its cookie in endSession's answer; modelled here by the route's own fallback.
    const { POST } = signOutRoute({ endSession: () => Promise.reject(new Error("ends by hand")), onError: () => {} });
    apply(await POST(post(cookieHeader(), false))); // the form's post
    expect(jar.has("authjs.session-token")).toBe(false);
    const time = jar.get(SIGNED_OUT_AT_COOKIE);
    const second = POST(post(cookieHeader(), true)); // sent as the page went, a moment later
    jar.set("authjs.session-token", "second"); // somebody signs in before it is answered
    apply(await second);
    expect(jar.get("authjs.session-token")).toBe("second");
    expect(jar.get(SIGNED_OUT_AT_COOKIE)).toBe(time);
  });
});
