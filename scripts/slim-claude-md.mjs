#!/usr/bin/env node
// Move the long entries of a repository's CLAUDE.md, word for word, into
// docs/claude/, leaving one index line each (testing/claude-md.mjs holds the
// rules). Run it when the hub's CLAUDE.md size test fails.
//
//   node node_modules/@sequel/foundation/scripts/slim-claude-md.mjs [repo-dir] [--dry-run]
//
// It writes nothing unless the original can be rebuilt byte for byte from
// the result, the result is under the limit, and every check a hub's test
// makes passes on what it wrote. Review the change and open a pull request.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CLAUDE_MD_LIMIT_BYTES, CLAUDE_NOTES_DIR, claudeMdIssues, splitClaudeMd } from "../testing/claude-md.mjs";

const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const root = resolve(args.find((a) => !a.startsWith("--")) ?? ".");
const file = join(root, "CLAUDE.md");
const notes = join(root, CLAUDE_NOTES_DIR);
const fail = (msg) => {
  console.error(`slim-claude-md: ${msg}`);
  process.exit(1);
};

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
let result;
try {
  for (const step of LADDER) {
    result = splitClaudeMd(src, { existing, ...step });
    if (Buffer.byteLength(result.claudeMd) < CLAUDE_MD_LIMIT_BYTES * 0.8) break;
  }
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}
const before = Buffer.byteLength(src);
const after = Buffer.byteLength(result.claudeMd);
console.log(`CLAUDE.md: ${before} -> ${after} bytes; ${result.moved} entries moved to ${Object.keys(result.files).length} new files`);
for (const [name, content] of Object.entries(result.files)) console.log(`  ${CLAUDE_NOTES_DIR}/${name}.md  ${Buffer.byteLength(content)} bytes`);
if (result.moved === 0) {
  if (before >= CLAUDE_MD_LIMIT_BYTES) fail("nothing long enough to move, and the file is still over the limit: its sections are made of short entries. Split it by hand.");
  console.log("Nothing to move.");
  process.exit(0);
}
if (after >= CLAUDE_MD_LIMIT_BYTES) fail(`the result would still be ${after} bytes (limit ${CLAUDE_MD_LIMIT_BYTES}); nothing written.`);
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
