import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endedByRows, personKey, sessionKey } from "../session/ended-sessions";
import {
  END_PERSON_WRITE_LIMIT_MS,
  ENDED_SESSIONS_READ_LIMIT_MS,
  ERASE_ENDED_SESSIONS_AFTER_SECONDS,
  EndedSessionsReadTimeout,
  LONGEST_SESSION_SECONDS,
  SESSION_ENDED_PARAM,
  SIGNED_OUT_AT_COOKIE,
  SIGN_OUT_WRITE_LIMIT_MS,
  endPersonSessions,
  eraseEndedSessionsBefore,
  holdSignOut,
  recordSignOut,
  safeCallbackUrl,
  signInHref,
  signOutRoute,
  signedOutResponse,
  type EndedSession,
  type EndedSessionStore,
  type EndedSessionsCheck,
} from "../session/policy";

// Ending a session on the server (v0.56.0). The wrong versions: a check that
// forgets the person's row or reads a pattern, a time compared the wrong way
// round, an answer kept between requests, a failed read that signs people out or
// fills the log, a slow read taken for a failed one, an old session refused by
// the release, and any change at all in a hub that wires none of it.
// Since v0.60.0 the list is given ten seconds: the wrong versions are a
// read with no limit (a page waits for as long as the table does not answer), a
// shorter limit, a limit that remembers the list was silent, a late answer or
// failure heard twice, and a hub that is never told the list was not read.

const T = Date.UTC(2026, 11, 25, 15, 0, 0);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

type Claims = Record<string, unknown>;
type Args = { token: Claims; account?: object | null; trigger?: "signIn" | "signUp" | "update" };

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // The one-line-a-minute log is the module's own state: each test starts well after the last.
  start += DAY;
  vi.setSystemTime(start);
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
});
let start = T;
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const lines = () => errors.mock.calls.map((call: unknown[]) => call.join(" "));

function memory() {
  const rows = new Map<string, EndedSession>();
  return {
    rows,
    end: vi.fn(async (added: readonly EndedSession[]) => {
      for (const row of added) if (!((rows.get(row.key)?.endedAt ?? 0) > row.endedAt)) rows.set(row.key, row);
    }),
    find: vi.fn(async (keys: readonly string[]) => keys.flatMap((key) => rows.get(key) ?? [])),
  } satisfies EndedSessionStore & { rows: unknown };
}

/** A hub's wrapped callback; `next()` starts another request. */
function hub(store: EndedSessionStore, more: Partial<EndedSessionsCheck> = {}, own: (a: Args) => Claims | null = ({ token }) => token) {
  let request = {};
  const jwt = holdSignOut(
    { readCookie: () => undefined, endedSessions: { store, addresses: (t) => [t.email, t.altEmails], perRequest: () => request, ...more } },
    own,
  );
  return {
    jwt,
    next: () => void (request = {}),
    signIn: async (token: Claims = { email: "pat@example.test", sub: "made-at-random" }) => (await jwt({ token, account: {}, trigger: "signIn" }))!,
    /** Whether a new request with this session is let in. */
    accepts: async (token: Claims) => {
      request = {};
      return (await jwt({ token })) !== null;
    },
  };
}

describe("the keys and the rows", () => {
  it("a person's key ignores capitals and outer spaces, and nothing else", () => {
    expect(personKey("  J.Doe@Example.TEST ")).toBe("person:j.doe@example.test");
    expect(personKey("j_doe@example.test")).not.toBe(personKey("j.doe@example.test"));
    for (const none of ["", "  ", null, undefined, 7, {}]) expect(personKey(none)).toBeNull();
  });
  it("a session goes by its own id, or by the library's where it has none", () => {
    expect(sessionKey({ sid: "a", sub: "b" })).toBe("session:a");
    for (const sid of [undefined, "", " ", 5, null]) expect(sessionKey({ sid, sub: "b", jti: "c" })).toBe("session:b");
    expect(sessionKey({ jti: "c" })).toBeNull();
  });
  it("its own row ends a session; a person's row does up to and including its time; any other row never", () => {
    const session = { key: "session:a", people: ["person:pat", "person:other"], signedInAt: T };
    const row = (key: string, at: number) => [{ key, endedAt: new Date(at) }];
    for (const d of [-DAY, -1, 0, 1, DAY]) {
      expect(endedByRows(session, row("session:a", T + d))).toBe(true);
      for (const person of session.people) expect(endedByRows(session, row(person, T + d))).toBe(d >= 0);
      for (const key of ["session:b", "SESSION:A", "person:Pat", "person:pat ", "person:p_t", "person:%"]) expect(endedByRows(session, row(key, T + d))).toBe(false);
    }
    expect(endedByRows(session, [])).toBe(false);
    expect(endedByRows(session, [...row("person:pat", T - 1), ...row("person:other", T)])).toBe(true);
  });
  it("a row with no readable time never hides one that ends the session, in either order; alone it is a failed read", () => {
    const session = { key: "session:a", people: ["person:pat", "person:other"], signedInAt: T };
    for (const time of [null, undefined, new Date(NaN), "", "no time", NaN, Infinity, 0, T / 1000, T]) {
      const bad = { key: "person:pat", endedAt: time as never };
      for (const good of [{ key: "session:a", endedAt: new Date(T - DAY) }, { key: "session:a", endedAt: null as never }, { key: "person:other", endedAt: new Date(T) }]) {
        expect(endedByRows(session, [bad, good])).toBe(true);
        expect(endedByRows(session, [good, bad])).toBe(true);
      }
      const earlier = { key: "person:other", endedAt: new Date(T - 1) };
      for (const rows of [[bad], [bad, earlier], [earlier, bad]]) expect(() => endedByRows(session, rows)).toThrow(/no readable time/);
      expect(endedByRows(session, [{ ...bad, key: "person:someone else" }])).toBe(false);
    }
    expect(endedByRows(session, [{ key: "person:pat", endedAt: new Date(T).toISOString() as never }])).toBe(true); // a store that keeps text
  });
});

describe("the longest life and the erase age", () => {
  it("are 7 and 31 days, and a row outlives every session it can end", () => {
    expect([LONGEST_SESSION_SECONDS, ERASE_ENDED_SESSIONS_AFTER_SECONDS]).toEqual([7 * 86_400, 31 * 86_400]);
    expect(ERASE_ENDED_SESSIONS_AFTER_SECONDS).toBeGreaterThan(LONGEST_SESSION_SECONDS);
    expect(eraseEndedSessionsBefore(new Date(T)).getTime()).toBe(T - 31 * DAY);
  });
  it.each(["the server's set-up", "the proxy's set-up"])("%s refuses a session seven days after its sign-in, however busy, and no sooner", async (which) => {
    const busy = hub(memory());
    const jwt = which.includes("proxy") ? holdSignOut({ readCookie: () => undefined, endedSessions: "proxy" }, ({ token }: Args) => token) : busy.jwt;
    let token: Claims | null = await busy.signIn();
    for (let hour = 1; hour < 7 * 24; hour++) {
      vi.setSystemTime(start + hour * 60 * MINUTE);
      token = await jwt({ token: token!, ...(hour % 5 === 0 && { trigger: "update" as const }) });
      expect(token).not.toBeNull();
    }
    vi.setSystemTime(start + 7 * DAY - 1);
    expect(await jwt({ token: token! })).not.toBeNull();
    vi.setSystemTime(start + 7 * DAY);
    expect(await jwt({ token: token! })).toBeNull();
    expect(await busy.accepts(await busy.signIn())).toBe(true); // a new sign-in starts a new seven days
  });
});

describe("Sign Out ends this sign-in only", () => {
  it("every copy of it, renewed ones too; the person's other sign-in goes on", async () => {
    const store = memory();
    const { signIn, accepts, jwt, next } = hub(store);
    const here = await signIn();
    const elsewhere = await signIn();
    expect(here.sid).toMatch(/^[0-9a-f-]{36}$/);
    expect(here.sid).not.toBe(elsewhere.sid);
    let renewed = here;
    for (let i = 0; i < 10; i++) {
      next();
      renewed = (await jwt({ token: { ...renewed, jti: `new-${i}` } }))!;
      expect(renewed.sid).toBe(here.sid);
    }
    await recordSignOut(store)({ token: here });
    expect([...store.rows.values()]).toEqual([{ key: `session:${here.sid}`, endedAt: new Date(start), reason: "signed-out" }]);
    expect(await accepts(here)).toBe(false);
    expect(await accepts(renewed)).toBe(false);
    expect(await accepts(elsewhere)).toBe(true);
    expect(await accepts(await signIn())).toBe(true);
  });
  it("the id is kept when the hub's callback builds a new token or tries to change it", async () => {
    for (const own of [({ token }: Args) => ({ email: token.email }), ({ token }: Args) => ({ ...token, sid: "mine" })]) {
      const { signIn, jwt } = hub(memory(), {}, own);
      const token = await signIn();
      expect(token.sid).toMatch(/^[0-9a-f-]{36}$/);
      expect((await jwt({ token }))!.sid).toBe(token.sid);
    }
  });
  it("a write that fails is tried twice, logged once by its kind, and never thrown", async () => {
    const store = memory();
    store.end.mockRejectedValueOnce(new Error("once"));
    await recordSignOut(store)({ token: { sid: "a" } });
    expect(store.rows.size).toBe(1);
    expect(lines()).toEqual([]);

    store.end.mockRejectedValue(Object.assign(new Error("row session:secret-id of pat@example.test"), { name: "DbError", code: "P2021" }));
    store.end.mockClear();
    await recordSignOut(store)({ token: { sid: "secret-id" } });
    expect(store.end).toHaveBeenCalledTimes(2);
    expect(lines()).toEqual(["[session] ended sessions could not be written (DbError P2021); reason: signed-out"]);
  });
  it("a write that never settles, or fails and then never settles, holds Sign Out for a few seconds and no longer", async () => {
    expect(SIGN_OUT_WRITE_LIMIT_MS).toBe(4000);
    for (const [firstFails, tries] of [[false, 1], [true, 2]] as const) {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      errors.mockClear();
      const store = memory();
      let fail: (error: Error) => void = () => {};
      store.end.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
      if (firstFails) store.end.mockRejectedValueOnce(new Error("first"));
      let answer: Response | null = null;
      const { POST } = signOutRoute({ endSession: () => recordSignOut(store)({ token: { sid: "a" } }) });
      const asked = POST(new Request("https://hub.example/auth/sign-out", { method: "POST" })).then((res) => (answer = res));
      await vi.advanceTimersByTimeAsync(SIGN_OUT_WRITE_LIMIT_MS - 1);
      expect(answer).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      await asked;
      expect(answer!.status).toBe(303);
      expect(answer!.headers.getSetCookie().some((c) => c.startsWith(SIGNED_OUT_AT_COOKIE))).toBe(true);
      fail(new Error("late")); // nobody is listening any more, and nothing is reported twice
      await vi.advanceTimersByTimeAsync(60_000);
      expect(store.end).toHaveBeenCalledTimes(tries);
      expect(lines()).toEqual(["[session] ended sessions could not be written (RanOutOfTime); reason: signed-out"]);
      expect(vi.getTimerCount()).toBe(0);
    }
  });
  it("a write in time leaves no timer behind, an administrator's end included", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const store = memory();
    await recordSignOut(store)({ token: { sid: "a" } });
    expect(vi.getTimerCount()).toBe(0);
    expect(await endPersonSessions(store, ["pat@example.test"], "roles-changed")).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("a session with no id at all, or no session, writes nothing and says so", async () => {
    const store = memory();
    for (const message of [{ token: null }, { token: {} }, { session: {} }]) await recordSignOut(store)(message);
    expect(store.end).not.toHaveBeenCalled();
    expect(lines()).toHaveLength(3);
  });
});

describe("ending all of a person's sessions", () => {
  it("refuses every earlier one, under any address the session carries, and admits a later sign-in", async () => {
    const store = memory();
    const { signIn, accepts } = hub(store);
    const who = { email: "Pat@Example.test", altEmails: ["pat.upn@example.test"], sub: "s" };
    for (const address of ["pat@example.test", " PAT.UPN@example.test "]) {
      const sessions = [await signIn(who), await signIn(who)];
      const near = await signIn({ email: "p.t@example.test" });
      vi.setSystemTime((start += 1000));
      expect(await endPersonSessions(store, [address, null, "", address], "access-removed")).toBe(true);
      expect(store.end.mock.lastCall![0]).toHaveLength(1);
      for (const session of sessions) expect(await accepts(session)).toBe(false);
      expect(await accepts(near)).toBe(true);
      const sameInstant = await signIn(who);
      expect(await accepts(sameInstant)).toBe(false);
      vi.setSystemTime((start += 1));
      expect(await accepts(await signIn(who))).toBe(true);
    }
  });
  it("answers false, and logs, when it could not be written; false for no address", async () => {
    const store = memory();
    store.end.mockRejectedValue(new Error("pat@example.test"));
    expect(await endPersonSessions(store, ["pat@example.test"], "ended-by-admin")).toBe(false);
    expect(store.end).toHaveBeenCalledTimes(2);
    expect(lines()).toEqual(["[session] ended sessions could not be written (Error); reason: ended-by-admin"]);
    expect(await endPersonSessions(memory(), ["", null, undefined], "ended-by-admin")).toBe(false);
  });
  it("answers false within five seconds, both tries together, when the write never settles; a slow one in time is true", async () => {
    expect(END_PERSON_WRITE_LIMIT_MS).toBe(5000);
    for (const [firstFails, tries] of [[false, 1], [true, 2]] as const) {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      errors.mockClear();
      const store = memory();
      let settle = () => {};
      store.end.mockImplementation(() => new Promise<void>((resolve) => (settle = resolve)));
      // The first try uses up most of the time before it fails: the second gets what is left, not five more seconds.
      if (firstFails) store.end.mockImplementationOnce(() => new Promise((_, reject) => setTimeout(() => reject(new Error("first")), 4000)));
      let answer: boolean | null = null;
      const ending = endPersonSessions(store, ["pat@example.test"], "ended-by-admin").then((said) => (answer = said));
      await vi.advanceTimersByTimeAsync(END_PERSON_WRITE_LIMIT_MS - 1);
      expect(answer).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(answer).toBe(false);
      await ending;
      settle();
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(store.end).toHaveBeenCalledTimes(tries);
      expect(lines()).toEqual(["[session] ended sessions could not be written (RanOutOfTime); reason: ended-by-admin"]);
      expect(vi.getTimerCount()).toBe(0);
    }
    const store = memory();
    store.end.mockImplementation(() => new Promise<void>((resolve) => setTimeout(resolve, END_PERSON_WRITE_LIMIT_MS - 1)));
    const slow = endPersonSessions(store, ["pat@example.test"], "access-removed");
    await vi.advanceTimersByTimeAsync(END_PERSON_WRITE_LIMIT_MS - 1);
    expect(await slow).toBe(true);
  });
  it("a write that lands after the limit still ends the sessions, as of the press and no later", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const store = memory();
    const { signIn, accepts } = hub(store);
    const before = await signIn();
    const writeRows = store.end.getMockImplementation()!;
    store.end.mockImplementation((rows) => new Promise<void>((resolve) => setTimeout(() => resolve(writeRows(rows)), MINUTE)));
    vi.advanceTimersByTime(1000);
    const ending = endPersonSessions(store, ["pat@example.test"], "ended-by-admin");
    await vi.advanceTimersByTimeAsync(END_PERSON_WRITE_LIMIT_MS);
    expect(await ending).toBe(false);
    expect(await accepts(before)).toBe(true);
    const after = await signIn();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(await accepts(before)).toBe(false);
    expect(await accepts(after)).toBe(true);
  });
  it("hands the store its rows in key order, whatever order the addresses came in", async () => {
    const store = memory();
    for (const addresses of [["sam@example.test", "Pat@example.test", "alex@example.test"], ["alex@example.test", "pat@example.test", "SAM@example.test"]]) {
      await endPersonSessions(store, addresses, "ended-by-admin");
      expect(store.end.mock.lastCall![0].map(({ key }) => key)).toEqual(["person:alex@example.test", "person:pat@example.test", "person:sam@example.test"]);
    }
  });
});

describe("a session from before the hub's first release with this", () => {
  const before = { email: "pat@example.test", sub: "made-at-random" };
  it("goes on, is given no id, and is ended by its own Sign Out", async () => {
    const store = memory();
    const { jwt, accepts, next } = hub(store);
    const old = { ...before, signedInAt: start - DAY };
    expect(await jwt({ token: old })).toEqual(old);
    await recordSignOut(store)({ token: old });
    next();
    expect(await accepts(old)).toBe(false);
    expect(await accepts({ ...old, sub: "another sign-in" })).toBe(true);
  });
  it("is ended with the person's others", async () => {
    const store = memory();
    const { accepts } = hub(store);
    await endPersonSessions(store, [before.email], "access-removed");
    expect(await accepts({ ...before, signedInAt: start - DAY })).toBe(false);
  });
  it("with no readable sign-in time is refused, in both set-ups, and signing in once puts it right", async () => {
    const { accepts, signIn } = hub(memory());
    const proxy = holdSignOut({ readCookie: () => undefined, endedSessions: "proxy" }, ({ token }: Args) => token);
    for (const signedInAt of [undefined, null, "", String(start), NaN]) {
      expect(await accepts({ ...before, signedInAt })).toBe(false);
      expect(await proxy({ token: { ...before, signedInAt } })).toBeNull();
    }
    expect(await accepts(await signIn(before))).toBe(true);
  });
});

describe("reading the list", () => {
  it("once per request however often it is asked, at the same moment too, and again in the next one", async () => {
    const store = memory();
    const { signIn, jwt, next } = hub(store);
    const token = await signIn();
    expect(store.find).not.toHaveBeenCalled(); // a sign-in asks nothing
    await Promise.all([jwt({ token }), jwt({ token }), jwt({ token })]);
    await jwt({ token });
    expect(store.find.mock.calls).toEqual([[[`session:${token.sid}`, "person:pat@example.test"]]]);
    await jwt({ token: await signIn() }); // someone else in the same request is asked about
    expect(store.find).toHaveBeenCalledTimes(2);
    next();
    await jwt({ token });
    expect(store.find).toHaveBeenCalledTimes(3);
  });
  it("reads every time where there is no request to remember it on", async () => {
    for (const perRequest of [() => { throw new Error("outside a request"); }, () => null as never, async () => Promise.reject(new Error("x"))]) {
      const store = memory();
      const { signIn, jwt } = hub(store, { perRequest });
      const token = await signIn();
      await jwt({ token });
      await jwt({ token });
      expect(store.find).toHaveBeenCalledTimes(2);
    }
    expect(lines()).toEqual([]);
  });
  it("is waited for when it is slow, and then acted on", async () => {
    const store = memory();
    const { signIn, jwt, next } = hub(store);
    const token = await signIn();
    await recordSignOut(store)({ token });
    let answer = () => {};
    store.find.mockImplementationOnce((keys) => new Promise((resolve) => (answer = () => resolve(keys.flatMap((k) => store.rows.get(k) ?? [])))));
    next();
    let settled = false;
    const asked = jwt({ token }).finally(() => (settled = true));
    vi.setSystemTime(start + 5 * MINUTE);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(settled).toBe(false);
    answer();
    expect(await asked).toBeNull();
    expect(lines()).toEqual([]);
  });
  it("is not asked for a session already refused, nor by the proxy's set-up", async () => {
    const store = memory();
    const { signIn } = hub(store);
    const token = await signIn();
    const signedOut = holdSignOut(
      { readCookie: (name) => (name === SIGNED_OUT_AT_COOKIE ? String(start) : undefined), endedSessions: { store, addresses: () => [], perRequest: () => ({}) } },
      ({ token: t }: Args) => t,
    );
    expect(await signedOut({ token })).toBeNull();
    expect(await holdSignOut({ readCookie: () => undefined, endedSessions: "proxy" }, ({ token: t }: Args) => t)({ token })).toEqual(token);
    expect(store.find).not.toHaveBeenCalled();
  });
});

describe("a list that can't be read", () => {
  it("lets everyone carry on with their session as it is, ended ones too, and one line a minute counts the rest", async () => {
    const store = memory();
    const { signIn, jwt, next } = hub(store);
    const token = await signIn({ email: "pat@example.test", role: "Admin", sub: "s" });
    await recordSignOut(store)({ token });
    store.find.mockRejectedValue(Object.assign(new Error(`where key = person:pat@example.test or session:${token.sid}`), { name: "PrismaClientKnownRequestError", code: "P1001" }));
    for (let i = 0; i < 1000; i++) {
      next();
      expect(await jwt({ token })).toEqual(token);
    }
    expect(lines()).toEqual(["[session] ended sessions could not be read (PrismaClientKnownRequestError P1001); not checked, people carry on"]);
    vi.setSystemTime(start + MINUTE);
    next();
    await jwt({ token });
    expect(lines()[1]).toBe(`${lines()[0]}; 999 more since the last line`);
    expect(lines().join()).not.toMatch(/pat@|session:/);
    store.find.mockRestore();
    vi.spyOn(store, "find").mockResolvedValue([...store.rows.values()]);
    next();
    expect(await jwt({ token })).toBeNull(); // the list is back
  });
  it("whatever the store does wrong counts as that, and is reported once in a request", async () => {
    const token = { email: "pat@example.test", sid: "a", signedInAt: start };
    const stores: Partial<EndedSessionStore>[] = [
      { find: () => { throw new Error("before a promise"); } },
      { find: async () => Promise.reject("not an error, person:pat@example.test") },
      { find: async () => undefined as never },
      { find: async () => [{ key: "person:pat@example.test", endedAt: "no time" as never }] },
    ];
    for (const store of stores) {
      vi.setSystemTime((start += MINUTE));
      errors.mockClear();
      const { jwt } = hub({ ...memory(), ...store });
      for (let i = 0; i < 3; i++) expect(await jwt({ token: { ...token, signedInAt: start } })).not.toBeNull();
      expect(lines()).toHaveLength(1);
      expect(lines()[0]).not.toMatch(/pat@|more since/);
    }
    vi.setSystemTime((start += MINUTE));
    const { jwt } = hub(memory(), { addresses: () => { throw new Error("x"); } });
    expect(await jwt({ token: { ...token, signedInAt: start } })).not.toBeNull();
    expect(lines()).toHaveLength(2);
  });
});

describe("a list that does not answer", () => {
  const SILENT = "[session] ended sessions could not be read (EndedSessionsReadTimeout); not checked, people carry on";
  const fakeTheTimers = () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(start);
  };
  /** Real turns of the event loop (setImmediate is not faked), until the list has been asked `times` times. */
  const asked = async (store: { find: { mock: { calls: unknown[] } } }, times = 1) => {
    for (let turn = 0; turn < 200 && store.find.mock.calls.length < times; turn++) await new Promise((resolve) => setImmediate(resolve));
    expect(store.find.mock.calls.length).toBe(times);
  };
  const never = () => new Promise<never>(() => {});

  it("is given ten seconds, and then the person carries on with the session as it is, an ended one too, and it is logged by name", async () => {
    expect(ENDED_SESSIONS_READ_LIMIT_MS).toBe(10_000);
    const store = memory();
    const { signIn, jwt, next } = hub(store);
    const token = await signIn({ email: "pat@example.test", role: "Admin", sub: "s" });
    await recordSignOut(store)({ token });
    fakeTheTimers();
    store.find.mockImplementation(never);
    next();
    let answer: Claims | null | undefined;
    const waiting = jwt({ token }).then((given) => (answer = given));
    await asked(store);
    await vi.advanceTimersByTimeAsync(ENDED_SESSIONS_READ_LIMIT_MS - 1);
    expect(answer).toBeUndefined();
    expect(lines()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await waiting;
    expect(answer).toEqual(token); // not null: the library would delete the cookie
    expect(lines()).toEqual([SILENT]);
    expect(lines().join()).not.toMatch(/pat@|session:/);
    expect(vi.getTimerCount()).toBe(0);
    expect(new EndedSessionsReadTimeout().name).toBe("EndedSessionsReadTimeout");
    expect(new EndedSessionsReadTimeout().message).not.toMatch(/pat@|session:|person:/);
  });
  it("an answer a moment inside the limit is acted on, and leaves no timer and no line", async () => {
    const store = memory();
    const { signIn, jwt, next } = hub(store);
    const token = await signIn();
    await recordSignOut(store)({ token });
    fakeTheTimers();
    store.find.mockImplementationOnce((keys) => new Promise((resolve) => setTimeout(() => resolve(keys.flatMap((k) => store.rows.get(k) ?? [])), ENDED_SESSIONS_READ_LIMIT_MS - 1)));
    next();
    const waiting = jwt({ token });
    await asked(store);
    await vi.advanceTimersByTimeAsync(ENDED_SESSIONS_READ_LIMIT_MS - 1);
    expect(await waiting).toBeNull();
    expect(lines()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("one request waits once however often it asks, and the next request asks again: nothing remembers the silence", async () => {
    const store = memory();
    const { signIn, jwt, next } = hub(store);
    const token = await signIn();
    await recordSignOut(store)({ token });
    fakeTheTimers();
    store.find.mockImplementationOnce(never);
    next();
    const three = Promise.all([jwt({ token }), jwt({ token }), jwt({ token })]);
    await asked(store);
    await vi.advanceTimersByTimeAsync(ENDED_SESSIONS_READ_LIMIT_MS);
    expect(await three).toEqual([token, token, token]);
    expect(await jwt({ token })).toEqual(token); // the same request, later: no second wait
    expect(store.find).toHaveBeenCalledTimes(1);
    expect(lines()).toEqual([SILENT]);
    next(); // the list answers again, and the very next request is refused
    expect(await jwt({ token })).toBeNull();
    expect(store.find).toHaveBeenCalledTimes(2);
  });
  it("what the read answers or fails with after the limit is dropped: nothing is unhandled, and nothing is logged twice", async () => {
    for (const late of ["fails", "answers"] as const) {
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime((start += 2 * MINUTE));
      errors.mockClear();
      const store = memory();
      const { signIn, jwt, next } = hub(store);
      const token = await signIn();
      await recordSignOut(store)({ token });
      fakeTheTimers();
      let settle = () => {};
      store.find.mockImplementationOnce(
        (keys) => new Promise((resolve, reject) => (settle = () => (late === "fails" ? reject(new Error("late")) : resolve(keys.flatMap((k) => store.rows.get(k) ?? []))))),
      );
      const unhandled = vi.fn();
      process.on("unhandledRejection", unhandled);
      try {
        next();
        const waiting = jwt({ token });
        await asked(store);
        await vi.advanceTimersByTimeAsync(ENDED_SESSIONS_READ_LIMIT_MS);
        expect(await waiting).toEqual(token);
        settle();
        for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
        expect(await jwt({ token })).toEqual(token); // the request's answer stands
        expect(unhandled).not.toHaveBeenCalled();
        expect(lines()).toEqual([SILENT]);
      } finally {
        process.off("unhandledRejection", unhandled);
      }
    }
  });
});

describe("telling the hub that the list was not read", () => {
  const token = () => ({ email: "pat@example.test", sid: "a", signedInAt: start });
  it("each asking let through without the list's answer says so: a failed read, a silent one, and addresses that throw", async () => {
    const onUnread = vi.fn();
    const failing = hub({ ...memory(), find: async () => Promise.reject(new Error("down")) }, { onUnread });
    expect(await failing.jwt({ token: token() })).not.toBeNull();
    expect(onUnread).toHaveBeenCalledTimes(1);
    expect(await failing.jwt({ token: token() })).not.toBeNull(); // answered from the request's own read, and still said
    expect(onUnread).toHaveBeenCalledTimes(2);
    expect(onUnread.mock.calls).toEqual([[], []]); // no error, no address, no key handed over

    const throwing = hub(memory(), { onUnread, addresses: () => { throw new Error("x"); } });
    expect(await throwing.jwt({ token: token() })).not.toBeNull();
    expect(onUnread).toHaveBeenCalledTimes(3);

    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(start);
    const store = memory();
    store.find.mockImplementation(() => new Promise<never>(() => {}));
    const silent = hub(store, { onUnread });
    const waiting = silent.jwt({ token: token() });
    for (let turn = 0; turn < 200 && !store.find.mock.calls.length; turn++) await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(ENDED_SESSIONS_READ_LIMIT_MS - 1);
    expect(onUnread).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(await waiting).not.toBeNull();
    expect(onUnread).toHaveBeenCalledTimes(4);
  });
  it("is silent when the list answered, whatever it answered, when there was nothing to ask, on a sign-in and in the proxy's set-up", async () => {
    const onUnread = vi.fn();
    const store = memory();
    const { signIn, jwt, next } = hub(store, { onUnread });
    const session = await signIn();
    expect(await jwt({ token: session })).toEqual(session);
    await recordSignOut(store)({ token: session });
    next();
    expect(await jwt({ token: session })).toBeNull();
    const nothingToAsk = hub(memory(), { onUnread, addresses: () => [] });
    expect(await nothingToAsk.jwt({ token: { signedInAt: start } })).not.toBeNull();
    expect(await holdSignOut({ readCookie: () => undefined, endedSessions: "proxy" }, ({ token: t }: Args) => t)({ token: session })).toEqual(session);
    expect(onUnread).not.toHaveBeenCalled();
  });
  it("a hub's onUnread that throws signs nobody out, and is logged by its kind only", async () => {
    const onUnread = vi.fn(() => { throw Object.assign(new Error("pat@example.test"), { name: "HubError" }); });
    const { jwt } = hub({ ...memory(), find: async () => Promise.reject(Object.assign(new Error("down"), { name: "Down" })) }, { onUnread });
    const session = token();
    expect(await jwt({ token: session })).toEqual(session);
    expect(lines()).toHaveLength(2);
    expect(lines()[0]).toMatch(/^\[session\] ended sessions could not be read \(Down\); not checked, people carry on/); // the count of earlier tests' lines may follow
    expect(lines()[1]).toBe("[session] a hub's onUnread failed (HubError); the person carries on");
  });
  it("an async onUnread that rejects is heard: the session is answered, one line, and nothing is unhandled", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const onUnread = vi.fn(async () => Promise.reject(Object.assign(new Error("pat@example.test"), { name: "HubError" }))) as unknown as () => void;
      const { jwt } = hub({ ...memory(), find: async () => Promise.reject(Object.assign(new Error("down"), { name: "Down" })) }, { onUnread });
      const session = token();
      expect(await jwt({ token: session })).toEqual(session);
      for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).not.toHaveBeenCalled();
      expect(lines().filter((line: string) => line.includes("onUnread failed"))).toEqual(["[session] a hub's onUnread failed (HubError); the person carries on"]);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});

describe("the ended flag on the sign-in page's address", () => {
  const ask = (cookie?: string, path = "/projects/12?tab=a", headers: Record<string, string> = {}) =>
    new Request(`https://hub.example${path}`, { headers: { ...headers, ...(cookie && { cookie }) } });
  it("is there for a session the hub refused, and not for a browser with none", () => {
    const at = (req: Request, options?: Parameters<typeof signedOutResponse>[1]) => signedOutResponse(req, options).headers.get("location");
    const plain = "https://hub.example/auth/signin?callbackUrl=%2Fprojects%2F12%3Ftab%3Da";
    const ended = "https://hub.example/auth/signin?ended=1&callbackUrl=%2Fprojects%2F12%3Ftab%3Da";
    expect(at(ask("__Secure-authjs.session-token.0=x"), { sayEnded: true })).toBe(ended);
    expect(at(ask("own=x"), { sayEnded: true, sessionCookie: /^own$/ })).toBe(ended);
    expect(at(ask("theme=dark"), { sayEnded: true })).toBe(plain);
    expect(at(ask(), { sayEnded: true })).toBe(plain);
    expect(at(ask("authjs.session-token=x"))).toBe(plain);
    expect(signedOutResponse(ask("authjs.session-token=x", "/projects", { "next-action": "id" }), { sayEnded: true }).headers.get("x-action-redirect")).toBe(
      "/auth/signin?ended=1&callbackUrl=%2Fprojects;replace",
    );
  });
  it("a hub's page asks for it by name", () => {
    expect(signInHref("/projects", { ended: true })).toBe(`/auth/signin?${SESSION_ENDED_PARAM}=1&callbackUrl=%2Fprojects`);
    expect(signInHref(null, { ended: true })).toBe("/auth/signin?ended=1");
  });
});

// ---------------------------------------------------------------------------
// A hub that takes the release and wires nothing sees no change. The three
// functions this release edited, as they were in v0.55.0, beside the new ones.

describe("with nothing wired, old against new", () => {
  const LIMIT = 5 * MINUTE;
  const oldHold = (marker: string | undefined, jwt: (a: Args) => Claims | null) => async (args: Args) => {
    const now = Date.now();
    const parse = (ahead: number) => (marker !== undefined && /^\d{1,15}$/.test(marker) && Number(marker) > 0 && Number(marker) <= ahead ? Number(marker) : null);
    const signingIn = args.account != null || args.trigger === "signIn" || args.trigger === "signUp";
    const record = signingIn ? { signedInAt: now as unknown, signedOutSeen: (parse(Infinity) ?? undefined) as unknown } : { signedInAt: args.token.signedInAt, signedOutSeen: args.token.signedOutSeen };
    const at = parse(now + LIMIT);
    const over = at !== null && record.signedOutSeen !== at && (typeof record.signedInAt !== "number" || !Number.isFinite(record.signedInAt) || record.signedInAt <= at + LIMIT);
    if (!signingIn && over) return null;
    const token = jwt(args);
    if (token === null) return null;
    const { signedInAt: _a, signedOutSeen: _s, ...rest } = token;
    return { ...rest, ...(record.signedInAt !== undefined && { signedInAt: record.signedInAt }), ...(record.signedOutSeen !== undefined && { signedOutSeen: record.signedOutSeen }) };
  };
  const oldHref = (path?: string | null) => {
    const back = safeCallbackUrl(path, "");
    return back ? `/auth/signin?callbackUrl=${encodeURIComponent(back)}` : "/auth/signin";
  };

  it("holdSignOut gives the same answer for every token, marker, sign-in and callback", async () => {
    const times = [undefined, null, "x", NaN, 0, start - 400 * DAY, start - 7 * DAY, start - LIMIT, start, start + LIMIT + 1];
    const markers = [undefined, "", "junk", String(start - 8 * DAY), String(start - 1), String(start), String(start + LIMIT + 1)];
    const callbacks: ((a: Args) => Claims | null)[] = [({ token }) => token, ({ token }) => ({ email: token.email }), ({ token }) => ({ ...token, sid: "own", signedInAt: 1 }), () => null];
    let cases = 0;
    let refused = 0;
    for (const signedInAt of times) for (const signedOutSeen of [undefined, start, start - 1]) for (const sid of [undefined, "a hub's own claim"])
      for (const marker of markers) for (const own of callbacks) for (const call of [{}, { account: {} }, { trigger: "update" as const }]) {
        const token = { email: "pat@example.test", ...(sid && { sid }), ...(signedInAt !== undefined && { signedInAt }), ...(signedOutSeen !== undefined && { signedOutSeen }) };
        const before = await oldHold(marker, own)({ token: { ...token }, ...call });
        const after = await holdSignOut({ readCookie: () => marker }, own)({ token: { ...token }, ...call });
        expect(after).toEqual(before);
        expect(Object.keys(after ?? {})).toEqual(Object.keys(before ?? {}));
        cases++;
        if (!after) refused++;
      }
    expect(cases).toBe(5040);
    expect(refused).toBeGreaterThan(1000);
  });
  it("the sign-in address and the proxy's answer are the same, with a session cookie or without", async () => {
    const paths = ["/", "/projects?x=1&_rsc=z", "/api/projects", "/auth/signin?ended=1", "//elsewhere.example", "/a%20b#c", "", null, undefined];
    for (const path of paths) expect(signInHref(path)).toBe(oldHref(path));
    for (const path of paths.filter((p) => p?.startsWith("/") && !p.startsWith("//"))) for (const cookie of ["", "authjs.session-token=x", "__Secure-authjs.session-token=x"])
      for (const method of ["GET", "POST"]) for (const headers of [{}, { "next-action": "id" }, { "sec-fetch-mode": "navigate" }] as Record<string, string>[]) {
        const req = new Request(`https://hub.example${path}`, { method, headers: { ...headers, cookie } });
        const res = signedOutResponse(req);
        const url = new URL(req.url);
        const target = oldHref(url.pathname + url.search);
        if (url.pathname.startsWith("/api/") && !headers["sec-fetch-mode"]) expect(await res.json()).toEqual({ error: "Your session has ended. Sign in again to continue.", signIn: "/auth/signin" });
        else if (headers["next-action"]) expect(res.headers.get("x-action-redirect")).toBe(`${target};replace`);
        else expect([res.status, res.headers.get("location")]).toEqual([method === "GET" ? 307 : 303, `https://hub.example${target}`]);
      }
  });
});
