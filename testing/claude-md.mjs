// CLAUDE.md is loaded whole into every session that opens a repository. Two
// hubs' files grew past 1.2 MB (2026-12-11) and a session that attached them
// could not start. The cure, here once for every hub: the long entries live
// under docs/claude/, word for word, and CLAUDE.md keeps one index line in
// each entry's place, ending ` → \`name\`` (the file docs/claude/name.md).
//
//  - claudeMdIssues(root)  what a hub's test asserts is empty: the file is
//    under the limit and the index lines and the files still agree;
//  - splitClaudeMd(src)    the move itself, pure: it returns the new
//    CLAUDE.md and the files, and throws unless putting every entry back in
//    place of its index line gives the original, byte for byte.
//
// scripts/slim-claude-md.mjs is the command that runs the split on a checkout.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Engineering choice, not an owner ruling: about 37,000 tokens. */
export const CLAUDE_MD_LIMIT_BYTES = 150_000;
export const CLAUDE_NOTES_DIR = "docs/claude";
export const CLAUDE_INDEX_HEADING = "Where the rulings are (read this first)";

const ARROW = " → ";
const bytes = (s) => Buffer.byteLength(s, "utf8");

/**
 * For each line, whether it is a code fence's own line or inside one. A fence
 * opens on a run of three or more back-quotes or tildes (after any indent; a
 * back-quote fence's first line has no further back-quote) and closes only on
 * a run of the same mark, at least as long, with nothing after it. So a
 * four-mark fence can quote a three-mark one, and "```bash" never closes
 * anything. An unclosed fence runs to the end.
 */
function fenced(lines) {
  let open = null; // { mark, length }
  return lines.map((ln) => {
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(ln);
    if (open === null) {
      if (!m || (m[1][0] === "`" && m[2].includes("`"))) return false;
      open = { mark: m[1][0], length: m[1].length };
      return true;
    }
    if (m && m[1][0] === open.mark && m[1].length >= open.length && m[2].trim() === "") open = null;
    return true;
  });
}

/**
 * Every line outside a code fence that ends in an arrow and a back-quoted file
 * name (lower-case letters, digits, hyphens). A line that ends in an arrow and
 * anything else ("Settings → `Users`") is prose. The layout section shows the
 * form with the word "name".
 */
export function claudeIndexLines(claudeMd) {
  const lines = claudeMd.split(/\r?\n/);
  const inFence = fenced(lines);
  return lines
    .flatMap((line, i) => {
      const m = inFence[i] ? null : / → `([a-z0-9-]+)`\s*$/.exec(line);
      return m ? [{ stem: line.slice(0, m.index), name: m[1] }] : [];
    })
    .filter((l) => l.name !== "name");
}

/** Text with its markdown marks taken off and its spacing collapsed, so an index line can be compared with the entry it was cut from. */
export function plainText(s) {
  return s
    .replace(/^- /, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`\\_]/g, "")
    .replace(/…$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function count(haystack, needle) {
  if (!needle) return 0;
  let n = 0;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + 1)) n += 1;
  return n;
}

/** Split at a column-0 bullet, or at a column-0 line that follows a blank line; never inside a code fence. */
function blocksOf(body) {
  const out = [];
  let blk = [];
  const inFence = fenced(body);
  body.forEach((ln, i) => {
    const starts = !inFence[i] && ln !== "" && !/^\s/.test(ln) && (ln.startsWith("- ") || i === 0 || body[i - 1] === "");
    if (starts && blk.length) {
      out.push(blk);
      blk = [];
    }
    blk.push(ln);
  });
  if (blk.length) out.push(blk);
  return out;
}

const NOTES_INTRO = "Part of this repository's CLAUDE.md";

/** The entries of a notes file, each as plain text: its blocks after the title and the line that says what the file is. */
function entriesOf(notes) {
  return blocksOf(notes.replace(/\r\n/g, "\n").split("\n"))
    .map((blk) => blk.join("\n"))
    .filter((text) => text.trim() !== "" && !text.startsWith("# ") && !text.startsWith(NOTES_INTRO))
    .map(plainText);
}

/**
 * What is wrong with a checkout's CLAUDE.md, one sentence each; empty when
 * nothing is. A repository with no docs/claude/ folder and no layout section
 * is held to the size limit only. Otherwise every index line must be the
 * start of exactly one entry in the file it names, and every entry must have
 * its index line (an entry starts at a bullet, or at an unindented line after
 * a blank line). Outside index lines, no line may end in an arrow and a
 * back-quoted lower-case word. It does not see an entry cut short after its first words:
 * entries are edited as rulings change, so the check keeps no copy of them.
 */
export function claudeMdIssues(root, options = {}) {
  const limit = options.limitBytes ?? CLAUDE_MD_LIMIT_BYTES;
  const notesDir = join(root, options.notesDir ?? CLAUDE_NOTES_DIR);
  const file = join(root, "CLAUDE.md");
  if (!existsSync(file)) return ["CLAUDE.md is missing."];
  const issues = [];
  const size = statSync(file).size;
  if (size >= limit) {
    issues.push(`CLAUDE.md is ${size} bytes; the limit is ${limit}. Move its long entries to ${options.notesDir ?? CLAUDE_NOTES_DIR}/ and leave one index line each (the foundation's scripts/slim-claude-md.mjs does it).`);
  }
  const claudeMd = readFileSync(file, "utf8");
  const split = existsSync(notesDir) || claudeMd.split(/\r?\n/).some((l) => l.startsWith(`## ${CLAUDE_INDEX_HEADING}`));
  if (!split) return issues;
  const lines = claudeIndexLines(claudeMd);
  const files = existsSync(notesDir) ? readdirSync(notesDir).filter((f) => f.endsWith(".md")) : [];
  const named = new Set(lines.map((l) => l.name));
  for (const name of named) if (!files.includes(`${name}.md`)) issues.push(`An index line names ${name}, and ${name}.md does not exist. (Put the file back or correct the index line; if the line is prose, reword it: only an index line may end in an arrow and a back-quoted lower-case word.)`);
  for (const f of files) {
    const name = f.slice(0, -3);
    if (!named.has(name)) {
      issues.push(`${f} is named by no index line in CLAUDE.md.`);
      continue;
    }
    const entries = entriesOf(readFileSync(join(notesDir, f), "utf8"));
    const stems = lines.filter((l) => l.name === name).map((l) => plainText(l.stem));
    const pointed = entries.map(() => 0);
    for (const want of stems) {
      const at = entries.flatMap((e, i) => (want && e.startsWith(want) ? [i] : []));
      for (const i of at) pointed[i] += 1;
      if (at.length !== 1) issues.push(`${name}: ${at.length} entries start "${want.slice(0, 60)}"; an index line must be the start of exactly one entry.`);
    }
    entries.forEach((e, i) => {
      if (pointed[i] === 0) issues.push(`${name}: the entry that starts "${e.slice(0, 60)}" has no index line in CLAUDE.md. (An entry starts at a bullet, or at an unindented line after a blank line: indent a paragraph that continues the entry above it.)`);
    });
  }
  return issues;
}

function slug(heading) {
  const s = heading
    .replace(/\(.*?\)/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s.split("-").slice(0, 4).join("-") || "notes";
}

/**
 * The text in pieces: each code span as written (a run of back-quotes up to
 * the next run of the same length), and the text between them. A run with no
 * partner is ordinary text. A back-quote with an odd number of backslashes
 * before it is a written back-quote and opens nothing; inside a code span a
 * backslash is only a backslash, so it does not stop a run from closing one.
 * The search for a partner costs time with the square of the number of runs
 * in one entry; no real notes file is near that mattering.
 */
function piecesOf(t) {
  const out = [];
  let from = 0;
  const runs = [...t.matchAll(/`+/g)];
  for (let i = 0; i < runs.length; i += 1) {
    if (runs[i].index < from) continue;
    let start = runs[i].index;
    let slashes = 0;
    while (start - slashes > from && t[start - slashes - 1] === "\\") slashes += 1;
    if (slashes % 2 === 1) start += 1;
    const length = runs[i].index + runs[i][0].length - start;
    const close = length > 0 ? runs.slice(i + 1).find((r) => r[0].length === length) : undefined;
    if (!close) continue;
    const end = close.index + close[0].length;
    out.push({ code: false, text: t.slice(from, start) }, { code: true, text: t.slice(start, end) });
    from = end;
    while (i + 1 < runs.length && runs[i + 1].index < from) i += 1;
  }
  out.push({ code: false, text: t.slice(from) });
  return out;
}

/**
 * `t` with `change` applied to everything outside its code spans. A code span
 * that would land directly against the one before it, because what stood
 * between them was taken out, is changed too: its marks would join the other
 * span's into a run that pairs with nothing.
 */
function outsideCode(t, change) {
  let out = "";
  let codeEnds = -1; // where the last kept code span ended in `out`
  for (const p of piecesOf(t)) {
    const keep = p.code && codeEnds !== out.length;
    out += keep ? p.text : change(p.text);
    if (keep) codeEnds = out.length;
  }
  return out;
}

/** Outside a code span: a mark written with a backslash stays one unit, so taking a mark out never leaves its backslash against what follows. */
const dropMarks = (s, drop) => s.replace(/\\[\s\S]|\*\*|[`*]/g, (m) => (drop(m) ? "" : m));

/** A run of underscores with no letter or digit on one side of it: emphasis, not part of a name. One written `\_` is left as written. */
const EDGE_UNDERSCORES = /(?<![\p{L}\p{N}_\\])_+|(?<![_\\])_+(?![\p{L}\p{N}_])/gu;

/**
 * The first `chars` characters of an entry as one line, cut at a word. A code
 * span that is whole in the line is kept as written, and so is an underscore
 * inside a word (`Sequel_Ortho`, `MAX_RETRIES`): an index line is searched
 * for the names its entry opens with. Emphasis marks go (asterisks, an
 * underscore at the edge of a word), and so does a back-quote the cut left
 * without its partner: either would restyle the rest of the line. A back-quote
 * or asterisk written with a backslash goes with its backslash, so what is
 * left never has a backslash moved against a code span. Known limit: an
 * underscore after a combining accent (a letter written as two characters)
 * reads as the edge of a word and goes. The check
 * reads an index line through plainText, which takes every mark off, so a
 * line written by the rule before v0.53.6 (every underscore and back-quote
 * dropped) is still the start of its entry.
 */
function titleOf(text, chars) {
  let t = text.startsWith("- ") ? text.slice(2) : text;
  // Underscores first, while a mark beside one still shows it is not inside a word ("**a**_b_").
  t = outsideCode(t.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1"), (s) => dropMarks(s.replace(EDGE_UNDERSCORES, ""), (m) => m === "**"))
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > chars) {
    const cut = t.slice(0, chars);
    t = `${cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : chars).replace(/[ ,;:(—-]+$/, "")}…`;
  }
  // "\`" and "\*" go whole; any other backslash pair ("\_", "\\") stays as written.
  return outsideCode(t, (s) => dropMarks(s.replace(EDGE_UNDERSCORES, ""), (m) => /^\\?[`*]+$/.test(m)));
}

const fileHead = (heading, ref) =>
  `# ${heading} (${ref})\n\n` +
  "Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. " +
  `It binds exactly as CLAUDE.md does. CLAUDE.md's section "${heading}" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.\n\n`;

const indexSection = (notesDir) =>
  [
    `## ${CLAUDE_INDEX_HEADING}`,
    "",
    `This file is the part every session loads. Its long entries live under \`${notesDir}/\`, moved word for word, because a session cannot load a very large CLAUDE.md beside its work. One index line stays here in each entry's place, in the same order: the entry's first words, cut short, ending \`→ \`name\`\`, which means the file \`${notesDir}/name.md\`. *The layout is an engineering choice, not an owner ruling.*`,
    "",
    `- **Those files bind exactly as this one does.** "A ruling in this file", here, in the skills and in a review, includes them. An index line is a pointer, never the rule. A code comment, test or document that cites "CLAUDE.md" for a rule means this file and those files together.`,
    `- **Before you plan, build or review a change, read the entries it touches, whole.** Scan the index lines in the sections below, and search for the screen, route, file, model, role or message you are changing: \`grep -rn -i -o '.\\{0,80\\}<word>.\\{0,80\\}' ${notesDir}/\` (an entry can be one long line, so a plain \`grep\` prints pages). Then read the entry itself.`,
    `- **A new ruling or note** longer than a few lines goes in the \`${notesDir}/\` file where its neighbours are (a new numbered file once that one passes about 100 KB), with one index line here; an entry starts at a bullet or at an unindented line after a blank line, so a paragraph that continues an entry is indented. A fact of a line or two may stay here in full. Keep this file under about 150 KB.`,
    "",
  ].join("\n");

/**
 * Move every long entry of `src` out, word for word. Returns the new
 * CLAUDE.md, the new files (name → content, name without ".md"), each moved
 * entry with its index line, and the count moved. `existing` holds the notes files already there (name →
 * content): a section that has some gets new numbered files after them.
 * Throws when the original cannot be rebuilt from the result.
 */
export function splitClaudeMd(src, options = {}) {
  const threshold = options.entryBytes ?? 1500;
  const sectionMin = options.sectionBytes ?? 15_000;
  const partBytes = options.partBytes ?? 100_000;
  const titleChars = options.titleChars ?? 180;
  const exempt = options.exempt ?? ["Working with the owner", "The review gate", "Production secrets", CLAUDE_INDEX_HEADING];
  const notesDir = options.notesDir ?? CLAUDE_NOTES_DIR;
  const existing = options.existing ?? {};
  const lines = src.split("\n");

  const sections = [];
  let cur = { heading: null, body: [] };
  // A "## " line inside a code fence is part of the entry that quotes it.
  const inFence = fenced(lines);
  lines.forEach((ln, i) => {
    if (ln.startsWith("## ") && !inFence[i]) {
      sections.push(cur);
      cur = { heading: ln, body: [] };
    } else cur.body.push(ln);
  });
  sections.push(cur);

  /** One slot per output line: a string, or a moved entry whose index line is written last. */
  const out = [];
  const parts = new Map(); // ref → { heading, entries: [] }
  const used = new Set();
  for (const { heading, body } of sections) {
    if (heading === null) {
      out.push(...body);
      continue;
    }
    out.push(heading);
    const name = heading.slice(3).trim();
    if (exempt.some((e) => name.startsWith(e)) || bytes(body.join("\n")) < sectionMin) {
      out.push(...body);
      continue;
    }
    let base = slug(heading);
    for (let n = 2; used.has(base); n += 1) base = `${slug(heading)}-s${n}`;
    used.add(base);
    const taken = Object.keys(existing).filter((k) => k === base || new RegExp(`^${base}-\\d\\d$`).test(k)).length;
    let part = taken + 1;
    let size = 0;
    const refs = [];
    for (const blk of blocksOf(body)) {
      const tail = [];
      while (blk.length && blk[blk.length - 1] === "") tail.push(blk.pop());
      const text = blk.join("\n");
      if (!blk.length || bytes(text) <= threshold) {
        out.push(...blk, ...tail);
        continue;
      }
      if (size && size + bytes(text) > partBytes) {
        part += 1;
        size = 0;
      }
      const ref = `${base}-${String(part).padStart(2, "0")}`;
      if (!parts.has(ref)) {
        parts.set(ref, { heading: name, entries: [] });
        refs.push(ref);
      }
      const entry = { ref, text, bullet: blk[0].startsWith("- ") ? "- " : "" };
      parts.get(ref).entries.push(entry);
      size += bytes(text);
      out.push(entry, ...tail);
    }
    // A section that fits in one new file, with none there already, drops the -01.
    if (taken === 0 && refs.length === 1) {
      const p = parts.get(refs[0]);
      parts.delete(refs[0]);
      parts.set(base, p);
      for (const e of p.entries) e.ref = base;
    }
  }

  const files = {};
  for (const [ref, p] of parts) {
    if (ref in existing) throw new Error(`${ref}.md already exists; it would be overwritten.`);
    files[ref] = `${fileHead(p.heading, ref)}${p.entries.map((e) => e.text).join("\n\n")}\n`;
    const plain = plainText(files[ref]);
    const starts = p.entries.map((x) => plainText(x.text));
    for (const e of p.entries) {
      // Lengthen the title until it is the start of this entry alone, and found nowhere else in the file.
      let chars = titleChars;
      let title = titleOf(e.text, chars);
      const fits = (t) => count(plain, plainText(t)) === 1 && starts.filter((x) => x.startsWith(plainText(t))).length === 1;
      while (!fits(title)) {
        chars += 60;
        if (chars > titleChars + 900) throw new Error(`No index line can tell this entry from the others in ${ref}.md: "${title.slice(0, 80)}"`);
        title = titleOf(e.text, chars);
      }
      e.stub = `${e.bullet}${title}${ARROW}\`${ref}\``;
    }
  }

  const stubs = new Map();
  for (const p of parts.values()) {
    for (const e of p.entries) {
      if (stubs.has(e.stub)) throw new Error(`Two entries share an index line: ${e.stub}`);
      if (lines.includes(e.stub)) throw new Error(`The original already has this index line: ${e.stub}`);
      stubs.set(e.stub, e.text);
    }
  }
  const outLines = out.map((l) => (typeof l === "string" ? l : l.stub));
  if (outLines.map((l) => stubs.get(l) ?? l).join("\n") !== src) throw new Error("Rebuilding the original from the split did not give the original back.");

  let claudeMd = outLines.join("\n");
  const moved = stubs.size;
  const hasIndexSection = sections.some((sec) => sec.heading?.startsWith(`## ${CLAUDE_INDEX_HEADING}`));
  if (moved > 0 && !hasIndexSection) {
    // Before the first real heading: a "## " line inside a fence is not one.
    const outFence = fenced(outLines);
    const at = outLines.findIndex((l, i) => l.startsWith("## ") && !outFence[i]);
    claudeMd = at === -1 ? `${claudeMd}\n\n${indexSection(notesDir)}` : [...outLines.slice(0, at), indexSection(notesDir), ...outLines.slice(at)].join("\n");
  }
  const entries = [...parts.values()].flatMap((p) => p.entries.map((e) => ({ name: e.ref, indexLine: e.stub, text: e.text })));
  return { claudeMd, files, entries, moved, addedIndexSection: moved > 0 && !hasIndexSection };
}
