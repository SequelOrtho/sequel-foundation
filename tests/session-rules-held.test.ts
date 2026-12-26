import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { entraSignOutUrl, holdSignOut, recordSignOut, safeCallbackUrl, signInStartRoute, signOutRoute, signedOutResponse, SIGN_IN_START_PATH } from "../session/policy";
import { isOwnHost, pressFrom } from "../session/own-site";
import { DEFAULT_WARN_BEFORE_SECONDS, LAST_ACTIVE_KEY, expiryWarningText, extendsSession, readLastActive } from "../session/expiry";

// Rules of session/ that the other tests run through without holding: each test
// here fails when its rule is taken out of the source (a guard removed, a limit
// moved by one). The parts that need a page are in session-page-rules-held.test.tsx.

const ORIGIN = "https://hub.example";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the page to come back to", () => {
  it("/api and /auth themselves are refused, as everything under them is; a page whose name only starts so is kept", () => {
    for (const refused of ["/api", "/auth", "/api?x=1", "/auth#top", "/api/", "/auth/"]) expect(safeCallbackUrl(refused, "/home"), refused).toBe("/home");
    for (const kept of ["/apiary", "/authors/12", "/api-docs", "/auth-log?x=1"]) expect(safeCallbackUrl(kept, "/home"), kept).toBe(kept);
  });
});

describe("a signed-out request", () => {
  it("a HEAD for a page is sent on as a GET is, with a 307", () => {
    const res = signedOutResponse(new Request(`${ORIGIN}/projects`, { method: "HEAD" }));
    expect([res.status, res.headers.get("location")]).toEqual([307, `${ORIGIN}/auth/signin?callbackUrl=%2Fprojects`]);
  });
});

describe("the sign-out route", () => {
  it("lands where the hub says, and on the signed-out page when it says nothing", async () => {
    const out = (redirectTo?: string) => signOutRoute({ endSession: async () => undefined, redirectTo }).POST(new Request(`${ORIGIN}/auth/sign-out`, { method: "POST" }));
    expect((await out("/goodbye")).headers.get("location")).toBe("/goodbye");
    expect((await out()).headers.get("location")).toBe("/auth/signin?signedOut=1");
  });
});

describe("where a press came from", () => {
  it("a header that is not there names no host: an Origin spelled like an empty value is another site", () => {
    for (const origin of ["https://undefined", "https://null"]) {
      const headers = new Headers({ origin });
      expect(pressFrom(headers, "https://hub.example"), origin).toBe("other");
      expect(isOwnHost(new URL(origin), headers, "https://hub.example"), origin).toBe(false);
    }
  });
});

describe("Microsoft's sign-out address", () => {
  it("is given only for an https issuer that names a tenant", () => {
    expect(entraSignOutUrl("https://login.microsoftonline.com/tenant-id/v2.0")).toBe("https://login.microsoftonline.com/tenant-id/oauth2/v2.0/logout");
    expect(entraSignOutUrl("http://login.microsoftonline.com/tenant-id/v2.0")).toBeNull();
    expect(entraSignOutUrl("https://login.microsoftonline.com/")).toBeNull();
    expect(entraSignOutUrl("https://login.microsoftonline.com")).toBeNull();
  });
});

describe("a sign-in that could not start", () => {
  const signIn = vi.fn(async (): Promise<unknown> => "https://login.idp.test/authorize");
  const onError = vi.fn();
  const { POST } = signInStartRoute({ signIn, provider: "provider-id", onError });
  const press = async () => (await POST(new Request(ORIGIN + SIGN_IN_START_PATH, { method: "POST" }))).headers.get("location");
  beforeEach(() => {
    signIn.mockClear();
    onError.mockClear();
    vi.stubEnv("AUTH_URL", "");
    vi.stubEnv("NEXTAUTH_URL", undefined);
  });

  it.each([
    ["a page of the hub with error= on it, whatever the page", `${ORIGIN}/problem?error=AccessDenied`],
    ["anything else under the library's own base path", `${ORIGIN}/api/auth/csrf`],
    ["the library's sign-in address with no provider, under a base path the hub moved", `${ORIGIN}/login/signin`],
  ])("the library answers with %s: reported, and back on the sign-in page", async (_what, answer) => {
    signIn.mockResolvedValueOnce(answer);
    expect(await press()).toBe("/auth/signin?callbackUrl=%2F&error=Configuration");
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("a page of the hub that is none of those is where the person goes", async () => {
    signIn.mockResolvedValueOnce(`${ORIGIN}/signing-in`);
    expect(await press()).toBe(`${ORIGIN}/signing-in`);
    expect(onError).not.toHaveBeenCalled();
  });

  it.each([
    ["an object", { url: "https://login.idp.test/authorize" }],
    ["a number", 42],
    ["true", true],
  ])("the library answers with %s and no address: a failed start, never a place to go", async (_what, answer) => {
    signIn.mockResolvedValueOnce(answer);
    expect(await press()).toBe("/auth/signin?callbackUrl=%2F&error=Configuration");
    expect(String(onError.mock.calls[0][0])).toBe("Error: signIn gave no address to go to");
  });
});

describe("a session's own id", () => {
  const START = Date.UTC(2026, 11, 26, 15);
  beforeEach(() => void vi.spyOn(Date, "now").mockReturnValue(START));

  it("a session from before the hub kept ids is given none later: not by the hub's callback, and not by an update", async () => {
    const adds = ({ token }: { token: Record<string, unknown>; trigger?: string }) => ({ ...token, sid: "made-up" });
    for (const endedSessions of ["proxy", { store: { end: async () => undefined, find: async () => [] }, addresses: () => [], perRequest: () => ({}) }] as const) {
      const jwt = holdSignOut({ readCookie: () => undefined, endedSessions }, adds);
      const older = { sub: "its-sub", email: "person@example.test", signedInAt: START - 60_000 };
      expect(await jwt({ token: older })).toEqual(older);
      expect(await jwt({ token: older, trigger: "update" })).toEqual(older);
    }
    // A hub that keeps no list has no id of this package's: its own claim of that name is its own.
    const plain = holdSignOut({ readCookie: () => undefined }, adds);
    expect(await plain({ token: { sub: "its-sub", signedInAt: START - 60_000 } })).toMatchObject({ sid: "made-up" });
  });
});

describe("the hub's list of ended sessions, read at a request", () => {
  const START = Date.UTC(2026, 11, 26, 15);
  const PERSON = "person@example.test";
  const find = vi.fn(async (keys: readonly string[]) => (keys.includes("session:ended") ? [{ key: "session:ended", endedAt: new Date(START) }] : []));
  const store = { end: async () => undefined, find };
  const own = ({ token }: { token: Record<string, unknown> }) => token;
  beforeEach(() => {
    find.mockClear();
    vi.spyOn(Date, "now").mockReturnValue(START);
  });

  it.each([["nothing", undefined], ["a word", "request"], ["a number", 7], ["null", null]])(
    "a hub whose perRequest gives %s: there is nothing to remember an answer on, so the list is read every time, and an ended session is refused",
    async (_what, request) => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const jwt = holdSignOut({ readCookie: () => undefined, endedSessions: { store, addresses: (t) => [t.email], perRequest: () => request as unknown as object } }, own);
      const ended = { sid: "ended", email: PERSON, signedInAt: START - 60_000 };
      expect(await jwt({ token: ended })).toBeNull();
      expect(await jwt({ token: ended })).toBeNull();
      expect(await jwt({ token: { ...ended, sid: "another" } })).toMatchObject({ sid: "another" });
      expect(find).toHaveBeenCalledTimes(3);
      expect(logged).not.toHaveBeenCalled();
    },
  );

  it("a session with no id of any kind is asked for by its person's addresses alone; with no address either, nothing is read and it goes on", async () => {
    const jwt = holdSignOut({ readCookie: () => undefined, endedSessions: { store, addresses: (t) => [t.email], perRequest: () => ({}) } }, own);
    const noId = { email: ` ${PERSON} `, signedInAt: START - 60_000 };
    expect(await jwt({ token: noId })).toEqual(noId);
    expect(find.mock.calls).toEqual([[["person:person@example.test"]]]);
    find.mockClear();
    const nothing = { signedInAt: START - 60_000 };
    expect(await jwt({ token: nothing })).toEqual(nothing);
    expect(find).not.toHaveBeenCalled();
  });
});

describe("the hub's list of ended sessions, when it fails", () => {
  const LATER = Date.UTC(2027, 0, 5, 15); // after every other test's clock in this file: the log speaks once a minute
  const PERSON = "person@example.test";
  const own = ({ token }: { token: Record<string, unknown> }) => token;
  const reading = (find: () => Promise<never>) =>
    holdSignOut({ readCookie: () => undefined, endedSessions: { store: { end: async () => undefined, find }, addresses: (t) => [t.email], perRequest: () => ({}) } }, own);
  const session = (at: number) => ({ sid: "its-id", email: PERSON, signedInAt: at - 60_000 });

  it("the log names the kind of error only: a name or code that is more than one word is left out, since it can quote a row", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(Date, "now").mockReturnValue(LATER);
    const jwt = reading(() => Promise.reject({ name: `no row for ${PERSON}`, code: "P2002" }));
    expect(await jwt({ token: session(LATER) })).toMatchObject({ sid: "its-id" });
    expect(logged.mock.calls).toEqual([["[session] ended sessions could not be read (P2002); not checked, people carry on"]]);
    logged.mockClear();
    vi.spyOn(Date, "now").mockReturnValue(LATER + 2 * 60_000);
    const long = reading(() => Promise.reject({ name: "x".repeat(61), code: 5 }));
    expect(await long({ token: session(LATER + 2 * 60_000) })).toMatchObject({ sid: "its-id" });
    expect(logged.mock.calls).toEqual([["[session] ended sessions could not be read (unknown error); not checked, people carry on"]]);
  });

  it("a store that fails with nothing at all is logged like any other, and nothing is thrown: at a read and at a Sign Out", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(Date, "now").mockReturnValue(LATER + 10 * 60_000);
    for (const nothing of [undefined, null]) {
      const jwt = reading(() => Promise.reject(nothing));
      expect(await jwt({ token: session(LATER + 10 * 60_000) })).toMatchObject({ sid: "its-id" });
      await expect(recordSignOut({ end: () => Promise.reject(nothing), find: async () => [] })({ token: session(LATER + 10 * 60_000) })).resolves.toBeUndefined();
    }
    expect(logged.mock.calls.map(([line]) => line)).toContain("[session] ended sessions could not be written (unknown error); reason: signed-out");
    expect(logged.mock.calls.map(([line]) => line)).toContain("[session] ended sessions could not be read (unknown error); not checked, people carry on");
  });

  it("a server whose clock was put back still says so: the last line's time is no reason to stay silent", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const jwt = reading(() => Promise.reject(new Error("down")));
    vi.spyOn(Date, "now").mockReturnValue(LATER + 60 * 60_000);
    await jwt({ token: session(LATER + 60 * 60_000) });
    expect(logged).toHaveBeenCalledTimes(1);
    vi.spyOn(Date, "now").mockReturnValue(LATER + 30 * 60_000); // half an hour back
    await jwt({ token: session(LATER + 30 * 60_000) });
    expect(logged).toHaveBeenCalledTimes(2);
  });
});

describe("the idle countdown's rules", () => {
  it("warns two minutes before the end unless the app says otherwise", () => {
    expect(DEFAULT_WARN_BEFORE_SECONDS).toBe(120);
  });

  it("a reply of 400 is a failed request and no activity; one of 399 is activity", () => {
    const call = (responseStatus: number) => extendsSession({ name: `${ORIGIN}/api/projects`, initiatorType: "fetch", responseStatus }, ORIGIN);
    expect(call(399)).toBe(true);
    expect(call(400)).toBe(false);
    expect(call(401)).toBe(false);
  });

  it("the warning's minutes are rounded to the nearest one", () => {
    expect(expiryWarningText(90_000)).toContain("in about 2 minutes.");
    expect(expiryWarningText(89_999)).toContain("in about 1 minute.");
    expect(expiryWarningText(150_000)).toContain("in about 3 minutes.");
  });

  it("a stored last-active time that is no time reads as none: 0, as when nothing is stored", () => {
    const holding = (value: string | null) => readLastActive({ getItem: (key) => (key === LAST_ACTIVE_KEY ? value : "1700000000000") });
    for (const value of [null, "", "soon", "NaN", "Infinity", "-Infinity", "-1700000000000", "0"]) expect(holding(value), String(value)).toBe(0);
    expect(holding("1700000000000")).toBe(1700000000000);
  });
});
