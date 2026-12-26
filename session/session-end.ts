// When this sign-in ends, as the page knows it (DESIGN-CONVENTIONS §4 "A line
// in the last hour", v0.57.0). No React. The server says how many seconds are
// left, at page load and in each session check, and this keeps the newest such
// reading, shared with the hub's other tabs.
//
// The newest reading wins, not the latest end. Signing in again moves the end a
// week on, and an answer already on its way can put the older cookie back: the
// browser then holds the older sign-in, and its end is the true one. So readings
// are ordered by when their answer arrived, which is when its cookie did.

/** localStorage: the newest reading, `arrived:endsAt`, both in ms. Two times, nothing about the person. */
export const SESSION_END_KEY = "sequel.session.end";
/** sessionStorage: the Not Now pressed in this tab, `stage:endsAt`. */
export const NOT_NOW_KEY = "sequel.session.endNotNow";

const MINUTE = 60_000;
/** The line shows for the last hour (owner, Mike, 2026-12-25). */
export const LAST_HOUR_MS = 60 * MINUTE;
/** From here it shows once more after Not Now, with the stronger sentence. */
export const LAST_MINUTES_MS = 10 * MINUTE;
/** Two readings of one sign-in differ by the time their answers took. Within this they are the same end. */
const SAME_END_MS = MINUTE;

export type EndStage = "hour" | "minutes" | "over";
type Reading = { arrived: number; endsAt: number };

/** Null until 60 minutes are left. */
export function endStage(endsAt: number, now: number): EndStage | null {
  const left = endsAt - now;
  return left <= 0 ? "over" : left <= LAST_MINUTES_MS ? "minutes" : left <= LAST_HOUR_MS ? "hour" : null;
}

/** How long until the stage changes; Infinity once it is over. */
export function untilNextStage(endsAt: number, now: number): number {
  const left = endsAt - now;
  return [left - LAST_HOUR_MS, left - LAST_MINUTES_MS, left].find((ms) => ms > 0) ?? Infinity;
}

/** The line's sentence. The time reads as the Undo strip's does. */
export function sessionEndText(stage: Exclude<EndStage, "over">, endsAt: number): string {
  const time = new Date(endsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return stage === "hour"
    ? `Your sign-in ends at ${time}. Save your work, then sign in again to keep going.`
    : `Your sign-in ends at ${time}. Anything not saved by then is lost.`;
}

// ---------------------------------------------------------------------------
// The reading. This tab's own copy serves where storage is blocked.

let own: Reading | null = null;
let pageNumbers = new Set<number>();
const listeners = new Set<() => void>();

/** When this sign-in ends, by the newest reading any tab has; null when there is none. */
export function currentEnd(now: number): number | null {
  return newest(now)?.endsAt ?? null;
}

function newest(now: number): Reading | null {
  const [arrived, endsAt] = (read("localStorage", SESSION_END_KEY) ?? "").split(":").map(Number);
  // One dated ahead of now was written before the computer's clock was put back:
  // it would beat every later reading, so it is passed over.
  const usable = [{ arrived, endsAt }, own].filter((r): r is Reading => !!r && r.arrived > 0 && r.arrived <= now && Number.isFinite(r.endsAt));
  return usable.sort((a, b) => b.arrived - a.arrived)[0] ?? null;
}

/** A reading from the server: when it was asked for and when the answer arrived, on this computer's clock. */
function note(secondsLeft: number, asked: number, arrived: number): void {
  const before = newest(Date.now());
  if (before && before.arrived > arrived) return;
  const now = Date.now();
  // Counted from the asking, so a slow answer makes the end early, never late.
  // But seconds left mean the session was still alive: its end is then ahead.
  const endsAt = Math.round(Math.max(asked + secondsLeft * 1000, secondsLeft > 0 ? now + 1000 : 0));
  // The same end read again keeps its first value while that is ahead, so the
  // line does not change its words, and is not announced again, for a second or two.
  const same = before && before.endsAt > now && Math.abs(before.endsAt - endsAt) < SAME_END_MS;
  own = { arrived: Math.floor(arrived), endsAt: same ? before.endsAt : endsAt };
  write("localStorage", SESSION_END_KEY, `${own.arrived}:${own.endsAt}`);
  for (const listener of listeners) listener();
}

const isSeconds = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** The number this page was drawn with. Each is counted once: drawn again from the router's cache, it is old. */
export function notePageSeconds(secondsLeft: number): void {
  if (!isSeconds(secondsLeft) || pageNumbers.has(secondsLeft)) return;
  const first = pageNumbers.size === 0;
  pageNumbers.add(secondsLeft);
  const now = Date.now();
  if (!first) return note(secondsLeft, now, now); // the layout was drawn again
  const opened = now - performance.now();
  const page = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  note(secondsLeft, opened + (page?.requestStart ?? 0), opened + (page?.responseStart ?? 0));
}

/** The number in a session check's answer. Give it a copy: reading uses the answer up. */
export async function noteAnswer(copy: Response, asked: number): Promise<void> {
  const arrived = Date.now();
  const body = (await copy.json().catch(() => null)) as { secondsLeft?: unknown } | null;
  if (copy.ok && isSeconds(body?.secondsLeft)) note(body.secondsLeft, asked, arrived);
}

/** Called when a reading arrives, in this tab or in another. */
export function onEndReading(listener: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === SESSION_END_KEY) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

// ---------------------------------------------------------------------------
// Not Now, for this tab: kept through a page load, and only for the stage and
// the sign-in it was pressed on.

let ownNotNow = "";

export function putAway(stage: EndStage, endsAt: number): void {
  ownNotNow = `${stage}:${endsAt}`;
  write("sessionStorage", NOT_NOW_KEY, ownNotNow);
}

export function isPutAway(stage: EndStage, endsAt: number): boolean {
  return [ownNotNow, read("sessionStorage", NOT_NOW_KEY)].includes(`${stage}:${endsAt}`);
}

function read(area: "localStorage" | "sessionStorage", key: string): string | null {
  try {
    return window[area].getItem(key);
  } catch {
    return null;
  }
}

function write(area: "localStorage" | "sessionStorage", key: string, value: string): void {
  try {
    window[area].setItem(key, value);
  } catch {
    // Blocked storage: this tab goes by its own copy, and the others ask when they are next seen.
  }
}

/** Test-only: a page that has just loaded. */
export function resetSessionEndForTests(): void {
  own = null;
  pageNumbers = new Set();
  ownNotNow = "";
}
