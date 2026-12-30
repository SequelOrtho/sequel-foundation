import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_ID_CLAIM,
  SIGNED_OUT_AT_COOKIE,
  SIGN_OUT_ALREADY_POSTED,
  SIGN_OUT_AS_PAGE_WENT_PARAM,
  holdSignOut,
  recordSignOut,
  signOutRoute,
  type EndedSession,
  type EndedSessionStore,
  type LeftoverSignOutOptions,
} from "../session/policy";
import { NEWEST_SIGN_IN_COOKIE } from "../session/newest-sign-in";

// The leftover of a held Sign Out (session/leftover-sign-out, v0.62.1). An
// ordinary held Sign Out posts twice; a late answer can put the ended session's
// cookie back between the two. The wrong version acted on the second: it deleted
// the session cookie by name and moved the signed-out time, and somebody who had
// signed in meanwhile was signed out, though nobody had pressed Sign Out.
//
// This package has no sign-in library, so its seal and reader are stood in for.
// ADOPTING.md "At the v0.62.1 pin" has the check that runs a hub's real ones.

const NAME = "authjs.session-token";
const SECRET = ["new-secret", "older-secret"];
type Claims = Record<string, unknown>;
const seal = (claims: Claims, key = SECRET[0]) => `${key}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}`;

type Params = { req: { headers: Headers }; secret: string | string[]; secureCookie: boolean };
/** The library's reader in miniature: the named cookie or its chunks in order, opened with any of the secrets. Falls back to a Bearer header, as the real one does. */
const getToken = vi.fn(async ({ req, secret, secureCookie }: Params): Promise<unknown> => {
  const name = `${secureCookie ? "__Secure-" : ""}${NAME}`;
  const parts = (req.headers.get("cookie") ?? "").split(";").map((part) => part.trim().split(/=(.*)/s)).filter(([key]) => key === name || key.startsWith(`${name}.`));
  const value = parts.sort(([a], [b]) => a.localeCompare(b)).map(([, piece]) => piece).join("") || req.headers.get("authorization")?.replace("Bearer ", "");
  if (!value) return null;
  const [key, body] = [value.slice(0, value.indexOf(".")), value.slice(value.indexOf(".") + 1)];
  if (![secret].flat().includes(key)) throw new Error("could not be opened");
  return JSON.parse(Buffer.from(body, "base64url").toString()) as unknown;
});
afterEach(() => void getToken.mockClear());

const NOW = Date.now();
const T = NOW - 2_000;
const ended: Claims = { email: "first@example.test", sid: "old", signedInAt: T - 60_000 };
const time = `${SIGNED_OUT_AT_COOKIE}=${T}`;
const cookie = (claims: Claims = ended, name = NAME, key?: string) => `${name}=${seal(claims, key)}`;

const request = (cookies: string, sent: string | null, headers: Record<string, string> = {}) =>
  new Request(`https://hub.example/auth/sign-out${sent === null ? "" : `?${SIGN_OUT_AS_PAGE_WENT_PARAM}=${sent}`}`, { method: "POST", headers: { cookie: cookies, ...headers } });

async function send(cookies: string, { sent = SIGN_OUT_ALREADY_POSTED as string | null, leftover = {}, route = {}, headers = {} }: {
  sent?: string | null; leftover?: Partial<LeftoverSignOutOptions> | null; route?: Partial<Parameters<typeof signOutRoute>[0]>; headers?: Record<string, string>;
} = {}) {
  const endSession = vi.fn().mockResolvedValue(undefined);
  const recordEnded = vi.fn().mockResolvedValue(undefined);
  const { POST } = signOutRoute({ endSession, ...(leftover && { leftover: { getToken: getToken as never, secret: SECRET, recordEnded, ...leftover } }), ...route });
  const res = await POST(request(cookies, sent, headers));
  const acted = endSession.mock.calls.length === 1;
  if (!acted) {
    // Nothing at all: no cookie cleared or set, and no address for the browser to follow.
    expect(endSession).not.toHaveBeenCalled();
    expect([res.status, res.headers.getSetCookie(), res.headers.get("location"), res.headers.get("cache-control")]).toEqual([204, [], null, "no-store"]);
  } else {
    expect(res.status).toBe(303);
    expect(res.headers.getSetCookie().some((line) => line.startsWith(`${SIGNED_OUT_AT_COOKIE}=`))).toBe(true);
    expect(recordEnded).not.toHaveBeenCalled(); // the hub's own signOut event does it, inside endSession
  }
  return { acted, recordEnded };
}

/** The value cut in pieces, as the library cuts a long one. */
const chunks = (name: string) => {
  const value = seal(ended);
  return [`${name}.0=${value.slice(0, 40)}`, `${name}.1=${value.slice(40)}`];
};

describe("the leftover carries a session this very signed-out time has ended: it changes nothing", () => {
  it.each<[string, string]>([
    ["as the late answer left it", `${cookie()}; ${time}`],
    ["on https", `${cookie(ended, `__Secure-${NAME}`)}; ${time}`],
    ["in two chunks", [...chunks(NAME), time].join("; ")],
    ["in two chunks, on https, among other cookies", [...chunks(`__Secure-${NAME}`), "theme=dark", time].join("; ")],
    ["sealed with the hub's older secret", `${cookie(ended, NAME, SECRET[1])}; ${time}`],
    ["one that recorded an earlier signed-out time", `${cookie({ ...ended, signedOutSeen: T - 90_000 })}; ${time}`],
    ["signed in at that very moment", `${cookie({ ...ended, signedInAt: T })}; ${time}`],
  ])("%s", async (_name, cookies) => {
    const { acted, recordEnded } = await send(cookies);
    expect(acted).toBe(false);
    expect(recordEnded).toHaveBeenCalledExactlyOnceWith({ token: expect.objectContaining({ sid: "old" }) });
  });
});

describe("everything else still signs out", () => {
  const live: Claims = { ...ended, sid: "live", signedInAt: T + 500, signedOutSeen: T };

  it.each<[string, string, Parameters<typeof send>[1]?]>([
    // A session that may still be live.
    ["a session signed in after that time, which recorded it", `${cookie(live)}; ${time}`],
    ["one that recorded it on a server whose clock is behind", `${cookie({ ...live, signedInAt: T - 500 })}; ${time}`],
    ["one signed in a millisecond after it, with nothing recorded", `${cookie({ ...ended, signedInAt: T + 1 })}; ${time}`],
    ["a live session, with an OLDER signed-out time from an earlier Sign Out", `${cookie({ ...ended, signedInAt: NOW - 60_000, signedOutSeen: NOW - 90_000 })}; ${SIGNED_OUT_AT_COOKIE}=${NOW - 90_000}`],
    ["the same, from a tab closed while the press was held", `${cookie({ ...ended, signedInAt: NOW - 60_000, signedOutSeen: NOW - 90_000 })}; ${SIGNED_OUT_AT_COOKIE}=${NOW - 90_000}`, { sent: "1" }],
    // The only sign-out there is, whatever it carries.
    ["an ended session, from a tab closed while the press was held", `${cookie()}; ${time}`, { sent: "1" }],
    ["an ended session, with a value no release sends", `${cookie()}; ${time}`, { sent: "" }],
    ["a press", `${cookie()}; ${time}`, { sent: null }],
    // The signed-out time.
    ["no signed-out time", cookie()],
    ["one that can't be read", `${cookie()}; ${SIGNED_OUT_AT_COOKIE}=soon`],
    ["one more than five minutes ahead", `${cookie()}; ${SIGNED_OUT_AT_COOKIE}=${NOW + 6 * 60_000}`],
    ["two of them, which another reader may take the other of", `${cookie()}; ${SIGNED_OUT_AT_COOKIE}=${T - 90_000}; ${time}`],
    // The session cookie.
    ["one that can't be opened", `${NAME}=not-a-session; ${time}`],
    ["one sealed with another secret", `${cookie(ended, NAME, "elsewhere")}; ${time}`],
    ["one with no sign-in time (from before it was recorded, or a hub that never wrapped its callback)", `${cookie({ email: "first@example.test" })}; ${time}`],
    ["one whose sign-in time is no number", `${cookie({ ...ended, signedInAt: String(T - 60_000) })}; ${time}`],
    ["chunks with an old one left over", [...chunks(NAME), `${NAME}.2=left`, time].join("; ")],
    ["both names at once", `${cookie()}; ${cookie(live, `__Secure-${NAME}`)}; ${time}`],
    ["one name twice", `${cookie()}; ${cookie(live)}; ${time}`],
    ["a name the library's reader does not open", `${cookie(ended, "next-auth.session-token")}; ${time}`],
    ["a cookie of the hub's own beside an ended one", `${cookie()}; hub.sid=live; ${time}`, { route: { sessionCookie: /^hub\.sid$/ } }],
    ["a kept copy of a newer sign-in: that is who the browser is", `${cookie()}; ${NEWEST_SIGN_IN_COOKIE}=sealed; ${time}`],
    // What the hub passed.
    ["a hub that passes nothing", `${cookie()}; ${time}`, { leftover: null }],
    ["no secret", `${cookie()}; ${time}`, { leftover: { secret: undefined } }],
    ["an empty list of secrets", `${cookie()}; ${time}`, { leftover: { secret: [] } }],
    ["a reader that throws", `${cookie()}; ${time}`, { leftover: { getToken: () => { throw new Error("x"); } } }],
    ["a reader that answers nothing", `${cookie()}; ${time}`, { leftover: { getToken: async () => null } }],
    ["a reader that answers with text", `${cookie()}; ${time}`, { leftover: { getToken: async () => "a session" } }],
  ])("%s", async (_name, cookies, options) => {
    expect((await send(cookies, options)).acted).toBe(true);
  });

  // Each of these by itself, with a reader that would call any request's session ended.
  it.each<[string, string, RegExp?]>([
    ["both names at once", `${cookie()}; ${cookie(live, `__Secure-${NAME}`)}; ${time}`],
    ["both names at once, in a hub that named one of them", `${cookie()}; ${cookie(live, `__Secure-${NAME}`)}; ${time}`, /^authjs\.session-token$/],
    ["one name twice", `${cookie()}; ${cookie(live)}; ${time}`],
    ["one chunk twice", [...chunks(NAME), chunks(NAME)[1], time].join("; ")],
    ["a name the library's reader does not open", `${cookie(ended, "next-auth.session-token")}; ${time}`],
    ["a cookie of the hub's own", `hub.sid=live; ${time}`, /^hub\.sid$/],
    ["a kept copy of a newer sign-in", `${cookie()}; ${NEWEST_SIGN_IN_COOKIE}=sealed; ${time}`],
    ["two signed-out times", `${cookie()}; ${SIGNED_OUT_AT_COOKIE}=${T - 90_000}; ${time}`],
  ])("which session it is can't be known: %s", async (_name, cookies, sessionCookie) => {
    expect((await send(cookies, { leftover: { getToken: async () => ended }, route: { sessionCookie } })).acted).toBe(true);
  });

  it("never by a session from an Authorization header: the reader is handed the cookies alone", async () => {
    await send(`${cookie()}; ${time}`, { headers: { authorization: `Bearer ${seal(live)}` } });
    expect([...(getToken.mock.calls[0][0] as Params).req.headers.keys()]).toEqual(["cookie"]);
  });
});

describe("the hub's list of ended sessions is written as before", () => {
  const list = () => {
    const rows: EndedSession[] = [];
    const store: EndedSessionStore = { end: async (more) => void rows.push(...more), find: async () => [] };
    return { rows, store };
  };

  it("the leftover's session goes on it, also when the press had ended another person's", async () => {
    const { rows, store } = list();
    expect((await send(`${cookie()}; ${time}`, { leftover: { recordEnded: recordSignOut(store) } })).acted).toBe(false);
    expect(rows).toEqual([{ key: "session:old", endedAt: expect.any(Date), reason: "signed-out" }]);
  });

  it("a write that fails or throws changes no cookie, and is told to the hub", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store: EndedSessionStore = { end: () => Promise.reject(new Error("down")), find: async () => [] };
    expect((await send(`${cookie()}; ${time}`, { leftover: { recordEnded: recordSignOut(store) } })).acted).toBe(false);
    const onError = vi.fn();
    const failed = new Error("x");
    expect((await send(`${cookie()}; ${time}`, { leftover: { recordEnded: () => Promise.reject(failed) }, route: { onError } })).acted).toBe(false);
    expect(onError).toHaveBeenCalledExactlyOnceWith(failed);
  });

  it("a hub with no list says so with null", async () => {
    expect((await send(`${cookie()}; ${time}`, { leftover: { recordEnded: null } })).acted).toBe(false);
  });
});

// The orders themselves: a browser's cookies, the real route and the real wrapper of a hub's jwt callback.
describe("in a browser", () => {
  function browser({ taken = true } = {}) {
    const jar = new Map<string, string>();
    const rows = new Set<string>();
    const apply = (res: Response) => {
      for (const line of res.headers.getSetCookie()) {
        const [pair, ...rest] = line.split(";");
        const at = pair.indexOf("=");
        if (rest.some((attribute) => /max-age=0/i.test(attribute))) jar.delete(pair.slice(0, at));
        else jar.set(pair.slice(0, at), pair.slice(at + 1));
      }
      return res;
    };
    const store: EndedSessionStore = { end: async (more) => more.forEach(({ key }) => rows.add(key)), find: async (keys) => keys.filter((key) => rows.has(key)).map((key) => ({ key, endedAt: new Date() })) };
    const jwt = holdSignOut(
      { readCookie: (name) => jar.get(name), endedSessions: { store, addresses: (token) => [token.email], perRequest: () => ({}) } },
      ({ token }: { token: Claims; account?: object }) => token,
    );
    const { POST } = signOutRoute({
      // As the library does it: the session in the request's own cookie is recorded, and its cookie deleted by name.
      endSession: async (req) => {
        const token = await getToken({ req, secret: SECRET, secureCookie: false }).catch(() => null);
        if (token) await recordSignOut(store)({ token });
        throw new Error("ends by hand");
      },
      onError: () => {},
      ...(taken && { leftover: { getToken: getToken as never, secret: SECRET, recordEnded: recordSignOut(store) } }),
    });
    const cookies = () => Array.from(jar, (pair) => pair.join("=")).join("; ");
    return {
      jar,
      rows,
      apply,
      signIn: async (email: string) => {
        await new Promise((next) => setTimeout(next, 2)); // a time of its own
        const value = seal((await jwt({ token: { email }, account: {} }))!);
        jar.set(NAME, value);
        return value;
      },
      signedIn: async () => {
        const value = jar.get(NAME);
        return value !== undefined && (await jwt({ token: (await getToken({ req: { headers: new Headers({ cookie: `${NAME}=${value}` }) }, secret: SECRET, secureCookie: false })) as Claims })) !== null;
      },
      /** The request as it leaves, with the cookies of that moment; answered when it is called. */
      signOut: (sent: string | null) => {
        const leaving = request(cookies(), sent);
        return async () => {
          await new Promise((next) => setTimeout(next, 2));
          return apply(await POST(leaving));
        };
      },
    };
  }

  /** The press; the late answer; the leftover leaves; a new sign-in; the leftover's answer lands. */
  async function forcedOrder(b: ReturnType<typeof browser>) {
    const old = await b.signIn("first@example.test");
    await b.signOut(null)();
    expect(b.jar.has(NAME)).toBe(false);
    b.jar.set(NAME, old);
    const leftover = b.signOut(SIGN_OUT_ALREADY_POSTED);
    const fresh = await b.signIn("second@example.test");
    const before = new Map(b.jar);
    const answer = await leftover();
    return { fresh, before, answer };
  }

  it("the forced order: the new sign-in keeps its cookie and the signed-out time it recorded, and goes on", async () => {
    const b = browser();
    const { fresh, before, answer } = await forcedOrder(b);
    expect(answer.headers.getSetCookie()).toEqual([]);
    expect(b.jar).toEqual(before);
    expect(b.jar.get(NAME)).toBe(fresh);
    expect(await b.signedIn()).toBe(true);
  });

  it("the same with a hub that did not take the step: the fault, as before this release", async () => {
    const b = browser({ taken: false });
    const { before } = await forcedOrder(b);
    expect(b.jar.has(NAME)).toBe(false); // the new session's cookie, deleted by name
    expect(b.jar.get(SIGNED_OUT_AT_COOKIE)).not.toBe(before.get(SIGNED_OUT_AT_COOKIE));
  });

  it("the restored session is still refused here, and is on the list for anywhere else", async () => {
    const b = browser();
    const old = await b.signIn("first@example.test");
    await b.signOut(null)();
    b.jar.set(NAME, old);
    await b.signOut(SIGN_OUT_ALREADY_POSTED)();
    expect(await b.signedIn()).toBe(false);
    const sid = (JSON.parse(Buffer.from(old.split(".")[1], "base64url").toString()) as Claims)[SESSION_ID_CLAIM];
    expect(b.rows).toEqual(new Set([`session:${sid}`]));
  });

  // Before v0.62.1 the page said `page-went=1` whether or not it had posted its form. Such a page may stay open
  // across the deploy, and its request still means a Sign Out here, though this hub passes `leftover`.
  describe("a page from the older release, open across the deploy, sends page-went=1", () => {
    it("the only sign-out it sends: its live session is signed out, and stays out", async () => {
      const b = browser();
      const live = await b.signIn("first@example.test");
      const answer = await b.signOut("1")();
      expect(answer.status).toBe(303);
      expect(b.jar.has(NAME)).toBe(false);
      expect(b.jar.has(SIGNED_OUT_AT_COOKIE)).toBe(true);
      b.jar.set(NAME, live); // put back by a late answer
      expect(await b.signedIn()).toBe(false);
    });

    it("after its form, with an ended session put back: it signs out as before, never taken for a leftover", async () => {
      const b = browser();
      const old = await b.signIn("first@example.test");
      await b.signOut(null)();
      const pressed = b.jar.get(SIGNED_OUT_AT_COOKIE);
      b.jar.set(NAME, old);
      const answer = await b.signOut("1")();
      expect(answer.status).toBe(303);
      expect(b.jar.has(NAME)).toBe(false);
      expect(b.jar.get(SIGNED_OUT_AT_COOKIE)).not.toBe(pressed);
    });

    it("after its form, with no session cookie: nothing changes, as before", async () => {
      const b = browser();
      await b.signIn("first@example.test");
      await b.signOut(null)();
      const before = new Map(b.jar);
      expect((await b.signOut("1")()).headers.getSetCookie()).toEqual([]);
      expect(b.jar).toEqual(before);
    });
  });

  it("a tab closed while the press was held signs its live session out, also with an older signed-out time in the browser", async () => {
    const b = browser();
    await b.signIn("first@example.test");
    await b.signOut(null)();
    const live = await b.signIn("first@example.test");
    await b.signOut("1")();
    b.jar.set(NAME, live); // put back by a late answer
    expect(await b.signedIn()).toBe(false);
  });

  it("a live session hidden by an older person's late answer does not outlast a tab closed during the wait", async () => {
    const b = browser();
    const first = await b.signIn("first@example.test");
    await b.signOut(null)();
    const live = await b.signIn("second@example.test");
    b.jar.set(NAME, first); // the first person's late answer, over the second's cookie
    await b.signOut("1")(); // the second person's press, whose tab closes before the form is posted
    b.jar.set(NAME, live); // the save it waited for is answered
    expect(await b.signedIn()).toBe(false);
  });
});
