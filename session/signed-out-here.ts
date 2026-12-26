// "Signed out here" (DESIGN-CONVENTIONS §4 "Sign Out holds", v0.58.0). Pure,
// like ./policy, which re-exports it: no React, no next/*, no node:*, and no
// sign-in library. The hub hands its library's own cookie reader in.
//
// An answer that was on its way when a person pressed Sign Out can put the old
// session cookie back. holdSignOut refuses that session, so the proxy answers
// signed out, and with `sayEnded` the sign-in page would then say "Your session
// has ended", as if somebody else had ended it, to a person who has just signed
// out. This tells the two apart for that sentence, and changes nothing else: the
// request is refused before it is asked.
//
// Four hubs, six by the release, each kept this as a file of their own; it is lifted as it
// was, with the library's reader and the secret as parameters.

import { AUTHJS_SESSION_COOKIE } from "./newest-sign-in";
import { endedBySignOut, signedOutAtFrom, type SignInRecord } from "./signed-out-marker";

export type SignedOutHereOptions = {
  /**
   * The sign-in library's reader of a request's session cookie: `getToken` from
   * "next-auth/jwt". It is called with `{ req: { headers }, secret, secureCookie,
   * logger }` (a logger that says nothing: a cookie that can't be read is an
   * everyday thing here) and answers the session's claims, or null.
   */
  getToken: (params: never) => Promise<unknown>;
  /** What the hub's sessions are sealed with, as the hub passes it to the library: one secret or a list. With none, the answer is no. */
  secret: string | string[] | undefined;
  /** The session cookie's names, when they are not Auth.js's. Only used to tell a `__Secure-` cookie. */
  sessionCookie?: RegExp;
  /** The time, for a test. Default: now. */
  now?: number;
};

/**
 * Whether the session cookie this request still carries is one its own browser
 * signed out of: there is a signed-out marker, the cookie opens, and the
 * session did not sign in with that marker (endedBySignOut). In the proxy:
 *
 *   return signedOutResponse(req, { sayEnded: !(await signedOutHere(req, { getToken, secret })) });
 *
 * No marker, no secret, no session cookie or one that can't be opened: no. Never
 * throws.
 */
export async function signedOutHere(
  req: Pick<Request, "headers">,
  { getToken, secret, sessionCookie = AUTHJS_SESSION_COOKIE, now = Date.now() }: SignedOutHereOptions,
): Promise<boolean> {
  const cookie = req.headers.get("cookie");
  const signedOutAt = signedOutAtFrom(cookie, now);
  if (signedOutAt === null || !secret || (Array.isArray(secret) && secret.length === 0)) return false;
  const secureCookie = cookieNames(cookie).some((name) => sessionCookie.test(name) && name.startsWith("__Secure-"));
  const quiet = { error() {}, warn() {}, debug() {} };
  let token: unknown = null;
  try {
    token = await (getToken as (params: unknown) => Promise<unknown>)({ req: { headers: req.headers }, secret, secureCookie, logger: quiet });
  } catch {
    return false;
  }
  return typeof token === "object" && token !== null && endedBySignOut(token as SignInRecord, signedOutAt);
}

/** The names of the cookies that have a value (as ./policy's sessionCookieNames reads them). */
function cookieNames(cookieHeader: string | null): string[] {
  return (cookieHeader ?? "").split(";").map((part) => /^\s*([^=]+?)\s*=\s*\S/.exec(part)?.[1] ?? "").filter(Boolean);
}
