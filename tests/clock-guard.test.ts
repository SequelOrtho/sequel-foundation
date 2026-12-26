import { describe, expect, it } from "vitest";
import {
  CLOCK_REASON_MIN_LENGTH,
  CLOCK_RULES,
  collectSourceFiles,
  findClockReads,
  findClockReadsInSource,
  findStaleClockAllowances,
  formatClockReads,
  formatStaleClockAllowances,
  type ClockAllowance,
} from "../testing/clock-guard.mjs";

// DESIGN-CONVENTIONS §4 "Two kinds of date": the source check a hub runs from
// its unit suite. First the check itself (planted faults are caught, clean
// code passes, an exception needs a reason and goes stale), then the
// foundation's own source.

describe("the guard itself", () => {
  const flags = (line: string) => findClockReadsInSource(line).map((r) => r.rule);

  it.each([
    ["const year = now.getFullYear();", "a Date's local or UTC parts"],
    ["const m = new Date().getUTCMonth();", "a Date's local or UTC parts"],
    ["start.setMonth(start.getMonth() - 6);", "a Date's local or UTC parts"],
    ["const h = at.getHours();", "a Date's local or UTC parts"],
    ["const today = new Date().toISOString().slice(0, 10);", "a cut of toISOString()"],
    ["const month = new Date().toISOString().slice(0, 7);", "a cut of toISOString()"],
    ['const [day] = d.toISOString().split("T");', "a cut of toISOString()"],
    ["<td>{row.createdAt.slice(0, 10)}</td>", "a cut of an ISO date string"],
    ['<p>{letter.sentAt.slice(0, 16).replace("T", " ")}</p>', "a cut of an ISO date string"],
    ["value: values.dueDate?.slice(0, 10) ?? ''", "a cut of an ISO date string"],
    ["<p>{new Date(h.createdAt).toLocaleString()}</p>", "a locale format with no timeZone"],
    ["{label} · {new Date(approvedAt).toLocaleDateString()}", "a locale format with no timeZone"],
    ['const s = d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });', "a locale format with no timeZone"],
    ['const t = d.toLocaleTimeString([], { hour: "numeric" });', "a locale format with no timeZone"],
    ['const F = new Intl.DateTimeFormat("en-CA", { year: "numeric" });', "a locale format with no timeZone"],
    ["const due = new Date(y, m, 10);", "a Date built from parts in the machine's zone"],
    ["const at = new Date(`${reportedOn}T12:00:00`);", "a date-time parsed in the machine's zone"],
    ['const at = new Date("2026-10-20T12:00");', "a date-time parsed in the machine's zone"],
  ])("flags %s", (line, rule) => {
    expect(flags(line)).toContain(rule);
  });

  it("flags a planted line in the middle of a file, with its line number, once per line and rule", () => {
    const sample = ['import { x } from "y";', "", "export function f(d: Date) {", "  return d.toISOString().slice(0, 10);", "}"].join("\n");
    expect(findClockReadsInSource(sample)).toEqual([{ line: 4, text: "return d.toISOString().slice(0, 10);", rule: "a cut of toISOString()" }]);
    expect(findClockReadsInSource("const k = `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`;")).toHaveLength(1);
  });

  it.each([
    'const s = d.toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "long" });',
    'const s = now.toLocaleDateString("en-US", {\n  timeZone: CENTRAL_TIME_ZONE,\n  weekday: "long",\n});',
    'const F = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" });',
    "const F = new Intl.DateTimeFormat(\"en-US\", { ...options, timeZone });",
    "const day = dayKey(row.createdAt);",
    "const at = new Date(`${value}T00:00:00.000Z`);",
    "const noon = new Date(`${reportedOn}T12:00:00Z`);",
    "const start = new Date(Date.UTC(year, month, 1));",
    "const iso = at.toISOString();",
    "const now = new Date();",
    "const at = new Date(row.createdAt);",
    "const year = due.slice(0, 4);", // a period string, "YYYY-MM"
    "// const year = now.getFullYear();",
    " * `month` is 0 for January, as `Date.getMonth()` gives it.",
    "/* d.toISOString().slice(0, 10) */",
  ])("does not flag %s", (line) => {
    expect(findClockReadsInSource(line)).toEqual([]);
  });

  it("names six rules, each with a global pattern", () => {
    expect(CLOCK_RULES.map((r) => r.name)).toEqual([
      "a Date's local or UTC parts",
      "a cut of toISOString()",
      "a cut of an ISO date string",
      "a locale format with no timeZone",
      "a Date built from parts in the machine's zone",
      "a date-time parsed in the machine's zone",
    ]);
    for (const r of CLOCK_RULES) expect(r.pattern.global).toBe(true);
  });

  it("gives the same answer on a second run (no pattern keeps its place between calls)", () => {
    const line = "const year = now.getFullYear();";
    expect(findClockReadsInSource(line)).toEqual(findClockReadsInSource(line));
    expect(findClockReadsInSource(line)).toHaveLength(1);
  });

  it("takes a hub's own extra rule, with or without the g flag", () => {
    const extraRules = [{ name: "today off the server's clock", pattern: /toIsoDate\(\s*new Date\(\s*\)\s*\)/ }];
    expect(findClockReadsInSource("const today = toIsoDate(new Date());", { extraRules })).toEqual([
      { line: 1, text: "const today = toIsoDate(new Date());", rule: "today off the server's clock" },
    ]);
    expect(findClockReadsInSource("const today = toIsoDate(new Date());")).toEqual([]);
    expect(() => findClockReadsInSource("x", { extraRules: [{ name: "bad", pattern: "nope" as unknown as RegExp }] })).toThrow(/extra rule/);
  });
});

describe("over files, with reviewed exceptions", () => {
  const files = [
    { path: "lib/clean.ts", source: 'import { dayKey } from "@sequel/foundation/dates";\nexport const day = (at: Date) => dayKey(at);\n' },
    { path: "lib/faulty.ts", source: "export const year = (d: Date) => d.getFullYear();\nexport const total = (n: number) => n.toLocaleString();\n" },
    { path: "lib/dates.ts", source: "export const key = (d: Date) => d.toISOString().slice(0, 10);\n" },
  ];
  const A_NUMBER = "formats a number (a count), not a date";

  it("clean code passes; planted faults are reported with path, line, rule and text", () => {
    expect(findClockReads([files[0]])).toEqual([]);
    expect(findClockReads(files)).toEqual([
      { path: "lib/faulty.ts", line: 1, text: "export const year = (d: Date) => d.getFullYear();", rule: "a Date's local or UTC parts" },
      { path: "lib/faulty.ts", line: 2, text: "export const total = (n: number) => n.toLocaleString();", rule: "a locale format with no timeZone" },
      { path: "lib/dates.ts", line: 1, text: "export const key = (d: Date) => d.toISOString().slice(0, 10);", rule: "a cut of toISOString()" },
    ]);
  });

  it("an exception covers its snippet in its file only; one with no snippet covers the whole file", () => {
    const allow: ClockAllowance[] = [
      { path: "lib/faulty.ts", snippet: "n.toLocaleString()", reason: A_NUMBER },
      { path: "lib/dates.ts", reason: "the hub's date helper module, where a date is read on purpose" },
    ];
    expect(findClockReads(files, { allow }).map((h) => `${h.path}:${h.line}`)).toEqual(["lib/faulty.ts:1"]);
    // The same snippet under another path covers nothing.
    expect(findClockReads(files, { allow: [{ path: "lib/other.ts", snippet: "n.toLocaleString()", reason: A_NUMBER }] })).toHaveLength(3);
    expect(findStaleClockAllowances(files, allow)).toEqual([]);
  });

  it("an exception that covers nothing any more is stale, and one without a real reason is refused", () => {
    const allow: ClockAllowance[] = [
      { path: "lib/faulty.ts", snippet: "d.getMonth()", reason: "month arithmetic on a stored calendar date" }, // the line was fixed
      { path: "lib/gone.ts", reason: "a helper module that was since deleted" },
      { path: "lib/clean.ts", snippet: "dayKey(at)", reason: "covers a line the check never flagged" },
      { path: "lib/faulty.ts", snippet: "n.toLocaleString()", reason: "ok" },
      { path: "lib/faulty.ts", snippet: "d.getFullYear()", reason: undefined as unknown as string },
    ];
    const stale = findStaleClockAllowances(files, allow);
    expect(stale.map((s) => `${s.problem} ${s.path} ${s.snippet ?? "*"}`)).toEqual([
      "stale lib/faulty.ts d.getMonth()",
      "stale lib/gone.ts *",
      "stale lib/clean.ts dayKey(at)",
      "no-reason lib/faulty.ts n.toLocaleString()",
      "no-reason lib/faulty.ts d.getFullYear()",
    ]);
    const report = formatStaleClockAllowances(stale);
    expect(report).toContain("stale exception (it covers no flagged line; remove it): lib/faulty.ts: d.getMonth()");
    expect(report).toContain(`at least ${CLOCK_REASON_MIN_LENGTH} characters: lib/faulty.ts: n.toLocaleString()`);
    expect(formatStaleClockAllowances([])).toBe("");
  });

  it("refuses an allow entry with no path or an empty snippet, which would cover everything", () => {
    expect(() => findClockReads(files, { allow: [{ path: "", reason: A_NUMBER }] })).toThrow(/needs a path/);
    expect(() => findClockReads(files, { allow: [{ path: "lib/faulty.ts", snippet: "", reason: A_NUMBER }] })).toThrow(/empty snippet/);
  });

  it("the report names each hit and the two ways out, and is empty for no hits", () => {
    const report = formatClockReads(findClockReads(files));
    expect(report).toContain("lib/faulty.ts:1  a Date's local or UTC parts");
    expect(report).toContain("export const year = (d: Date) => d.getFullYear();");
    expect(report).toContain("@sequel/foundation/dates");
    expect(report).toContain("allow list");
    expect(formatClockReads([])).toBe("");
  });
});

// The foundation held to its own rule. Each exception is a line that was read
// and is right as it is.
const A_NUMBER = "formats a number (a count or an amount), not a date";
const LANDING_WEEK = "landingWeek: calendar arithmetic on the zone's day held at UTC midnight (zoneDay reads the zone first), through no machine zone";
const DEVICE_TIME = "a time of day for the person at the screen (when a save or a delete just happened on their own device), drawn after mount only: the device's clock is the right one, and no day is shown";

const ALLOW: ClockAllowance[] = [
  { path: "ui/dates.ts", reason: "the date helper module itself: the one place a Date's UTC parts and Intl formats are read" },
  { path: "holidays/index.ts", reason: "the holiday calendar works in machine-local Dates on both sides by its own contract (callers pass local dates and get local dates back); unchanged by v0.53.0" },
  { path: "deck-kit/brand-deck.ts", snippet: 'Math.round(n).toLocaleString("en-US")', reason: A_NUMBER },
  { path: "llm/input-gate.ts", snippet: "text.length.toLocaleString()", reason: A_NUMBER },
  { path: "scripts/build-adopting-docx.mjs", snippet: "buf.length.toLocaleString()", reason: A_NUMBER },
  { path: "ui/landing.ts", snippet: "day.toISOString().slice(0, 10)", reason: LANDING_WEEK },
  { path: "ui/landing.ts", snippet: "start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));", reason: LANDING_WEEK },
  { path: "ui/landing.ts", snippet: "end.setUTCDate(end.getUTCDate() + 6);", reason: LANDING_WEEK },
  { path: "ui/SaveState.tsx", snippet: "new Date(savedAt).toLocaleTimeString([], {", reason: DEVICE_TIME },
  { path: "session/session-end.ts", snippet: "new Date(endsAt).toLocaleTimeString([], {", reason: "a time of day within the hour for the person at the screen, on the device whose clock it was counted from, drawn after mount only; no day is shown" },
  { path: "ui/UndoDelete.tsx", snippet: "new Date(iso).toLocaleTimeString([], {", reason: DEVICE_TIME },
];

describe("the foundation's own source", () => {
  const DIRS = ["access", "alerts", "assistant", "brand", "connector", "deck-kit", "docs-kit", "graph", "holidays", "llm", "notify", "review-gate", "scripts", "session", "testing", "theme", "ui", "undo"];
  const files = collectSourceFiles(process.cwd(), DIRS);

  it("scans the source, and skips a folder that is not there", () => {
    expect(files.length).toBeGreaterThan(150);
    const paths = files.map((f) => f.path);
    expect(paths).toContain("ui/StatusBadges.tsx");
    expect(paths).toContain("ui/dates.ts");
    expect(paths).toContain("testing/clock-guard.mjs");
    expect(collectSourceFiles(process.cwd(), ["no-such-folder"])).toEqual([]);
  });

  it("reads no date off the machine's clock, in UTC or with no zone named, outside the reviewed exceptions", () => {
    const hits = findClockReads(files, { allow: ALLOW });
    expect(hits, formatClockReads(hits)).toEqual([]);
  });

  it("every reviewed exception still covers a flagged line and gives a reason", () => {
    const stale = findStaleClockAllowances(files, ALLOW);
    expect(stale, formatStaleClockAllowances(stale)).toEqual([]);
  });

  it("the Approved badge is no longer one of them", () => {
    const badge = files.find((f) => f.path === "ui/StatusBadges.tsx");
    expect(badge && findClockReadsInSource(badge.source)).toEqual([]);
  });
});
