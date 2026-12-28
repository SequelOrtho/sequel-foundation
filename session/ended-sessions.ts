// Ending a session on the server (DESIGN-CONVENTIONS §4 "A session can be ended
// on the server", v0.56.0). Pure, like ./policy, which re-exports it: no React,
// no next/*, no node:*, no database. The rules live here; each hub brings the
// storage as a store of two methods, and nothing changes until it passes one.
//
// 1. Every sign-in gets a random id of its own, kept through every re-issue of
//    the cookie. Sign Out writes that id to the hub's list: that sign-in is
//    over in every browser that holds it, and the person's other sign-ins go on.
// 2. An administrator's end writes a time against the person's address. Every
//    session signed in at or before it is over; a later sign-in works.
// 3. The hub's server code reads the list whenever it asks who is signed in,
//    once per request, with no cache between requests. The proxy never does.
// 4. A list that can't be read ends nobody's session: people carry on, and it is
//    logged. (Owner's ruling; a named exception to "an outage never widens
//    access", for this list only.) A list that has not answered within
//    ENDED_SESSIONS_READ_LIMIT_MS counts as one that can't be read
//    (v0.60.0; DESIGN-CONVENTIONS §4 has the owner's words). Until then a slow
//    list is waited for.
// 5. A session lives seven days from its sign-in, however busy, so the list can
//    forget a row after 31.
//
// Two limits. Ending a session does not keep a person out: whoever may still
// sign in can come straight back. And it does not end the identity provider's
// own sign-ins, so a lost device needs those ended too.

import { dropNewestSignIn, newerSignInHere } from "./newest-sign-in";

const DAY_SECONDS = 24 * 60 * 60;

/** Seven days from the sign-in, however much the session is used. Fixed on purpose: a hub's idle setting never moves it. */
export const LONGEST_SESSION_SECONDS = 7 * DAY_SECONDS;

/**
 * 31 days: when a row may be erased. It must be longer than LONGEST_SESSION_SECONDS.
 * A row erased while a session it ended could still be alive brings that session back.
 */
export const ERASE_ENDED_SESSIONS_AFTER_SECONDS = 31 * DAY_SECONDS;

/** The claim holding the sign-in's own id. The library's `jti` is new on every re-issue and can't be used. */
export const SESSION_ID_CLAIM = "sid";

/** Why a row was written. The audit log, not this list, says who did it. */
export type EndedSessionReason = "signed-out" | "access-removed" | "roles-changed" | "ended-by-admin";

/** One row: `key` is `session:<sign-in id>` or `person:<address, trimmed, lower case>`, and is unique. */
export type EndedSession = { key: string; endedAt: Date; reason: EndedSessionReason };

/** What a hub implements on its own storage. Both may throw: the callers here log it and never pass it on. */
export interface EndedSessionStore {
  /**
   * Adds these rows, all or none. A row whose key is already there keeps the
   * LATER `endedAt` of the two: moved back, it would revive a session.
   *
   * When this answers, a row for every key is there, also when the erase job
   * runs at the same moment. An insert that skips a key already there does not
   * hold that row: the erase can delete it before the update that follows, and
   * the end is lost while this says it was kept. So take hold of the row first
   * (update, insert, update), or use one statement that does both.
   *
   * Written one after another in the order of their keys: two ends of the same
   * people in opposite order would each hold a row the other waits for.
   *
   * Allowed longer than END_PERSON_WRITE_LIMIT_MS. The callers here stop waiting
   * then; a client that takes the write back at that moment (Prisma, unless it is
   * given a longer `timeout`) loses an end the database only answers late.
   */
  end(rows: readonly EndedSession[]): Promise<unknown>;
  /** The rows whose key is exactly one of `keys`: equality, never a pattern match. No cache. `endedAt` is never null. */
  find(keys: readonly string[]): Promise<readonly Pick<EndedSession, "key" | "endedAt">[]>;
}

type Claims = Readonly<Record<string, unknown>>;

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/** The key of a person's row; null for a blank address. */
export function personKey(address: unknown): string | null {
  const found = text(address);
  return found && `person:${found.toLowerCase()}`;
}

/**
 * The key of a session's row. A session from before a hub's first release with
 * this has no id of its own: `sub`, which Auth.js makes at random for each
 * sign-in where there is no database adapter, stands in, so a session within its
 * seven days goes on and can still be ended by its own Sign Out.
 */
export function sessionKey(token: Claims): string | null {
  const id = text(token[SESSION_ID_CLAIM]) ?? text(token.sub);
  return id && `session:${id}`;
}

/**
 * True once a session has reached its longest life. One with no readable sign-in
 * time (from before v0.54.0) has: nothing says how old it is, so its holder
 * signs in once more.
 */
export function pastLongestLife(signedInAt: unknown, now: number): boolean {
  return typeof signedInAt !== "number" || !Number.isFinite(signedInAt) || now - signedInAt >= LONGEST_SESSION_SECONDS * 1000;
}

/**
 * Adds how long this sign-in has left to what the browser may read, for the line
 * in its last hour (v0.57.0). In the server's set-up and the proxy's alike:
 *
 *   session: ({ session, token }) => withSecondsLeft(session, token)
 *
 * Only for a hub that passes `endedSessions`: without it nothing ends at seven
 * days. A number of seconds and not a time, so a computer whose clock is wrong
 * still warns at the right moment; the sign-in's id and time stay in the cookie.
 * It is 0 only once the session is over, and null when the sign-in's time can't be read.
 */
export function withSecondsLeft<Session extends object>(session: Session, token: object): Session & { secondsLeft: number | null } {
  const { signedInAt } = token as Claims;
  const readable = typeof signedInAt === "number" && Number.isFinite(signedInAt);
  return { ...session, secondsLeft: readable ? Math.max(0, Math.ceil(LONGEST_SESSION_SECONDS - (Date.now() - signedInAt) / 1000)) : null };
}

/**
 * Whether these rows end the session. Its own row does, whatever its time; a row
 * of one of its people does when the session signed in at or before it. A row
 * for any other key is passed over, also when a store answers with more than it
 * was asked for.
 *
 * Every row that can be read counts first, in any order. Only when none of them
 * ends the session and one of its people's rows has a time that can't be read
 * does this throw, which counts as a failed read.
 */
export function endedByRows(
  session: { key: string | null; people: readonly string[]; signedInAt: number },
  rows: readonly Pick<EndedSession, "key" | "endedAt">[],
): boolean {
  if (rows.some(({ key }) => key === session.key)) return true;
  const times = rows.filter(({ key }) => session.people.includes(key)).map(({ endedAt }) => timeOf(endedAt));
  if (times.some((at) => session.signedInAt <= at)) return true;
  if (times.some(Number.isNaN)) throw new TypeError("an ended-session row has no readable time");
  return false;
}

/** NaN for anything but a date, or a date as text: null would read as 1970, and a number may be seconds. */
const timeOf = (value: unknown): number =>
  typeof value === "string" || (typeof value === "object" && value !== null) ? new Date(value as string | Date).getTime() : NaN;

/** Rows that ended before this may be erased; a younger row never. For the hub's own purge. */
export function eraseEndedSessionsBefore(now: Date = new Date()): Date {
  return new Date(now.getTime() - ERASE_ENDED_SESSIONS_AFTER_SECONDS * 1000);
}

// ---------------------------------------------------------------------------
// The check, made inside holdSignOut (./signed-out-marker)

export type EndedSessionsCheck = {
  store: EndedSessionStore;
  /**
   * Every address the session's person is known by, read from the token; lists
   * are flattened and anything but text is skipped. An address left out here is
   * one an administrator's end would miss. For example
   * `(token) => [token.email, token.altEmails]`.
   */
  addresses: (token: Claims) => readonly unknown[];
  /**
   * An object that stands for the current request, so that `auth()` called many
   * times in one request reads the list once. On Next: `() => headers()`.
   */
  perRequest: () => object | Promise<object>;
  /**
   * Called each time a session is let through WITHOUT the list having answered:
   * the read failed, or ran past ENDED_SESSIONS_READ_LIMIT_MS, or `addresses`
   * threw. Once for every asking, also one answered from the request's own
   * earlier read, and in the asking's own async context. Never when the list
   * answered. For a hub that must not carry on in one place (a route that makes
   * something meant to outlive the session): note it here, and refuse there.
   * What it throws, or rejects with when it is async, is logged and changes
   * nothing; it is not waited for.
   */
  onUnread?: () => void;
};

/**
 * How long one request waits for the list (v0.60.0). Past it the list
 * counts as not read: the person carries on and it is logged, as for a read that
 * failed. Ten seconds, so that a database waking from idle is still waited for.
 * One number for every hub; each request waits its own, and nothing remembers
 * that the last read ran out.
 */
export const ENDED_SESSIONS_READ_LIMIT_MS = 10_000;

/** The list did not answer within the limit. Its name is what the log line shows; it carries no address and no key. */
export class EndedSessionsReadTimeout extends Error {
  constructor() {
    super(`the list of ended sessions did not answer in ${ENDED_SESSIONS_READ_LIMIT_MS} ms`);
    this.name = "EndedSessionsReadTimeout";
  }
}

/**
 * The read's answer, or EndedSessionsReadTimeout once the limit has passed. The
 * read is not stopped: it is still with the hub's store, and whatever it answers
 * or fails with later is dropped here (the race keeps listening, so a late
 * failure is never unhandled).
 */
function withinReadLimit<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new EndedSessionsReadTimeout()), ENDED_SESSIONS_READ_LIMIT_MS);
  });
  return Promise.race([read, limit]).finally(() => clearTimeout(timer));
}

/** `unread`: the session is let through without the list's answer. */
type Answer = { ended: boolean; unread: boolean };
const NOT_READ: Answer = { ended: false, unread: true };

/** Reads the list for a hub's `jwt` callback. Never throws: Auth.js would end the session. */
export function endedSessionsReader({ store, addresses, perRequest, onUnread }: EndedSessionsCheck): (token: Claims) => Promise<boolean> {
  const requests = new WeakMap<object, Map<string, Promise<Answer>>>();
  return async (token) => {
    const { ended, unread } = await judge(token);
    if (unread && onUnread) {
      const failed = (error: unknown) => console.error(`[session] a hub's onUnread failed (${errorKind(error)}); the person carries on`);
      try {
        // An async one that rejects is heard too: unheard, it would stop the process.
        const told: unknown = (onUnread as () => unknown)();
        if (typeof (told as PromiseLike<unknown> | null)?.then === "function") Promise.resolve(told).catch(failed);
      } catch (error) {
        failed(error);
      }
    }
    return ended;
  };

  async function judge(token: Claims): Promise<Answer> {
    try {
      const key = sessionKey(token);
      const people = addresses(token).flat().map(personKey).filter((k) => k !== null);
      const session = { key, people, signedInAt: token.signedInAt as number };
      const keys = [...new Set(key ? [key, ...people] : people)];
      if (!keys.length) return { ended: false, unread: false };
      // Waited for up to the limit: a database waking up is slow, not down. A
      // failed read, and one past the limit, is an answer too, so one request
      // reports it once and waits once.
      const read = (): Promise<Answer> =>
        withinReadLimit((async () => endedByRows(session, await store.find(keys)))()).then(
          (ended) => ({ ended, unread: false }),
          (error: unknown) => {
            reportUnread(error);
            return NOT_READ;
          },
        );

      const request = await requestOf(perRequest);
      if (!request) return await read();
      const answers = requests.get(request) ?? new Map<string, Promise<Answer>>();
      requests.set(request, answers);
      const asked = JSON.stringify([session.signedInAt, ...keys]);
      const answer = answers.get(asked) ?? read();
      answers.set(asked, answer);
      return await answer;
    } catch (error) {
      reportUnread(error); // the hub's `addresses` threw
      return NOT_READ;
    }
  }
}

/** Null where there is no request to remember an answer on: the list is then read every time. */
async function requestOf(perRequest: EndedSessionsCheck["perRequest"]): Promise<object | null> {
  try {
    const request = await perRequest();
    return typeof request === "object" ? request : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The writes

/**
 * How long Sign Out waits for its row to be written, both tries together. A
 * database that never answers must not keep a person from signing out. The
 * read on each request has a limit of its own (ENDED_SESSIONS_READ_LIMIT_MS).
 */
export const SIGN_OUT_WRITE_LIMIT_MS = 4_000;

/**
 * How long an administrator's end waits for its rows, both tries together
 * (v0.56.1). The change it follows is already saved: a request the platform
 * stops while it waits would leave no audit row and no answer on the screen.
 */
export const END_PERSON_WRITE_LIMIT_MS = 5_000;

/**
 * Records one Sign Out in the list, from the opened session the library hands
 * its own `signOut` event. So the library's own sign-out address is covered too,
 * and no hub handles keys or cookie names:
 *
 *   events: { signOut: recordSignOut(store) }
 *
 * Tried twice, then logged. It never throws, and it answers within
 * SIGN_OUT_WRITE_LIMIT_MS, so Sign Out always goes on: the cookie is deleted and
 * the marker set as before. Running out of time counts as a failed write; the
 * write may still land later, when the store allows it that long, and does no harm.
 */
export function recordSignOut(store: EndedSessionStore): (message: object) => Promise<void> {
  return async (message) => {
    const token = (message as { token?: Claims | null }).token;
    // The library opens the cookie it was sent. When a late answer had put an
    // older sign-in's there, the person is signing out of the newer one as well.
    const newer = token && (await newerSignInHere(token, Date.now()));
    await dropNewestSignIn(); // also when this is the library's own sign-out address
    const keys = [token, newer].map((claims) => claims && sessionKey(claims)).filter((key) => key != null);
    const endedAt = now();
    if (keys.length) await write(store, [...new Set(keys)].sort().map((key) => ({ key, endedAt, reason: "signed-out" as const })), SIGN_OUT_WRITE_LIMIT_MS);
    else console.error("[session] a Sign Out was not recorded: the session has no id");
  };
}

/**
 * Ends every session of a person that signed in up to now, under each address
 * given: pass all the hub knows. True when it is written; false when that is not
 * known (tried twice and logged, or there was no address), and then the caller
 * must say so and never report success. It answers within
 * END_PERSON_WRITE_LIMIT_MS. A write that lands after that still ends the
 * sessions, as of the time this was called; it can land only when the store
 * allows it longer than that. Otherwise nothing is recorded.
 */
export async function endPersonSessions(
  store: EndedSessionStore,
  addresses: readonly (string | null | undefined)[],
  reason: Exclude<EndedSessionReason, "signed-out">,
): Promise<boolean> {
  const endedAt = now();
  // In key order, so that two ends of the same people can't block each other.
  const keys = [...new Set(addresses.map(personKey).filter((k) => k !== null))].sort();
  return keys.length > 0 && write(store, keys.map((key) => ({ key, endedAt, reason })), END_PERSON_WRITE_LIMIT_MS);
}

/** By Date.now, the clock a sign-in's own time is read from. */
const now = () => new Date(Date.now());

async function write(store: EndedSessionStore, rows: readonly EndedSession[], limitMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ranOut = Object.assign(new Error(), { name: "RanOutOfTime" });
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(ranOut), limitMs);
  });
  try {
    for (let triesLeft = 2; ; ) {
      try {
        await Promise.race([store.end(rows), limit]);
        return true;
      } catch (error) {
        if (--triesLeft && error !== ranOut) continue;
        console.error(`[session] ended sessions could not be written (${errorKind(error)}); reason: ${rows[0].reason}`);
        return false;
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// The log. An error's kind only: a database's message can quote the row it was
// asked for, and that is an address or a sign-in's id.

const errorKind = (error: unknown): string => {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
  return [name, code].filter((word) => typeof word === "string" && /^\w{1,60}$/.test(word)).join(" ") || "unknown error";
};

const REPORT_EVERY_MS = 60_000;
let reportedAt = -Infinity;
let unreported = 0;

/** One line a minute per running server, with how many went unprinted since the last. */
function reportUnread(error: unknown): void {
  const now = Date.now();
  if (now >= reportedAt && now - reportedAt < REPORT_EVERY_MS) {
    unreported++;
    return;
  }
  console.error(
    `[session] ended sessions could not be read (${errorKind(error)}); not checked, people carry on${unreported ? `; ${unreported} more since the last line` : ""}`,
  );
  reportedAt = now;
  unreported = 0;
}
