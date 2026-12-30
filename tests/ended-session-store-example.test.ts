import { readFileSync } from "node:fs";
import pg from "pg";
import ts from "typescript";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { localPostgresUrl } from "./_local-postgres";
import { END_PERSON_WRITE_LIMIT_MS, SIGN_OUT_WRITE_LIMIT_MS, endPersonSessions, type EndedSession, type EndedSessionStore } from "../session/policy";

// ADOPTING.md's example store, run as it is printed there (v0.57.1). The wrong
// version: no limits of its own, so Prisma gives up after two seconds without a
// connection, and takes the write back at five, as the foundation stops waiting
// for it: an end the database answers late is lost. This package has no Prisma:
// a stand-in keeps what matters here, the order of the statements and the two limits.

const URL = localPostgresUrl();
const PRISMAS_OWN = { maxWait: 2000, timeout: 5000 };
type Row = EndedSession;
type Statement = { update: Row } | { insert: Row };
type Options = { maxWait?: number; timeout?: number };
type Run = (statement: Statement) => Promise<unknown>;
type Transaction = { run: Run; commit: () => Promise<unknown>; rollback: () => Promise<unknown> };

const example = /```ts\n(import type \{ EndedSessionStore \}[\s\S]*?)```/.exec(readFileSync("ADOPTING.md", "utf8"))![1];
function storeOver(begin: () => Promise<Transaction>, source = example): { store: EndedSessionStore; given: Options[] } {
  const given: Options[] = [];
  const prisma = {
    endedSession: {
      updateMany: ({ where, data }: { where: { key: string; endedAt: { lt: Date } }; data: Omit<Row, "key"> }): Statement => {
        expect(where.endedAt.lt).toBe(data.endedAt);
        return { update: { key: where.key, ...data } };
      },
      createMany: ({ data, skipDuplicates }: { data: Row[]; skipDuplicates: boolean }): Statement => {
        expect([data.length, skipDuplicates]).toEqual([1, true]);
        return { insert: data[0] };
      },
      findMany: async () => [],
    },
    $transaction: async (statements: Statement[], options: Options = {}) => {
      given.push(options);
      const connection = begin();
      let gaveUp: ReturnType<typeof setTimeout> | undefined;
      const tooLong = new Promise<never>((_, reject) => {
        gaveUp = setTimeout(() => reject(new Error("Unable to start a transaction in the given time")), options.maxWait ?? PRISMAS_OWN.maxWait);
      });
      const { run, commit, rollback } = await Promise.race([connection, tooLong]).finally(() => clearTimeout(gaveUp));
      let late = false;
      const timer = setTimeout(() => (late = true), options.timeout ?? PRISMAS_OWN.timeout);
      try {
        for (const statement of statements) {
          await run(statement);
          if (late) throw new Error("Transaction already closed");
        }
        await commit();
      } catch (error) {
        await rollback();
        throw error;
      } finally {
        clearTimeout(timer);
      }
    },
  };
  const body = ts.transpile(source.replace(/^import .*$/gm, "").replace("export const", "const"), { target: ts.ScriptTarget.ES2022 });
  return { store: new Function("prisma", `${body}; return endedSessionStore;`)(prisma) as EndedSessionStore, given };
}
const withoutLimit = example.replace(/^ *LATE_WRITE,\n/m, "");
const withoutWait = example.replace("maxWait: 10_000, ", "");

/** A list that answers nothing until `ms` have passed. */
const lockedFor = (ms: number, connectMs = 0) => {
  const rows = new Map<string, Row>();
  const free = new Promise((resolve) => setTimeout(resolve, ms));
  const begin = async (): Promise<Transaction> => {
    const own = new Map<string, Row>();
    if (connectMs) await new Promise((resolve) => setTimeout(resolve, connectMs));
    return {
      run: async (statement) => {
        await free;
        const row = "update" in statement ? statement.update : statement.insert;
        const there = own.get(row.key) ?? rows.get(row.key);
        if ("update" in statement ? there && there.endedAt < row.endedAt : !there) own.set(row.key, row);
      },
      commit: async () => own.forEach((row, key) => rows.set(key, row)),
      rollback: async () => own.clear(),
    };
  };
  return { rows, begin };
};

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ADOPTING.md's example store", () => {
  it("gives the write longer than either wait of the foundation's", async () => {
    vi.useFakeTimers();
    const { store, given } = storeOver(lockedFor(0).begin);
    const ended = endPersonSessions(store, ["pat@example.test"], "ended-by-admin");
    await vi.advanceTimersByTimeAsync(0);
    expect(await ended).toBe(true);
    expect(given).toEqual([{ maxWait: 10_000, timeout: 15_000 }]);
    for (const limit of Object.values(given[0])) expect(limit).toBeGreaterThan(Math.max(END_PERSON_WRITE_LIMIT_MS, SIGN_OUT_WRITE_LIMIT_MS));
  });
  it.each([
    [example, 7000, 2], [example, 9000, 2], [example, 16_000, 0], [withoutLimit, 7000, 0], [withoutLimit, 3000, 2],
  ])("an end the list answers late lands with the limit and is lost without it (case %#)", async (source, lockedMs, landed) => {
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    const { rows, begin } = lockedFor(lockedMs);
    const ended = endPersonSessions(storeOver(begin, source).store, ["pat@example.test", "a.pat@example.test"], "ended-by-admin");
    await vi.advanceTimersByTimeAsync(END_PERSON_WRITE_LIMIT_MS);
    expect(await ended).toBe(lockedMs < END_PERSON_WRITE_LIMIT_MS);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(rows.size).toBe(landed);
    // As of the press, not of the landing.
    for (const { endedAt } of rows.values()) expect(endedAt.getTime()).toBe(1_800_000_000_000);
  });
});

describe("ADOPTING.md's example store, when a connection is slow to come", () => {
  it.each([
    [example, 3000, 1, true], [example, 6000, 1, false], [withoutWait, 3000, 0, false], [withoutWait, 6000, 0, false], [withoutWait, 1000, 1, true],
  ])("an end lands with the longer wait and is lost without it (case %#)", async (source, connectMs, landed, answer) => {
    vi.useFakeTimers();
    const { rows, begin } = lockedFor(0, connectMs);
    const ended = endPersonSessions(storeOver(begin, source).store, ["pat@example.test"], "ended-by-admin");
    await vi.advanceTimersByTimeAsync(END_PERSON_WRITE_LIMIT_MS);
    expect(await ended).toBe(answer); // by five seconds in every case
    await vi.advanceTimersByTimeAsync(30_000);
    expect(rows.size).toBe(landed);
  });
});

describe.skipIf(!URL)("ADOPTING.md's example store (real Postgres)", () => {
  const TABLE = '"ended_session_example"."EndedSession"';
  let admin: pg.Client;
  const begin = async (): Promise<Transaction> => {
    const client = new pg.Client(URL);
    await client.connect();
    await client.query("BEGIN");
    const finish = (sql: string) => client.query(sql).finally(() => client.end());
    return {
      run: (statement) =>
        "update" in statement
          ? client.query(`UPDATE ${TABLE} SET "endedAt" = $2, reason = $3 WHERE key = $1 AND "endedAt" < $2`, [statement.update.key, statement.update.endedAt, statement.update.reason])
          : client.query(`INSERT INTO ${TABLE} (key, "endedAt", reason) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [statement.insert.key, statement.insert.endedAt, statement.insert.reason]),
      commit: () => finish("COMMIT"),
      rollback: () => finish("ROLLBACK"),
    };
  };
  const rows = async () => (await admin.query(`SELECT key, "endedAt" FROM ${TABLE} ORDER BY key`)).rows as Pick<Row, "key" | "endedAt">[];

  beforeAll(async () => {
    admin = new pg.Client(URL);
    await admin.connect();
    await admin.query(`DROP SCHEMA IF EXISTS ended_session_example CASCADE; CREATE SCHEMA ended_session_example;
      CREATE TABLE ${TABLE} (id SERIAL PRIMARY KEY, key TEXT NOT NULL UNIQUE, "endedAt" TIMESTAMPTZ(3) NOT NULL, reason TEXT NOT NULL)`);
  });
  beforeEach(() => admin.query(`TRUNCATE ${TABLE}`));
  afterAll(async () => {
    await admin?.query("DROP SCHEMA IF EXISTS ended_session_example CASCADE");
    await admin?.end();
  });

  it("a second end keeps the later time, whichever is written last", async () => {
    const { store } = storeOver(begin);
    const [early, late] = [new Date("2026-12-26T10:00:00Z"), new Date("2026-12-26T11:00:00Z")];
    for (const endedAt of [early, late, early]) await store.end([{ key: "person:pat@example.test", endedAt, reason: "ended-by-admin" }]);
    expect(await rows()).toEqual([{ key: "person:pat@example.test", endedAt: late }]);
  });
  it("with the list locked past the foundation's wait, the end lands with the limit and is lost without it", async () => {
    const holder = new pg.Client(URL);
    await holder.connect();
    await holder.query(`BEGIN; LOCK TABLE ${TABLE} IN ACCESS EXCLUSIVE MODE`);
    const settled: Promise<unknown>[] = [];
    const watched = (source: string): EndedSessionStore => {
      const { store } = storeOver(begin, source);
      return { ...store, end: (r) => { const p = store.end(r); settled.push(p.catch(() => {})); return p; } };
    };
    const answers = await Promise.all([
      endPersonSessions(watched(example), ["with@example.test"], "ended-by-admin"),
      endPersonSessions(watched(withoutLimit), ["without@example.test"], "ended-by-admin"),
    ]);
    expect(answers).toEqual([false, false]);
    await new Promise((resolve) => setTimeout(resolve, 1000)); // past Prisma's own limit, which began a moment later
    await holder.query("COMMIT");
    await holder.end();
    await Promise.all(settled);
    expect((await rows()).map(({ key }) => key)).toEqual(["person:with@example.test"]);
  }, 20_000); // the wait itself is five seconds
});
