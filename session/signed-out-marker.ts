// Sign Out holds in this browser (DESIGN-CONVENTIONS §4 "Sign Out holds",
// v0.54.0). Pure, like ./policy, which re-exports it: no React, no next/*, no
// node:*, no database.
//
// The gap it closes: Auth.js's proxy wrapper re-issues the session cookie on
// every answer (the rolling idle timeout), and signing out records nothing on
// the server. So a request sent just before Sign Out can be answered just
// after it, and its Set-Cookie puts a session that is still valid back into a
// browser whose page says "You have been signed out". That answer was decided
// before the sign-out, so no server can take it back. What the server can do
// is refuse the cookie when it is next used:
//
// 1. The sign-out answer sets a small HttpOnly cookie holding only a time.
// 2. Each session carries the time it signed in and the marker its browser
//    presented at that moment, both written once and kept through every
//    re-issue.
// 3. A session is over when the browser's marker is not the one it signed in
//    with: the hub's jwt callback returns null, and Auth.js answers signed out
//    and deletes the cookie itself.
//
// Recording the marker, rather than only comparing times, means the servers that
// run a hub need not agree on the time to better than five minutes. Further
// apart than that, a Sign Out may not hold (see endedBySignOut). Nothing clears
// the marker at sign-in, so there is no second place where the order of two
// cookies could go wrong.
//
// Since v0.56.0 the same wrapper can also hold a session's longest life and the
// hub's list of ended sessions (./ended-sessions). Both are off until a hub
// passes `endedSessions`.
//
// Since v0.57.1 it also keeps the newest sign-in when an older one's late answer
// has overwritten it (./newest-sign-in). Nothing in a hub's wiring changes for that.

import { ACCOUNT_CLAIM, NEWEST_SIGN_IN_COOKIE, accountOf, dropNewestSignIn, keepNewestSignIn, newerSignIn } from "./newest-sign-in";
import { SESSION_ID_CLAIM, endedSessionsReader, pastLongestLife, type EndedSessionsCheck } from "./ended-sessions";

/** The cookie the sign-out answer sets. Its value is a time in ms, nothing about the person. */
export const SIGNED_OUT_AT_COOKIE = "sequel.signed-out-at";

/** The claim holding when the session signed in, in ms. */
export const SIGNED_IN_AT_CLAIM = "signedInAt";

/** The claim holding the marker the browser presented at sign-in; absent when it had none. */
export const SIGNED_OUT_SEEN_CLAIM = "signedOutSeen";

/** 31 days: longer than the longest session a hub can set (720 hours), so a marker outlives every cookie it must refuse. */
export const SIGNED_OUT_AT_MAX_AGE_SECONDS = 31 * 24 * 60 * 60;

/** How far apart two servers' clocks may be. A marker further ahead than this is taken for a bad value. */
export const SIGNED_OUT_CLOCK_TOLERANCE_MS = 5 * 60_000;

/**
 * The marker's time, or null when there is none to act on: absent, not a plain
 * whole number, zero, or more than five minutes ahead of `now`. A marker that
 * can't be read is ignored, never treated as "signed out": refusing on it would
 * shut the browser out for as long as the cookie lives. The cookie is HttpOnly,
 * so only the person at the browser can spoil it.
 */
export function parseSignedOutAt(raw: string | null | undefined, now: number): number | null {
  if (typeof raw !== "string" || !/^\d{1,15}$/.test(raw)) return null;
  const at = Number(raw);
  return at > 0 && at <= now + SIGNED_OUT_CLOCK_TOLERANCE_MS ? at : null;
}

/** What a session says about its own sign-in; `unknown` because it comes from a token. */
export type SignInRecord = { signedInAt?: unknown; signedOutSeen?: unknown };

/**
 * True when a session is over because this browser signed out after it signed in.
 *
 * - No marker: never.
 * - The marker is the one the session signed in with: no. So a new sign-in is
 *   never refused by the marker it presented, whatever the clocks say.
 * - Any other marker: yes, unless the sign-in's time is more than five minutes
 *   later than it. That exception is for a sign-in that could not show its marker
 *   (the cookie was not sent, or could not be read): without it that browser
 *   would be shut out for as long as the marker lives. With it the person is back
 *   on the sign-in page for five minutes when the clocks agree, and up to about
 *   ten when the marker came from a server five minutes fast. Its price: a session
 *   signed in on a server whose clock is ahead of the one that signs it out, by
 *   more than five minutes plus the time it lasted, is not ended by that Sign Out,
 *   whether or not it recorded a marker.
 * - A session with no readable sign-in time (from before v0.54.0): yes, but only
 *   because there is a marker, so a release signs nobody out and an old session
 *   is still ended by its own Sign Out.
 */
export function endedBySignOut({ signedInAt, signedOutSeen }: SignInRecord, signedOutAt: number | null): boolean {
  if (signedOutAt === null || signedOutSeen === signedOutAt) return false;
  if (typeof signedInAt !== "number" || !Number.isFinite(signedInAt)) return true;
  return signedInAt <= signedOutAt + SIGNED_OUT_CLOCK_TOLERANCE_MS;
}

/**
 * The time to put in the marker. Always later than the marker it replaces, so
 * it is never the one a session signed in with.
 */
export function signOutStamp(now: number, previous: number | null): number {
  return previous === null ? now : Math.max(now, previous + 1);
}

/**
 * SameSite for the marker: the same as the hub's session cookie. "none" only
 * for a hub shown inside another site's frame, whose session cookie is "none"
 * too; a "lax" marker is not sent there and the check would be off without a
 * word.
 */
export type SignOutSameSite = "lax" | "none";

/**
 * The marker's Set-Cookie. No Domain, so it stays on this hub's host and never
 * reaches a sibling hub. "none" is always Secure: browsers drop it otherwise.
 */
export function signedOutAtCookie(at: number, { secure, sameSite = "lax" }: { secure: boolean; sameSite?: SignOutSameSite }): string {
  const none = sameSite === "none";
  return (
    `${SIGNED_OUT_AT_COOKIE}=${at}; Path=/; Max-Age=${SIGNED_OUT_AT_MAX_AGE_SECONDS}; HttpOnly; ` +
    `SameSite=${none ? "None" : "Lax"}${secure || none ? "; Secure" : ""}`
  );
}

/** The marker on a request's Cookie header; the latest one if it is there twice. */
export function signedOutAtFrom(cookieHeader: string | null, now: number): number | null {
  let latest: number | null = null;
  for (const part of (cookieHeader ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== SIGNED_OUT_AT_COOKIE) continue;
    const at = parseSignedOutAt(part.slice(eq + 1).trim(), now);
    if (at !== null && (latest === null || at > latest)) latest = at;
  }
  return latest;
}

export type HoldSignOutOptions = {
  /** Reads one cookie of the current request. On Next: `async (name) => (await cookies()).get(name)?.value`. */
  readCookie: (name: string) => string | null | undefined | Promise<string | null | undefined>;
  /**
   * Called when `readCookie` throws. The request is then judged as if there
   * were no marker (what every hub did before v0.54.0): throwing here would
   * make Auth.js end everybody's session. Also called when a new sign-in's copy
   * could not be kept (./newest-sign-in); that sign-in goes on. Default: console.error.
   */
  onError?: (error: unknown) => void;
  /**
   * Turns on ending sessions on the server (v0.56.0): each sign-in gets an id, and
   * a session is refused once it is seven days old. Left out, nothing changes.
   *
   * - The set-up the hub's server code uses passes the list, and a session that
   *   is on it is refused.
   * - The set-up `proxy.ts` uses passes `"proxy"`: the id is carried and the
   *   seven days hold, and nothing is read. The proxy may not be able to reach a
   *   database, and must not carry one.
   */
  endedSessions?: EndedSessionsCheck | "proxy";
};

/** The part of Auth.js's jwt callback arguments this reads. */
type JwtArgs = { token: object; account?: unknown; trigger?: string };

/** `account` and these triggers are passed on a sign-in only, never on a session read or an update. */
const isSignIn = ({ account, trigger }: JwtArgs) => account != null || trigger === "signIn" || trigger === "signUp";

/**
 * Wraps a hub's Auth.js `jwt` callback so a session this browser signed out of
 * is refused, also when a late answer has put its cookie back:
 *
 *   jwt: holdSignOut({ readCookie }, ({ token, profile }) => { …; return token; })
 *
 * On a sign-in it records the time and the marker. On every later call it
 * answers null (Auth.js then answers signed out and deletes the cookie) when the
 * session is over, and otherwise runs the hub's callback and carries the record
 * on, also when that callback builds a new token or an update tries to change
 * it. The hub's own null is kept, and so is an error it throws. The hub's
 * callback is not run for a refused session. `endedSessions` adds the longest
 * life and the hub's list of ended sessions.
 *
 * A session that a late answer put back over the same person's newer sign-in is
 * taken for that newer one, in every check here and in what the hub's callback
 * gets (./newest-sign-in). A session refused here takes the newer one's copy with it.
 */
export function holdSignOut<Args extends JwtArgs, Token extends object>(
  {
    readCookie,
    onError,
    endedSessions,
  }: HoldSignOutOptions,
  jwt: (args: Args) => Token | null | Promise<Token | null>,
): (args: Args) => Promise<Token | null> {
  const isEnded = endedSessions && endedSessions !== "proxy" ? endedSessionsReader(endedSessions) : null;
  return async (args) => {
    const session = await judge(args);
    // Only where this is known not to be the proxy (dropNewestSignIn says why).
    if (session === null && (isEnded || isSignIn(args))) await dropNewestSignIn();
    return session;
  };

  async function judge(args: Args): Promise<Token | null> {
    // A new sign-in never reads the copy: it would start from the last one's claims.
    const signingIn = isSignIn(args);
    let raw: string | null | undefined;
    let copy: string | null | undefined;
    try {
      raw = await readCookie(SIGNED_OUT_AT_COOKIE);
      if (!signingIn) copy = await readCookie(NEWEST_SIGN_IN_COOKIE);
    } catch (error) {
      if (onError) onError(error);
      else console.error("[session] signed-out marker could not be read; not checked", error);
    }
    const now = Date.now();
    // From here on it is the newer sign-in: every check below judges that one.
    const newer = await newerSignIn(args.token, copy, now);
    if (newer) args = { ...args, token: newer };
    const carried = args.token as Record<string, unknown>;
    const record: SignInRecord = signingIn
      ? // Recorded even when it is too far ahead to act on: it may come within reach later.
        { signedInAt: now, signedOutSeen: parseSignedOutAt(raw, Infinity) ?? undefined }
      : { signedInAt: carried[SIGNED_IN_AT_CLAIM], signedOutSeen: carried[SIGNED_OUT_SEEN_CLAIM] };
    if (!signingIn) {
      if (endedBySignOut(record, parseSignedOutAt(raw, now))) return null;
      if (endedSessions && pastLongestLife(record.signedInAt, now)) return null;
      if (await isEnded?.(carried)) return null;
    }
    // Made at sign-in and never given to an older session, which goes by its `sub`.
    const id = endedSessions && (signingIn ? crypto.randomUUID() : carried[SESSION_ID_CLAIM]);
    const account = signingIn ? accountOf(args.account) : carried[ACCOUNT_CLAIM];

    const token = await jwt(args);
    if (token === null) return null;
    const { [SIGNED_IN_AT_CLAIM]: _at, [SIGNED_OUT_SEEN_CLAIM]: _seen, [ACCOUNT_CLAIM]: _account, ...rest } = token as Record<string, unknown>;
    if (endedSessions) delete rest[SESSION_ID_CLAIM];
    const session = {
      ...rest,
      ...(id !== undefined && { [SESSION_ID_CLAIM]: id }),
      ...(record.signedInAt !== undefined && { [SIGNED_IN_AT_CLAIM]: record.signedInAt }),
      ...(record.signedOutSeen !== undefined && { [SIGNED_OUT_SEEN_CLAIM]: record.signedOutSeen }),
      ...(account !== undefined && { [ACCOUNT_CLAIM]: account }),
    } as Token;
    if (signingIn) {
      await keepNewestSignIn(session, parseSignedOutAt(raw, now), onError ?? ((error) => console.error("[session] this sign-in could not be kept beside the one it follows", error)));
    }
    return session;
  }
}
