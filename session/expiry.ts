// Session-expiry warning, the pure half (owner ruling 2026-10-21, Mike: "add
// the warning", UX audit Q6; WCAG 2.2.6). The hubs' Auth.js session is a
// rolling cookie: every request through the proxy re-issues it, so it ends
// `idle timeout` after the LAST request any tab of the hub made. The page
// can't ask the server how long is left — GET /api/auth/session re-issues the
// cookie too, so asking would itself keep the session alive. Instead each tab
// notes when it last talked to the server (page loads and same-origin
// fetches, which Next's client navigation and Server Actions are), shares the
// latest time with the hub's other tabs through localStorage, and warns a
// couple of minutes before that time plus the idle timeout.

/** localStorage key holding the latest request time (ms) across the hub's tabs. */
export const LAST_ACTIVE_KEY = "sequel.session.lastActive";

/** How long before the end the warning shows, unless the app says otherwise. */
export const DEFAULT_WARN_BEFORE_SECONDS = 120;

/** Static files and images never pass the session proxy, so they don't extend it. */
const NOT_THROUGH_PROXY = /^\/(_next\/(static|image)|favicon\.ico)/;

/** Marks SessionWatch's own check after a refused call, so it never counts as the person's activity. */
export const REFUSED_CHECK_PARAM = "after-refusal";

type RequestEntry = { name: string; initiatorType: string; responseStatus?: number };

/**
 * True for one of the page's own `/api/` calls that was answered 401 or 403
 * (v0.56.0). The sign-in library's addresses are left out: the session check is
 * one of them. A browser that doesn't report the status never says so.
 */
export function isRefusedCall({ name, initiatorType, responseStatus }: RequestEntry, origin: string): boolean {
  if (initiatorType !== "fetch" && initiatorType !== "xmlhttprequest") return false;
  if ((responseStatus !== 401 && responseStatus !== 403) || !URL.canParse(name)) return false;
  const url = new URL(name);
  return url.origin === origin && url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/auth/");
}

/** True when a resource-timing entry is a request that extended the session. */
export function extendsSession(
  entry: { name: string; initiatorType: string; responseStatus?: number },
  origin: string,
): boolean {
  if (entry.initiatorType !== "fetch" && entry.initiatorType !== "xmlhttprequest") return false;
  // A failed request is not activity (owner ruling 2026-10-21, Mike: "3-No" to
  // "Should a failed same-origin fetch … count as activity?"): a 4xx or 5xx
  // reply, or a request that never got one (status 0), leaves the countdown
  // alone, so a page polling after its session ended still reaches the
  // signed-out screen. A browser that doesn't report the status counts the
  // request, as before.
  const status = entry.responseStatus;
  if (typeof status === "number" && (status === 0 || status >= 400)) return false;
  let url: URL;
  try {
    url = new URL(entry.name);
  } catch {
    return false;
  }
  if (url.origin !== origin || url.searchParams.has(REFUSED_CHECK_PARAM)) return false;
  // Of the /api/auth/* routes only the session read counts. The others that a
  // page can fetch (csrf, providers) do pass the hub's proxy, which re-issues
  // the cookie, but leaving them out can only make the warning come early.
  if (url.pathname.startsWith("/api/auth/")) return url.pathname === "/api/auth/session";
  return !NOT_THROUGH_PROXY.test(url.pathname);
}

/** When the warning should show, in ms since the epoch. */
export function warningAt(lastActive: number, idleTimeoutMs: number, warnBeforeMs: number): number {
  return lastActive + idleTimeoutMs - Math.min(warnBeforeMs, idleTimeoutMs);
}

/** When the session ends, in ms since the epoch. */
export function endsAt(lastActive: number, idleTimeoutMs: number): number {
  return lastActive + idleTimeoutMs;
}

/** The signed-out screen's words (SessionWatch). DESIGN-CONVENTIONS §4 quotes both; a test holds the two together. */
export const SIGNED_OUT_SCREEN_TEXT = "Your session ended, here or in another tab. Sign in again to pick up on this page.";

/**
 * Added to the signed-out screen when the page had unsaved edits as the session
 * ended (`useUnsavedGuard`): Sign In Again leaves the page without a question,
 * so what was typed and not saved is gone (v0.58.0; words only). Not for an
 * editor that keeps its draft in the tab and says so (`keepsDraft`).
 */
export const SIGNED_OUT_UNSAVED_TEXT = "Changes you had not saved on this page are lost.";

/** "1:59" — minutes and seconds left, never negative. */
export function formatCountdown(msLeft: number): string {
  const total = Math.max(0, Math.ceil(msLeft / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** The warning's sentence, read once when it opens (the countdown itself is not announced). */
export function expiryWarningText(msLeft: number): string {
  const minutes = Math.max(1, Math.round(msLeft / 60_000));
  return `You've been inactive for a while. For your security you'll be signed out in about ${minutes} ${
    minutes === 1 ? "minute" : "minutes"
  }.`;
}

/** Reads the shared latest request time; 0 when absent or storage is blocked. */
export function readLastActive(storage: Pick<Storage, "getItem"> | null | undefined): number {
  try {
    const n = Number(storage?.getItem(LAST_ACTIVE_KEY));
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** Records a request time if it is later than the one stored. */
export function writeLastActive(storage: Pick<Storage, "getItem" | "setItem"> | null | undefined, at: number): void {
  try {
    if (at > readLastActive(storage)) storage?.setItem(LAST_ACTIVE_KEY, String(at));
  } catch {
    // Private window or blocked storage: this tab still warns on its own clock.
  }
}
