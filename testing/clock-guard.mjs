// The two-kinds-of-date rule as a source check (DESIGN-CONVENTIONS §4 "Two
// kinds of date"; lifted from the Incident & Event Hub's
// tests/central-clock-guard.test.ts, v0.53.0). An instant is read in the hub's
// zone and a picked day as it was written, both through
// `@sequel/foundation/dates` (or the hub's own helper module while it has
// one). The dates that were wrong in the hubs all came from a handful of ways
// of reading a Date: its local or UTC parts, a cut of its ISO text, a locale
// format with no zone named, a constructor or a parse that takes the
// machine's zone. This reads source as text and reports each of them.
//
// A tripwire, not a proof. It reads text, so it cannot tell a date from a
// number or know what a variable holds: a reviewed exception goes in `allow`
// with the file, a snippet of the line and the reason. It does not see a date
// compared with `now` by `<`, and it reads only the folders it is handed.
//
// Shipped as plain JavaScript (clock-guard.mjs + clock-guard.d.mts), like
// scrollers.mjs and model-lock.mjs, so it loads anywhere. Edit both together.

import { collectSourceFiles as collectFiles } from "./model-lock.mjs";

/** The shortest reason an exception may give: a reason is a sentence, not a word. */
export const CLOCK_REASON_MIN_LENGTH = 20;

/** The text of the call that opens at `open` (the index of its "("), through its matching ")". */
function callText(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "(") depth++;
    else if (source[i] === ")" && --depth === 0) return source.slice(open, i + 1);
  }
  return source.slice(open);
}

const namesZone = (call) => /\btimeZone\b/.test(call);

/** The ways of reading a date this check knows to be wrong, each with the name a report gives it. */
export const CLOCK_RULES = Object.freeze([
  // d.getFullYear(), d.getUTCMonth(), d.setDate(…): a Date's own parts, in the machine's zone or in UTC.
  { name: "a Date's local or UTC parts", pattern: /\.(?:get|set)(?:UTC)?(?:FullYear|Month|Date|Day|Hours|Minutes)\(/g },
  // d.toISOString().slice(0, 10): the UTC day (or month, or minute) of whatever d is.
  { name: "a cut of toISOString()", pattern: /\.toISOString\(\)\s*\.(?:slice|split|substring|substr|replace)\(/g },
  // createdAt.slice(0, 10) on an ISO string a client component was handed: the same cut.
  { name: "a cut of an ISO date string", pattern: /\b\w*(?:At|Date|Due|On|Day)\)?\??\.slice\(0, ?(?:7|10|16|19)\)/g },
  // d.toLocaleDateString() / new Intl.DateTimeFormat(…) with no timeZone: the machine's zone.
  { name: "a locale format with no timeZone", pattern: /\.toLocale(?:Date|Time)?String(?=\()|Intl\.DateTimeFormat(?=\()/g, unlessCall: namesZone },
  // new Date(y, m, d): built in the machine's zone.
  { name: "a Date built from parts in the machine's zone", pattern: /new Date\(\s*[\w.]+\s*,/g },
  // new Date(`${day}T12:00:00`): parsed in the machine's zone (no Z, no offset).
  { name: "a date-time parsed in the machine's zone", pattern: /new Date\(\s*[`"'][^`"')]*T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?[`"']\s*\)/g },
]);

const isComment = (line) => /^\s*(?:\/\/|\*|\/\*)/.test(line);

function rulesFor(extraRules) {
  const extra = (extraRules ?? []).map((r) => {
    if (!r || typeof r.name !== "string" || !(r.pattern instanceof RegExp)) throw new TypeError("clock-guard: an extra rule needs a name and a RegExp pattern");
    const flags = r.pattern.flags.includes("g") ? r.pattern.flags : `${r.pattern.flags}g`;
    return { name: r.name, pattern: new RegExp(r.pattern.source, flags), unlessCall: r.unlessCall };
  });
  return [...CLOCK_RULES, ...extra];
}

/**
 * Every read of a date by a way this check knows to be wrong, in one file's
 * source: `{ line, text, rule }`, in line order. A line that is a comment is
 * skipped.
 */
export function findClockReadsInSource(source, options = {}) {
  const found = [];
  const seen = new Set();
  const lines = source.split("\n");
  for (const rule of rulesFor(options.extraRules)) {
    for (const m of source.matchAll(rule.pattern)) {
      const line = source.slice(0, m.index).split("\n").length;
      const text = lines[line - 1];
      if (isComment(text)) continue;
      if (rule.unlessCall && rule.unlessCall(callText(source, m.index + m[0].length))) continue;
      // One report per line and rule: `d.getUTCFullYear()` three times on a line is one thing to fix.
      const key = `${line}|${rule.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ line, text: text.trim(), rule: rule.name });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}

const covers = (allowance, read) => allowance.path === read.path && (allowance.snippet === undefined || read.text.includes(allowance.snippet));

function checkAllow(allow) {
  for (const a of allow) {
    if (!a || typeof a.path !== "string" || !a.path) throw new TypeError("clock-guard: every allow entry needs a path");
    if (a.snippet !== undefined && (typeof a.snippet !== "string" || !a.snippet)) throw new TypeError(`clock-guard: the allow entry for ${a.path} has an empty snippet; leave snippet out to allow the whole file`);
  }
}

/**
 * Every wrong read in `files` that no `allow` entry covers. An entry with a
 * `snippet` covers the flagged lines of its file that contain the snippet;
 * one with no snippet covers its whole file (the hub's own date helper
 * module, where a date is read on purpose).
 */
export function findClockReads(files, options = {}) {
  const allow = options.allow ?? [];
  checkAllow(allow);
  const out = [];
  for (const file of files) {
    for (const read of findClockReadsInSource(file.source, options)) {
      const hit = { path: file.path, ...read };
      if (!allow.some((a) => covers(a, hit))) out.push(hit);
    }
  }
  return out;
}

/**
 * The `allow` entries that should not be there, each with why: one that
 * covers no flagged line any more (the line was fixed, moved or reworded),
 * and one whose reason is missing or shorter than CLOCK_REASON_MIN_LENGTH.
 * A hub's test expects this to be empty, so the list cannot keep a stale
 * excuse.
 */
export function findStaleClockAllowances(files, allow, options = {}) {
  checkAllow(allow);
  const reads = files.flatMap((file) => findClockReadsInSource(file.source, options).map((r) => ({ path: file.path, ...r })));
  const paths = new Set(files.map((f) => f.path));
  const out = [];
  for (const a of allow) {
    if (typeof a.reason !== "string" || a.reason.trim().length < CLOCK_REASON_MIN_LENGTH) out.push({ ...a, problem: "no-reason" });
    const used = a.snippet === undefined ? paths.has(a.path) : reads.some((r) => covers(a, r));
    if (!used) out.push({ ...a, problem: "stale" });
  }
  return out;
}

/** A readable report: one entry per hit, with the two ways out. */
export function formatClockReads(hits) {
  if (hits.length === 0) return "";
  const lines = hits.map((h) => `${h.path}:${h.line}  ${h.rule}\n    ${h.text}`);
  return [
    "A date is read off the machine's clock, in UTC, or with no zone named.",
    "Read an instant through @sequel/foundation/dates (dayKey, monthKey, longDate, pastDue ...) and a picked day through calendarDayKey,",
    "or add a reviewed exception to the allow list with the file, a snippet of the line and the reason:",
    ...lines,
  ].join("\n");
}

/** A readable report of findStaleClockAllowances. */
export function formatStaleClockAllowances(stale) {
  if (stale.length === 0) return "";
  return stale
    .map((s) => {
      const where = s.snippet === undefined ? s.path : `${s.path}: ${s.snippet}`;
      return s.problem === "stale"
        ? `stale exception (it covers no flagged line; remove it): ${where}`
        : `exception without a written reason of at least ${CLOCK_REASON_MIN_LENGTH} characters: ${where}`;
    })
    .join("\n");
}

/**
 * The source files under `dirs` (relative to `root`) the check reads: the
 * model-lock collector (`.ts` / `.tsx` / `.mts` / `.mjs` and the rest; a
 * listed folder that does not exist is skipped), minus anything under a
 * `generated` folder.
 */
export function collectSourceFiles(root, dirs, extensions) {
  const files = extensions ? collectFiles(root, dirs, extensions) : collectFiles(root, dirs);
  return files.filter((f) => !/(^|[\\/])generated[\\/]/.test(f.path));
}
