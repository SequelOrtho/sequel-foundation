// One place for turning a date a hub holds into a day a person reads, and for
// comparing a due date with "today" (DESIGN-CONVENTIONS §4 "Two kinds of
// date"; lifted from the Incident & Event Hub's lib/format/central-date.ts
// and lib/compliance/central-month.ts, v0.53.0).
//
// A hub holds two kinds of date, and they must never be mixed up:
//
//  - An INSTANT: a moment that happened (a `createdAt`, a sign-off, "marked
//    sent", "now"). Its day, month and year are read in the hub's zone:
//    Central time (America/Chicago) unless a zone is passed. A server runs in
//    UTC, where every Central evening is already tomorrow, and a browser runs
//    in its own zone, so a Date's own parts are right on neither.
//  - A CALENDAR DATE: a day somebody picked in a date box, held as
//    "YYYY-MM-DD" or as a Date at UTC midnight (a few at noon). It has no
//    zone. It is shown and compared as the day it was written, never passed
//    through a zone, which would move it a day.
//
// A field that holds either, depending on how its row was written (a letter
// date typed in a date box, or the moment "Mark Sent" was pressed), is read
// by `isCalendarDate`: exactly UTC midnight is a picked day, anything else an
// instant. The `stamp*` helpers read such a field.
//
// "Now" is always an instant. Compared with a calendar date it is first read
// in the zone (`dayKey`, `wallClock`), so a deadline turns at the zone's
// midnight, not at 6 or 7 p.m. Central the evening before.
//
// Every helper that reads an instant takes an optional IANA zone as its LAST
// argument; left out (or not a zone the runtime knows), it is Central. A hub
// that shows moments in each viewer's zone passes that zone.
//
// Months are 1 for January everywhere here, as a date is written.
//
// Pure and import-free: a client component, a server route and a scheduled
// function can all use it. `@sequel/foundation/testing/clock-guard` is the
// unit-test check that fails on a date read any other way.

/** The family's zone: every hub is worked in Central time. */
export const CENTRAL_TIME_ZONE = "America/Chicago";

/** A Date, an ISO timestamp or "YYYY-MM-DD" string, or epoch milliseconds. */
export type DateLike = Date | string | number;

export interface ZoneParts {
  year: number;
  /** 1 for January. */
  month: number;
  day: number;
  /** 0 to 23. */
  hour: number;
  minute: number;
  second: number;
}

const DAY_MS = 86_400_000;
const pad2 = (n: number) => String(n).padStart(2, "0");
const asDate = (d: DateLike): Date => (d instanceof Date ? d : new Date(d));
const readable = (d: Date) => !Number.isNaN(d.getTime());

// ---------------------------------------------------------------------------
// The zone
// ---------------------------------------------------------------------------

const validity = new Map<string, boolean>();
// IANA names only ("America/Chicago", "UTC"). A fixed offset ("-06:00") is
// refused: an offset never changes, so it would silently ignore daylight time.
const IANA_NAME = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;

/** True for a zone name the runtime's tz database knows ("America/Chicago"). */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length > 64 || !IANA_NAME.test(tz)) return false;
  const cached = validity.get(tz);
  if (cached !== undefined) return cached;
  let ok = false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    ok = true;
  } catch {
    ok = false;
  }
  validity.set(tz, ok);
  return ok;
}

/** The zone a helper reads in: `tz` when the runtime knows it, else Central. */
export function zoneOrCentral(tz?: string | null): string {
  return isValidTimeZone(tz) ? tz : CENTRAL_TIME_ZONE;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(kind: string, tz: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${kind}|${tz}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { ...options, timeZone: tz });
    formatters.set(key, f);
  }
  return f;
}

const CLOCK: Intl.DateTimeFormatOptions = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" };

// ICU puts U+202F (narrow no-break space) before AM / PM on some runtimes and
// a plain space on others; one spelling, so server and browser draw the same.
const tidy = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");

/**
 * An INSTANT's wall-clock parts in the zone, whatever the machine's zone.
 * Null for a date that cannot be read.
 */
export function zoneParts(at: DateLike, timeZone?: string): ZoneParts | null {
  const d = asDate(at);
  if (!readable(d)) return null;
  const out: Record<string, number> = {};
  for (const p of formatter("clock", zoneOrCentral(timeZone), CLOCK).formatToParts(d)) if (p.type !== "literal") out[p.type] = Number(p.value);
  return { year: out.year, month: out.month, day: out.day, hour: out.hour % 24, minute: out.minute, second: out.second };
}

const keyOf = (year: number, month: number, day: number) => `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;

// ---------------------------------------------------------------------------
// An INSTANT's day, month and year in the zone
// ---------------------------------------------------------------------------

/** An INSTANT's day in the zone, "YYYY-MM-DD": two of these compare as plain strings. "" for a date that cannot be read. */
export function dayKey(at: DateLike, timeZone?: string): string {
  const p = zoneParts(at, timeZone);
  return p ? keyOf(p.year, p.month, p.day) : "";
}

/** An INSTANT's month in the zone, "YYYY-MM". "" for a date that cannot be read. */
export function monthKey(at: DateLike, timeZone?: string): string {
  return dayKey(at, timeZone).slice(0, 7);
}

/** An INSTANT's year in the zone. NaN for a date that cannot be read. */
export function yearOf(at: DateLike, timeZone?: string): number {
  return zoneParts(at, timeZone)?.year ?? Number.NaN;
}

/** An INSTANT's day and time in the zone, "YYYY-MM-DD HH:MM" (24-hour). */
export function dayTimeKey(at: DateLike, timeZone?: string): string {
  const p = zoneParts(at, timeZone);
  return p ? `${keyOf(p.year, p.month, p.day)} ${pad2(p.hour)}:${pad2(p.minute)}` : "";
}

/** The same with seconds, "YYYY-MM-DD HH:MM:SS" (an audit trail). */
export function dayTimeSecondsKey(at: DateLike, timeZone?: string): string {
  const p = zoneParts(at, timeZone);
  return p ? `${dayTimeKey(at, timeZone)}:${pad2(p.second)}` : "";
}

/** Today's day in the zone, "YYYY-MM-DD". */
export function todayKey(now: Date = new Date(), timeZone?: string): string {
  return dayKey(now, timeZone);
}

/**
 * The value a date box starts on: today in the zone, "YYYY-MM-DD". Read it
 * when the form OPENS (a state initializer, a click), never when the page's
 * script loads: a tab left open overnight would offer yesterday.
 */
export function todayInputValue(now: Date = new Date(), timeZone?: string): string {
  return dayKey(now, timeZone);
}

// ---------------------------------------------------------------------------
// A CALENDAR DATE, through no zone
// ---------------------------------------------------------------------------

const DAY_TEXT = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A picked day, kept at exactly UTC midnight. Anything else is an instant. */
export function isCalendarDate(d: DateLike): boolean {
  const at = asDate(d);
  return readable(at) && at.getTime() % DAY_MS === 0;
}

/**
 * "YYYY-MM-DD" as a calendar date (a Date at UTC midnight), or null when the
 * text is not a day on the calendar: "2026-02-31" is refused, where the
 * engine would roll it over to 3 March.
 */
export function parseCalendarDay(text: string): Date | null {
  const m = DAY_TEXT.exec(text);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(Date.UTC(year, month - 1, day));
  at.setUTCFullYear(year); // years 0 to 99 are not the 1900s
  const real = at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === day;
  return real ? at : null;
}

/** True for "YYYY-MM-DD" text that names a day on the calendar. */
export function isCalendarDay(text: unknown): text is string {
  return typeof text === "string" && parseCalendarDay(text) !== null;
}

/**
 * A CALENDAR DATE as "YYYY-MM-DD": its own day, through no zone. Takes the
 * date box's own text, an ISO timestamp, or a Date kept at UTC midnight (or
 * noon). "" for a date that cannot be read.
 */
export function calendarDayKey(d: DateLike): string {
  if (typeof d === "string" && DAY_TEXT.test(d)) return d;
  const at = asDate(d);
  return readable(at) ? keyOf(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate()) : "";
}

/** A CALENDAR DATE's month, "YYYY-MM": its own, through no zone. */
export function calendarMonthKey(d: DateLike): string {
  return calendarDayKey(d).slice(0, 7);
}

/** The day `days` after a calendar day (before it, when negative): calendar arithmetic, no zone. */
export function addCalendarDays(day: DateLike, days: number): string {
  const at = parseCalendarDay(calendarDayKey(day));
  return at ? calendarDayKey(new Date(at.getTime() + Math.round(days) * DAY_MS)) : "";
}

/** Whole days from calendar day `from` to calendar day `to` (negative when `to` is earlier). NaN when either cannot be read. */
export function calendarDaysBetween(from: DateLike, to: DateLike): number {
  const a = parseCalendarDay(calendarDayKey(from));
  const b = parseCalendarDay(calendarDayKey(to));
  return a && b ? Math.round((b.getTime() - a.getTime()) / DAY_MS) : Number.NaN;
}

/** Today in the zone as a calendar date (UTC midnight of that day). */
export function todayAsCalendarDate(now: Date = new Date(), timeZone?: string): Date {
  return new Date(`${dayKey(now, timeZone)}T00:00:00.000Z`);
}

/**
 * A value for a field that holds a CALENDAR DATE: a picked day as it is, an
 * instant as its day in the zone (at UTC midnight, as a picked day is kept).
 */
export function asCalendarDate(d: Date, timeZone?: string): Date {
  return isCalendarDate(d) ? d : todayAsCalendarDate(d, timeZone);
}

// ---------------------------------------------------------------------------
// "Now", for comparing with a calendar date
// ---------------------------------------------------------------------------

/**
 * The zone's wall clock written in a calendar date's own terms: a Date whose
 * UTC fields are the zone's date and time of `now`. 8:15 p.m. Central on
 * 17 December reads 2026-12-17T20:15Z, where the instant itself is
 * 2026-12-18T02:15Z.
 *
 * Only for comparing with (or subtracting) a CALENDAR DATE. It is not an
 * instant: never store it, never show it, never compare it with an instant.
 */
export function wallClock(now: Date, timeZone?: string): Date {
  const p = zoneParts(now, timeZone);
  if (!p) return new Date(Number.NaN);
  const out = new Date(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, ((now.getTime() % 1000) + 1000) % 1000));
  out.setUTCFullYear(p.year);
  return out;
}

/**
 * The "now" a clock that starts at `anchor` is read against: the zone's wall
 * clock when the anchor is a calendar date, the instant itself when the
 * anchor is an instant (elapsed time has no zone).
 */
export function clockFor(anchor: Date, now: Date, timeZone?: string): Date {
  return isCalendarDate(anchor) ? wallClock(now, timeZone) : now;
}

/**
 * The time from `anchor` to `end`, in milliseconds, for an interval metric
 * (days to close, days to respond). When the clock starts at a calendar date
 * and ends at an instant, the instant is read on the zone's wall clock, so
 * a case closed at 9 p.m. Central on day 59 took 59 days and not 60.
 */
export function sinceAnchor(anchor: Date, end: Date, timeZone?: string): number {
  const to = isCalendarDate(anchor) && !isCalendarDate(end) ? wallClock(end, timeZone) : end;
  return to.getTime() - anchor.getTime();
}

// ---------------------------------------------------------------------------
// Is a due date past?  Two rules; a hub says which one a deadline takes.
// ---------------------------------------------------------------------------

/**
 * Overdue from the day AFTER the due date: true once the zone's calendar day
 * is later than the due date. Due the 18th is not past due at any hour of the
 * 18th. False when either date cannot be read.
 */
export function pastDue(due: DateLike, now: Date = new Date(), timeZone?: string): boolean {
  const [d, today] = [calendarDayKey(due), dayKey(now, timeZone)];
  return d !== "" && today !== "" && d < today;
}

/**
 * Overdue ON the due date: true from the zone's midnight at the start of the
 * due date. Due the 18th is past due all of the 18th, and not at 8 p.m.
 * Central on the 17th (when UTC already reads the 18th). False when either
 * date cannot be read.
 */
export function dueOrPastDue(due: DateLike, now: Date = new Date(), timeZone?: string): boolean {
  const [d, today] = [calendarDayKey(due), dayKey(now, timeZone)];
  return d !== "" && today !== "" && d <= today;
}

/**
 * Whole calendar days from today in the zone to the due date: 0 on the due
 * date at any hour, 1 the day before, -1 the day after. NaN when either date
 * cannot be read.
 */
export function daysUntil(due: DateLike, now: Date = new Date(), timeZone?: string): number {
  return calendarDaysBetween(dayKey(now, timeZone), due);
}

// ---------------------------------------------------------------------------
// The instant a day begins in the zone
// ---------------------------------------------------------------------------

/**
 * The instant a calendar day begins in the zone (00:00 there), for comparing
 * a stored INSTANT with the bounds of a day, month, quarter or year. `month`
 * is 1 for January; a month or day past its range rolls over as `Date.UTC`
 * does, so `(2027, 13, 1)` is 1 January 2028 and `(2027, 3, 0)` the last day
 * of February.
 *
 * Central midnight is 06:00 UTC on standard time and 05:00 UTC on daylight
 * time. The offset is read from the zone's own rules for that day, never
 * assumed; in a zone whose clocks change at midnight the day begins at its
 * first moment that exists.
 *
 * Never for a stored calendar date (a picked day kept at UTC midnight): that
 * has no zone and is compared as a day.
 */
export function dayStart(year: number, month: number, day: number, timeZone?: string): Date {
  const tz = zoneOrCentral(timeZone);
  const wantedAt = new Date(Date.UTC(year, month - 1, day));
  if (!readable(wantedAt)) return wantedAt;
  if (year >= 0 && year < 100 && month >= 1 && month <= 12) wantedAt.setUTCFullYear(year);
  const wanted = calendarDayKey(wantedAt);
  const begins = (t: number) => dayKey(t, tz) >= wanted;
  const firstMoment = (t: number) => dayKey(t, tz) === wanted && !begins(t - 1);

  // Two passes of "UTC midnight minus the zone's offset there" land on the
  // day's first moment wherever midnight exists.
  const offsetAt = (t: number) => wallClock(new Date(t), tz).getTime() - t;
  const utcMidnight = wantedAt.getTime();
  const guess = utcMidnight - offsetAt(utcMidnight - offsetAt(utcMidnight));
  if (firstMoment(guess)) return new Date(guess);

  // Midnight skipped or repeated there: find the first moment the day reads.
  let lo = utcMidnight - 15 * 3_600_000; // the day has not begun (no zone is past UTC+14)
  let hi = utcMidnight + 13 * 3_600_000; // the day has begun (no zone is behind UTC-12)
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (begins(mid)) hi = mid;
    else lo = mid;
  }
  return new Date(hi);
}

/** The instant the calendar day "YYYY-MM-DD" begins in the zone. An invalid Date when the text is not a day. */
export function dayStartOf(day: DateLike, timeZone?: string): Date {
  const at = parseCalendarDay(calendarDayKey(day));
  return at ? dayStart(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate(), timeZone) : new Date(Number.NaN);
}

// ---------------------------------------------------------------------------
// A field that holds either kind
// ---------------------------------------------------------------------------

/** A field that holds either kind: a picked day as written, an instant's day in the zone. */
export function stampDayKey(d: DateLike, timeZone?: string): string {
  return isCalendarDate(d) ? calendarDayKey(d) : dayKey(d, timeZone);
}

/** The month, "YYYY-MM", of a field that holds either kind. */
export function stampMonthKey(d: DateLike, timeZone?: string): string {
  return stampDayKey(d, timeZone).slice(0, 7);
}

/** The year of a field that holds either kind. NaN when it cannot be read. */
export function stampYear(d: DateLike, timeZone?: string): number {
  const key = stampDayKey(d, timeZone);
  return key ? Number(key.slice(0, 4)) : Number.NaN;
}

// ---------------------------------------------------------------------------
// In words: the same text on the server and on every device
// ---------------------------------------------------------------------------

const LONG: Intl.DateTimeFormatOptions = { month: "long", day: "numeric", year: "numeric" };
const SHORT: Intl.DateTimeFormatOptions = { month: "numeric", day: "numeric", year: "numeric" };
const WORDS: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" };

const inWords = (kind: string, options: Intl.DateTimeFormatOptions, d: DateLike, tz: string): string => {
  const at = asDate(d);
  return readable(at) ? tidy(formatter(kind, tz, options).format(at)) : "";
};
const calendarInstant = (d: DateLike): DateLike => (typeof d === "string" && DAY_TEXT.test(d) ? `${d}T00:00:00.000Z` : d);

/** An INSTANT as a letter writes a date: "December 18, 2026", its day in the zone. */
export function longDate(at: DateLike, timeZone?: string): string {
  return inWords("long", LONG, at, zoneOrCentral(timeZone));
}

/** An INSTANT's day in the zone in figures, "12/18/2026" (US order, whatever the device's language). */
export function shortDate(at: DateLike, timeZone?: string): string {
  return inWords("short", SHORT, at, zoneOrCentral(timeZone));
}

/** An INSTANT as a date and time with the zone named: "Dec 31, 2026, 7:30 PM CST". */
export function dateTimeWords(at: DateLike, timeZone?: string): string {
  return inWords("words", WORDS, at, zoneOrCentral(timeZone));
}

/** A CALENDAR DATE as a letter writes it, its own day: "December 18, 2026". */
export function calendarLongDate(d: DateLike): string {
  return inWords("long", LONG, calendarInstant(d), "UTC");
}

/** A CALENDAR DATE in figures, its own day: "12/18/2026". */
export function calendarShortDate(d: DateLike): string {
  return inWords("short", SHORT, calendarInstant(d), "UTC");
}

/** A field that holds either kind, as a letter writes it. */
export function stampLongDate(d: DateLike, timeZone?: string): string {
  return isCalendarDate(d) ? calendarLongDate(d) : longDate(d, timeZone);
}
