#!/usr/bin/env node
// Move the long entries of a repository's CLAUDE.md, word for word, into
// docs/claude/, leaving one index line each (testing/claude-md.mjs holds the
// rules). Run it when the hub's CLAUDE.md size test fails.
//
//   node node_modules/@sequel/foundation/scripts/slim-claude-md.mjs [repo-dir] [--dry-run]
//       [--keep "A section's heading"]… [--under <bytes>]
//
// --keep names a section that stays in CLAUDE.md whole, beside the ones that
// always do (the heading's first words are enough; give it once per section).
// --under asks for a smaller result than the usual four fifths of the limit,
// and lets shorter entries move to get there. Without them it splits as it
// did. It also names each sub-heading and lead-in line that stays while entries
// that stood under it moved (v0.62.2): what such a line says of them is then
// yours to add to the notes file. An option it does not know, and a second folder, are refused (before
// v0.58.1 an unknown option was ignored).
//
// The foundation's own CLAUDE.md was slimmed with (v0.58.1), and is again with:
//   node scripts/slim-claude-md.mjs . --keep "What this repo is" --keep "Commands" \
//     --keep "Releasing" --keep "The fleet" --under 116000
// (--under was 110000 at v0.58.1. At v0.58.7 the file could not get under
// that, as the next paragraph says, and 116000 was used. At v0.60.0 the
// smallest it could reach was 118138 bytes, and 118500 was used. At v0.61.0:
// 119036 with 119500, then, with that release's entry added, 119900. At v0.62.0:
// 119688 with 119900. At v0.62.1: 119968 with 120100.)
//
// As that file grows, entries too short to move add up, and the run then says
// the result is not under the size asked for: raise --under (to the limit at
// most), or leave it out.
//
// It writes nothing unless the original can be rebuilt byte for byte from
// the result, the result is under the limit, and every check a hub's test
// makes passes on what it wrote. Review the change and open a pull request.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CLAUDE_MD_LIMIT_BYTES, CLAUDE_NOTES_DIR, DEFAULT_KEPT_SECTIONS, claudeMdIssues, claudeSectionHeadings, splitClaudeMd } from "../testing/claude-md.mjs";

const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const keep = [];
let under = null;
let dir = null;
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === "--dry-run") continue;
  if (arg === "--keep" || arg === "--under") {
    const value = args[(i += 1)];
    if (value === undefined || value.startsWith("--")) {
      console.error(`slim-claude-md: ${arg} needs a value`);
      process.exit(1);
    }
    if (arg === "--keep") keep.push(value.replace(/^##\s*/, "").trim());
    else under = /^\d+$/.test(value) ? Number(value) : NaN;
  } else if (arg.startsWith("--")) {
    console.error(`slim-claude-md: unknown option ${arg}`);
    process.exit(1);
  } else if (dir !== null) {
    // A heading given without its quotes: `--keep The fleet` would keep every section that starts "The".
    console.error(`slim-claude-md: "${arg}" is a second folder; put a heading of more than one word in quotes`);
    process.exit(1);
  } else dir = arg;
}
const root = resolve(dir ?? ".");
const file = join(root, "CLAUDE.md");
const notes = join(root, CLAUDE_NOTES_DIR);
const fail = (msg) => {
  console.error(`slim-claude-md: ${msg}`);
  process.exit(1);
};

if (keep.some((name) => !name)) fail("--keep needs a section's heading");
if (under !== null && !(under > 0 && under <= CLAUDE_MD_LIMIT_BYTES)) fail(`--under takes a number of bytes, at most the limit (${CLAUDE_MD_LIMIT_BYTES})`);
if (!existsSync(file)) fail(`no CLAUDE.md in ${root}`);
const src = readFileSync(file, "utf8");
const existing = Object.fromEntries(
  (existsSync(notes) ? readdirSync(notes) : []).filter((f) => f.endsWith(".md") && statSync(join(notes, f)).isFile()).map((f) => [f.slice(0, -3), readFileSync(join(notes, f), "utf8")]),
);

// Start with the gentlest split; move smaller entries and sections only when
// that leaves the file without room to grow (under 80% of the limit).
const LADDER = [
  { entryBytes: 1500, sectionBytes: 15_000 },
  { entryBytes: 1500, sectionBytes: 5000 },
  { entryBytes: 1000, sectionBytes: 5000 },
  { entryBytes: 700, sectionBytes: 2000 },
];
// One more rung, only for a run that asks for less with --under.
if (under !== null) LADDER.push({ entryBytes: 500, sectionBytes: 1000 });
const enough = under ?? CLAUDE_MD_LIMIT_BYTES * 0.8;
// A kept section is named for this run only: a later run without --keep may move it.
const kept = keep.length ? { exempt: [...DEFAULT_KEPT_SECTIONS, ...keep] } : {};
if (keep.length) {
  // As the split reads them: a "## " line inside a code fence is no section.
  const headings = claudeSectionHeadings(src);
  const unknown = keep.filter((name) => !headings.some((heading) => heading.startsWith(name)));
  if (unknown.length) fail(`--keep names no section of CLAUDE.md: ${unknown.join("; ")}`);
}
let result;
try {
  for (const step of LADDER) {
    result = splitClaudeMd(src, { existing, ...kept, ...step });
    if (Buffer.byteLength(result.claudeMd) < enough) break;
  }
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}
const before = Buffer.byteLength(src);
const after = Buffer.byteLength(result.claudeMd);
console.log(`CLAUDE.md: ${before} -> ${after} bytes; ${result.moved} entries moved to ${Object.keys(result.files).length} new files`);
for (const [name, content] of Object.entries(result.files)) console.log(`  ${CLAUDE_NOTES_DIR}/${name}.md  ${Buffer.byteLength(content)} bytes`);
if (result.leftBehind.length) {
  console.log("These lines stay in CLAUDE.md, and entries that stood under them moved. Where one says how to read its entries (\"not rulings\", a date, whose words), say it in the file's first paragraph too:");
  for (const { line, names, entries } of result.leftBehind) {
    const shown = line.length > 160 ? `${line.slice(0, 159)}…` : line;
    console.log(`  ${shown}\n    ${entries} ${entries === 1 ? "entry" : "entries"} now in ${names.map((name) => `${name}.md`).join(", ")}`);
  }
}
if (result.moved === 0) {
  if (before >= CLAUDE_MD_LIMIT_BYTES) fail("nothing long enough to move, and the file is still over the limit: its sections are made of short entries. Split it by hand.");
  if (under !== null && before >= under) fail(`nothing long enough to move, and the file is ${before} bytes, not under ${under}.`);
  console.log("Nothing to move.");
  process.exit(0);
}
if (after >= CLAUDE_MD_LIMIT_BYTES) fail(`the result would still be ${after} bytes (limit ${CLAUDE_MD_LIMIT_BYTES}); nothing written.`);
if (under !== null && after >= under) fail(`the result would be ${after} bytes, not under ${under}; nothing written.`);
if (dry) process.exit(0);

// Anything that goes wrong from here on, a failed write included, puts the
// checkout back: CLAUDE.md as it was, and no file or folder this run made.
const madeNotesDir = !existsSync(notes);
const written = [];
const putBack = () => {
  if (readFileSync(file, "utf8") !== src) writeFileSync(file, src);
  for (const path of written) if (existsSync(path) && statSync(path).isFile()) rmSync(path);
  if (madeNotesDir && existsSync(notes) && readdirSync(notes).length === 0) rmdirSync(notes);
};
let problems;
try {
  mkdirSync(notes, { recursive: true });
  for (const [name, content] of Object.entries(result.files)) {
    const path = join(notes, `${name}.md`);
    // Never over a file that is already there; and a file this run began is this run's to remove, even half-written.
    if (existsSync(path)) throw new Error(`${path} already exists`);
    written.push(path);
    writeFileSync(path, content, { flag: "wx" });
  }
  writeFileSync(file, result.claudeMd);

  // From disk: every moved entry is whole in its file, and the hub's own check passes.
  problems = claudeMdIssues(root);
  for (const e of result.entries) {
    if (!readFileSync(join(notes, `${e.name}.md`), "utf8").includes(e.text)) problems.push(`${e.name}.md does not hold an entry whole.`);
  }
} catch (e) {
  putBack();
  fail(`put back as it was; writing failed: ${e instanceof Error ? e.message : String(e)}`);
}
if (problems.length) {
  putBack();
  fail(`put back as it was; the written result did not pass:\n  ${problems.join("\n  ")}`);
}
console.log("Written and checked. Nothing was reworded: review the diff, then open a pull request.");
