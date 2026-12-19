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
// TEXT WITH NO ZONE is a picked day, in every helper here. "2026-12-18" and
// a date-time written with no "Z" and no offset ("2026-12-18T12:00:00", a
// picked day dressed up with a time) say which day and not which moment: the
// engine would read the first as UTC midnight (the evening before in Central)
// and the second in the machine's own zone (one day on the server, another on
// a device). So such text is read as the day it names, its time of day
// ignored, and is never handed to `new Date`. Text that carries its zone
// ("…Z", "…-06:00") is an instant. `pickedDayKey` is the one rule for "is
// this value a picked day": text with no zone, or exactly UTC midnight.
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

/**
 * A Date, epoch milliseconds, or ISO text. Text is read by what it says:
 *
 *  - with its zone ("2026-12-18T02:15:00Z", "…-06:00"): an INSTANT;
 *  - with no zone ("2026-12-18", or "2026-12-18T12:00" / "…T12:00:00" /
 *    "…T12:00:00.000"): a PICKED DAY, the day it names, in every helper. An
 *    instant helper handed such text answers that day and never the day
 *    before: `dayKey("2026-12-18")` is "2026-12-18" in any zone, `shortDate`
 *    "12/18/2026", and the helpers that also give a time of day give the day
 *    alone (`dayTimeKey("2026-12-18")` is "2026-12-18", `dateTimeWords`
 *    "Dec 18, 2026"): no time is invented and a written one is not trusted.
 *    A space may stand where the "T" does ("2026-12-18 00:30:00", as a
 *    database prints it). Text of that shape that is not a day on the
 *    calendar ("2026-02-31"), or whose time is not a time of day ("T99:99",
 *    "T24:00"), cannot be read: no day, never overdue.
 *
 * Text that carries its zone is an instant in four whole shapes only: ISO
 * ("2026-12-18T02:15:00Z", "…-06:00", "…+0530", a space for the "T"), what
 * `toUTCString()` writes ("Fri, 18 Dec 2026 02:15:00 GMT"), an email-header
 * date ("Fri, 18 Dec 2026 02:15:00 +0000") and what `toString()` writes
 * ("Fri Dec 18 2026 02:15:00 GMT+0000 (…)").
 *
 * Any other text (a date in words, "12/18/2026", "2026-12-18t12:00", text
 * with a stray space, text that only ends like a zone such as "1Z") cannot be
 * read: it is never handed to the engine, which would place it in the
 * machine's zone or guess a date from it. So no text reads as different days
 * on a server and in a browser.
 */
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
const readable = (d: Date) => !Number.isNaN(d.getTime());
const keyOf = (year: number, month: number, day: number) => `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;

const DAY_TEXT = /^(\d{4})-(\d{2})-(\d{2})$/;
// A date-time with no "Z" and no offset: the day, then a time nobody can place.
// "T" or a space may separate them ("2026-12-18 00:30:00", as a database prints it).
// Text that carries its zone is an instant only in one of four whole shapes;
// text that merely ENDS like one ("1Z", "soon 5Z") is unreadable, never handed
// to the engine to guess a date from.
//  1. ISO: day, "T" or a space, time, then "Z" or an offset ("-06:00", "+0530", "+00").
const ISO_ZONED_TEXT = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?(?:[zZ]|([+-])(\d{2})(?::?(\d{2}))?)$/;
//  2. `toUTCString()`: "Fri, 18 Dec 2026 02:15:00 GMT" (or "UTC").
//  3. An email-header date (RFC 2822): "Fri, 18 Dec 2026 02:15:00 +0000".
//  4. `toString()`: "Fri Dec 18 2026 02:15:00 GMT+0000 (Coordinated Universal Time)".
const WRITTEN_ZONED_TEXT = [
  /^[A-Za-z]{3}, \d{1,2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} (?:GMT|UTC|[+-]\d{4})$/,
  /^[A-Za-z]{3} [A-Za-z]{3} \d{2} \d{4} \d{2}:\d{2}:\d{2} GMT[+-]\d{4}(?: \([^()]*\))?$/,
];

/**
 * Text that carries its zone, as the moment it names; an unreadable Date when
 * it is not one of the four shapes above, or its day or time is not real. ISO
 * text is rebuilt in the one spelling every engine reads the same way (a "T",
 * "Z" or "+hh:mm"), so a lower-case "z", a space or a short offset never
 * depends on the engine.
 */
function zonedInstant(text: string): Date {
  const m = ISO_ZONED_TEXT.exec(text);
  if (m) {
    const [hour, minute, second, offHour, offMinute] = [m[2], m[3], m[4] ?? "00", m[7], m[8] ?? "00"];
    const real = parseCalendarDay(m[1]) && Number(hour) <= 23 && Number(minute) <= 59 && Number(second) <= 59;
    const offsetReal = m[6] === undefined || (Number(offHour) <= 23 && Number(offMinute) <= 59);
    if (!real || !offsetReal) return new Date(NaN);
    const fraction = m[5] ? `.${m[5].slice(0, 3).padEnd(3, "0")}` : "";
    const zone = m[6] === undefined ? "Z" : `${m[6]}${offHour}:${offMinute}`;
    return new Date(`${m[1]}T${hour}:${minute}:${second}${fraction}${zone}`);
  }
  return WRITTEN_ZONED_TEXT.some((shape) => shape.test(text)) ? new Date(text) : new Date(NaN);
}
const ZONELESS_TIME_TEXT = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?$/;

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

/**
 * Text with no zone names a day and no moment: that day ("YYYY-MM-DD"), ""
 * when it is not a day on the calendar or is text of any other shape with no
 * zone at its end, and null for what is not zone-less text (a Date, a number,
 * text that ends with its zone).
 */
function zonelessDay(d: DateLike): string | null {
  if (typeof d !== "string") return null;
  if (DAY_TEXT.test(d)) return parseCalendarDay(d) ? d : "";
  const m = ZONELESS_TIME_TEXT.exec(d);
  // Any other text is an instant only when the whole of it is one of the
  // zoned shapes (`zonedInstant`); everything else is unreadable: the engine
  // would place it in the machine's zone, or guess a date from text that only
  // ends like a zone ("1Z"). One rule for every near-miss ("…t12:00", two
  // spaces, a trailing space, a date in words), so no shape is left to be
  // found one at a time.
  if (!m) return readable(zonedInstant(d)) ? null : "";
  // The time is not used, but text whose time is not a time of day ("T99:99",
  // "T24:00") is not a date-time: unreadable, never a guess and never the engine's.
  const timeOfDay = Number(m[2]) <= 23 && Number(m[3]) <= 59 && (m[4] === undefined || Number(m[4]) <= 59);
  return timeOfDay && parseCalendarDay(m[1]) ? m[1] : "";
}

// Text with no zone never reaches `new Date`: it becomes its day at UTC
// midnight (a calendar date), or an unreadable date.
const asDate = (d: DateLike): Date => {
  if (d instanceof Date) return d;
  const day = zonelessDay(d);
  if (day === null) return typeof d === "string" ? zonedInstant(d) : new Date(d);
  return (day && parseCalendarDay(day)) || new Date(Number.NaN);
};

// ---------------------------------------------------------------------------
// The zone
// ---------------------------------------------------------------------------

// Only zones the runtime knows are remembered, and only so many: the name can
// come from a viewer (a cookie), an unknown name is never kept, and a known
// one can be spelled in any letter case, so both caches stop growing at a cap
// and answer without remembering past it.
const ZONE_CACHE_MAX = 128;
const FORMATTER_CACHE_MAX = 512;
const knownZones = new Set<string>();
// IANA names only ("America/Chicago", "UTC"). A fixed offset ("-06:00") is
// refused: an offset never changes, so it would silently ignore daylight time.
const IANA_NAME = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;

/** True for a zone name the runtime's tz database knows ("America/Chicago"). */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length > 64 || !IANA_NAME.test(tz)) return false;
  if (knownZones.has(tz)) return true;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    return false;
  }
  if (knownZones.size < ZONE_CACHE_MAX) knownZones.add(tz);
  return true;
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
    if (formatters.size < FORMATTER_CACHE_MAX) formatters.set(key, f);
  }
  return f;
}

/** FOR TESTS ONLY: how many entries the zone and formatter caches hold, and their caps. Nothing in a hub reads this. */
export function dateCacheSizesForTests(): { zones: number; zonesMax: number; formatters: number; formattersMax: number } {
  return { zones: knownZones.size, zonesMax: ZONE_CACHE_MAX, formatters: formatters.size, formattersMax: FORMATTER_CACHE_MAX };
}

const CLOCK: Intl.DateTimeFormatOptions = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" };

// ICU puts U+202F (narrow no-break space) before AM / PM on some runtimes and
// a plain space on others; one spelling, so server and browser draw the same.
const tidy = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");

/**
 * An INSTANT's wall-clock parts in the zone, whatever the machine's zone.
 * Null for a date that cannot be read. Text with no zone is a picked day (see
 * `DateLike`): its own year, month and day in any zone, at 00:00:00, since a
 * day has no time of its own.
 */
export function zoneParts(at: DateLike, timeZone?: string): ZoneParts | null {
  const picked = zonelessDay(at);
  if (picked !== null) {
    const c = parseCalendarDay(picked);
    return c ? { year: c.getUTCFullYear(), month: c.getUTCMonth() + 1, day: c.getUTCDate(), hour: 0, minute: 0, second: 0 } : null;
  }
  const d = asDate(at);
  if (!readable(d)) return null;
  const out: Record<string, number> = {};
  for (const p of formatter("clock", zoneOrCentral(timeZone), CLOCK).formatToParts(d)) if (p.type !== "literal") out[p.type] = Number(p.value);
  return { year: out.year, month: out.month, day: out.day, hour: out.hour % 24, minute: out.minute, second: out.second };
}

// ---------------------------------------------------------------------------
// An INSTANT's day, month and year in the zone
// ---------------------------------------------------------------------------

/** An INSTANT's day in the zone, "YYYY-MM-DD": two of these compare as plain strings. "" for a date that cannot be read. Text with no zone is its own day, in any zone (see `DateLike`). */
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

/** An INSTANT's day and time in the zone, "YYYY-MM-DD HH:MM" (24-hour). Text with no zone is a picked day and gives the day alone, "YYYY-MM-DD": no time is invented. */
export function dayTimeKey(at: DateLike, timeZone?: string): string {
  const picked = zonelessDay(at);
  if (picked !== null) return picked;
  const p = zoneParts(at, timeZone);
  return p ? `${keyOf(p.year, p.month, p.day)} ${pad2(p.hour)}:${pad2(p.minute)}` : "";
}

/** The same with seconds, "YYYY-MM-DD HH:MM:SS" (an audit trail). Text with no zone gives the day alone, as `dayTimeKey` does. */
export function dayTimeSecondsKey(at: DateLike, timeZone?: string): string {
  const picked = zonelessDay(at);
  if (picked !== null) return picked;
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

/**
 * A picked day: kept at exactly UTC midnight, or written as text with no zone
 * ("2026-12-18", "2026-12-18T12:00:00"). Anything else is an instant.
 */
export function isCalendarDate(d: DateLike): boolean {
  const picked = zonelessDay(d);
  if (picked !== null) return picked !== "";
  const at = asDate(d);
  return readable(at) && at.getTime() % DAY_MS === 0;
}

/**
 * The ONE rule for "is this value a picked day, and which": its day,
 * "YYYY-MM-DD", when the value is text with no zone ("2026-12-18", or
 * "2026-12-18T12:00:00" with no "Z" and no offset, whose date part is the
 * day) or sits at exactly UTC midnight (a Date, epoch milliseconds, or text
 * with its zone); null for an instant and for a date that cannot be read.
 * The answer is the same on a server and on every device. The `stamp*`
 * helpers and `ApprovedBadge` read a field that may hold either kind with it.
 */
export function pickedDayKey(d: DateLike): string | null {
  return isCalendarDate(d) ? calendarDayKey(d) : null;
}

/** True for "YYYY-MM-DD" text that names a day on the calendar. */
export function isCalendarDay(text: unknown): text is string {
  return typeof text === "string" && parseCalendarDay(text) !== null;
}

/**
 * A CALENDAR DATE as "YYYY-MM-DD": its own day, through no zone. Takes the
 * date box's own text, a date-time with no zone (its date part), an ISO
 * timestamp, or a Date kept at UTC midnight (or noon). "" for a date that
 * cannot be read.
 */
export function calendarDayKey(d: DateLike): string {
  const picked = zonelessDay(d);
  if (picked !== null) return picked;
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
  return pickedDayKey(d) ?? dayKey(d, timeZone);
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
const DAY_WORDS: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };

/** An INSTANT as a letter writes a date: "December 18, 2026", its day in the zone. Text with no zone is its own day (see `DateLike`). */
export function longDate(at: DateLike, timeZone?: string): string {
  return inWords("long", LONG, at, zonelessDay(at) !== null ? "UTC" : zoneOrCentral(timeZone));
}

/** An INSTANT's day in the zone in figures, "12/18/2026" (US order, whatever the device's language). Text with no zone is its own day (see `DateLike`). */
export function shortDate(at: DateLike, timeZone?: string): string {
  return inWords("short", SHORT, at, zonelessDay(at) !== null ? "UTC" : zoneOrCentral(timeZone));
}

/** An INSTANT as a date and time with the zone named: "Dec 31, 2026, 7:30 PM CST". Text with no zone is a picked day and gives the day alone, "Dec 18, 2026": no time or zone is invented. */
export function dateTimeWords(at: DateLike, timeZone?: string): string {
  if (zonelessDay(at) !== null) return inWords("day-words", DAY_WORDS, at, "UTC");
  return inWords("words", WORDS, at, zoneOrCentral(timeZone));
}

/** A CALENDAR DATE as a letter writes it, its own day: "December 18, 2026". */
export function calendarLongDate(d: DateLike): string {
  return inWords("long", LONG, d, "UTC");
}

/** A CALENDAR DATE in figures, its own day: "12/18/2026". */
export function calendarShortDate(d: DateLike): string {
  return inWords("short", SHORT, d, "UTC");
}

/** A field that holds either kind, as a letter writes it. */
export function stampLongDate(d: DateLike, timeZone?: string): string {
  return isCalendarDate(d) ? calendarLongDate(d) : longDate(d, timeZone);
}
