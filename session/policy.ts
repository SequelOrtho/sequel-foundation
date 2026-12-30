// Session-end policy (DESIGN-CONVENTIONS §4 "Signing out and ended sessions").
// Pure and framework-light on purpose: proxy.ts imports this file, so it uses
// only the Web Fetch API (Request/Response/Headers) — no React, no next/*,
// no node:* — and every hub on Auth.js, or on its own session cookie, can use it.
//
// The rules it encodes came from real dead ends (Project Hub, Oct 2026):
//
// 1. Sign Out is a plain HTML form POST to a stable route (/auth/sign-out),
//    never a Server Action. A Server Action's id changes on every deploy and
//    the action only exists on the page that rendered it, so a tab left open
//    across a deploy — or a click after the session already expired, when the
//    proxy bounced the action POST to the sign-in page — failed with "Server
//    Action … was not found on the server" and an error screen.
// 2. The sign-out response is a full-page 303 with a RELATIVE Location, so the
//    browser stays on the host it is on (behind Netlify a route handler can see
//    the deploy permalink as its host) and the client router cache is discarded.
//    It also sends Clear-Site-Data: "cache" so Back cannot show a cached
//    signed-in page.
// 3. When the session is gone, the proxy answers each kind of request in the
//    shape its caller can handle: a page gets a redirect to sign-in that comes
//    back to the same page; a fetch to /api/* gets a 401 JSON error (a redirect
//    there hands fetch() an HTML sign-in page, which fails as "Unexpected token
//    '<'"); a Server Action gets Next's own x-action-redirect header, so the
//    client router does a full navigation to sign-in instead of throwing "An
//    unexpected response was received from the server".
// 4. The proxy adds no session cookie to an answer that sets or ends a session
//    (bypassOnSignOut).
// 5. A session this browser signed out of is refused, also when a late answer
//    puts its cookie back (./signed-out-marker).
// 6. The sign-in button is a plain form POST to a fixed address too
//    (/auth/signin/start), for rule 1's reason: as a Server Action it did
//    nothing in a tab left open across a deploy (v0.55.0).
// 7. A hub that keeps a list of ended sessions refuses what is on it, and any
//    session seven days after its sign-in (./ended-sessions, v0.56.0).
// 8. A sign-in made while the same person's older one is still good wins over it,
//    also when a late answer puts the older one's cookie back (./newest-sign-in,
//    v0.57.1).
// 9. A person who signed out is not told that their session "has ended": the
//    proxy asks signedOutHere before it says so (./signed-out-here, v0.58.0).

import { endedSessionIn, type LeftoverSignOutOptions } from "./leftover-sign-out";
import { AUTHJS_SESSION_COOKIE, NEWEST_SIGN_IN_COOKIE } from "./newest-sign-in";
import { isOwnPath } from "./own-path";
import { isOwnHost, pressFrom } from "./own-site";
import { signOutStamp, signedOutAtCookie, signedOutAtFrom, type SignOutSameSite } from "./signed-out-marker";

// Sign Out holds in this browser: the marker cookie and the jwt wrapper (rule 5).
export * from "./signed-out-marker";
// Whether a refused session is one this browser signed out of (rule 9).
export { signedOutHere } from "./signed-out-here";
export type { SignedOutHereOptions } from "./signed-out-here";
export type { LeftoverSignOutOptions } from "./leftover-sign-out";
// Lets a refused call arrive whole, so the page's record of it has its status (v0.58.0).
export { REFUSAL_BODY_WAIT_MS, settleRefusal } from "./refused-call";
// Ending a session on the server (rule 7). The reader is holdSignOut's own.
export {
  ERASE_ENDED_SESSIONS_AFTER_SECONDS,
  LONGEST_SESSION_SECONDS,
  SESSION_ID_CLAIM,
  END_PERSON_WRITE_LIMIT_MS,
  ENDED_SESSIONS_READ_LIMIT_MS,
  EndedSessionsReadTimeout,
  SIGN_OUT_WRITE_LIMIT_MS,
  endPersonSessions,
  eraseEndedSessionsBefore,
  recordSignOut,
  withSecondsLeft,
} from "./ended-sessions";
export type { EndedSession, EndedSessionReason, EndedSessionStore, EndedSessionsCheck } from "./ended-sessions";
// The read of the list over connections of its own (v0.60.0). No driver here: the hub hands in its pool.
export { ENDED_SESSIONS_READ_POOL, endedSessionsRead } from "./ended-sessions-read";
export type { EndedSessionsPool } from "./ended-sessions-read";

export const SIGN_IN_PATH = "/auth/signin";
/** Where the sign-in button's form posts (signInStartRoute). Never moved: a page from an older release still posts here. */
export const SIGN_IN_START_PATH = "/auth/signin/start";
/** The hidden field carrying the page to come back to, on the sign-in form as on SessionWatch's. */
export const CALLBACK_URL_FIELD = "callbackUrl";
export const SIGN_OUT_PATH = "/auth/sign-out";
export const SIGNED_OUT_PATH = "/auth/signin?signedOut=1";
/** On the sign-out address when the sign-out was sent as the page went (SignOutForm, v0.58.3): `?page-went=1`. */
export const SIGN_OUT_AS_PAGE_WENT_PARAM = "page-went";
/** Its value when the form had already been posted (v0.62.1): `?page-went=posted`. A tab closed during the wait says `1`. */
export const SIGN_OUT_ALREADY_POSTED = "posted";

// BroadcastChannel name SignOutForm posts to and SessionWatch listens on, so a
// sign-out in one tab tells the hub's other open tabs at once.
export const SESSION_CHANNEL = "sequel-session";

export const SESSION_ENDED_MESSAGE = "Your session has ended. Sign in again to continue.";
/** On the sign-in page's address when a session was refused, not merely absent: the page then shows SESSION_ENDED_MESSAGE (v0.56.0). */
export const SESSION_ENDED_PARAM = "ended";

// Query params that must never ride a callbackUrl: _rsc is Next's per-request
// cache buster on client-side navigations (an RSC fetch that the proxy turned
// into a sign-in redirect would otherwise carry it back after sign-in).
const STRIPPED_PARAMS = ["_rsc"];

// A post-sign-in destination the hub can safely send someone to: same-origin
// path only (no scheme, no protocol-relative "//", no backslash tricks), not an
// API or auth route (landing on raw JSON or back on the sign-in page is a dead
// end of its own). Anything else falls back.
export function safeCallbackUrl(raw: string | null | undefined, fallback = "/"): string {
  if (typeof raw !== "string" || !isOwnPath(raw)) return fallback;
  let url: URL;
  try {
    url = new URL(raw, "http://local.invalid");
  } catch {
    return fallback;
  }
  if (url.host !== "local.invalid") return fallback;
  const path = url.pathname;
  if (path === "/api" || path.startsWith("/api/") || path === "/auth" || path.startsWith("/auth/")) {
    return fallback;
  }
  for (const p of STRIPPED_PARAMS) url.searchParams.delete(p);
  const search = url.searchParams.toString();
  const result = path + (search ? `?${search}` : "") + url.hash;
  return isOwnPath(result) ? result : fallback;
}

// The sign-in page URL that returns to `pathAndSearch` afterwards (relative).
// `ended` marks it for the "Your session has ended" message (SESSION_ENDED_PARAM).
export function signInHref(pathAndSearch?: string | null, { ended = false }: { ended?: boolean } = {}): string {
  const page = ended ? `${SIGN_IN_PATH}?${SESSION_ENDED_PARAM}=1` : SIGN_IN_PATH;
  return withCallback(page, safeCallbackUrl(pathAndSearch, ""));
}

export type SignedOutRequestKind = "api" | "action" | "page";

type HeaderReader = { get(name: string): string | null };

// How the proxy should answer a request that arrived without a session.
// A browser navigation (typing the URL, a download link to /api/export/…)
// is a page even under /api/: it should land on sign-in, not on raw JSON.
export function signedOutRequestKind(pathname: string, headers: HeaderReader): SignedOutRequestKind {
  const navigation = headers.get("sec-fetch-mode") === "navigate";
  if (!navigation && (pathname === "/api" || pathname.startsWith("/api/"))) return "api";
  if (headers.get("next-action")) return "action";
  return "page";
}

const NO_STORE = "no-store";

/**
 * Cache-Control on the 401 a signed-out `/api/` call gets (since v0.58.0; it was
 * "no-store"). A page that looks only at a refused call's status never reads its
 * body, and Chromium does not report an unread "no-store" answer to the page as
 * finished, so `<SessionWatch recheckOnRefusal>` never heard of it. An answer the
 * browser may keep is reported. A 401 is still never reused: the browser asks
 * again every time, also on Back, and "private" keeps it out of shared caches.
 * The body says nothing about anyone. A hub's own signed-out 401 for an `/api/`
 * call uses this too.
 *
 * For a 401 only. A 403 kept this way is shown again on Back with no request to
 * the server, also after access was given back (seen in Chromium): a 403 stays
 * "no-store", and its caller passes it through settleRefusal, which works with
 * "no-store".
 */
export const REFUSED_API_CACHE_CONTROL = "private, no-cache";

// The proxy's answer to a signed-out request (rule 3 above). The redirect
// Location is absolute on the request's own origin: Next's proxy rejects a
// relative Location ("Invalid URL" → 500), and the proxy sees the public host
// (unlike route handlers behind Netlify — see signOutRoute).
//
// With `sayEnded`, a request that still carries a session cookie goes to the
// sign-in page's "Your session has ended" state: the hub refused that session.
// An idle session has no cookie left and gets the plain page, as before.
export function signedOutResponse(
  req: Pick<Request, "url" | "method" | "headers">,
  { sayEnded = false, sessionCookie }: { sayEnded?: boolean; sessionCookie?: RegExp } = {},
): Response {
  const url = new URL(req.url);
  const kind = signedOutRequestKind(url.pathname, req.headers);
  if (kind === "api") {
    return new Response(JSON.stringify({ error: SESSION_ENDED_MESSAGE, signIn: SIGN_IN_PATH }), {
      status: 401,
      headers: { "content-type": "application/json", "cache-control": REFUSED_API_CACHE_CONTROL },
    });
  }
  // For an action (and an RSC navigation) the page the person is on is the
  // request path itself; come back there after sign-in.
  const ended = sayEnded && sessionCookieNames(req.headers.get("cookie"), sessionCookie).length > 0;
  const target = signInHref(url.pathname + url.search, { ended });
  if (kind === "action") {
    return new Response(null, {
      status: 401,
      headers: { "x-action-redirect": `${target};replace`, "cache-control": NO_STORE },
    });
  }
  return new Response(null, {
    status: req.method === "GET" || req.method === "HEAD" ? 307 : 303,
    headers: { location: new URL(target, url).toString(), "cache-control": NO_STORE },
  });
}

// Rule 4 (every hub on Auth.js, Oct 14 2026): the proxy must not touch the
// sign-out request. Auth.js's proxy wrapper re-issues the session cookie on
// every request it sees (the rolling idle timeout), so on POST /auth/sign-out
// the response carried two session cookies — the route's deletion and the
// proxy's refresh. `next start` puts the proxy's first, so the deletion won
// and sign-out worked locally; Netlify's edge runtime appends the proxy's
// cookies after the function's, so the refresh won and the person stayed
// signed in ("Sign Out does nothing": the sign-in page then offered Continue /
// Sign Out, and that Sign Out failed the same way). Wrap the auth-wrapped
// proxy so the sign-out path never reaches it:
//
//   export default bypassOnSignOut(auth((req) => { … }));
//
// The route stays public and ends the session itself; returning nothing lets
// the request through untouched.
//
// Since v0.54.0 the same holds for the two Auth.js routes whose answers also
// set or end a session. On /api/auth/callback/* a browser still holding the
// last person's cookie would get the new person's cookie from the route and
// then, on Netlify, the proxy's refresh of the old one: the new person signs in
// and is the last person. (With holdSignOut it would be the proxy's deletion of
// the dead cookie, undoing the sign-in.) /api/auth/signout is Auth.js's own
// sign-out and fails as ours did. A hub's proxy lets these through as public in
// any case (nobody could sign in otherwise), so skipping it loses no check.
export function isSignOutPath(pathname: string): boolean {
  return pathname === SIGN_OUT_PATH || pathname === `${SIGN_OUT_PATH}/`;
}

/** True for a path whose answer sets or ends the session: the proxy must add no cookie to it. */
export function setsOrEndsSession(pathname: string): boolean {
  return (
    isSignOutPath(pathname) ||
    pathname.startsWith("/api/auth/callback/") ||
    pathname === "/api/auth/signout" ||
    pathname === "/api/auth/signout/"
  );
}

/** True for the address the sign-in button posts to, with or without a closing slash. */
export function isSignInStartPath(pathname: string): boolean {
  return pathname === SIGN_IN_START_PATH || pathname === `${SIGN_IN_START_PATH}/`;
}

// The sign-in start is skipped too (v0.55.0). Its answer carries the library's
// cookies for the trip to the identity provider, the page to come back to among
// them. The auth wrapper writes that same cookie, with the front door in it,
// whenever the browser holds none, and on Netlify the proxy's would win.
export function bypassOnSignOut<Args extends [{ nextUrl: { pathname: string } }, ...unknown[]], Result>(
  proxy: (...args: Args) => Result,
): (...args: Args) => Result | undefined {
  return (...args: Args) => {
    const { pathname } = args[0].nextUrl;
    if (setsOrEndsSession(pathname) || isSignInStartPath(pathname)) return undefined;
    const cookies = (args[0] as { headers?: HeaderReader }).headers?.get("cookie") ?? null;
    const result = proxy(...args);
    if (!cookies?.includes(`${NEWEST_SIGN_IN_COOKIE}=`)) return result;
    return (result instanceof Promise ? result.then((answer) => withoutCopy(cookies, answer)) : withoutCopy(cookies, result)) as Result;
  };
}

// The copy of a newer sign-in (rule 8) goes with the session: on an answer that
// deletes the session cookie, and when the browser has none left (it idled out).
function withoutCopy(cookies: string, answer: unknown): unknown {
  const headers = (answer as Response | null | undefined)?.headers;
  const ended = () => headers?.getSetCookie?.().some((cookie) => /^[^=]+=(;|$)/.test(cookie) && AUTHJS_SESSION_COOKIE.test(cookie.split("=")[0]));
  try {
    if (headers && (!sessionCookieNames(cookies).length || ended())) headers.append("set-cookie", expireCookie(NEWEST_SIGN_IN_COOKIE, "lax"));
  } catch {
    // An answer whose headers can't be changed: a later request deletes it.
  }
  return answer;
}

// Sign Out refuses only a press the browser says came from another site: by
// Sec-Fetch-Site or, from a browser that sends none, by Origin (since v0.55.0;
// ./own-site, the rule the sign-in start route uses too). Anything less certain
// is allowed: a forced sign-out is a nuisance, and a refused real one would be a
// dead end.
export function isCrossSiteRequest(headers: HeaderReader): boolean {
  return pressFrom(headers) === "other";
}

// The session's cookies on a request, Auth.js's unless `match` says otherwise.
// Used to clear the session by hand when the library's own signOut throws, so
// Sign Out still ends the session instead of failing. A cookie with no value is
// none: Next can leave a deleted one behind empty, and it says nothing of a session.

export function sessionCookieNames(cookieHeader: string | null, match: RegExp = AUTHJS_SESSION_COOKIE): string[] {
  if (!cookieHeader) return [];
  const names = cookieHeader
    .split(";")
    .map((part) => /^\s*([^=]+?)\s*=\s*\S/.exec(part)?.[1] ?? "")
    .filter((name) => name && match.test(name));
  return [...new Set(names)];
}

function expireCookie(name: string, sameSite: SignOutSameSite): string {
  const none = sameSite === "none";
  const secure = none || name.startsWith("__Secure-") ? "; Secure" : "";
  // Expires says it again: when the route also changed a cookie through Next, Next
  // writes this one out anew and leaves a Max-Age of 0 off.
  return `${name}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=${none ? "None" : "Lax"}${secure}`;
}

// Whether the browser is on https. Behind a host that ends TLS in front of the
// app the request's own URL can say http, so the forwarded scheme counts too.
function isHttps(req: Request): boolean {
  const forwarded = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return forwarded === "https" || new URL(req.url).protocol === "https:";
}

export type SignOutRouteOptions = {
  // Ends the session server-side. For Auth.js: () => signOut({ redirect: false }).
  endSession: (req: Request) => Promise<unknown>;
  // Where the person lands (relative). Default: the sign-in page's
  // "You have been signed out" state.
  redirectTo?: string;
  // Cookies to expire by hand if endSession throws. Default: Auth.js's.
  sessionCookie?: RegExp;
  // SameSite of the cookies this route writes itself (the signed-out marker,
  // and the deletions above). Must match the hub's session cookie: "none" only
  // for a hub shown inside another site's frame. Default "lax".
  cookieSameSite?: SignOutSameSite;
  // Called with the error when endSession throws (the hub logs it).
  onError?: (error: unknown) => void;
  // Lets the route tell the leftover of a held Sign Out that a late answer has
  // handed the ended session back to (v0.62.1; the table below). Every hub on
  // Auth.js passes it; `signOutHoldsIssues` (testing/sign-out) says so when it is
  // missing. Left out, such a request acts, as before.
  leftover?: LeftoverSignOutOptions;
};

/** On the POST of a route that was given `leftover`, for the check in testing/sign-out. */
export const TAKES_LEFTOVER = Symbol.for("sequel.sign-out.takes-leftover");

// null: a press. "posted": the page had posted its form before it sent this.
function sentAsPageWent(req: Request): string | null {
  try {
    return new URL(req.url).searchParams.get(SIGN_OUT_AS_PAGE_WENT_PARAM);
  } catch {
    return null;
  }
}

// The page to return to, as posted by SessionWatch's Sign In Again and by the
// sign-in button, sanitised like every callbackUrl. A form is the browser's word.
async function formCallbackUrl(req: Request, fallback = ""): Promise<string> {
  if (!(req.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded")) return fallback;
  try {
    const value = (await req.clone().formData()).get(CALLBACK_URL_FIELD); // a clone: endSession may read the body
    return safeCallbackUrl(typeof value === "string" ? value : null, fallback);
  } catch {
    return fallback;
  }
}

function withCallback(location: string, back: string): string {
  if (!back) return location;
  return `${location}${location.includes("?") ? "&" : "?"}callbackUrl=${encodeURIComponent(back)}`;
}

// The /auth/sign-out route handler (rules 1 and 2). POST ends the session and
// 303s to the signed-out page; GET (a bookmark, a typed URL, a prefetch) never
// signs anyone out — it sends them to the sign-in page, which offers Sign Out
// when a session is still open. Never throws: a failed sign-out still clears
// the cookie and lands on the signed-out page.
//
// Rule 5 (v0.54.0): every POST that signs out also sets the signed-out marker,
// after any deletions, whether or not endSession threw. On its own it changes
// nothing; a hub whose jwt callback is wrapped in holdSignOut refuses any
// session that did not sign in with it (limits: endedBySignOut). The time is the request's arrival.
//
// A sign-out sent as the page went (v0.58.3). SignOutForm sends one in a
// request that outlives the page when a tab is closed while a press is being
// held, marked with SIGN_OUT_AS_PAGE_WENT_PARAM. The same listener is still up
// when the form's own post replaces the page, so an ordinary held Sign Out
// posts twice: the form, then the marked one, which arrives a moment later
// with the session cookie already gone and the signed-out time already set.
// That second one must change nothing. If its answer were slow and somebody
// signed in meanwhile, its cookie deletion and its newer signed-out time would
// end their session without anybody pressing Sign Out. So a marked sign-out
// with no session cookie and a signed-out time already set is answered with no
// cookie changed and endSession not called. Every other request is as before:
//
//   session cookie | signed-out time | unmarked (a press) | marked (page went)
//   yes            | no              | acts               | acts
//   yes            | yes             | acts               | acts, but for a leftover (below)
//   no             | no              | acts               | acts
//   no             | yes             | acts               | changes nothing
//
// The leftover (v0.62.1; ./leftover-sign-out). A late answer to an older request
// can put the ended session's cookie back between the two posts. The second then
// carries a session that the signed-out time has ended already, and it changes no
// cookie either, when all of this is so: the page says it had posted its form
// (`?page-went=posted`), the hub passed `leftover`, and the session opens and was
// ended by that very time (endedSessionIn has the conditions). A tab closed while
// a press was still being held says `1`: that request is the only sign-out there
// is, and it acts whatever it carries. The leftover's session is still written on
// the hub's list of ended sessions, as before.
//
// "Changes nothing" is a 204: no cookie, and no address. It was a 303 until
// v0.62.1, and a browser follows that: the page it asked for next was answered by
// the sign-in library, which deletes a refused session's cookie by name, and so a
// new sign-in's with it.
//
// Only the marked request is let through: a person's press always acts, so a
// hub whose own session cookie is not named to this route (`sessionCookie`)
// can still sign out a second time within the marker's month.
export function signOutRoute(options: SignOutRouteOptions): {
  GET: () => Response;
  POST: (req: Request) => Promise<Response>;
} {
  const redirectTo = options.redirectTo ?? SIGNED_OUT_PATH;
  const sameSite = options.cookieSameSite ?? "lax";
  const route = {
    GET: () =>
      new Response(null, { status: 303, headers: { location: SIGN_IN_PATH, "cache-control": NO_STORE } }),
    POST: async (req: Request) => {
      if (isCrossSiteRequest(req.headers)) {
        return new Response(null, { status: 303, headers: { location: "/", "cache-control": NO_STORE } });
      }
      const now = Date.now();
      const earlier = signedOutAtFrom(req.headers.get("cookie"), now);
      const pageWent = sentAsPageWent(req);
      if (earlier !== null && pageWent !== null) {
        // The form's own post got here first: this browser is signed out already.
        const nothing = () => new Response(null, { status: 204, headers: { "cache-control": NO_STORE } });
        const cookies = req.headers.get("cookie");
        if (sessionCookieNames(cookies, options.sessionCookie).length === 0) return nothing();
        const { leftover } = options;
        const token = leftover && pageWent === SIGN_OUT_ALREADY_POSTED ? await endedSessionIn(cookies, earlier, leftover, options.sessionCookie) : null;
        if (token) {
          try {
            await leftover?.recordEnded?.({ token });
          } catch (error) {
            options.onError?.(error);
          }
          return nothing();
        }
      }
      const signedOutAt = signOutStamp(now, earlier);
      const headers = new Headers({
        location: withCallback(redirectTo, await formCallbackUrl(req)),
        "cache-control": NO_STORE,
        "clear-site-data": '"cache"',
      });
      try {
        await options.endSession(req);
      } catch (error) {
        options.onError?.(error);
        for (const name of sessionCookieNames(req.headers.get("cookie"), options.sessionCookie)) {
          headers.append("set-cookie", expireCookie(name, sameSite));
        }
      }
      if (req.headers.get("cookie")?.includes(`${NEWEST_SIGN_IN_COOKIE}=`)) {
        headers.append("set-cookie", expireCookie(NEWEST_SIGN_IN_COOKIE, sameSite));
      }
      headers.append("set-cookie", signedOutAtCookie(signedOutAt, { secure: isHttps(req), sameSite }));
      return new Response(null, { status: 303, headers });
    },
  };
  if (options.leftover) Object.assign(route.POST, { [TAKES_LEFTOVER]: true });
  return route;
}

// On the hub's own host, an address that means the library did not start: its
// error page, whatever that page's address (error=), its sign-in address with or
// without the provider, which is what it falls back to, or anything else under
// its default base path. The second is told by its ending, so a base path the
// hub has moved needs no option here.
function isLibraryPage({ pathname, searchParams }: URL, provider: string): boolean {
  return (
    searchParams.has("error") ||
    pathname === SIGN_IN_PATH ||
    pathname.startsWith("/api/auth/") ||
    pathname.endsWith("/signin") ||
    pathname.endsWith(`/signin/${provider}`)
  );
}

export type SignInStartRouteOptions = {
  // The hub's own Auth.js `signIn`. It is asked for the address (`redirect:
  // false`) because the library's own redirect is a 307 in a route handler, and
  // a 307 posts the form on to the identity provider.
  signIn: (provider: string, options: { redirectTo: string; redirect: false }) => Promise<unknown>;
  // The provider's id in the hub's Auth.js config, e.g. "microsoft-entra-id".
  provider: string;
  // Where someone lands who asked for no page, or for one safeCallbackUrl
  // refuses. The same value the sign-in page passes. Default "/".
  fallback?: string;
  // Called with the error when a sign-in could not be started. Default: console.error.
  onError?: (error: unknown) => void;
};

// The /auth/signin/start route handler (rule 6): where the sign-in button's
// form posts. POST starts the sign-in and 303s to the identity provider; the
// library's cookies for the trip go out on the same answer. A press from
// anywhere but the hub's own pages starts nothing and shows the sign-in page.
// A start that fails is reported to onError and shows the sign-in page too, with
// error=Configuration and the page asked for. GET (a bookmark, a reload) starts
// nothing.
//
// A failed start is a throw, no address, or an address on the hub itself
// (isLibraryPage): next-auth mostly does not throw. When the identity provider
// can't be reached, or a setting is missing, it returns one of its own pages.
//
// A framework redirect thrown by `signIn` (a hub's wrapper that ignores
// `redirect: false`) is passed on, not taken for a failure.
export function signInStartRoute({
  signIn,
  provider,
  fallback = "/",
  onError = (error) => console.error("[auth] sign-in could not be started", error),
}: SignInStartRouteOptions): { GET: () => Response; POST: (req: Request) => Promise<Response> } {
  const goTo = (location: string) => new Response(null, { status: 303, headers: { location, "cache-control": NO_STORE } });
  return {
    GET: () => goTo(SIGN_IN_PATH),
    POST: async (req: Request) => {
      const destination = await formCallbackUrl(req, fallback);
      const back = signInHref(destination);
      if (pressFrom(req.headers) !== "own") return goTo(back);
      try {
        const location = await signIn(provider, { redirectTo: destination, redirect: false });
        if (typeof location !== "string" || !location) throw new Error("signIn gave no address to go to");
        const to = new URL(location, req.url);
        if (isLibraryPage(to, provider) && (to.host === new URL(req.url).host || isOwnHost(to, req.headers))) {
          throw new Error(`the sign-in library answered with a page of the hub's own, ${to.pathname} (error: ${to.searchParams.get("error") ?? "none given"})`);
        }
        return goTo(location);
      } catch (error) {
        if (String((error as { digest?: unknown } | null)?.digest).startsWith("NEXT_")) throw error;
        onError(error);
        return goTo(`${back}${back.includes("?") ? "&" : "?"}error=Configuration`);
      }
    },
  };
}

// Microsoft's end-session URL for the tenant behind an Auth.js Entra issuer
// ("https://login.microsoftonline.com/<tenant>/v2.0"). Signs the browser out of
// Microsoft too — Outlook and Teams on the web included — so the hubs offer it
// as an explicit choice on the signed-out page, never as the default.
// postLogoutRedirectUri, when given, must be registered on the app
// registration; without it Microsoft shows its own "You signed out" page.
export function entraSignOutUrl(issuer: string | null | undefined, postLogoutRedirectUri?: string): string | null {
  if (!issuer) return null;
  let url: URL;
  try {
    url = new URL(issuer);
  } catch {
    return null;
  }
  const tenant = url.pathname.split("/").filter(Boolean)[0];
  if (!tenant || url.protocol !== "https:") return null;
  const out = new URL(`/${tenant}/oauth2/v2.0/logout`, url.origin);
  if (postLogoutRedirectUri) out.searchParams.set("post_logout_redirect_uri", postLogoutRedirectUri);
  return out.toString();
}
