import { afterEach, describe, expect, it } from "vitest";
import {
  addCalendarDays,
  asCalendarDate,
  calendarDayKey,
  calendarDaysBetween,
  calendarLongDate,
  calendarMonthKey,
  calendarShortDate,
  CENTRAL_TIME_ZONE,
  clockFor,
  dateCacheSizesForTests,
  dateTimeWords,
  dayKey,
  dayStart,
  dayStartOf,
  daysUntil,
  dayTimeKey,
  dayTimeSecondsKey,
  dueOrPastDue,
  isCalendarDate,
  isCalendarDay,
  isValidTimeZone,
  longDate,
  monthKey,
  parseCalendarDay,
  pastDue,
  pickedDayKey,
  shortDate,
  sinceAnchor,
  stampDayKey,
  stampLongDate,
  stampMonthKey,
  stampYear,
  todayAsCalendarDate,
  todayInputValue,
  todayKey,
  wallClock,
  yearOf,
  zoneOrCentral,
  zoneParts,
} from "../ui/dates";

// DESIGN-CONVENTIONS §4 "Two kinds of date". An instant is read in the hub's
// zone (Central unless one is passed); a picked day is read as it was
// written. Ported from the Incident & Event Hub's tests. Every case passes
// with the machine in any zone: the whole file is also run with TZ=UTC,
// TZ=America/Chicago and TZ=Pacific/Auckland, and the block at the end moves
// the zone inside one run.
const utc = (iso: string) => new Date(iso);
const AUCKLAND = "Pacific/Auckland";

describe("an instant's Central day", () => {
  it.each([
    // [instant, Central day, Central day and time]
    ["2026-12-18T02:15:00Z", "2026-12-17", "2026-12-17 20:15"], // a Central evening: tomorrow in UTC
    ["2026-12-18T00:30:00Z", "2026-12-17", "2026-12-17 18:30"], // 6:30 p.m. the evening before
    ["2026-12-18T05:59:59Z", "2026-12-17", "2026-12-17 23:59"], // the last second of the Central day
    ["2026-12-18T06:00:00Z", "2026-12-18", "2026-12-18 00:00"], // Central midnight, standard time
    ["2027-01-01T03:00:00Z", "2026-12-31", "2026-12-31 21:00"], // a year's turn
    ["2027-01-01T06:00:00Z", "2027-01-01", "2027-01-01 00:00"],
    ["2027-02-01T01:00:00Z", "2027-01-31", "2027-01-31 19:00"], // a month's turn
    ["2027-07-01T04:59:00Z", "2027-06-30", "2027-06-30 23:59"], // daylight time: midnight is 05:00 UTC
    ["2027-07-01T05:00:00Z", "2027-07-01", "2027-07-01 00:00"],
    ["2027-03-14T07:59:00Z", "2027-03-14", "2027-03-14 01:59"], // the spring change: 2 a.m. does not happen
    ["2027-03-14T08:00:00Z", "2027-03-14", "2027-03-14 03:00"],
    ["2027-03-15T04:30:00Z", "2027-03-14", "2027-03-14 23:30"],
    ["2027-11-07T06:30:00Z", "2027-11-07", "2027-11-07 01:30"], // the autumn change: 1 a.m. happens twice
    ["2027-11-07T07:30:00Z", "2027-11-07", "2027-11-07 01:30"],
    ["2027-11-08T05:30:00Z", "2027-11-07", "2027-11-07 23:30"],
  ])("%s is %s", (instant, day, dayTime) => {
    expect(dayKey(utc(instant))).toBe(day);
    expect(dayKey(instant)).toBe(day); // an ISO string, as a client component holds it
    expect(dayKey(utc(instant).getTime())).toBe(day); // epoch milliseconds
    expect(dayKey(instant, CENTRAL_TIME_ZONE)).toBe(day);
    expect(dayTimeKey(utc(instant))).toBe(dayTime);
    expect(monthKey(instant)).toBe(day.slice(0, 7));
    expect(yearOf(instant)).toBe(Number(day.slice(0, 4)));
    expect(stampDayKey(utc(instant))).toBe(day);
    expect(calendarDayKey(todayAsCalendarDate(utc(instant)))).toBe(day);
    expect(todayInputValue(utc(instant))).toBe(day);
    expect(todayKey(utc(instant))).toBe(day);
  });

  it("gives the parts with January as month 1 and midnight as hour 0", () => {
    expect(zoneParts("2027-01-01T06:00:00Z")).toEqual({ year: 2027, month: 1, day: 1, hour: 0, minute: 0, second: 0 });
    expect(zoneParts("2026-12-18T02:15:09Z")).toEqual({ year: 2026, month: 12, day: 17, hour: 20, minute: 15, second: 9 });
  });

  it("writes it as a letter does, in figures, with the zone named, and with seconds for an audit trail", () => {
    expect(longDate(utc("2026-12-18T02:15:00Z"))).toBe("December 17, 2026");
    expect(longDate(utc("2027-01-01T03:00:00Z"))).toBe("December 31, 2026");
    expect(shortDate("2027-01-01T03:00:00Z")).toBe("12/31/2026");
    expect(dateTimeWords("2027-01-01T01:30:00Z")).toBe("Dec 31, 2026, 7:30 PM CST");
    expect(dateTimeWords("2027-07-01T01:30:00Z")).toBe("Jun 30, 2027, 8:30 PM CDT");
    expect(dayTimeSecondsKey(utc("2026-12-18T02:15:09Z"))).toBe("2026-12-17 20:15:09");
  });
});

describe("another zone, passed last", () => {
  it("reads the same instant as that zone's day", () => {
    const at = "2026-12-18T02:15:00Z"; // 8:15 p.m. on the 17th Central; 3:15 p.m. on the 18th in Auckland
    expect(dayKey(at, AUCKLAND)).toBe("2026-12-18");
    expect(dayTimeKey(at, AUCKLAND)).toBe("2026-12-18 15:15");
    expect(dayKey(at, "UTC")).toBe("2026-12-18");
    expect(dayKey(at, "America/Los_Angeles")).toBe("2026-12-17");
    expect(longDate(at, AUCKLAND)).toBe("December 18, 2026");
    expect(shortDate(at, AUCKLAND)).toBe("12/18/2026");
    expect(todayInputValue(utc(at), AUCKLAND)).toBe("2026-12-18");
    expect(wallClock(utc(at), AUCKLAND).toISOString()).toBe("2026-12-18T15:15:00.000Z");
    expect(pastDue("2026-12-17", utc(at), AUCKLAND)).toBe(true);
    expect(pastDue("2026-12-17", utc(at))).toBe(false);
  });

  it("falls back to Central for a zone the runtime does not know, and refuses a fixed offset", () => {
    expect(isValidTimeZone("America/Chicago")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
    for (const bad of ["-06:00", "Mars/Olympus", "", null, undefined, 5, "America/Chicago; drop"]) expect(isValidTimeZone(bad)).toBe(false);
    expect(zoneOrCentral("Mars/Olympus")).toBe(CENTRAL_TIME_ZONE);
    expect(zoneOrCentral(undefined)).toBe(CENTRAL_TIME_ZONE);
    expect(zoneOrCentral(AUCKLAND)).toBe(AUCKLAND);
    expect(dayKey("2026-12-18T02:15:00Z", "Mars/Olympus")).toBe("2026-12-17");
  });
});

describe("a picked day", () => {
  it("is read as written, through no zone", () => {
    const picked = utc("2026-12-18T00:00:00.000Z");
    expect(isCalendarDate(picked)).toBe(true);
    expect(isCalendarDate("2026-12-18")).toBe(true);
    expect(calendarDayKey(picked)).toBe("2026-12-18");
    expect(calendarDayKey("2026-12-18T00:00:00.000Z")).toBe("2026-12-18");
    expect(calendarDayKey("2026-12-18")).toBe("2026-12-18");
    expect(stampDayKey(picked)).toBe("2026-12-18"); // not the 17th, its Central day as an instant
    expect(stampMonthKey(utc("2027-01-01T00:00:00.000Z"))).toBe("2027-01");
    expect(stampYear(utc("2027-01-01T00:00:00.000Z"))).toBe(2027);
    expect(calendarLongDate(picked)).toBe("December 18, 2026");
    expect(calendarLongDate("2026-12-18")).toBe("December 18, 2026");
    expect(calendarShortDate("2026-12-18")).toBe("12/18/2026");
    expect(calendarShortDate(picked)).toBe("12/18/2026");
    expect(stampLongDate(picked)).toBe("December 18, 2026");
    expect(asCalendarDate(picked)).toBe(picked);
  });

  it("a day kept at noon is its own day", () => {
    expect(calendarDayKey(utc("2026-12-18T12:00:00.000Z"))).toBe("2026-12-18");
  });

  it("its month is the month as written, where a zone would move it", () => {
    // The 1st, kept at UTC midnight: 6 or 7 p.m. the evening before in Central time.
    expect(calendarMonthKey(utc("2027-04-01T00:00:00.000Z"))).toBe("2027-04");
    expect(monthKey(utc("2027-04-01T00:00:00.000Z"))).toBe("2027-03"); // what a zone does to it
    expect(calendarMonthKey("2027-12-31")).toBe("2027-12");
  });

  it("an instant in a field that holds either is read as an instant", () => {
    const stamped = utc("2027-01-01T03:00:00.000Z"); // 9 p.m. on 31 December, Central
    expect(isCalendarDate(stamped)).toBe(false);
    expect(stampDayKey(stamped)).toBe("2026-12-31");
    expect(stampMonthKey(stamped)).toBe("2026-12");
    expect(stampYear(stamped)).toBe(2026);
    expect(stampLongDate(stamped)).toBe("December 31, 2026");
    expect(asCalendarDate(stamped).toISOString()).toBe("2026-12-31T00:00:00.000Z");
    expect(stampDayKey(stamped, AUCKLAND)).toBe("2027-01-01");
  });

  it("text that is not a day on the calendar is refused, never rolled over", () => {
    expect(parseCalendarDay("2026-02-28")?.toISOString()).toBe("2026-02-28T00:00:00.000Z");
    expect(parseCalendarDay("2028-02-29")?.toISOString()).toBe("2028-02-29T00:00:00.000Z");
    for (const bad of ["2026-02-31", "2027-02-29", "2026-13-01", "2026-00-10", "2026-04-31", "2026-1-5", "12/18/2026", "2026-12-18T00:00:00Z", ""]) {
      expect(parseCalendarDay(bad), bad).toBeNull();
      expect(isCalendarDay(bad), bad).toBe(false);
    }
    expect(isCalendarDay("2026-12-18")).toBe(true);
    expect(isCalendarDay(utc("2026-12-18T00:00:00Z"))).toBe(false); // text only
  });

  it("calendar arithmetic goes through no zone and no clock change", () => {
    expect(addCalendarDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addCalendarDays("2027-03-13", 2)).toBe("2027-03-15"); // across the spring change
    expect(addCalendarDays("2027-11-06", 2)).toBe("2027-11-08"); // across the autumn change
    expect(addCalendarDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addCalendarDays(utc("2026-12-18T00:00:00Z"), 90)).toBe("2027-03-18");
    expect(calendarDaysBetween("2026-12-18", "2027-03-18")).toBe(90);
    expect(calendarDaysBetween("2027-03-18", "2026-12-18")).toBe(-90);
    expect(calendarDaysBetween("2027-03-13", "2027-03-15")).toBe(2);
  });
});

describe("now, read against a picked day", () => {
  it.each([
    ["2026-12-18T02:15:30.250Z", "2026-12-17T20:15:30.250Z"],
    ["2026-12-18T06:00:00.000Z", "2026-12-18T00:00:00.000Z"],
    ["2027-01-01T03:00:00.000Z", "2026-12-31T21:00:00.000Z"],
    ["2027-07-01T04:59:00.000Z", "2027-06-30T23:59:00.000Z"],
    ["2027-03-14T08:00:00.000Z", "2027-03-14T03:00:00.000Z"],
    ["2027-11-07T07:30:00.000Z", "2027-11-07T01:30:00.000Z"],
  ])("the Central wall clock at %s reads %s", (instant, wall) => {
    expect(wallClock(utc(instant)).toISOString()).toBe(wall);
  });

  it("a clock that starts at a picked day reads the wall clock; one that starts at an instant reads the instant", () => {
    const now = utc("2026-12-18T02:15:00.000Z");
    expect(clockFor(utc("2026-10-01T00:00:00.000Z"), now).toISOString()).toBe("2026-12-17T20:15:00.000Z");
    expect(clockFor(utc("2026-10-01T15:42:00.000Z"), now)).toBe(now);
  });

  it("an interval that starts at a picked day ends on the wall clock", () => {
    const DAY = 86_400_000;
    const opened = utc("2026-10-01T00:00:00.000Z");
    // Closed at 9 p.m. Central on day 59 (03:00 UTC on day 60).
    const closed = utc("2026-11-30T03:00:00.000Z");
    expect(sinceAnchor(opened, closed) / DAY).toBe(59.875);
    // A date typed in a date box is a picked day too: plain days.
    expect(sinceAnchor(opened, utc("2026-11-30T00:00:00.000Z")) / DAY).toBe(60);
    // Two instants: elapsed time.
    expect(sinceAnchor(utc("2026-10-01T15:00:00.000Z"), closed)).toBe(closed.getTime() - utc("2026-10-01T15:00:00.000Z").getTime());
  });
});

describe("is a due date past: two rules", () => {
  const due = utc("2026-12-17T00:00:00.000Z");
  // [now, what it is in Central, overdue from the day after, overdue on the due date, days until]
  const CASES: [string, string, boolean, boolean, number][] = [
    ["2026-12-16T15:00:00Z", "the morning of the 16th", false, false, 1],
    ["2026-12-17T00:30:00Z", "6:30 p.m. on the 16th: the 17th in UTC", false, false, 1],
    ["2026-12-17T01:30:00Z", "7:30 p.m. on the 16th", false, false, 1],
    ["2026-12-17T05:59:59Z", "the last second of the 16th", false, false, 1],
    ["2026-12-17T06:00:00Z", "the first moment of the 17th", false, true, 0],
    ["2026-12-17T15:00:00Z", "the morning of the 17th", false, true, 0],
    ["2026-12-18T02:15:00Z", "8:15 p.m. on the 17th: the 18th in UTC", false, true, 0],
    ["2026-12-18T05:59:59Z", "the last second of the 17th", false, true, 0],
    ["2026-12-18T06:00:00Z", "the first moment of the 18th", true, true, -1],
    ["2026-12-19T15:00:00Z", "the 19th", true, true, -2],
  ];

  it.each(CASES)("at %s (%s)", (now, _what, after, on, until) => {
    expect(pastDue(due, utc(now))).toBe(after);
    expect(dueOrPastDue(due, utc(now))).toBe(on);
    expect(daysUntil(due, utc(now))).toBe(until);
    // The date box's own text, and an ISO string, read the same.
    expect(pastDue("2026-12-17", utc(now))).toBe(after);
    expect(dueOrPastDue("2026-12-17T00:00:00.000Z", utc(now))).toBe(on);
  });

  it("holds at a month's and a year's turn", () => {
    expect(pastDue("2026-12-31", utc("2027-01-01T03:00:00Z"))).toBe(false); // 9 p.m. on 31 December
    expect(pastDue("2026-12-31", utc("2027-01-01T06:00:00Z"))).toBe(true);
    expect(dueOrPastDue("2027-01-01", utc("2027-01-01T03:00:00Z"))).toBe(false);
    expect(dueOrPastDue("2027-01-01", utc("2027-01-01T06:00:00Z"))).toBe(true);
    expect(daysUntil("2027-01-01", utc("2027-01-01T03:00:00Z"))).toBe(1);
    expect(pastDue("2027-06-30", utc("2027-07-01T04:59:00Z"))).toBe(false); // daylight time
    expect(pastDue("2027-06-30", utc("2027-07-01T05:00:00Z"))).toBe(true);
  });

  it("a date that cannot be read is never called overdue", () => {
    expect(pastDue("not a date", utc("2027-01-01T06:00:00Z"))).toBe(false);
    expect(dueOrPastDue("", utc("2027-01-01T06:00:00Z"))).toBe(false);
    expect(pastDue("2026-12-17", new Date(Number.NaN))).toBe(false);
    expect(daysUntil("not a date", utc("2027-01-01T06:00:00Z"))).toBeNaN();
  });
});

describe("a date that cannot be read", () => {
  it("gives an empty text, null parts or NaN, and never throws", () => {
    const bad = new Date(Number.NaN);
    expect(zoneParts(bad)).toBeNull();
    for (const text of [dayKey(bad), monthKey(bad), dayTimeKey(bad), dayTimeSecondsKey(bad), calendarDayKey(bad), calendarDayKey("soon"), longDate(bad), shortDate("soon"), dateTimeWords(bad), calendarLongDate(bad), stampDayKey(bad), addCalendarDays("soon", 1)]) {
      expect(text).toBe("");
    }
    expect(yearOf(bad)).toBeNaN();
    expect(stampYear(bad)).toBeNaN();
    expect(isCalendarDate(bad)).toBe(false);
    expect(wallClock(bad).getTime()).toBeNaN();
    expect(dayStartOf("2026-02-31").getTime()).toBeNaN();
  });
});

// The bounds a stored instant is compared with: 00:00 in the zone, as a real
// instant, with the zone's own offset for that day (never a fixed -6).
describe("the instant a day begins", () => {
  const iso = (y: number, m: number, d: number, tz?: string) => dayStart(y, m, d, tz).toISOString();

  it("is 06:00 UTC on Central standard time and 05:00 UTC on daylight time", () => {
    expect(iso(2027, 1, 1)).toBe("2027-01-01T06:00:00.000Z");
    expect(iso(2027, 7, 1)).toBe("2027-07-01T05:00:00.000Z");
    expect(dayStartOf("2027-07-01").toISOString()).toBe("2027-07-01T05:00:00.000Z");
    expect(dayStartOf(utc("2027-01-01T00:00:00Z")).toISOString()).toBe("2027-01-01T06:00:00.000Z");
  });

  it("follows the clocks through both changes of 2027 (14 March, 7 November)", () => {
    // The day the clocks go forward still begins on standard time; at 2 a.m. they change.
    expect(iso(2027, 3, 13)).toBe("2027-03-13T06:00:00.000Z");
    expect(iso(2027, 3, 14)).toBe("2027-03-14T06:00:00.000Z");
    expect(iso(2027, 3, 15)).toBe("2027-03-15T05:00:00.000Z");
    // The day they go back still begins on daylight time.
    expect(iso(2027, 11, 6)).toBe("2027-11-06T05:00:00.000Z");
    expect(iso(2027, 11, 7)).toBe("2027-11-07T05:00:00.000Z");
    expect(iso(2027, 11, 8)).toBe("2027-11-08T06:00:00.000Z");
    // So those two days are 23 and 25 hours long.
    expect(dayStart(2027, 3, 15).getTime() - dayStart(2027, 3, 14).getTime()).toBe(23 * 3_600_000);
    expect(dayStart(2027, 11, 8).getTime() - dayStart(2027, 11, 7).getTime()).toBe(25 * 3_600_000);
  });

  it("gives the first of the months either side of a clock change", () => {
    expect(iso(2027, 3, 1)).toBe("2027-03-01T06:00:00.000Z");
    expect(iso(2027, 4, 1)).toBe("2027-04-01T05:00:00.000Z");
    expect(iso(2027, 11, 1)).toBe("2027-11-01T05:00:00.000Z");
    expect(iso(2027, 12, 1)).toBe("2027-12-01T06:00:00.000Z");
  });

  it("rolls a month or a day past its range over, as period arithmetic asks", () => {
    expect(iso(2027, 13, 1)).toBe("2028-01-01T06:00:00.000Z");
    expect(iso(2027, 0, 1)).toBe("2026-12-01T06:00:00.000Z");
    expect(iso(2028, 3, 0)).toBe("2028-02-29T06:00:00.000Z"); // the last day of a leap February
  });

  it("is the first instant of that Central day: the millisecond before is the day before", () => {
    for (let month = 1; month <= 12; month++) {
      for (const day of [1, 7, 8, 14, 15, 28]) {
        const start = dayStart(2027, month, day);
        const key = `2027-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        expect(dayKey(start)).toBe(key);
        expect(dayKey(new Date(start.getTime() - 1))).toBe(addCalendarDays(key, -1));
      }
    }
  });

  it("works in other zones, east and west of UTC and on a half-hour offset", () => {
    expect(iso(2027, 1, 1, "UTC")).toBe("2027-01-01T00:00:00.000Z");
    expect(iso(2027, 1, 1, AUCKLAND)).toBe("2026-12-31T11:00:00.000Z"); // UTC+13 in its summer
    expect(iso(2027, 7, 1, AUCKLAND)).toBe("2027-06-30T12:00:00.000Z"); // UTC+12 in its winter
    expect(iso(2027, 1, 1, "America/Los_Angeles")).toBe("2027-01-01T08:00:00.000Z");
    expect(iso(2027, 1, 1, "Asia/Kolkata")).toBe("2026-12-31T18:30:00.000Z");
    expect(iso(2027, 1, 1, "Pacific/Kiritimati")).toBe("2026-12-31T10:00:00.000Z"); // UTC+14
  });

  it("in a zone whose clocks change at midnight, the day begins at its first moment that exists", () => {
    // Santiago, 5 September 2027: 00:00 does not happen there (the clocks go from 23:59:59 to 01:00).
    const start = dayStart(2027, 9, 5, "America/Santiago");
    expect(start.toISOString()).toBe("2027-09-05T04:00:00.000Z");
    expect(dayTimeKey(start, "America/Santiago")).toBe("2027-09-05 01:00");
    expect(dayKey(start, "America/Santiago")).toBe("2027-09-05");
    expect(dayKey(new Date(start.getTime() - 1), "America/Santiago")).toBe("2027-09-04");
    for (const [y, m, d] of [[2027, 4, 4], [2027, 4, 3], [2027, 9, 4], [2027, 9, 6]]) {
      const s = dayStart(y, m, d, "America/Santiago");
      const key = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      expect(dayKey(s, "America/Santiago")).toBe(key);
      expect(dayKey(new Date(s.getTime() - 1), "America/Santiago")).toBe(addCalendarDays(key, -1));
    }
  });
});

// Independent review of v0.53.0, F1 and F2. Text with no zone names a day and
// no moment. Before the fix the engine read "2026-12-18" as UTC midnight (the
// 17th in Central) and "2026-12-17T12:00:00" in the machine's own zone.
describe("text with no zone is a picked day, in every helper and every machine zone", () => {
  const realTz = process.env.TZ;
  afterEach(() => {
    if (realTz === undefined) delete process.env.TZ;
    else process.env.TZ = realTz;
  });
  const MACHINES = ["UTC", "America/Chicago", "Pacific/Auckland", "Pacific/Pago_Pago"];

  it.each(MACHINES)("the instant helpers answer that day, never the day before, with the machine in %s", (tz) => {
    process.env.TZ = tz;
    for (const zone of [undefined, "UTC", AUCKLAND, "America/Los_Angeles"]) {
      expect(dayKey("2026-12-18", zone)).toBe("2026-12-18");
      expect(monthKey("2027-01-01", zone)).toBe("2027-01");
      expect(yearOf("2027-01-01", zone)).toBe(2027);
      expect(shortDate("2026-12-18", zone)).toBe("12/18/2026");
      expect(longDate("2026-12-18", zone)).toBe("December 18, 2026");
      expect(zoneParts("2026-12-18", zone)).toEqual({ year: 2026, month: 12, day: 18, hour: 0, minute: 0, second: 0 });
      expect(stampDayKey("2026-12-18", zone)).toBe("2026-12-18");
      expect(stampLongDate("2026-12-18", zone)).toBe("December 18, 2026");
    }
  });

  it.each(MACHINES)("a helper that also gives a time of day gives the day alone, with the machine in %s", (tz) => {
    process.env.TZ = tz;
    expect(dayTimeKey("2026-12-18")).toBe("2026-12-18");
    expect(dayTimeSecondsKey("2026-12-18")).toBe("2026-12-18");
    expect(dateTimeWords("2026-12-18")).toBe("Dec 18, 2026");
    expect(dayTimeKey("2026-12-17T12:00:00")).toBe("2026-12-17");
    expect(dateTimeWords("2026-12-17T12:00:00", AUCKLAND)).toBe("Dec 17, 2026");
  });

  it.each(MACHINES)("a date-time with no Z and no offset is its date part, with the machine in %s", (tz) => {
    process.env.TZ = tz;
    for (const text of ["2026-12-17T12:00", "2026-12-17T12:00:00", "2026-12-17T12:00:00.000", "2026-12-17T00:00:00", "2026-12-17T23:59:59", "2026-12-17T13:00:00", "2026-12-17T11:00:00"]) {
      expect(dayKey(text)).toBe("2026-12-17");
      expect(dayKey(text, AUCKLAND)).toBe("2026-12-17");
      expect(shortDate(text)).toBe("12/17/2026");
      expect(longDate(text)).toBe("December 17, 2026");
      expect(calendarDayKey(text)).toBe("2026-12-17");
      expect(calendarShortDate(text)).toBe("12/17/2026");
      expect(calendarLongDate(text)).toBe("December 17, 2026");
      expect(isCalendarDate(text)).toBe(true);
      expect(stampDayKey(text)).toBe("2026-12-17");
      expect(stampMonthKey(text)).toBe("2026-12");
      expect(stampYear(text)).toBe(2026);
      expect(pastDue(text, utc("2026-12-18T05:59:59Z"))).toBe(false);
      expect(pastDue(text, utc("2026-12-18T06:00:00Z"))).toBe(true);
      expect(dayStartOf(text).toISOString()).toBe("2026-12-17T06:00:00.000Z");
    }
  });

  it.each(MACHINES)("text that carries its zone is still an instant, with the machine in %s", (tz) => {
    process.env.TZ = tz;
    expect(dayKey("2026-12-18T02:15:00Z")).toBe("2026-12-17");
    expect(dayKey("2026-12-18T02:15:00+00:00")).toBe("2026-12-17");
    expect(dayKey("2026-12-17T23:15:00-06:00")).toBe("2026-12-17");
    expect(dayKey("2026-12-18T00:00:00.000Z")).toBe("2026-12-17"); // an instant helper reads an instant
    expect(dayTimeKey("2026-12-18T02:15:00Z")).toBe("2026-12-17 20:15");
    expect(dateTimeWords("2026-12-18T02:15:00Z")).toBe("Dec 17, 2026, 8:15 PM CST");
  });

  it.each(MACHINES)("pickedDayKey: text with no zone, or exactly UTC midnight however it is held, with the machine in %s", (tz) => {
    process.env.TZ = tz;
    expect(pickedDayKey("2026-07-14")).toBe("2026-07-14");
    expect(pickedDayKey("2026-12-17T12:00:00")).toBe("2026-12-17");
    expect(pickedDayKey(new Date("2026-07-14"))).toBe("2026-07-14");
    expect(pickedDayKey(Date.UTC(2026, 6, 14))).toBe("2026-07-14");
    expect(pickedDayKey("2026-07-14T00:00:00.000Z")).toBe("2026-07-14");
    expect(pickedDayKey("2026-12-18T02:15:00Z")).toBeNull();
    expect(pickedDayKey(utc("2026-12-18T02:15:00Z"))).toBeNull();
    expect(pickedDayKey(utc("2026-12-18T02:15:00Z").getTime())).toBeNull();
    expect(pickedDayKey(new Date(Number.NaN))).toBeNull();
    expect(pickedDayKey("soon")).toBeNull();
  });

  it("text of that shape that is not a day on the calendar cannot be read, and is never rolled over", () => {
    for (const bad of [
      "2026-02-31",
      "2026-02-31T12:00:00",
      "2026-13-01T08:00",
      // Second review round: a time that is not a time of day, with "T" or a space.
      "2026-12-18T99:99",
      "2026-12-18T24:00",
      "2026-12-18T12:60",
      "2026-12-18T12:00:60",
      "2026-12-18 25:00:00",
      "2026-02-31 12:00:00",
    ]) {
      // An unreadable date is never overdue, has no day and no month.
      expect(calendarDayKey(bad)).toBe("");
      expect(calendarMonthKey(bad)).toBe("");
      expect(pastDue(bad, new Date("2027-06-01T18:00:00Z"))).toBe(false);
      expect(dueOrPastDue(bad, new Date("2027-06-01T18:00:00Z"))).toBe(false);
      expect(dayKey(bad)).toBe("");
      expect(shortDate(bad)).toBe("");
      expect(longDate(bad)).toBe("");
      expect(dateTimeWords(bad)).toBe("");
      expect(zoneParts(bad)).toBeNull();
      expect(yearOf(bad)).toBeNaN();
      expect(isCalendarDate(bad)).toBe(false);
      expect(pickedDayKey(bad)).toBeNull();
      expect(stampDayKey(bad)).toBe("");
    }
    expect(dayTimeKey("2026-02-31T12:00:00")).toBe("");
    expect(calendarDayKey("2026-02-31T12:00:00")).toBe("");
    expect(calendarShortDate("2026-02-31T12:00:00")).toBe("");
  });

  // Third review round: no text without a zone at its end is ever handed to
  // the engine, so no near-miss shape can name different days on two machines.
  it("text of any other shape with no zone at its end cannot be read, on any machine", () => {
    for (const bad of [
      "2026-12-18t12:00",
      "2026-12-18  12:00",
      "2026-12-18 12:00:00 ",
      " 2026-12-18",
      "12/18/2026",
      "12/18/2026 12:00",
      "Dec 18, 2026",
      "December 18, 2026 12:00:00",
      "2026-12-18T12",
      "soon",
    ]) {
      expect(dayKey(bad)).toBe("");
      expect(shortDate(bad)).toBe("");
      expect(calendarDayKey(bad)).toBe("");
      expect(stampDayKey(bad)).toBe("");
      expect(pickedDayKey(bad)).toBeNull();
      expect(isCalendarDate(bad)).toBe(false);
      expect(zoneParts(bad)).toBeNull();
      expect(pastDue(bad, new Date("2027-06-01T18:00:00Z"))).toBe(false);
      expect(dueOrPastDue(bad, new Date("2027-06-01T18:00:00Z"))).toBe(false);
    }
  });

  it("text that ends with its zone is still an instant, in every spelling of the zone", () => {
    // All of these are 8:15 p.m. Central on 17 December 2026.
    for (const zoned of [
      "2026-12-18T02:15:00Z",
      "2026-12-18T02:15:00.000z",
      "2026-12-17T20:15:00-06:00",
      "2026-12-17T20:15:00-0600",
      "2026-12-18 02:15:00+00",
      "2026-12-17 20:15:00.5-06",
      "2026-12-18T07:45:00+05:30",
    ]) {
      expect(dayKey(zoned)).toBe("2026-12-17");
      expect(dayKey(zoned, "Pacific/Auckland")).toBe("2026-12-18");
      expect(pickedDayKey(zoned)).toBeNull();
    }
  });

  // Review round 4, F7: the zone at the end is not enough; the whole text must be a date.
  it("text that only ends like a zone is unreadable, never a date the engine guessed", () => {
    for (const bad of [
      "1Z",
      "soon 5Z",
      "Dec 18 2026 1Z",
      "7 GMT",
      "call at 12:00+06",
      "2026-02-31T12:00:00Z", // not a day on the calendar
      "2026-12-18T24:00:00Z", // not a time of day
      "2026-12-18T12:00:00+99:00", // not an offset
      "2026-12-18T02:15:00Z ", // a stray space
      // What toUTCString(), an email header and toString() write: unreadable on purpose (review round 5).
      "Fri, 18 Dec 2026 02:15:00 GMT",
      "Fri, 18 Dec 2026 02:15:00 +0000",
      "Fri Dec 18 2026 02:15:00 GMT+0000 (Coordinated Universal Time)",
      "Fri, 18 Dec 2026 02:15:00 CST",
      // The impossible values the engine would roll over in those shapes.
      "Fri, 31 Feb 2026 02:15:00 GMT",
      "Fri, 18 Dec 2026 24:00:00 GMT",
      "Fri, 18 Dec 2026 02:15:00 +9999",
      "Fri Feb 31 2026 02:15:00 GMT+0000",
    ]) {
      expect(dayKey(bad), bad).toBe("");
      expect(shortDate(bad), bad).toBe("");
      expect(zoneParts(bad), bad).toBeNull();
      expect(calendarDayKey(bad), bad).toBe("");
      expect(isCalendarDate(bad), bad).toBe(false);
      expect(pastDue(bad, new Date("2027-06-01T18:00:00Z")), bad).toBe(false);
      expect(dueOrPastDue(bad, new Date("2027-06-01T18:00:00Z")), bad).toBe(false);
    }
  });

  it("a Date is handed over as itself or as toISOString(): its other written forms are unreadable", () => {
    const at = new Date("2026-12-18T02:15:00Z");
    expect(dayTimeKey(at.toISOString())).toBe(dayTimeKey(at));
    expect(dayTimeKey(JSON.parse(JSON.stringify(at)))).toBe(dayTimeKey(at));
    for (const written of [String(at), at.toUTCString(), at.toLocaleString("en-US")]) expect(dayTimeKey(written), written).toBe("");
  });

  it("a date-time with a space and no zone is its written day on every machine, like the T form", () => {
    for (const text of ["2026-12-18 00:30:00", "2026-12-18 23:59", "2026-12-18 12:00:00.000"]) {
      expect(dayKey(text)).toBe("2026-12-18");
      expect(shortDate(text)).toBe("12/18/2026");
      expect(calendarDayKey(text)).toBe("2026-12-18");
      expect(pickedDayKey(text)).toBe("2026-12-18");
      expect(pastDue(text, new Date("2026-12-19T05:59:00Z"))).toBe(false); // 11:59 p.m. Central on the 18th
      expect(pastDue(text, new Date("2026-12-19T06:00:00Z"))).toBe(true); // the 19th has begun in Central
    }
  });
});

// Independent review of v0.53.0, F3: a zone name can come from a viewer.
describe("the zone caches stay bounded", () => {
  it("an unknown zone name is never remembered", () => {
    expect(isValidTimeZone("America/Chicago")).toBe(true);
    const before = dateCacheSizesForTests();
    for (let i = 0; i < 2000; i++) {
      expect(isValidTimeZone(`Mars/Crater_${i}`)).toBe(false);
      expect(dayKey("2027-01-01T03:00:00.000Z", `Nowhere/Place${i}`)).toBe("2026-12-31"); // Central
    }
    const after = dateCacheSizesForTests();
    expect(after.zones).toBe(before.zones);
    expect(after.formatters).toBe(before.formatters);
  });

  it("known zones, spelled every which way, stop being remembered at the cap and still answer", () => {
    const spellings = new Set<string>();
    const names = ["America/Chicago", "America/Los_Angeles", "Pacific/Auckland", "Europe/London", "Asia/Kolkata", "America/New_York"];
    for (const name of names) {
      // Zone names match in any letter case: 2^n spellings of each are all "valid".
      for (let mask = 0; mask < 256; mask++) {
        let i = 0;
        spellings.add(name.replace(/[A-Za-z]/g, (c) => (i < 8 && (mask >> i++) & 1 ? c.toUpperCase() : c.toLowerCase())));
      }
    }
    const valid = [...spellings].filter((tz) => isValidTimeZone(tz));
    const { zonesMax, formattersMax } = dateCacheSizesForTests();
    expect(valid.length).toBeGreaterThan(zonesMax); // the runtime accepts them, or this test proves nothing
    expect(valid.length * 3).toBeGreaterThan(formattersMax);
    for (const tz of valid) {
      // 10:30 UTC on 1 January is 1 January in all six zones.
      expect(dayKey("2027-01-01T10:30:00.000Z", tz)).toBe("2027-01-01");
      expect(shortDate("2027-01-01T10:30:00.000Z", tz)).toBe("1/1/2027");
      expect(longDate("2027-01-01T10:30:00.000Z", tz)).toBe("January 1, 2027");
    }
    const sizes = dateCacheSizesForTests();
    expect(sizes.zones).toBeLessThanOrEqual(zonesMax);
    expect(sizes.formatters).toBeLessThanOrEqual(formattersMax);
    expect(dayKey("2027-01-01T03:00:00.000Z")).toBe("2026-12-31"); // Central still answers past the cap
  });
});

describe("whatever zone the machine is in", () => {
  const realTz = process.env.TZ;
  afterEach(() => {
    if (realTz === undefined) delete process.env.TZ;
    else process.env.TZ = realTz;
  });

  it.each(["UTC", "America/Chicago", "Pacific/Auckland", "Asia/Kolkata"])("answers the same with the machine in %s", (tz) => {
    process.env.TZ = tz;
    const evening = new Date("2027-01-01T03:00:00.000Z"); // 9 p.m. on 31 December, Central
    expect(dayKey(evening)).toBe("2026-12-31");
    expect(monthKey(evening)).toBe("2026-12");
    expect(yearOf(evening)).toBe(2026);
    expect(dayTimeKey(evening)).toBe("2026-12-31 21:00");
    expect(shortDate(evening)).toBe("12/31/2026");
    expect(longDate(evening)).toBe("December 31, 2026");
    expect(dateTimeWords(evening)).toBe("Dec 31, 2026, 9:00 PM CST");
    expect(todayInputValue(evening)).toBe("2026-12-31");
    expect(wallClock(evening).toISOString()).toBe("2026-12-31T21:00:00.000Z");
    expect(calendarDayKey(new Date("2026-12-18T00:00:00.000Z"))).toBe("2026-12-18");
    expect(calendarLongDate("2026-12-18")).toBe("December 18, 2026");
    expect(parseCalendarDay("2026-12-18")?.toISOString()).toBe("2026-12-18T00:00:00.000Z");
    expect(addCalendarDays("2027-03-13", 2)).toBe("2027-03-15");
    expect(pastDue("2026-12-31", evening)).toBe(false);
    expect(dueOrPastDue("2026-12-31", evening)).toBe(true);
    expect(dueOrPastDue("2027-01-01", evening)).toBe(false);
    expect(dayStart(2027, 4, 1).toISOString()).toBe("2027-04-01T05:00:00.000Z");
    expect(dayStart(2027, 12, 1).toISOString()).toBe("2027-12-01T06:00:00.000Z");
    expect(dayStart(2027, 3, 14).toISOString()).toBe("2027-03-14T06:00:00.000Z");
    expect(dayStart(2027, 11, 7).toISOString()).toBe("2027-11-07T05:00:00.000Z");
  });
});
