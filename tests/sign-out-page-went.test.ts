import { describe, expect, it, vi } from "vitest";
import {
  SIGNED_OUT_PATH,
  SIGN_OUT_AS_PAGE_WENT_PARAM,
  isSignOutPath,
  recordSignOut,
  signOutRoute,
  type EndedSession,
} from "../session/policy";
import { SIGNED_OUT_AT_COOKIE, endedBySignOut, signedOutAtFrom } from "../session/signed-out-marker";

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
    ["sent as the page went, with a session and a time, in a route not given `leftover`", `${SESSION}; ${TIME}`, true, true],
    ["sent as the page went, no session and no time", "", true, true],
    ["sent as the page went, no session, a time already set (the second of a held Sign Out)", TIME, true, false],
  ];

  it.each(cases)("%s", async (_name, cookie, marked, acts) => {
    const { res, endSession, set, newTime } = await run(cookie, marked);
    // A request that changes nothing gives no address either: a browser would follow it, and the
    // sign-in library deletes a refused session's cookie by name on the page asked for next.
    expect(res.status).toBe(acts ? 303 : 204);
    expect(res.headers.get("location")).toBe(acts ? SIGNED_OUT_PATH : null);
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

// PINS A KNOWN LIMIT, NOT A WANTED BEHAVIOUR (docs/DESIGN-CONVENTIONS.md §4,
// "Sign Out waits for a save under way", "What it does not cover"; read from the
// code, not seen in a browser). The page is reloaded or left during the wait, so
// the marked request is the only one and carries the old session. The person
// signs in again before it is answered. If a later change makes this better,
// change the test and the notes with it.
describe("known limit: the only sign-out went with the page, and is answered after a new sign-in", () => {
  it.each([
    ["with no signed-out time before", null],
    ["with a signed-out time already set", earlier],
  ])("the new session is signed out in this browser, and is not put on the ended list (%s)", async (_name, before) => {
    const jar = new Map<string, string>([["authjs.session-token", "old"]]);
    if (before !== null) jar.set(SIGNED_OUT_AT_COOKIE, String(before));
    const sent = post(Array.from(jar, ([k, v]) => `${k}=${v}`).join("; "), true); // the cookies are read as the page goes

    // The hub's list, slow to write: the answer waits for it.
    const ended: EndedSession[] = [];
    let written: (() => void) | null = null;
    const list = {
      end: async (rows: readonly EndedSession[]) => {
        await new Promise<void>((done) => (written = done));
        ended.push(...rows);
      },
      find: async () => [],
    };
    const record = recordSignOut(list);
    const { POST } = signOutRoute({
      // As the library does it: the session recorded is the one in the request's own cookie.
      // Its deletion of the cookie is modelled by the route's own fallback, as above.
      endSession: async (req) => {
        await record({ token: { sid: /session-token=([^;]*)/.exec(req.headers.get("cookie") ?? "")?.[1] } });
        throw new Error("ends by hand");
      },
      onError: () => {},
    });
    const answer = POST(sent);
    await vi.waitFor(() => expect(written).not.toBeNull()); // the write is under way

    // The new sign-in, in the same browser, records the signed-out time the browser holds now.
    jar.set("authjs.session-token", "new");
    const signIn = { signedInAt: Date.now(), signedOutSeen: before ?? undefined };
    expect(endedBySignOut(signIn, before)).toBe(false);

    written!();
    const set = (await answer).headers.getSetCookie();
    // The session cookie is deleted by name, so the new one goes.
    expect(set.filter((c) => c.startsWith("authjs.session-token="))).toEqual([expect.stringMatching(/^authjs\.session-token=; .*Max-Age=0/)]);
    // A later signed-out time is set, one the new session did not sign in with: it is refused here even if its cookie stayed.
    const time = signedOutAtFrom(set.map((c) => c.split(";")[0]).join("; "), Date.now() + 1000);
    expect(time).not.toBeNull();
    expect(endedBySignOut(signIn, time)).toBe(true);
    // Only the old session is on the hub's list.
    expect(ended.map(({ key }) => key)).toEqual(["session:old"]);
    // The next sign-in records that time and is not refused by it.
    expect(endedBySignOut({ signedInAt: Date.now(), signedOutSeen: time }, time)).toBe(false);
  });
});
