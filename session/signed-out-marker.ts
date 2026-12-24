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
// 2. Each session carries the time it signed in, stamped once and kept through
//    every re-issue.
// 3. A session that did not sign in AFTER the marker's time is over: the
//    hub's jwt callback returns null, and Auth.js answers signed out and
//    deletes the cookie itself.
//
// Comparing times needs no step that clears the marker at sign-in, so there is
// no second place where the order of two cookies could go wrong.

/** The cookie the sign-out answer sets. Its value is a time in ms, nothing about the person. */
export const SIGNED_OUT_AT_COOKIE = "sequel.signed-out-at";

/** The claim holding when the session signed in, in ms. */
export const SIGNED_IN_AT_CLAIM = "signedInAt";

/** 31 days: longer than the longest session a hub can set (720 hours), so a marker outlives every cookie it must refuse. */
export const SIGNED_OUT_AT_MAX_AGE_SECONDS = 31 * 24 * 60 * 60;

/** How far ahead of this server's clock a marker may be before it is taken for a bad value. */
export const SIGNED_OUT_AT_MAX_AHEAD_MS = 5 * 60_000;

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
  return at > 0 && at <= now + SIGNED_OUT_AT_MAX_AHEAD_MS ? at : null;
}

/**
 * True when a session is over because this browser signed out at or after the
 * session's sign-in. No marker: never. A session with no readable sign-in time
 * (from before v0.54.0) is over only where there is a marker, so a release
 * signs nobody out and an old session is still ended by its own Sign Out.
 */
export function endedBySignOut(signedInAt: unknown, signedOutAt: number | null): boolean {
  if (signedOutAt === null) return false;
  if (typeof signedInAt !== "number" || !Number.isFinite(signedInAt)) return true;
  return signedInAt <= signedOutAt;
}

/**
 * The time to stamp on a sign-in. A browser that presents a marker while
 * signing in signed out first, whatever the two servers' clocks say, so the
 * stamp is always later than the marker: a sign-in in the same millisecond, or
 * on a server whose clock runs behind, works the first time.
 */
export function signInStamp(now: number, signedOutAt: number | null): number {
  return signedOutAt === null ? now : Math.max(now, signedOutAt + 1);
}

/**
 * The time to put in the marker. Never earlier than just after the marker it
 * replaces, so a session stamped by `signInStamp` ahead of this server's clock
 * is still ended by the next Sign Out.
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
   * make Auth.js end everybody's session. Default: console.error.
   */
  onError?: (error: unknown) => void;
};

/** The part of Auth.js's jwt callback arguments this reads. */
type JwtArgs = { token: object; account?: unknown; trigger?: string };

/**
 * Wraps a hub's Auth.js `jwt` callback so a session this browser signed out of
 * is refused, whatever cookie the browser holds:
 *
 *   jwt: holdSignOut({ readCookie }, ({ token, profile }) => { …; return token; })
 *
 * On a sign-in it stamps the time. On every later call it answers null (Auth.js
 * then answers signed out and deletes the cookie) when the session is over, and
 * otherwise runs the hub's callback and carries the stamp on, also when that
 * callback builds a new token or an update tries to change it. The hub's own
 * null is kept. The hub's callback is not run for a refused session.
 */
export function holdSignOut<Args extends JwtArgs, Token extends object>(
  { readCookie, onError = (error) => console.error("[session] signed-out marker could not be read; not checked", error) }: HoldSignOutOptions,
  jwt: (args: Args) => Token | null | Promise<Token | null>,
): (args: Args) => Promise<Token | null> {
  return async (args) => {
    const now = Date.now();
    let signedOutAt: number | null = null;
    try {
      signedOutAt = parseSignedOutAt(await readCookie(SIGNED_OUT_AT_COOKIE), now);
    } catch (error) {
      onError(error);
    }
    // `account` and these triggers are passed on a sign-in only, never on a
    // session read or an update.
    const signingIn = args.account != null || args.trigger === "signIn" || args.trigger === "signUp";
    const carried = (args.token as Record<string, unknown>)[SIGNED_IN_AT_CLAIM];
    if (!signingIn && endedBySignOut(carried, signedOutAt)) return null;
    const signedInAt = signingIn ? signInStamp(now, signedOutAt) : carried;

    const token = await jwt(args);
    if (token === null) return null;
    const { [SIGNED_IN_AT_CLAIM]: _theirs, ...rest } = token as Record<string, unknown>;
    return (signedInAt === undefined ? rest : { ...rest, [SIGNED_IN_AT_CLAIM]: signedInAt }) as Token;
  };
}
