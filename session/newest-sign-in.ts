// The newest sign-in wins in this browser (DESIGN-CONVENTIONS §4 "A newer
// sign-in wins", v0.57.1). Used by ./signed-out-marker and ./ended-sessions; a
// hub imports nothing from here.
//
// The gap it closes: someone can sign in again while their sign-in is still good
// (Sign In Again in the last hour, or a sign-in page open in another tab). Every
// answer re-issues the session cookie it was asked with, so an answer to a
// request sent before the new sign-in can land after it and put the older
// sign-in's cookie over the newer one's. That answer was decided before the new
// sign-in, so no server can take it back, and what it overwrote is gone from the
// browser. So the newer sign-in is kept in a second place that nothing else writes:
//
// 1. A sign-in made by a browser that still holds a session cookie, or signed out
//    in the last day, sets a second HttpOnly cookie on the same answer: a sealed
//    copy of that sign-in's session. The callback writes it and nothing re-issues
//    it, so no late answer can.
// 2. When a request comes with an older session than the copy, holdSignOut goes
//    on with the copy's in its place, and the library re-issues the newer
//    sign-in under its own cookie as it always does.
//
// The copy is never a session by itself: the library asks only when the browser
// sent a session cookie that is still good, so the idle limit holds, and the
// copy's own sign-in time holds the seven days. It lasts a day, and Sign Out
// deletes it. Any other sign-in has no older session to lose to, and sets none.
//
// Not closed: a late answer that DELETES the cookie, made when an older session
// had just ended. The person signs in once more, as before.

/** The second cookie. Sealed: the page and the person can't read it, and no one can write one. */
export const NEWEST_SIGN_IN_COOKIE = "sequel.newest-sign-in";

/**
 * A day. The copy must outlive the older cookie a late answer can leave behind,
 * and that dies at the hub's idle limit (8 hours unless a hub sets another).
 */
export const NEWEST_SIGN_IN_MAX_AGE_SECONDS = 24 * 60 * 60;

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

/**
 * Called with a new sign-in's session, on the answer that sets it. `signedOutAt`
 * is this browser's last Sign Out. Never throws: without the copy the sign-in
 * works as it did before this release.
 */
export async function keepNewestSignIn(token: object, signedOutAt: number | null, onError: (error: unknown) => void): Promise<void> {
  let jar: Awaited<ReturnType<typeof requestCookies>>;
  let names: string[];
  try {
    jar = await requestCookies();
    names = jar.getAll().map(({ name }) => name);
  } catch {
    return; // Not inside a request (a unit test): holdSignOut's own reader has reported it.
  }
  const justSignedOut = signedOutAt !== null && Date.now() - signedOutAt < NEWEST_SIGN_IN_MAX_AGE_SECONDS * 1000;
  if (!justSignedOut && !names.some((name) => AUTHJS_SESSION_COOKIE.test(name))) return;
  try {
    // The library's own `picture` is a photo as text, and could fill the cookie by itself.
    const { picture: _photo, ...claims } = token as Claims;
    const value = await seal(claims);
    if (value.length > LONGEST_VALUE) throw new Error(`the session is too large to keep a copy of (${value.length} characters)`);
    // As the library's own are: its cookies for the trip are always on this request.
    const secure = names.some((name) => name.startsWith("__Secure-"));
    jar.set(NEWEST_SIGN_IN_COOKIE, value, {
      httpOnly: true,
      path: "/",
      maxAge: NEWEST_SIGN_IN_MAX_AGE_SECONDS,
      // Sent wherever the session cookie may be, a frame in another site included,
      // so no hub has to say which it is. By itself it opens nothing: the session
      // cookie's own SameSite decides. Browsers refuse "none" without Secure.
      sameSite: secure ? "none" : "lax",
      secure,
    });
  } catch (error) {
    onError(error);
  }
}

/** The copy's session when it signed in after this one did; null when there is none, it can't be read, or it is a day old. */
export async function newerSignIn(token: object, copy: string | null | undefined, now: number): Promise<Claims | null> {
  if (!copy) return null;
  const kept = await open(copy);
  const at = kept?.signedInAt;
  if (!kept || typeof at !== "number" || now - at >= NEWEST_SIGN_IN_MAX_AGE_SECONDS * 1000) return null;
  const { signedInAt } = token as Claims;
  return typeof signedInAt === "number" && signedInAt >= at ? null : kept;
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
