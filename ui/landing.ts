// The landing page's pure rules (DESIGN-CONVENTIONS §5 "A landing page greets
// and shows the doors"): the greeting by time of day, today's date in words,
// "this week" and the shortcut list. Lifted from the Scheduler Hub's chooser
// (`lib/landing/rules.ts`, its pull request #181) after the owner's ruling
// (Mike, 2026-12-06), of that page: "I love the landing page design by the
// way"; asked "Do you want the landing-page look on the other hubs once
// Scheduler #181 merges?": "yes".
//
// Everything below is an engineering choice, not an owner ruling:
//   - The clock is a named IANA time zone, read through Intl, so daylight
//     saving is the zone's and never a fixed offset. The default is Central
//     ("America/Chicago"): the family's hubs keep Central time.
//   - Before noon is morning, noon to before 5 PM afternoon, from 5 PM
//     evening: the Scheduler's boundaries, unchanged.
//   - The name comes from `greetingNameOf` (ui/first-name.ts): the first
//     name, or "Dr. <Surname>" for a physician credential written first (the
//     owner's ruling of 2026-12-07, quoted there), or the record's title and
//     surname for a title and one credential after the comma ("Avery, Dr.
//     MD" is Dr. Avery; v0.46.4). No name beats a wrong
//     one, so a doubtful name greets "Welcome".
//   - The week is Monday to Sunday in the zone, as the Scheduler's.
//   - A card shows three shortcuts at most.
// A zone name Intl does not know throws a RangeError: it is a mistake in the
// hub's code, not something a viewer can cause.
//
// Pure, no React: `@sequel/foundation/landing` for server code (a page's
// loader works these out on the server, so nothing in the browser reads the
// clock and the page cannot differ between the server and the browser).

import { greetingNameOf } from "./first-name";

/** The family's clock: Central time. */
export const DEFAULT_LANDING_TIME_ZONE = "America/Chicago";

/** A card shows this many shortcuts at most. */
export const LANDING_SHORTCUT_MAX = 3;

export type DayPart = "Morning" | "Afternoon" | "Evening";

/** A calendar date, "2026-12-06". */
export type LandingIsoDate = string;

/** The hour (0 to 23) of an instant in a zone; daylight saving applies through Intl. */
export function hourIn(now: Date = new Date(), timeZone: string = DEFAULT_LANDING_TIME_ZONE): number {
  const hour = new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", hourCycle: "h23" })
    .formatToParts(now)
    .find((p) => p.type === "hour")?.value;
  return Number(hour) % 24;
}

/** Before noon is morning, noon to before 5 PM afternoon, from 5 PM evening, in the zone. */
export function dayPart(now: Date = new Date(), timeZone: string = DEFAULT_LANDING_TIME_ZONE): DayPart {
  const hour = hourIn(now, timeZone);
  return hour < 12 ? "Morning" : hour < 17 ? "Afternoon" : "Evening";
}

/**
 * "Good Morning, Dana", "Good Morning, Dr. Anderson" for a display name that
 * opens with a physician credential ("MD Anderson"), or "Welcome" when no
 * name can be read with confidence from the display name (an address, an
 * empty or a doubtful name, a value that is not text).
 */
export function greetingFor(displayName: unknown, now: Date = new Date(), timeZone: string = DEFAULT_LANDING_TIME_ZONE): string {
  const name = greetingNameOf(displayName);
  return name ? `Good ${dayPart(now, timeZone)}, ${name}` : "Welcome";
}

/** Today's date in words, the zone's day: "Sunday, December 6, 2026". */
export function dateInWords(now: Date = new Date(), timeZone: string = DEFAULT_LANDING_TIME_ZONE): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(now);
}

/** The zone's calendar date of an instant, as a UTC-midnight Date (so date arithmetic never meets daylight saving). */
function zoneDay(now: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return new Date(Date.UTC(part("year"), part("month") - 1, part("day")));
}

const iso = (day: Date): LandingIsoDate => day.toISOString().slice(0, 10);
const shortDate = (day: Date): string => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(day);

export type LandingWeek = {
  /** The Monday. */
  start: LandingIsoDate;
  /** The Sunday. */
  end: LandingIsoDate;
  /** "Nov 30 – Dec 6": what a card prints beside "This week". */
  label: string;
};

/** This week in the zone, Monday to Sunday, with the label a card prints. */
export function landingWeek(now: Date = new Date(), timeZone: string = DEFAULT_LANDING_TIME_ZONE): LandingWeek {
  const start = zoneDay(now, timeZone);
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  return { start: iso(start), end: iso(end), label: `${shortDate(start)} – ${shortDate(end)}` };
}

export type LandingShortcut = { href: string; label: string };

/**
 * The shortcuts a card shows: only the ones `allowed` says the viewer may
 * open (the hub's own page rule, so a shortcut never leads to a refusal), a
 * destination listed twice kept once, three at most, in the order given.
 */
export function landingShortcuts<T extends LandingShortcut>(shortcuts: readonly T[], allowed: (shortcut: T) => boolean): T[] {
  const seen = new Set<string>();
  const kept: T[] = [];
  for (const shortcut of shortcuts) {
    if (kept.length === LANDING_SHORTCUT_MAX) break;
    if (seen.has(shortcut.href) || !allowed(shortcut)) continue;
    seen.add(shortcut.href);
    kept.push(shortcut);
  }
  return kept;
}

/** Is this a count a card can show: a whole number, zero or more? */
export function isLandingCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

// The card's badge groups thousands with this same format (ui/LandingPage.tsx).
const GROUPED = new Intl.NumberFormat("en-US");

/**
 * "1 item waiting for you" / "4 items waiting for you" / "1,500 items waiting
 * for you": the waiting line's default words. From 1,000 up the number is
 * grouped as the badge beside it is (v0.47.1), so the two never read "1,500"
 * and "1500" side by side. Under 1,000 the words are what they always were,
 * and anything that is not a whole number is written as given.
 */
export function waitingWords(count: number): string {
  const shown = Number.isSafeInteger(count) && count >= 1000 ? GROUPED.format(count) : `${count}`;
  return `${shown} ${count === 1 ? "item" : "items"} waiting for you`;
}
