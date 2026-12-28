// The read of the list over connections of its own (the next release). The wrong
// versions: a read left in the database after the check stopped waiting for it,
// a connection the database never answers on kept in the pool, a lost
// connection that stops the process, a time read in the machine's zone, a
// pattern match, and a read given back to the pool inside its transaction.
// The real-database half needs UNDO_PG_URL (CI sets it; skipped locally without).
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ENDED_SESSIONS_READ_LIMIT_MS,
  ENDED_SESSIONS_READ_POOL,
  endedSessionsRead,
  holdSignOut,
  type EndedSessionStore,
  type EndedSessionsPool,
} from "../session/policy";

const URL = process.env.UNDO_PG_URL;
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
    const connection = {
      query: async (text: string, values?: unknown[]) => {
        done.push(values ? `${text} ${JSON.stringify(values)}` : text);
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
    return { made, done, heard };
  }
  const turn = () => new Promise((resolve) => setImmediate(resolve));

  it("makes the pool at the first read only, listens for lost connections, and asks by exact key inside a transaction with its own stop", async () => {
    const rows = [{ key: "session:a", endedAt: new Date(0) }];
    const { made, done, heard } = standIn(async (text) => ({ rows: text.startsWith("SELECT") ? rows : [] }));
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
});

describe.skipIf(!URL)("the list's own pool (real Postgres)", () => {
  let admin: pg.Client;
  let pools: pg.Pool[] = [];
  const makePool = () => {
    const pool = new pg.Pool({ connectionString: URL, options: `-c search_path=${SCHEMA}`, ...ENDED_SESSIONS_READ_POOL });
    pools.push(pool);
    return pool;
  };
  let list: ReturnType<typeof endedSessionsRead>;
  let errors: ReturnType<typeof vi.spyOn>;
  const lines = () => errors.mock.calls.map((call: unknown[]) => call.join(" "));
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  /** How many reads of the list the database is still working on or holding open. */
  const stillThere = async () =>
    Number((await admin.query(`SELECT count(*) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND state <> 'idle' AND query LIKE '%FROM "EndedSession" WHERE%'`)).rows[0].count);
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
      await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND query LIKE '%FROM "EndedSession" WHERE%'`);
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
      expect(pools[0].totalCount).toBe(0); // every connection whose read was stopped is dropped, not kept
      expect(pools[0].waitingCount).toBe(0);
      await free();
      request = {};
      expect(await jwt({ token })).toBeNull(); // the list answers again: the ended session is refused
      expect(onUnread).toHaveBeenCalledTimes(12);
    },
    30_000,
  );
});

describe("the list's own pool, in CI", () => {
  it("runs against a real database (UNDO_PG_URL is set there)", () => {
    if (process.env.CI) expect(URL, "CI must set UNDO_PG_URL so the read of the list runs on a real Postgres").toBeTruthy();
  });
});
