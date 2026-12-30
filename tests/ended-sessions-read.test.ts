// The read of the list over connections of its own (v0.60.0). The wrong
// versions: a read left in the database after the check stopped waiting for it,
// a connection the database never answers on kept in the pool, a lost
// connection that stops the process, a time read in the machine's zone, a
// pattern match, a read given back to the pool inside its transaction, and a
// list asked after its limit (or with a whole new allowance) because the round
// trip before it was slow.
// The real-database half needs UNDO_PG_URL (CI sets it; skipped locally without).
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  ENDED_SESSIONS_READ_LIMIT_MS,
  ENDED_SESSIONS_READ_POOL,
  EndedSessionsReadTimeout,
  endedSessionsRead,
  holdSignOut,
  type EndedSessionStore,
  type EndedSessionsPool,
} from "../session/policy";
import { localPostgresUrl } from "./_local-postgres";

const URL = localPostgresUrl();
const URL_ = globalThis.URL; // the name URL is this file's database address
/** The reads of the list the database is still working on or holding open: this database's only, so two runs on one server leave each other alone. */
const STILL_THERE = `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state <> 'idle' AND query LIKE '%FROM "EndedSession" WHERE%'`;
const END_THE_READS = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND query LIKE '%FROM "EndedSession" WHERE%'`;
const SCHEMA = "ended_sessions_read_test";
const ENDED_AT = "2026-12-25 15:00:00";

describe("the list's own pool", () => {
  it("has ten connections, and every limit of its own is later than the check's ten seconds", () => {
    expect(ENDED_SESSIONS_READ_POOL).toEqual({ max: 10, connectionTimeoutMillis: 10_500, query_timeout: 11_000, allowExitOnIdle: true });
    expect(ENDED_SESSIONS_READ_POOL.connectionTimeoutMillis).toBeGreaterThan(ENDED_SESSIONS_READ_LIMIT_MS);
    expect(ENDED_SESSIONS_READ_POOL.query_timeout).toBeGreaterThan(ENDED_SESSIONS_READ_LIMIT_MS);
  });

  /** A stand-in pool that records what the read does with it. */
  function standIn(answer: (text: string) => Promise<{ rows: unknown[] }>) {
    const done: string[] = [];
    const heard: string[] = [];
    /** The driver's own limit, as given with each question that has one. */
    const limits: number[] = [];
    const connection = {
      query: async (question: string | { text: string; values?: unknown[]; query_timeout?: number }) => {
        const { text, values, query_timeout } = typeof question === "string" ? { text: question, values: undefined, query_timeout: undefined } : question;
        done.push(values ? `${text} ${JSON.stringify(values)}` : text);
        if (query_timeout !== undefined) limits.push(query_timeout);
        return answer(text);
      },
      release: (error?: Error | boolean) => void done.push(error ? "dropped" : "given back"),
      on: (event: string) => void heard.push(`connection:${event}`),
    };
    let listeners: Record<string, (c: typeof connection) => void> = {};
    const made = vi.fn((): EndedSessionsPool => {
      listeners = {};
      return {
        connect: async () => {
          listeners.connect?.(connection);
          return connection;
        },
        on: (event: string, listener: never) => {
          heard.push(`pool:${event}`);
          listeners[event] = listener;
        },
        end: async () => void done.push("ended"),
      };
    });
    return { made, done, heard, limits };
  }
  const turn = () => new Promise((resolve) => setImmediate(resolve));

  it("makes the pool at the first read only, listens for lost connections, and asks by exact key inside a transaction with its own stop", async () => {
    const rows = [{ key: "session:a", endedAt: new Date(0) }];
    vi.useFakeTimers({ toFake: ["Date"] }); // no time passes while it waits for its connection, so the numbers are whole
    onTestFinished(() => void vi.useRealTimers());
    const { made, done, heard, limits } = standIn(async (text) => ({ rows: text.startsWith("SELECT") ? rows : [] }));
    const list = endedSessionsRead(made);
    expect(made).not.toHaveBeenCalled();
    expect(await list.find(["session:a", "person:pat@example.test"])).toEqual(rows);
    await turn();
    expect(done).toEqual([
      "BEGIN; SET LOCAL statement_timeout = 10500",
      `SELECT "key", "endedAt" AT TIME ZONE 'UTC' AS "endedAt" FROM "EndedSession" WHERE "key" = ANY($1::text[]) [["session:a","person:pat@example.test"]]`,
      "COMMIT",
      "given back",
    ]);
    expect(heard).toEqual(["pool:error", "pool:connect", "connection:error"]);
    expect(limits).toEqual([11_000, 11_000]); // the driver's stop, on both questions, a second past the limit
    await list.find(["session:a"]);
    expect(made).toHaveBeenCalledTimes(1);
    await turn();
    await list.close();
    expect(done.at(-1)).toBe("ended");
    await list.find(["session:a"]);
    expect(made).toHaveBeenCalledTimes(2); // a new pool after close
  });
  it("lets the read's failure through, and drops the connection: it is never given back inside a transaction", async () => {
    const down = Object.assign(new Error("down"), { code: "57014" });
    const failing = standIn(async (text) => (text.startsWith("SELECT") ? Promise.reject(down) : { rows: [] }));
    await expect(endedSessionsRead(failing.made).find(["session:a"])).rejects.toBe(down);
    expect(failing.done.at(-1)).toBe("dropped");
    expect(failing.done).not.toContain("given back");

    const noCommit = standIn(async (text) => (text === "COMMIT" ? Promise.reject(new Error("gone")) : { rows: [] }));
    expect(await endedSessionsRead(noCommit.made).find(["session:a"])).toEqual([]); // the rows were the answer
    await turn();
    expect(noCommit.done.at(-1)).toBe("dropped");
  });
  it("a read whose connection comes only after its ten seconds asks nothing, gives the connection back and fails by the limit's name; one that waited is given what is left", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      for (const [waited, statement] of [[4_000, "BEGIN; SET LOCAL statement_timeout = 6500"], [9_999, "BEGIN; SET LOCAL statement_timeout = 501"], [-60_000, "BEGIN; SET LOCAL statement_timeout = 10500"]] as const) {
        const { made, done, limits } = standIn(async () => ({ rows: [] }));
        const pool = made();
        const list = endedSessionsRead(() => ({ ...pool, connect: async () => (vi.setSystemTime(Date.now() + waited), pool.connect()) }));
        await list.find(["session:a"]);
        expect(done[0], String(waited)).toBe(statement); // a clock set back never gives more than the whole limit
        const left = ENDED_SESSIONS_READ_LIMIT_MS - Math.max(0, waited);
        expect(limits, String(waited)).toEqual([left + 1_000, left + 1_000]); // and the driver gives up a second after what is left
      }
      for (const waited of [10_000, 10_400]) {
        const { made, done } = standIn(async () => ({ rows: [] }));
        const pool = made();
        const list = endedSessionsRead(() => ({ ...pool, connect: async () => (vi.setSystemTime(Date.now() + waited), pool.connect()) }));
        await expect(list.find(["session:a"])).rejects.toBeInstanceOf(EndedSessionsReadTimeout);
        expect(done).toEqual(["given back"]); // no question sent
      }
    } finally {
      vi.useRealTimers();
    }
  });
  it("a slow BEGIN is counted: the database's stop is set again with what is left, the list's question gets the driver's limit from what is left, and a quick one sets nothing again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    const SELECT = `SELECT "key", "endedAt" AT TIME ZONE 'UTC' AS "endedAt" FROM "EndedSession" WHERE "key" = ANY($1::text[]) [["session:a"]]`;
    /** A read whose questions each move the clock on by the time given for them, in order. */
    const read = async (took: number[]) => {
      const times = [...took];
      const { made, done, limits } = standIn(async () => (vi.setSystemTime(Date.now() + (times.shift() ?? 0)), { rows: [] }));
      await endedSessionsRead(made).find(["session:a"]);
      await turn();
      return { done, limits };
    };
    // BEGIN took four seconds: both of the list's limits are four seconds smaller.
    const slow = await read([4_000]);
    expect(slow.done).toEqual(["BEGIN; SET LOCAL statement_timeout = 10500", "SET LOCAL statement_timeout = 6500", SELECT, "COMMIT", "given back"]);
    expect(slow.limits).toEqual([11_000, 7_000, 7_000]);
    // The setting that followed was slow too: it is not sent a third time, and the list is asked with what is left then.
    const twice = await read([4_000, 300, 250]);
    expect(twice.done).toEqual(["BEGIN; SET LOCAL statement_timeout = 10500", "SET LOCAL statement_timeout = 6500", SELECT, "COMMIT", "given back"]);
    expect(twice.limits).toEqual([11_000, 7_000, 6_700]);
    // A quarter of a second is kept (the stated bound); a millisecond more is not.
    const quick = await read([250]);
    expect(quick.done).toEqual(["BEGIN; SET LOCAL statement_timeout = 10500", SELECT, "COMMIT", "given back"]);
    expect(quick.limits).toEqual([11_000, 10_750]);
    expect((await read([251])).done[1]).toBe("SET LOCAL statement_timeout = 10249");
    // A clock set back during BEGIN gives no more than the whole limit.
    expect((await read([-60_000])).limits).toEqual([11_000, 11_000]);
  });
  it("round trips that are all slow (0.3 s, 1 s and 3 s each) do not keep the list from being asked: one more setting, then the question, and the rows come back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    const rows = [{ key: "session:a", endedAt: new Date(0) }];
    for (const each of [300, 1_000, 3_000]) {
      const { made, done, limits } = standIn(async (text) => (vi.setSystemTime(Date.now() + each), { rows: text.startsWith("SELECT") ? rows : [] }));
      const began = Date.now();
      expect(await endedSessionsRead(made).find(["session:a"]), String(each)).toEqual(rows);
      expect(Date.now() - began, String(each)).toBe(4 * each); // BEGIN, one setting, the question, and the COMMIT sent as the rows are returned
      await turn();
      expect(done.filter((text) => text.startsWith("SET LOCAL")), String(each)).toEqual([`SET LOCAL statement_timeout = ${ENDED_SESSIONS_READ_LIMIT_MS - each + 500}`]); // exactly one more
      expect(done.filter((text) => text.startsWith("SELECT")).length, String(each)).toBe(1);
      expect(done.length, String(each)).toBe(5); // BEGIN, the setting, the question, COMMIT, given back
      expect(limits, String(each)).toEqual([11_000, 11_000 - each, 11_000 - 2 * each]); // each limit from what was left when it was sent
    }
  });
  it("a read whose BEGIN, or the setting after it, is answered only after its ten seconds never asks the list: the connection is dropped, not given back, and it fails by the limit's name", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    for (const took of [[10_000], [10_300], [4_000, 6_000], [9_000, 1_000], [5_000, 5_000]]) {
      const times = [...took];
      const { made, done } = standIn(async () => (vi.setSystemTime(Date.now() + (times.shift() ?? 0)), { rows: [] }));
      await expect(endedSessionsRead(made).find(["session:a"]), String(took)).rejects.toBeInstanceOf(EndedSessionsReadTimeout);
      await turn();
      expect(done.some((text) => text.startsWith("SELECT")), String(took)).toBe(false);
      expect(done.at(-1), String(took)).toBe("dropped");
      expect(done, String(took)).not.toContain("given back");
      expect(done, String(took)).not.toContain("COMMIT");
    }
  });
});

describe.skipIf(!URL)("the list's own pool (real Postgres)", () => {
  let admin: pg.Client;
  let pools: pg.Pool[] = [];
  const makePool = () => {
    const pool = new pg.Pool({ connectionString: URL, options: `-c search_path=${SCHEMA}`, application_name: POOL_NAME, ...ENDED_SESSIONS_READ_POOL });
    pools.push(pool);
    return pool;
  };
  /** The name this describe's pool gives its connections, so that they can be told from the test's own on the server. */
  const POOL_NAME = "ended-sessions-read-test-pool";
  /** The state of each connection of that pool the database still has, for this database. */
  const poolOnServer = async () =>
    (await admin.query(`SELECT state FROM pg_stat_activity WHERE datname = current_database() AND application_name = $1`, [POOL_NAME])).rows.map((row) => row.state as string);
  let list: ReturnType<typeof endedSessionsRead>;
  let errors: ReturnType<typeof vi.spyOn>;
  const lines = () => errors.mock.calls.map((call: unknown[]) => call.join(" "));
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  /** How many reads of the list the database is still working on or holding open. */
  const stillThere = async () =>
    Number((await admin.query(STILL_THERE)).rows[0].count);
  /** Holds the table so that no read is answered, until the returned function is called. */
  const lock = async () => {
    const holder = new pg.Client({ connectionString: URL });
    await holder.connect();
    await holder.query(`BEGIN; LOCK TABLE ${SCHEMA}."EndedSession" IN ACCESS EXCLUSIVE MODE`);
    return async () => {
      await holder.query("ROLLBACK");
      await holder.end();
    };
  };

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: URL });
    await admin.connect();
    await admin.query(`
      DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE;
      CREATE SCHEMA ${SCHEMA};
      CREATE TABLE ${SCHEMA}."EndedSession" ("key" TEXT PRIMARY KEY, "endedAt" TIMESTAMP(3) NOT NULL, "reason" TEXT NOT NULL);
      CREATE TABLE ${SCHEMA}."Other" (id INTEGER PRIMARY KEY);
      INSERT INTO ${SCHEMA}."EndedSession" VALUES ('session:a', '${ENDED_AT}', 'signed-out'), ('person:pat@example.test', '${ENDED_AT}', 'ended-by-admin');
    `);
  });
  afterAll(async () => {
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.end();
  });
  beforeEach(() => {
    list = endedSessionsRead(makePool);
    errors = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(async () => {
    await list.close();
    pools = [];
    vi.restoreAllMocks();
  });

  it("a real pg.Pool is what it takes, and it answers the rows of exactly the keys asked, never by pattern", async () => {
    const found = await list.find(["session:a", "person:pat@example.test", "session:none"]);
    expect(found.map(({ key }) => key).sort()).toEqual(["person:pat@example.test", "session:a"]);
    expect(await list.find(["session:%", "person:pat@example.tes_", "SESSION:A"])).toEqual([]);
    expect(await list.find([])).toEqual([]);
  });
  it("reads the time as UTC whatever zone the machine is in", async () => {
    const before = process.env.TZ;
    try {
      for (const zone of ["UTC", "America/Chicago", "Pacific/Auckland"]) {
        process.env.TZ = zone;
        const [row] = await list.find(["session:a"]);
        expect(row.endedAt).toBeInstanceOf(Date);
        expect(row.endedAt.getTime(), zone).toBe(Date.UTC(2026, 11, 25, 15, 0, 0));
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
  it("a list locked for a second is waited for and then acted on", async () => {
    const free = await lock();
    const asked = list.find(["session:a"]);
    let answered = false;
    void asked.then(() => (answered = true));
    await wait(1000);
    expect(answered).toBe(false);
    await free();
    expect((await asked).map(({ key }) => key)).toEqual(["session:a"]);
  });
  it("a connection the database ends in the middle of a read fails that read, stops nothing, and the next read is answered", async () => {
    const free = await lock();
    const uncaught = vi.fn();
    process.on("uncaughtException", uncaught);
    try {
      const asked = list.find(["session:a"]).then(
        () => "answered",
        () => "failed",
      );
      for (let tries = 0; tries < 50 && !(await stillThere()); tries++) await wait(20);
      await admin.query(END_THE_READS);
      expect(await asked).toBe("failed");
      await free();
      await wait(50);
      expect(uncaught).not.toHaveBeenCalled();
      expect((await list.find(["session:a"])).length).toBe(1);
    } finally {
      process.off("uncaughtException", uncaught);
    }
  });
  it(
    "a locked list: the session carries on at ten seconds, more reads than the pool has connections leave nothing in the database a second later, and the end holds once the list answers",
    async () => {
      const store: EndedSessionStore = { end: async () => {}, find: list.find };
      let request = {};
      const onUnread = vi.fn();
      const jwt = holdSignOut(
        { readCookie: () => undefined, endedSessions: { store, addresses: (t) => [t.email], perRequest: () => request, onUnread } },
        ({ token }: { token: Record<string, unknown> }) => token,
      );
      const token = { sid: "a", signedInAt: Date.now() - 60_000 };
      // Twelve sign-ins' worth of the same session, so that each is a question of its own in the one request.
      const tokens = Array.from({ length: 12 }, (_, i) => ({ ...token, signedInAt: token.signedInAt - i }));
      const free = await lock();
      const began = Date.now();
      const reads = tokens.map((each) => jwt({ token: each }));
      for (let tries = 0; tries < 100 && (await stillThere()) < 10; tries++) await wait(20);
      expect(await stillThere()).toBe(10); // ten on the pool's connections, two waiting for one
      // The hub's other questions are on other connections, and are answered meanwhile.
      expect((await admin.query(`SELECT count(*) FROM ${SCHEMA}."Other"`)).rows[0].count).toBe("0");
      expect(await Promise.all(reads)).toEqual(tokens); // not null: nobody is signed out
      const waited = Date.now() - began;
      expect(waited).toBeGreaterThanOrEqual(ENDED_SESSIONS_READ_LIMIT_MS - 50);
      expect(waited).toBeLessThan(ENDED_SESSIONS_READ_LIMIT_MS + 450); // before the database's and the driver's own stops
      expect(onUnread).toHaveBeenCalledTimes(12);
      expect(lines().filter((line: string) => line.includes("could not be read"))).toEqual([
        "[session] ended sessions could not be read (EndedSessionsReadTimeout); not checked, people carry on",
      ]);
      // The reads nobody waits for any more are ended by the database and the driver, the two that waited for a connection too.
      await wait(began + ENDED_SESSIONS_READ_LIMIT_MS + 1_500 - Date.now());
      expect(await stillThere()).toBe(0);
      expect(pools[0].waitingCount).toBe(0);
      // Every connection whose read was stopped is dropped. A read that waited for a connection either stops
      // waiting at ten and a half seconds or is handed one just then, which it gives back unasked; which of
      // the two is a matter of milliseconds. So the pool may keep at most those two, and each is idle with
      // no transaction open, in the pool and on the database.
      expect(pools[0].totalCount).toBeLessThanOrEqual(2);
      expect(pools[0].idleCount).toBe(pools[0].totalCount);
      expect(await poolOnServer()).toEqual(Array.from({ length: pools[0].totalCount }, () => "idle"));
      await free();
      request = {};
      expect(await jwt({ token })).toBeNull(); // the list answers again: the ended session is refused
      expect(onUnread).toHaveBeenCalledTimes(12);
    },
    30_000,
  );
});

describe.skipIf(!URL)("the list's own pool, reads arriving a little apart (real Postgres)", () => {
  it.each([12, 20])(
    "a locked list and %i reads, 100 ms apart: a second and a half after the last one carried on, nothing is left in the database or the pool",
    async (count) => {
      const admin = new pg.Client({ connectionString: URL });
      await admin.connect();
      const schema = `${SCHEMA}_apart`;
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema}; CREATE TABLE ${schema}."EndedSession" ("key" TEXT PRIMARY KEY, "endedAt" TIMESTAMP(3) NOT NULL, "reason" TEXT NOT NULL)`);
      const pool = new pg.Pool({ connectionString: URL, options: `-c search_path=${schema}`, ...ENDED_SESSIONS_READ_POOL });
      const list = endedSessionsRead(() => pool);
      vi.spyOn(console, "error").mockImplementation(() => {});
      const holder = new pg.Client({ connectionString: URL });
      await holder.connect();
      try {
        const jwt = holdSignOut(
          { readCookie: () => undefined, endedSessions: { store: { end: async () => {}, find: list.find }, addresses: () => [], perRequest: () => ({}) } },
          ({ token }: { token: Record<string, unknown> }) => token,
        );
        await holder.query(`BEGIN; LOCK TABLE ${schema}."EndedSession" IN ACCESS EXCLUSIVE MODE`);
        const reads: Promise<unknown>[] = [];
        for (let i = 0; i < count; i++) {
          reads.push(jwt({ token: { sid: `apart-${i}`, signedInAt: Date.now() - 60_000 } }));
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        expect((await Promise.all(reads)).every((answer) => answer !== null)).toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        const left = await admin.query(STILL_THERE);
        expect(Number(left.rows[0].count)).toBe(0);
        expect([pool.totalCount, pool.waitingCount]).toEqual([0, 0]);
      } finally {
        await holder.query("ROLLBACK").catch(() => {});
        await holder.end();
        await list.close();
        await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await admin.end();
        vi.restoreAllMocks();
      }
    },
    30_000,
  );
});

describe.skipIf(!URL)("the list's own pool, a BEGIN held back on its way (real Postgres)", () => {
  // The stated bound: the database's stop of the list's question is later than
  // the limit by no more than half a second plus the round trip of the statement
  // that last set it. Here that is the setting sent after the held BEGIN, which
  // is answered at once. A second: the bound, and room for this test's own look
  // every 50 ms.
  const BOUND_MS = 1_000;
  it(
    "a locked list, and BEGIN held in the client for 9 s and for 10.3 s: each check carries on at ten seconds, the first read is gone from the database within the bound, and the second never asks the list",
    async () => {
      const admin = new pg.Client({ connectionString: URL });
      await admin.connect();
      const schema = `${SCHEMA}_held`;
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema}; CREATE TABLE ${schema}."EndedSession" ("key" TEXT PRIMARY KEY, "endedAt" TIMESTAMP(3) NOT NULL, "reason" TEXT NOT NULL)`);
      vi.spyOn(console, "error").mockImplementation(() => {});
      const holder = new pg.Client({ connectionString: URL });
      await holder.connect();
      /** A pool whose BEGIN leaves the client only after `held` ms, as behind a pooler with no free connection. Named, so its reads can be told apart on the server. */
      const heldBack = (held: number) => {
        const pool = new pg.Pool({ connectionString: URL, options: `-c search_path=${schema}`, application_name: `held-${held}`, ...ENDED_SESSIONS_READ_POOL });
        const list = endedSessionsRead(() => ({
          on: pool.on.bind(pool) as EndedSessionsPool["on"],
          end: () => pool.end(),
          connect: async () => {
            const connection = await pool.connect();
            const query = connection.query.bind(connection) as (question: unknown) => Promise<{ rows: unknown[] }>;
            return {
              on: (event, listener) => connection.on(event, listener as (error: Error) => void),
              release: (error) => connection.release(error),
              query: async (question) => {
                if (typeof question !== "string" && question.text.startsWith("BEGIN")) await new Promise((resolve) => setTimeout(resolve, held));
                return query(question);
              },
            };
          },
        }));
        const jwt = holdSignOut(
          { readCookie: () => undefined, endedSessions: { store: { end: async () => {}, find: list.find }, addresses: () => [], perRequest: () => ({}) } },
          ({ token }: { token: Record<string, unknown> }) => token,
        );
        return { pool, list, jwt, held };
      };
      const cases = [heldBack(9_000), heldBack(10_300)];
      try {
        await holder.query(`BEGIN; LOCK TABLE ${schema}."EndedSession" IN ACCESS EXCLUSIVE MODE`);
        const began = Date.now();
        const carriedOn = cases.map(({ jwt, held }) => jwt({ token: { sid: `held-${held}`, signedInAt: began - 60_000 } }).then((answer: unknown) => ({ answer, waited: Date.now() - began })));
        /** When, counted from the asking, each pool's read of the list was seen on the server. */
        const seen: Record<string, number[]> = { "held-9000": [], "held-10300": [] };
        while (Date.now() - began < ENDED_SESSIONS_READ_LIMIT_MS + 2_500) {
          const there = await admin.query(`SELECT application_name FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state <> 'idle' AND query LIKE '%FROM "EndedSession" WHERE%'`);
          for (const { application_name } of there.rows) seen[application_name]?.push(Date.now() - began);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        for (const { answer, waited } of await Promise.all(carriedOn)) {
          expect(answer).not.toBeNull(); // nobody is signed out
          expect(waited).toBeGreaterThanOrEqual(ENDED_SESSIONS_READ_LIMIT_MS - 50);
          expect(waited).toBeLessThan(ENDED_SESSIONS_READ_LIMIT_MS + 450);
        }
        // Held for nine seconds: the list is asked with the second that is left, and stopped by the database within the bound.
        expect.soft(seen["held-9000"].length).toBeGreaterThan(0);
        expect.soft(Math.min(...seen["held-9000"])).toBeGreaterThanOrEqual(9_000);
        expect.soft(Math.max(...seen["held-9000"])).toBeLessThan(ENDED_SESSIONS_READ_LIMIT_MS + BOUND_MS);
        // Held past the limit: the list is never asked.
        expect.soft(seen["held-10300"]).toEqual([]);
        for (const { pool } of cases) expect([pool.totalCount, pool.waitingCount]).toEqual([0, 0]); // dropped, not kept
      } finally {
        await holder.query("ROLLBACK").catch(() => {});
        await holder.end();
        for (const { list } of cases) await list.close();
        await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await admin.end();
        vi.restoreAllMocks();
      }
    },
    30_000,
  );
});

describe.skipIf(!URL)("the list's own pool, every round trip slow (real Postgres)", () => {
  it(
    "each question held for 300 ms and the session on the list: it is refused in about a second, with one setting more and one question of the list",
    async () => {
      const admin = new pg.Client({ connectionString: URL });
      await admin.connect();
      const schema = `${SCHEMA}_slow`;
      await admin.query(`
        DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema};
        CREATE TABLE ${schema}."EndedSession" ("key" TEXT PRIMARY KEY, "endedAt" TIMESTAMP(3) NOT NULL, "reason" TEXT NOT NULL);
        INSERT INTO ${schema}."EndedSession" VALUES ('session:slow', (now() AT TIME ZONE 'UTC'), 'signed-out');
      `);
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const pool = new pg.Pool({ connectionString: URL, options: `-c search_path=${schema}`, ...ENDED_SESSIONS_READ_POOL });
      /** Every statement the read sent, in order. */
      const sent: string[] = [];
      const list = endedSessionsRead(() => ({
        on: pool.on.bind(pool) as EndedSessionsPool["on"],
        end: () => pool.end(),
        connect: async () => {
          const connection = await pool.connect();
          const query = connection.query.bind(connection) as (question: unknown) => Promise<{ rows: unknown[] }>;
          return {
            on: (event, listener) => connection.on(event, listener as (error: Error) => void),
            release: (error) => connection.release(error),
            query: async (question) => {
              sent.push(typeof question === "string" ? question : question.text);
              await new Promise((resolve) => setTimeout(resolve, 300));
              return query(question);
            },
          };
        },
      }));
      try {
        const onUnread = vi.fn();
        const jwt = holdSignOut(
          { readCookie: () => undefined, endedSessions: { store: { end: async () => {}, find: list.find }, addresses: () => [], perRequest: () => ({}), onUnread } },
          ({ token }: { token: Record<string, unknown> }) => token,
        );
        const began = Date.now();
        expect(await jwt({ token: { sid: "slow", signedInAt: began - 60_000 } })).toBeNull(); // refused: the list was asked and answered
        const waited = Date.now() - began;
        expect(waited).toBeGreaterThanOrEqual(850); // three held round trips
        expect(waited).toBeLessThan(2_000);
        expect(sent.slice(0, 3).map((text) => text.replace(/\d+/, "N"))).toEqual(["BEGIN; SET LOCAL statement_timeout = N", "SET LOCAL statement_timeout = N", expect.stringMatching(/^SELECT /)]);
        expect(sent.filter((text) => text.startsWith("SELECT")).length).toBe(1);
        expect(sent.filter((text) => text.startsWith("SET LOCAL")).length).toBe(1);
        expect(onUnread).not.toHaveBeenCalled();
        expect(errors.mock.calls.map((call: unknown[]) => call.join(" ")).filter((line: string) => line.includes("could not be read"))).toEqual([]);
      } finally {
        await new Promise((resolve) => setTimeout(resolve, 400)); // the held COMMIT, so the pool closes with nothing under way
        await list.close();
        await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await admin.end();
        vi.restoreAllMocks();
      }
    },
    30_000,
  );
});

describe.skipIf(!URL)("this file's own questions of pg_stat_activity (real Postgres)", () => {
  it("see and end only this database's reads: a matching read held open in another database on the server is not counted and survives", async () => {
    const admin = new pg.Client({ connectionString: URL });
    await admin.connect();
    const other = `ended_read_other_${process.pid}_${Date.now()}`;
    await admin.query(`CREATE DATABASE ${other}`);
    const elsewhere = new URL_(URL!);
    elsewhere.pathname = `/${other}`;
    const holder = new pg.Client({ connectionString: elsewhere.href });
    const reader = new pg.Client({ connectionString: elsewhere.href });
    reader.on("error", () => {}); // if it were ended, the assertions below say so
    try {
      await holder.connect();
      await reader.connect();
      await holder.query(`CREATE TABLE "EndedSession" ("key" TEXT PRIMARY KEY, "endedAt" TIMESTAMP(3) NOT NULL)`);
      await holder.query(`BEGIN; LOCK TABLE "EndedSession" IN ACCESS EXCLUSIVE MODE`);
      const held = reader.query(`SELECT "key" FROM "EndedSession" WHERE "key" = 'session:a'`).then(
        () => "answered",
        () => "ended",
      );
      const everywhere = `SELECT count(*) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND state <> 'idle' AND query LIKE '%FROM "EndedSession" WHERE%'`;
      for (let tries = 0; tries < 100 && (await admin.query(everywhere)).rows[0].count === "0"; tries++) await new Promise((resolve) => setTimeout(resolve, 20));
      expect(Number((await admin.query(everywhere)).rows[0].count)).toBeGreaterThanOrEqual(1); // it is there, on the server
      expect((await admin.query(STILL_THERE)).rows[0].count).toBe("0");
      expect((await admin.query(END_THE_READS)).rows).toEqual([]);
      await holder.query("ROLLBACK");
      expect(await held).toBe("answered");
    } finally {
      await holder.end().catch(() => {});
      await reader.end().catch(() => {});
      await admin.query(`DROP DATABASE IF EXISTS ${other} WITH (FORCE)`);
      await admin.end();
    }
  });
});

describe("the list's own pool, in CI", () => {
  it("runs against a real database (UNDO_PG_URL is set there)", () => {
    if (process.env.CI) expect(URL, "CI must set UNDO_PG_URL so the read of the list runs on a real Postgres").toBeTruthy();
  });
});
