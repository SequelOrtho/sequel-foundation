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

/** Every line that ends in an arrow and a back-quoted name. The layout section shows the form with the word "name". */
export function claudeIndexLines(claudeMd) {
  return claudeMd
    .split(/\r?\n/)
    .flatMap((line) => {
      const m = / → `([^`]*)`\s*$/.exec(line);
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

/**
 * What is wrong with a checkout's CLAUDE.md, one sentence each; empty when
 * nothing is. A repository with no index lines and no docs/claude/ folder is
 * held to the size limit only.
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
  const lines = claudeIndexLines(readFileSync(file, "utf8"));
  const files = existsSync(notesDir) ? readdirSync(notesDir).filter((f) => f.endsWith(".md")) : [];
  const named = new Set(lines.map((l) => l.name));
  for (const name of named) {
    if (!/^[a-z0-9-]+$/.test(name)) issues.push(`An index line names "${name}", which is not a file name of lower-case letters, digits and hyphens.`);
    else if (!files.includes(`${name}.md`)) issues.push(`An index line names ${name}, and ${name}.md does not exist.`);
  }
  for (const f of files) if (!named.has(f.slice(0, -3))) issues.push(`${f} is named by no index line in CLAUDE.md.`);
  const texts = new Map();
  for (const { stem, name } of lines) {
    if (!files.includes(`${name}.md`)) continue;
    if (!texts.has(name)) texts.set(name, plainText(readFileSync(join(notesDir, `${name}.md`), "utf8")));
    const want = plainText(stem);
    const found = count(texts.get(name), want);
    if (found !== 1) issues.push(`${name}: ${found} places read "${want.slice(0, 60)}"; an index line must be the start of exactly one entry.`);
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

/** The first `chars` characters of an entry as one plain line, cut at a word. */
function titleOf(text, chars) {
  let t = text.startsWith("- ") ? text.slice(2) : text;
  t = t
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > chars) {
    const cut = t.slice(0, chars);
    t = `${cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : chars).replace(/[ ,;:(—-]+$/, "")}…`;
  }
  // Marks left unpaired by the cut would restyle the rest of the line.
  return t.replace(/[`*_]/g, "");
}

/** Split at a column-0 bullet, or at a column-0 line that follows a blank line; never inside a code fence. */
function blocksOf(body) {
  const out = [];
  let blk = [];
  let inFence = false;
  body.forEach((ln, i) => {
    const starts = !inFence && ln !== "" && !/^\s/.test(ln) && (ln.startsWith("- ") || i === 0 || body[i - 1] === "");
    if (ln.trimStart().startsWith("```")) inFence = !inFence;
    if (starts && blk.length) {
      out.push(blk);
      blk = [];
    }
    blk.push(ln);
  });
  if (blk.length) out.push(blk);
  return out;
}

const fileHead = (heading, ref) =>
  `# ${heading} (${ref})\n\n` +
  "Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. " +
  `It binds exactly as CLAUDE.md does. CLAUDE.md's section "${heading}" has one index line per entry below, in the same order.\n\n`;

const indexSection = (notesDir) =>
  [
    `## ${CLAUDE_INDEX_HEADING}`,
    "",
    `This file is the part every session loads. Its long entries live under \`${notesDir}/\`, moved word for word, because a session cannot load a very large CLAUDE.md beside its work. One index line stays here in each entry's place, in the same order: the entry's first words, cut short, ending \`→ \`name\`\`, which means the file \`${notesDir}/name.md\`. *The layout is an engineering choice, not an owner ruling.*`,
    "",
    `- **Those files bind exactly as this one does.** "A ruling in this file", here, in the skills and in a review, includes them. An index line is a pointer, never the rule. A code comment, test or document that cites "CLAUDE.md" for a rule means this file and those files together.`,
    `- **Before you plan, build or review a change, read the entries it touches, whole.** Scan the index lines in the sections below, and search for the screen, route, file, model, role or message you are changing: \`grep -rn -i -o '.\\{0,80\\}<word>.\\{0,80\\}' ${notesDir}/\` (an entry can be one long line, so a plain \`grep\` prints pages). Then read the entry itself.`,
    `- **A new ruling or note** longer than a few lines goes in the \`${notesDir}/\` file where its neighbours are (a new numbered file once that one passes about 100 KB), with one index line here. A fact of a line or two may stay here in full. Keep this file under about 150 KB.`,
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
  for (const ln of lines) {
    if (ln.startsWith("## ")) {
      sections.push(cur);
      cur = { heading: ln, body: [] };
    } else cur.body.push(ln);
  }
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
    for (const e of p.entries) {
      // Lengthen the title until it is the start of this entry alone.
      let chars = titleChars;
      let title = titleOf(e.text, chars);
      while (count(plain, plainText(title)) !== 1) {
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
  const hasIndexSection = lines.some((l) => l.startsWith(`## ${CLAUDE_INDEX_HEADING}`));
  if (moved > 0 && !hasIndexSection) {
    const at = claudeMd.indexOf("\n## ");
    claudeMd = at === -1 ? `${claudeMd}\n\n${indexSection(notesDir)}` : `${claudeMd.slice(0, at + 1)}${indexSection(notesDir)}\n${claudeMd.slice(at + 1)}`;
  }
  const entries = [...parts.values()].flatMap((p) => p.entries.map((e) => ({ name: e.ref, indexLine: e.stub, text: e.text })));
  return { claudeMd, files, entries, moved, addedIndexSection: moved > 0 && !hasIndexSection };
}
