// The read of a hub's list of ended sessions over connections of its own (the
// next release; DESIGN-CONVENTIONS §4 "The list is given ten seconds"). Lifted
// from the Scheduler Hub's store. Pure like ./policy, which re-exports it: no
// node:*, and no database driver of this package's. The hub hands in the pool,
// made with its own `pg`:
//
//   const list = endedSessionsRead(() => new pg.Pool({ connectionString: process.env.DATABASE_URL, ...ENDED_SESSIONS_READ_POOL }));
//   export const endedSessionStore: EndedSessionStore = { end: …, find: list.find };
//
// Why. The check stops waiting for the list at ENDED_SESSIONS_READ_LIMIT_MS; it
// does not stop the read. A read asked through the hub's one pool stays on it
// until the database answers, and a pool's worth of those leaves every other
// question of the hub waiting for a connection. Here an unanswered read holds
// one of these connections and nothing else, and not for long:
//  - the database stops the question half a second after the limit, counted from
//    when it starts on it (`SET LOCAL statement_timeout`, inside the read's own
//    transaction: a pooler in between passes that on, where a setting given at
//    connection may be refused). Without it a read waiting on a locked table
//    stays in the database after its connection is dropped;
//  - the driver drops a connection whose question is a second past the limit
//    (`query_timeout`), so one the database never answers on is not kept;
//  - the wait for a connection ends half a second after the limit.
// All three are later than the limit, so the check's own EndedSessionsReadTimeout
// is what a silent list is logged as.
//
// For a table as Prisma makes it from the model in ADOPTING.md: "EndedSession",
// with "key" and "endedAt" (a time without a zone, in UTC).
import { ENDED_SESSIONS_READ_LIMIT_MS, type EndedSession } from "./ended-sessions";

/** The settings of the list's own pool. As many connections as a hub's own pool has by default. */
export const ENDED_SESSIONS_READ_POOL = {
  max: 10,
  connectionTimeoutMillis: ENDED_SESSIONS_READ_LIMIT_MS + 500,
  query_timeout: ENDED_SESSIONS_READ_LIMIT_MS + 1_000,
  allowExitOnIdle: true,
} as const;

type Listener = (...args: never[]) => void;
/** The part of a `pg` connection this uses. */
type ListConnection = {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
  release(error?: Error | boolean): void;
  on(event: "error", listener: Listener): unknown;
};
/** The part of a `pg.Pool` this uses. */
export type EndedSessionsPool = {
  connect(): Promise<ListConnection>;
  on(event: "error", listener: Listener): unknown;
  on(event: "connect", listener: (connection: ListConnection) => void): unknown;
  end(): Promise<unknown>;
};

// One round trip for both, and nothing in it but a number of this file's own.
const BEGIN = `BEGIN; SET LOCAL statement_timeout = ${ENDED_SESSIONS_READ_LIMIT_MS + 500}`;
// Exact keys, never a pattern match. The column holds UTC without a zone: said
// so here, or the driver would read it in the machine's own zone.
const FIND = `SELECT "key", "endedAt" AT TIME ZONE 'UTC' AS "endedAt" FROM "EndedSession" WHERE "key" = ANY($1::text[])`;

/**
 * `find` for a hub's EndedSessionStore, over the pool `makePool` makes at the
 * first read. It lets an error through, keeps no answer and has no limit of its
 * own to wait by: the check decides. `close` ends the pool (a test that takes
 * its database away); the next read makes a new one.
 */
export function endedSessionsRead(makePool: () => EndedSessionsPool) {
  let pool: EndedSessionsPool | undefined;
  const connections = () => {
    if (!pool) {
      pool = makePool();
      // An idle connection the database closed: the pool drops it. Unheard, it would stop the process.
      pool.on("error", () => {});
      // A connection lost while a read holds it: the pool takes its own listener
      // off a connection it hands out. The read's question still fails and says
      // so; this only keeps the loss from being unheard.
      pool.on("connect", (connection) => void connection.on("error", () => {}));
    }
    return pool;
  };
  return {
    find: async (keys: readonly string[]): Promise<Pick<EndedSession, "key" | "endedAt">[]> => {
      const connection = await connections().connect();
      try {
        await connection.query(BEGIN);
        const answer = await connection.query(FIND, [[...keys]]);
        // The rows are the answer; the connection goes back once the transaction is closed, or is dropped if that fails.
        connection.query("COMMIT").then(
          () => connection.release(),
          (error: unknown) => connection.release(error instanceof Error ? error : true),
        );
        return answer.rows as Pick<EndedSession, "key" | "endedAt">[];
      } catch (error) {
        connection.release(error instanceof Error ? error : true); // dropped, never given back inside a transaction
        throw error;
      }
    },
    close: async (): Promise<void> => {
      const open = pool;
      pool = undefined;
      await open?.end();
    },
  };
}
