// The leftover of a Sign Out (DESIGN-CONVENTIONS §4 "Sign Out waits for a save
// under way", v0.62.1). Used by ./policy's signOutRoute, whose comment has the
// table of cases. Pure: no React, no next/*, and no sign-in library: the hub
// hands its library's own cookie reader in, as for ./signed-out-here.
//
// An ordinary held Sign Out posts twice: the form, then a request sent as the
// page goes. The second is a leftover: the first has done its work. It normally
// arrives with no session cookie, and changes nothing. But a late answer to an
// older request can put the ENDED session's cookie back first. The leftover then
// carried a session, so it acted: its answer deleted the session cookie by name
// and moved the signed-out time, and somebody who had signed in meanwhile was
// signed out, on the plain sign-in page, though nobody had pressed Sign Out.
//
// So the session in it is opened. When this browser's signed-out time has ended
// that very session already, the request changes no cookie. Every doubt acts, as
// before: a session that may still be live must never outlast a Sign Out.

import { AUTHJS_SESSION_COOKIE, NEWEST_SIGN_IN_COOKIE } from "./newest-sign-in";
import type { SignedOutHereOptions } from "./signed-out-here";
import { SIGNED_OUT_AT_COOKIE, endedBySignOut, type SignInRecord } from "./signed-out-marker";

/** What a hub hands `signOutRoute` so that it can tell a leftover. All three, or none: without them a leftover that carries a session acts, as before v0.62.1. */
export type LeftoverSignOutOptions = {
  /** The sign-in library's reader of a request's session cookie: `getToken` from "next-auth/jwt". */
  getToken: SignedOutHereOptions["getToken"];
  /** What the hub's sessions are sealed with, as the hub passes it to the library: one secret or a list. */
  secret: SignedOutHereOptions["secret"];
  /**
   * Writes the leftover's session on the hub's list of ended sessions: the same
   * function as the library's `signOut` event, `recordSignOut(store)`. This
   * browser refuses that session already; the list is what ends a copy of its
   * cookie anywhere else. `null` only for a hub that has no such list.
   */
  recordEnded: ((message: { token: object }) => Promise<unknown>) | null;
};

/** The names the library's reader opens. */
const READ_BY_THE_LIBRARY = ["authjs.session-token", "__Secure-authjs.session-token"];

const quiet = { error() {}, warn() {}, debug() {} };

/**
 * The session this request carries, opened, when the browser's signed-out time
 * has ended it already; null in every other case, and then the sign-out acts.
 * All of these must hold:
 *
 * - One signed-out time on the request, and `signedOutAt` is it.
 * - One session cookie (its chunks are one), under a name the library's reader
 *   opens, and no name twice: which one another reader takes is not known here.
 * - No kept copy of a newer sign-in: with one, that is who the browser is.
 * - It opens, and says when it signed in.
 * - That was at or before the signed-out time, with no allowance for clocks that
 *   differ, and it did not sign in with that time.
 *
 * Never throws.
 */
export async function endedSessionIn(
  cookieHeader: string | null,
  signedOutAt: number,
  { getToken, secret }: LeftoverSignOutOptions,
  sessionCookie: RegExp = AUTHJS_SESSION_COOKIE,
): Promise<object | null> {
  if (!cookieHeader || !secret || secret.length === 0) return null;
  const names = cookieHeader.split(";").map((part) => /^\s*([^=]+?)\s*=/.exec(part)?.[1] ?? "");
  if (names.filter((name) => name === SIGNED_OUT_AT_COOKIE).length !== 1 || names.includes(NEWEST_SIGN_IN_COOKIE)) return null;
  const sessions = names.filter((name) => sessionCookie.test(name) || AUTHJS_SESSION_COOKIE.test(name));
  const [cookie, ...others] = new Set(sessions.map((name) => name.replace(/\.\d+$/, "")));
  if (others.length > 0 || !READ_BY_THE_LIBRARY.includes(cookie) || new Set(sessions).size !== sessions.length) return null;

  let token: unknown;
  try {
    // The cookies alone: the library's reader would also take a session from an Authorization header.
    const req = { headers: new Headers({ cookie: cookieHeader }) };
    token = await (getToken as (params: unknown) => Promise<unknown>)({ req, secret, secureCookie: cookie.startsWith("__Secure-"), logger: quiet });
  } catch {
    return null;
  }
  if (typeof token !== "object" || token === null) return null;
  const { signedInAt } = token as SignInRecord;
  if (typeof signedInAt !== "number" || !Number.isFinite(signedInAt) || signedInAt > signedOutAt) return null;
  return endedBySignOut(token as SignInRecord, signedOutAt) ? token : null;
}
