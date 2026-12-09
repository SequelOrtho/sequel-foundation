import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_LANDING_TIME_ZONE,
  LANDING_SHORTCUT_MAX,
  dateInWords,
  dayPart,
  greetingFor,
  hourIn,
  isLandingCount,
  landingShortcuts,
  landingWeek,
  waitingWords,
} from "../ui/landing";

// The landing page's rules, lifted from the Scheduler Hub's chooser
// (lib/landing/rules.ts). The Central-time tables below are that hub's own
// (tests/landing/rules.test.ts), so it can swap to these without a change in
// what its page says.

const at = (iso: string) => new Date(iso);

describe("the greeting follows the clock of a zone", () => {
  it("the family's clock is Central", () => {
    expect(DEFAULT_LANDING_TIME_ZONE).toBe("America/Chicago");
  });

  it.each([
    ["2026-12-06T06:00:00Z", 0, "Morning"], // midnight Central
    ["2026-12-06T17:59:00Z", 11, "Morning"],
    ["2026-12-06T18:00:00Z", 12, "Afternoon"], // noon
    ["2026-12-06T22:59:00Z", 16, "Afternoon"],
    ["2026-12-06T23:00:00Z", 17, "Evening"],
    ["2026-12-07T05:59:00Z", 23, "Evening"], // 11:59 PM Central, already tomorrow in UTC
    ["2026-07-01T05:00:00Z", 0, "Morning"],
    ["2026-07-01T16:59:00Z", 11, "Morning"],
    ["2026-07-01T17:00:00Z", 12, "Afternoon"],
    ["2026-07-01T21:59:00Z", 16, "Afternoon"],
    ["2026-07-01T22:00:00Z", 17, "Evening"],
  ] as const)("Central, by default: %s is hour %i: %s", (iso, hour, part) => {
    expect(hourIn(at(iso))).toBe(hour);
    expect(dayPart(at(iso))).toBe(part);
    expect(hourIn(at(iso), "America/Chicago")).toBe(hour);
  });

  it("holds across both daylight-saving changes", () => {
    // Spring forward: 1:59 AM CST is followed by 3:00 AM CDT.
    expect(hourIn(at("2026-03-08T07:59:00Z"))).toBe(1);
    expect(hourIn(at("2026-03-08T08:00:00Z"))).toBe(3);
    // Fall back: 1 AM happens twice.
    expect(hourIn(at("2026-11-01T06:59:00Z"))).toBe(1);
    expect(hourIn(at("2026-11-01T07:00:00Z"))).toBe(1);
    expect(hourIn(at("2026-11-01T18:00:00Z"))).toBe(12);
    // Noon is the boundary on both days, whatever the offset.
    expect(dayPart(at("2026-03-08T16:59:00Z"))).toBe("Morning");
    expect(dayPart(at("2026-03-08T17:00:00Z"))).toBe("Afternoon");
    expect(dayPart(at("2026-11-01T17:59:00Z"))).toBe("Morning");
    expect(dayPart(at("2026-11-01T18:00:00Z"))).toBe("Afternoon");
  });

  it.each([
    ["America/New_York", "2026-12-06T16:59:00Z", 11, "Morning"],
    ["America/New_York", "2026-12-06T17:00:00Z", 12, "Afternoon"],
    ["America/Denver", "2026-12-06T23:59:00Z", 16, "Afternoon"],
    ["America/Denver", "2026-12-07T00:00:00Z", 17, "Evening"],
    ["America/Phoenix", "2026-07-01T18:59:00Z", 11, "Morning"], // no daylight saving
    ["Asia/Kolkata", "2026-12-06T06:29:00Z", 11, "Morning"], // a half-hour zone
    ["Asia/Kolkata", "2026-12-06T06:30:00Z", 12, "Afternoon"],
    ["Pacific/Auckland", "2026-12-06T11:00:00Z", 0, "Morning"], // midnight, UTC+13
    ["UTC", "2026-12-06T17:00:00Z", 17, "Evening"],
  ] as const)("another zone: %s at %s is hour %i: %s", (zone, iso, hour, part) => {
    expect(hourIn(at(iso), zone)).toBe(hour);
    expect(dayPart(at(iso), zone)).toBe(part);
  });

  it("greets by first name, and says Welcome when there is none", () => {
    const morning = at("2026-12-06T15:00:00Z");
    expect(greetingFor("Dana Whitfield", morning)).toBe("Good Morning, Dana");
    expect(greetingFor("Whitfield, Dana M", at("2026-12-06T20:00:00Z"))).toBe("Good Afternoon, Dana");
    expect(greetingFor("  Dana  ", at("2026-12-07T01:00:00Z"))).toBe("Good Evening, Dana");
    expect(greetingFor("John Smith, MD", morning)).toBe("Good Morning, John");
    for (const none of [null, undefined, "", "   ", 7, {}, "dana@example.test", ",", "123", "Smith, MD", "Ms. Lee", "Nguyen, Do", "RN Smith", "MD Van Dyke"]) {
      expect(greetingFor(none, morning), String(none)).toBe("Welcome");
    }
    // Owner ruling (Mike, 2026-12-07): "MD Anderson should be treated as
    // "Good Morning, Dr. Anderson"". "Dr. Lee" greeted "Welcome" before v0.46.0.
    expect(greetingFor("MD Anderson", morning)).toBe("Good Morning, Dr. Anderson");
    expect(greetingFor("Dr. Lee", morning)).toBe("Good Morning, Dr. Lee");
    expect(greetingFor("AVERY, JORDAN", at("2026-12-06T20:00:00Z"))).toBe("Good Afternoon, Jordan");
    expect(greetingFor("Smith, TJ", at("2026-12-07T01:00:00Z"))).toBe("Good Evening, TJ");
    expect(greetingFor("Jordan Avery, M.Ed.", morning)).toBe("Good Morning, Jordan");
  });

  it("the time of day in the greeting is the zone's", () => {
    const instant = at("2026-12-06T17:30:00Z"); // 11:30 AM Central, 12:30 PM Eastern
    expect(greetingFor("Dana Whitfield", instant)).toBe("Good Morning, Dana");
    expect(greetingFor("Dana Whitfield", instant, "America/New_York")).toBe("Good Afternoon, Dana");
  });

  it("the greeting carries the first name and nothing else of the display name", () => {
    expect(greetingFor("Dana Whitfield, RN (Float Pool)", at("2026-12-06T15:00:00Z"))).not.toMatch(/Whitfield|RN|Float/);
  });

  it("a zone Intl does not know is a mistake in the hub's code and throws", () => {
    expect(() => hourIn(at("2026-12-06T15:00:00Z"), "Central")).toThrow(RangeError);
    expect(() => landingWeek(at("2026-12-06T15:00:00Z"), "Not/AZone")).toThrow(RangeError);
  });
});

describe("today's date in words is the zone's day", () => {
  it("Central, also when UTC is already tomorrow", () => {
    expect(dateInWords(at("2026-12-07T03:00:00Z"))).toBe("Sunday, December 6, 2026");
    expect(dateInWords(at("2027-01-01T05:30:00Z"))).toBe("Thursday, December 31, 2026");
    expect(dateInWords(at("2027-01-01T06:00:00Z"))).toBe("Friday, January 1, 2027");
  });
  it("another zone names its own day", () => {
    expect(dateInWords(at("2026-12-07T03:00:00Z"), "UTC")).toBe("Monday, December 7, 2026");
    expect(dateInWords(at("2026-12-06T11:00:00Z"), "Pacific/Auckland")).toBe("Monday, December 7, 2026");
  });
});

describe("this week is the zone's week, Monday to Sunday", () => {
  it("names its dates (the Scheduler's two cases)", () => {
    // Sunday 9 PM Central: still the week that began Nov 30.
    expect(landingWeek(at("2026-12-07T03:00:00Z"))).toEqual({ start: "2026-11-30", end: "2026-12-06", label: "Nov 30 – Dec 6" });
    // Monday midnight Central: the next week.
    expect(landingWeek(at("2026-12-07T06:00:00Z"))).toEqual({ start: "2026-12-07", end: "2026-12-13", label: "Dec 7 – Dec 13" });
  });

  it("every day of a week gives the same week", () => {
    for (let day = 7; day <= 13; day++) {
      expect(landingWeek(at(`2026-12-${String(day).padStart(2, "0")}T18:00:00Z`)).start).toBe("2026-12-07");
    }
    expect(landingWeek(at("2026-12-14T18:00:00Z")).start).toBe("2026-12-14");
  });

  it("runs across a year end", () => {
    const week = { start: "2026-12-28", end: "2027-01-03", label: "Dec 28 – Jan 3" };
    expect(landingWeek(at("2026-12-28T06:00:00Z"))).toEqual(week); // Monday midnight Central
    expect(landingWeek(at("2026-12-31T18:00:00Z"))).toEqual(week);
    expect(landingWeek(at("2027-01-01T18:00:00Z"))).toEqual(week);
    expect(landingWeek(at("2027-01-04T05:59:00Z"))).toEqual(week); // Sunday 11:59 PM Central
    expect(landingWeek(at("2027-01-04T06:00:00Z")).start).toBe("2027-01-04");
  });

  it("is seven days long in the weeks the clocks change", () => {
    expect(landingWeek(at("2026-03-08T12:00:00Z"))).toEqual({ start: "2026-03-02", end: "2026-03-08", label: "Mar 2 – Mar 8" });
    expect(landingWeek(at("2026-03-09T05:00:00Z"))).toEqual({ start: "2026-03-09", end: "2026-03-15", label: "Mar 9 – Mar 15" }); // Monday midnight CDT
    expect(landingWeek(at("2026-03-09T04:59:00Z")).start).toBe("2026-03-02");
    expect(landingWeek(at("2026-11-01T12:00:00Z"))).toEqual({ start: "2026-10-26", end: "2026-11-01", label: "Oct 26 – Nov 1" });
    expect(landingWeek(at("2026-11-02T06:00:00Z")).start).toBe("2026-11-02"); // Monday midnight CST
    expect(landingWeek(at("2026-11-02T05:59:00Z")).start).toBe("2026-10-26");
  });

  it("a leap day sits in its week", () => {
    expect(landingWeek(at("2028-02-29T18:00:00Z"))).toEqual({ start: "2028-02-28", end: "2028-03-05", label: "Feb 28 – Mar 5" });
  });

  it("another zone has its own Monday", () => {
    const instant = at("2026-12-07T03:00:00Z"); // Sunday evening Central, Monday in UTC and beyond
    expect(landingWeek(instant).start).toBe("2026-11-30");
    expect(landingWeek(instant, "UTC").start).toBe("2026-12-07");
    expect(landingWeek(instant, "Pacific/Auckland").start).toBe("2026-12-07");
  });
});

describe("shortcuts", () => {
  const all = [
    { href: "/master", label: "Master Schedule", surface: "master" },
    { href: "/me", label: "My Schedule", surface: "me" },
    { href: "/approvals", label: "Approvals", surface: "approvals" },
    { href: "/reports", label: "Reports", surface: "reports" },
  ];

  it("keeps only the pages the viewer may open, in the order given", () => {
    const may = new Set(["me", "reports"]);
    expect(landingShortcuts(all, (s) => may.has(s.surface)).map((s) => s.label)).toEqual(["My Schedule", "Reports"]);
    expect(landingShortcuts(all, () => false)).toEqual([]);
    expect(landingShortcuts([], () => true)).toEqual([]);
  });

  it("shows three at most: the first three allowed", () => {
    expect(LANDING_SHORTCUT_MAX).toBe(3);
    expect(landingShortcuts(all, () => true).map((s) => s.href)).toEqual(["/master", "/me", "/approvals"]);
    expect(landingShortcuts(all, (s) => s.surface !== "master").map((s) => s.href)).toEqual(["/me", "/approvals", "/reports"]);
  });

  it("asks about a page once it could be shown, and never shows a destination twice", () => {
    const asked: string[] = [];
    const twice = [all[0], { ...all[0], label: "Master Again" }, all[1]];
    const kept = landingShortcuts(twice, (s) => (asked.push(s.label), true));
    expect(kept.map((s) => s.label)).toEqual(["Master Schedule", "My Schedule"]);
    expect(asked).toEqual(["Master Schedule", "My Schedule"]);
  });

  it("returns the hub's own objects, with whatever else they carry", () => {
    expect(landingShortcuts(all, () => true)[0]).toBe(all[0]);
  });
});

describe("counts", () => {
  it("a count is a whole number, zero or more", () => {
    for (const yes of [0, 1, 42, 12345]) expect(isLandingCount(yes)).toBe(true);
    for (const no of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, null, undefined, "3", "Dana", {}]) expect(isLandingCount(no), String(no)).toBe(false);
  });

  it("the waiting line counts in words", () => {
    expect(waitingWords(1)).toBe("1 item waiting for you");
    expect(waitingWords(4)).toBe("4 items waiting for you");
  });

  // Owner, 2026-12-09: "Group thousands in the shared card's default waiting
  // words for every hub ("1,500 items waiting for you")."
  it("groups thousands, as the badge beside the words does", () => {
    expect(waitingWords(1000)).toBe("1,000 items waiting for you");
    expect(waitingWords(1500)).toBe("1,500 items waiting for you");
    expect(waitingWords(1234567)).toBe("1,234,567 items waiting for you");
    const badge = new Intl.NumberFormat("en-US");
    for (const n of [1000, 1001, 9999, 10000, 123456, 2 ** 31]) expect(waitingWords(n)).toBe(`${badge.format(n)} items waiting for you`);
  });

  it("under 1,000 the words are what they were before grouping, to the letter", () => {
    for (let n = 0; n < 1000; n++) expect(waitingWords(n)).toBe(`${n} ${n === 1 ? "item" : "items"} waiting for you`);
  });

  it("writes anything that is not a whole number as given", () => {
    for (const n of [1.5, 1234.5678, -1500, Number.NaN, Number.POSITIVE_INFINITY, 1e21]) expect(waitingWords(n)).toBe(`${n} items waiting for you`);
  });
});

describe("the rules are pure and have a path of their own", () => {
  it("no React, no Next, nothing but the first-name rule", () => {
    const source = readFileSync("ui/landing.ts", "utf8");
    const imports = [...source.matchAll(/^import .* from "(.+)";$/gm)].map((m) => m[1]);
    expect(imports).toEqual(["./first-name"]);
    expect(source).not.toMatch(/^"use client"/m);
  });

  it("@sequel/foundation/landing is the rules file", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { exports: Record<string, unknown> };
    expect(pkg.exports["./landing"]).toBe("./ui/landing.ts");
  });
});
