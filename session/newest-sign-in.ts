// The newest sign-in wins in this browser (DESIGN-CONVENTIONS §4 "A newer
// sign-in wins", v0.57.1). Used by ./signed-out-marker, ./ended-sessions and
// ./policy; a hub imports nothing from here.
//
// The gap it closes: someone can sign in again while their sign-in is still good
// (Sign In Again in the last hour, or a sign-in page open in another tab). Every
// answer re-issues the session cookie it was asked with, so an answer to a
// request sent before the new sign-in can land after it and put the older
// sign-in's cookie over the newer one's. That answer was decided before the new
// sign-in, so no server can take it back, and what it overwrote is gone from the
// browser. So the newer sign-in is kept in a second place for ten minutes:
//
// 1. A sign-in made by a browser that still holds a session cookie, or signed out
//    in the last ten minutes, sets a second HttpOnly cookie on the same answer: a
//    sealed copy of that sign-in's session. The callback writes it and nothing
//    re-issues it, so no late answer can.
// 2. When a request comes with the cookie a late answer left, holdSignOut goes on
//    with the copy's session in its place, and the library re-issues the newer
//    sign-in under its own cookie as it always does.
//
// What counts as a late answer's cookie is narrow (newerSignIn): the same person,
// an earlier sign-in, sealed no later than about the new sign-in. Another
// person's session is answered as that person's, never as the copy's.
//
// The copy is never a session by itself. The library asks only when the browser
// sent a session cookie that is still good, and the copy counts neither past ten
// minutes nor past the hub's idle limit, whichever is shorter. It goes when the
// session does, wherever this package can write a cookie.

/** The second cookie. Sealed: the page and the person can't read it, and no one can write one. */
export const NEWEST_SIGN_IN_COOKIE = "sequel.newest-sign-in";

/**
 * Ten minutes, held by the time inside the seal and not only by the cookie's own
 * end. A late answer lands within seconds of the sign-in, and a hosting platform
 * stops a request long before this; the longest idle limit is no reason to keep a
 * person's claims in the browser for longer.
 */
export const NEWEST_SIGN_IN_MAX_AGE_SECONDS = 10 * 60;

/**
 * How long after the new sign-in a late answer's cookie may have been sealed: a
 * request already running, and servers whose clocks differ. A session still being
 * re-issued after that is in use, and is no late answer.
 */
export const LATE_ANSWER_SEALED_WITHIN_MS = 5 * 60_000;

/** The claim holding the identity provider's own id for the account: the same at every sign-in, unlike `sub`. */
export const ACCOUNT_CLAIM = "signedInAs";

/** Auth.js session cookies (all chunks, secure-prefixed or not). */
export const AUTHJS_SESSION_COOKIE = /^(__Secure-)?(authjs|next-auth)\.session-token(\.\d+)?$/;

/** What fits one cookie in every browser, with its name and attributes. */
const LONGEST_VALUE = 3_900;

type Claims = Record<string, unknown>;

/**
 * Next's cookies for this request. Loaded when called: this file is reached from
 * browser code too, by way of ./policy, and must not bring next/headers with it.
 */
const requestCookies = async () => (await import("next/headers")).cookies();

/** The account of a sign-in, from what the library hands the `jwt` callback; undefined when it does not say. */
export function accountOf(account: unknown): string | undefined {
  const { provider, providerAccountId: id } = (account ?? {}) as { provider?: unknown; providerAccountId?: unknown };
  return typeof id === "string" && id ? `${String(provider)}:${id}` : undefined;
}

/**
 * Called with a new sign-in's session, on the answer that sets it. `signedOutAt`
 * is this browser's last Sign Out. Any copy already there is replaced, or cleared
 * when this session can't be kept. Never throws: without the copy the sign-in
 * works as it did before this release.
 */
export async function keepNewestSignIn(token: object, signedOutAt: number | null, onError: (error: unknown) => void): Promise<void> {
  let jar: Awaited<ReturnType<typeof requestCookies>>;
  let names: string[];
  try {
    jar = await requestCookies();
    names = jar.getAll().filter(({ value }) => value).map(({ name }) => name);
  } catch {
    return; // Not inside a request (a unit test): holdSignOut's own reader has reported it.
  }
  const justSignedOut = signedOutAt !== null && Date.now() - signedOutAt < NEWEST_SIGN_IN_MAX_AGE_SECONDS * 1000;
  if (!justSignedOut && !names.some((name) => name === NEWEST_SIGN_IN_COOKIE || AUTHJS_SESSION_COOKIE.test(name))) return;
  try {
    // The library's own `picture` is a photo as text, and could fill the cookie by itself.
    const { picture: _photo, ...claims } = token as Claims;
    const value = await seal(claims);
    if (value.length > LONGEST_VALUE) throw new Error(`the session is too large to keep a copy of (${value.length} characters)`);
    jar.set(NEWEST_SIGN_IN_COOKIE, value, {
      httpOnly: true,
      path: "/",
      maxAge: NEWEST_SIGN_IN_MAX_AGE_SECONDS,
      sameSite: "lax",
      // As the library's own are: its cookies for the trip are always on this request.
      secure: names.some((name) => name.startsWith("__Secure-")),
    });
  } catch (error) {
    await dropNewestSignIn();
    onError(error);
  }
}

/**
 * Deletes the copy, where the request has one and this code may write a cookie: a
 * route or a Server Action, not a page. Never called in the proxy, where Next
 * would put this in place of every other cookie on the answer; bypassOnSignOut
 * does it there.
 */
export async function dropNewestSignIn(): Promise<void> {
  try {
    const jar = await requestCookies();
    // By `expires`: Next can write a cookie out anew without a Max-Age of 0.
    if (jar.get(NEWEST_SIGN_IN_COOKIE)) jar.set(NEWEST_SIGN_IN_COOKIE, "", { httpOnly: true, path: "/", expires: new Date(0), sameSite: "lax" });
  } catch {
    // A page, or no request: the proxy deletes it on a later one, or its ten minutes do.
  }
}

const number = (value: unknown): number => (typeof value === "number" ? value : NaN);

/**
 * The copy's session, when the one the browser sent is what a late answer left
 * behind; null otherwise, and whenever either lacks a time or an account id (a
 * session from before v0.57.1 has no account id). `token` is the opened session
 * cookie, with the library's own `iat` and `exp`.
 */
export async function newerSignIn(token: object, copy: string | null | undefined, now: number): Promise<Claims | null> {
  const kept = copy ? await open(copy) : null;
  if (!kept) return null;
  const { signedInAt, iat, exp, [ACCOUNT_CLAIM]: account } = token as Claims;
  const at = number(kept.signedInAt);
  // A comparison with a time that can't be read is false, so each must hold.
  const samePerson = typeof account === "string" && account === kept[ACCOUNT_CLAIM];
  const earlier = number(signedInAt) < at;
  const sealedByThen = number(iat) * 1000 <= at + LATE_ANSWER_SEALED_WITHIN_MS;
  const idleSeconds = number(exp) - number(iat); // the hub's own idle limit
  const alive = now - at < Math.min(NEWEST_SIGN_IN_MAX_AGE_SECONDS, idleSeconds) * 1000;
  return samePerson && earlier && sealedByThen && alive ? kept : null;
}

/** The same for code with no reader of its own: the library's sign-out event. */
export async function newerSignInHere(token: object, now: number): Promise<Claims | null> {
  try {
    return await newerSignIn(token, (await requestCookies()).get(NEWEST_SIGN_IN_COOKIE)?.value, now);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The seal: AES-GCM, under a key worked out from the secret the library seals
// its own cookie with, for this use only.

async function sealingKey(): Promise<CryptoKey> {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET; // the library's own order
  if (!secret) throw new Error("AUTH_SECRET is not set");
  const text = new TextEncoder();
  const from = await crypto.subtle.importKey("raw", text.encode(secret), "HKDF", false, ["deriveKey"]);
  const how = { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: text.encode(NEWEST_SIGN_IN_COOKIE) };
  return crypto.subtle.deriveKey(how, from, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function seal(claims: Claims): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealingKey(), new TextEncoder().encode(JSON.stringify(claims)));
  const bytes = [...iv, ...new Uint8Array(sealed)];
  return btoa(bytes.map((byte) => String.fromCharCode(byte)).join("")).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** Null for anything this hub did not seal, or sealed under another secret. */
async function open(value: string): Promise<Claims | null> {
  try {
    const bytes = Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, await sealingKey(), bytes.slice(12));
    return JSON.parse(new TextDecoder().decode(plain)) as Claims;
  } catch {
    return null;
  }
}
