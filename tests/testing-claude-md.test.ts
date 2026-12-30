import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CLAUDE_INDEX_HEADING, CLAUDE_MD_LIMIT_BYTES, claudeIndexLines, claudeMdIssues, claudeSectionHeadings, plainText, splitClaudeMd } from "../testing/claude-md.mjs";

// A CLAUDE.md the way the hubs write them: sections of bullets, some with
// sub-lines, some paragraphs, bold openings, links and code marks.
function seeded(seed: number, extraWords: string[] = []) {
  let s = seed >>> 0;
  const next = (n: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s % n;
  };
  const WORDS = ["owner", "ruling", "`lib/x.ts`", "**must**", "[guide](docs/g.md)", "2026-12-08", "_never_", "role", "→", "saved", "*Engineering choice:*", "route", "(Mike)", "access", ...extraWords];
  const words = (n: number) => Array.from({ length: n }, () => WORDS[next(WORDS.length)]).join(" ");
  const out = ["# CLAUDE.md", "", "Guidance.", ""];
  const sections = 2 + next(4);
  for (let i = 0; i < sections; i += 1) {
    out.push(`## Section ${i} (${words(2)})`, "");
    const blocks = 1 + next(12);
    for (let b = 0; b < blocks; b += 1) {
      const long = next(3) === 0;
      const first = `${next(2) ? "- " : ""}**Entry ${i}.${b}** ${words(long ? 300 + next(600) : 5 + next(30))}`;
      out.push(first);
      if (next(3) === 0) out.push(`  - sub ${words(long ? 200 : 8)}`, "", "  indented after a blank line");
      if (next(5) === 0) out.push("```", "- not a bullet", "", "code", "```");
      out.push("");
    }
  }
  return out.join("\n");
}

/** The inverse the splitter promises: each index line replaced by its entry, the layout section taken out. */
function rebuild(r: ReturnType<typeof splitClaudeMd>) {
  const byLine = new Map(r.entries.map((e) => [e.indexLine, e.text]));
  let text = r.claudeMd;
  if (r.addedIndexSection) {
    const from = text.indexOf(`## ${CLAUDE_INDEX_HEADING}`);
    const to = text.indexOf("\n## ", from + 3);
    text = text.slice(0, from) + text.slice(to + 1);
  }
  return text.split("\n").map((l) => byLine.get(l) ?? l).join("\n");
}

/** Seeds 1 to 300, in order, 50 at a time. */
const CHUNKS: [number, number][] = [[1, 50], [51, 100], [101, 150], [151, 200], [201, 250], [251, 300]];

const dirs: string[] = [];
function checkout(claudeMd: string, files: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "claude-md-"));
  dirs.push(root);
  writeFileSync(join(root, "CLAUDE.md"), claudeMd);
  if (Object.keys(files).length) mkdirSync(join(root, "docs", "claude"), { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, "docs", "claude", `${name}.md`), content);
  return root;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("splitClaudeMd", () => {
  // 300 generated files, 50 a test: one test of all 300 ran close to the time limit on a busy machine.
  let movedSomewhere = 0;
  let generated = 0;
  it.each(CHUNKS)("over 300 generated files (seeds %i to %i): nothing is lost or reworded, every entry is whole in one file, and the written result passes the check", (from, to) => {
    for (let seed = from; seed <= to; seed += 1) {
      generated += 1;
      const src = seeded(seed);
      const r = splitClaudeMd(src, { sectionBytes: 2000 });
      expect(rebuild(r), `seed ${seed}`).toBe(src);
      for (const e of r.entries) expect(r.files[e.name].includes(e.text), `seed ${seed} ${e.name}`).toBe(true);
      expect(claudeIndexLines(r.claudeMd).length).toBe(r.moved);
      if (r.moved) {
        movedSomewhere += 1;
        expect(claudeMdIssues(checkout(r.claudeMd, r.files)), `seed ${seed}`).toEqual([]);
        // Running it again on its own output moves nothing.
        expect(splitClaudeMd(r.claudeMd, { sectionBytes: 2000, existing: r.files }).moved, `seed ${seed}`).toBe(0);
      }
    }
  });
  it("over those 300 generated files, most had something to move", () => {
    expect(generated).toBe(300);
    expect(movedSomewhere).toBeGreaterThan(200);
  });

  it("two long entries that open with the same words get index lines that tell them apart", () => {
    const body = (tag: string) => `- *Engineering choices, not owner rulings:*\n  ${`${tag} `.repeat(600)}`;
    const src = ["# CLAUDE.md", "", "## Notes", "", body("alpha"), "", body("beta"), ""].join("\n");
    const r = splitClaudeMd(src, { sectionBytes: 100 });
    expect(r.moved).toBe(2);
    expect(new Set(r.entries.map((e) => e.indexLine)).size).toBe(2);
    expect(claudeMdIssues(checkout(r.claudeMd, r.files))).toEqual([]);
    expect(rebuild(r)).toBe(src);
  });

  it("each notes file says, before its first entry, that its links are written from the repository root", () => {
    const body = (tag: string) => `- See [the proxy](proxy.ts).\n  ${`${tag} `.repeat(600)}`;
    const src = ["# CLAUDE.md", "", "## Notes", "", body("alpha"), "", body("beta"), ""].join("\n");
    const r = splitClaudeMd(src, { sectionBytes: 100 });
    const files = Object.values(r.files) as string[];
    expect(files.length).toBeGreaterThan(0);
    for (const text of files) {
      const intro = text.split("\n\n")[1];
      expect(intro).toMatch(/^Part of this repository's CLAUDE\.md/);
      expect(intro).toContain("Links and paths in it are written from the repository root, as they were in CLAUDE.md.");
      expect(text).toContain("](proxy.ts)");
    }
    expect(claudeMdIssues(checkout(r.claudeMd, r.files))).toEqual([]);
    expect(rebuild(r)).toBe(src);
  });

  it("two entries with the very same text are refused, not given one index line", () => {
    const same = `- ${"same words ".repeat(300)}`;
    const src = ["# CLAUDE.md", "", "## Notes", "", same, "", same, ""].join("\n");
    expect(() => splitClaudeMd(src, { sectionBytes: 100 })).toThrow(/No index line can tell|share an index line/);
  });

  it("the review-gate, owner and production-secrets sections stay whole, and so does a small section", () => {
    const long = `- A long entry ${"word ".repeat(4000)}`;
    const src = ["# CLAUDE.md", "", "## The review gate", "", long, "", "## Working with the owner", "", long, "", "## Production secrets", "", long, "", "## Small", "", "- short", "", "## Big", "", long, ""].join("\n");
    const r = splitClaudeMd(src);
    expect(r.moved).toBe(1);
    expect(Object.keys(r.files)).toEqual(["big"]);
  });

  it("the layout section is added once, before the first section, and never on a second run", () => {
    const src = ["# CLAUDE.md", "", "Intro.", "", "## Big", "", `- The first ${"word ".repeat(4000)}`, ""].join("\n");
    const r = splitClaudeMd(src);
    expect(r.addedIndexSection).toBe(true);
    expect(r.claudeMd.indexOf(`## ${CLAUDE_INDEX_HEADING}`)).toBeLessThan(r.claudeMd.indexOf("## Big"));
    const again = splitClaudeMd(`${r.claudeMd}\n- Added afterwards ${"later ".repeat(4000)}`, { existing: r.files });
    expect(again.addedIndexSection).toBe(false);
    expect(again.moved).toBe(1);
    // A section that already has a file gets a new numbered one beside it, never the same name.
    expect(Object.keys(again.files)).toEqual(["big-02"]);
  });

  it("a file is closed at the part size and the next one is numbered", () => {
    const src = ["# CLAUDE.md", "", "## Big", "", ...Array.from({ length: 6 }, (_, i) => [`- entry ${i} ${"word ".repeat(8000)}`, ""]).flat()].join("\n");
    const r = splitClaudeMd(src);
    expect(Object.keys(r.files)).toEqual(["big-01", "big-02", "big-03"]);
  });
});

/**
 * The index line's words as every release before v0.53.6 wrote them (the
 * tool's rule, copied here as the reference): a link's words kept, then every
 * back-quote, asterisk and underscore dropped.
 */
function titleBefore(text: string, chars: number) {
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
  return t.replace(/[`*_]/g, "");
}
/** An index line without its bullet, arrow and file name. */
const wordsOf = (line: string) => line.slice(line.startsWith("- ") ? 2 : 0, line.lastIndexOf(" → "));
/** An underscore without a letter or digit directly on both sides of its run. */
const EDGE_UNDERSCORE = /(?<![\p{L}\p{N}_])_|_(?![\p{L}\p{N}_])/u;

describe("an index line keeps the underscores inside names, and nothing else changes", () => {
  const tail = (w: string) => `${w} `.repeat(600);
  const one = (opening: string, w = "word") => {
    const src = ["# CLAUDE.md", "", "## Notes", "", `${opening} ${tail(w)}`, ""].join("\n");
    const r = splitClaudeMd(src, { sectionBytes: 100 });
    expect(r.moved).toBe(1);
    expect(rebuild(r)).toBe(src);
    expect(claudeMdIssues(checkout(r.claudeMd, r.files))).toEqual([]);
    // But for its inside-a-word underscores, the line is the one earlier releases wrote.
    expect(wordsOf(r.entries[0].indexLine).replace(/_/g, "")).toBe(titleBefore(r.entries[0].text, 180));
    return r.entries[0].indexLine;
  };

  it("an underscore with a letter or digit on both sides stays: a repository name, a constant, a file name", () => {
    expect(one("- **Sequel_Ortho pin sweep**: MAX_RETRIES is read from pin_foundation.sh, x__y too.")).toMatch(/^- Sequel_Ortho pin sweep: MAX_RETRIES is read from pin_foundation\.sh, x__y too\. word /);
    expect(one("Ünïcode_näme and item_2 open a paragraph entry.")).toMatch(/^Ünïcode_näme and item_2 open a paragraph entry\. word /);
    expect(one("- See [the role_map guide](docs/g_h.md) and `user_id`.")).toMatch(/^- See the role_map guide and user_id\. word /);
  });

  it("every other mark goes as before: back-quotes, asterisks, and an underscore at the edge of a word", () => {
    expect(one("- **Bold** *must* _never_ __always__ _two words_ and _lead.ts, trail_ end.")).toMatch(/^- Bold must never always two words and lead\.ts, trail end\. word /);
    expect(one("- The glob `**/*.ts`, the helper `_shared.tsx` and `__init__` are named.")).toMatch(/^- The glob \/\.ts, the helper shared\.tsx and init are named\. word /);
    // An underscore beside another mark is not inside a word.
    expect(one("- Marks *a*_b and `c`_d and e_*f* here.")).toMatch(/^- Marks ab and cd and ef here\. word /);
  });

  it("an underscore beside a backslash goes as before, so none is left to read as emphasis", () => {
    expect(one("- Shapes a \\\\_b c\\\\_ d here.")).toMatch(/^- Shapes a \\\\b c\\\\ d here\. word /);
    expect(one("- Shapes x\\__a b\\__ y here.")).toMatch(/^- Shapes x\\a b\\ y here\. word /);
    expect(one("- An escaped a\\_b here.")).toMatch(/^- An escaped a\\b here\. word /);
  });

  it("an asterisk goes without its backslash, as before, so brackets and parentheses it kept apart stay apart", () => {
    // Were the backslash dropped too, "[a](b)" would read as a link to the check and the split would refuse the entry.
    expect(one("- Please see [a]\\*(b) x here.")).toMatch(/^- Please see \[a\]\\\(b\) x here\. word /);
    expect(one("- Please see [a]\\`(b) x here.")).toMatch(/^- Please see \[a\]\\\(b\) x here\. word /);
  });

  it("a line written by the rule before v0.53.6 still passes the check beside the new one, and a second run rewrites neither", () => {
    const src = ["# CLAUDE.md", "", "## Notes", "", `- **Sequel_Ortho** reads \`MAX_RETRIES\` in _every_ hub. ${tail("alpha")}`, "", `- The \`user_id\` column ${tail("beta")}`, ""].join("\n");
    const r = splitClaudeMd(src, { sectionBytes: 100 });
    expect(r.entries[0].indexLine).toMatch(/^- Sequel_Ortho reads MAX_RETRIES in every hub\. alpha /);
    const before = `- ${titleBefore(r.entries[0].text, 180)} → \`notes\``;
    expect(before).toMatch(/^- SequelOrtho reads MAXRETRIES in every hub\. alpha /);
    // One entry's line in the old form, the other's in the new: both are read as their entry's line.
    const mixed = r.claudeMd.replace(r.entries[0].indexLine, before);
    expect(mixed).not.toBe(r.claudeMd);
    expect(claudeMdIssues(checkout(mixed, r.files))).toEqual([]);
    expect(claudeMdIssues(checkout(r.claudeMd, r.files))).toEqual([]);
    const again = splitClaudeMd(mixed, { sectionBytes: 100, existing: r.files });
    expect(again.moved).toBe(0);
    expect(again.claudeMd).toBe(mixed);
  });

  it("two entries whose openings differ only by an underscore get lines that tell them apart", () => {
    const src = ["# CLAUDE.md", "", "## Notes", "", `- The role_map rule: ${tail("alpha")}`, "", `- The rolemap rule: ${tail("beta")}`, ""].join("\n");
    const r = splitClaudeMd(src, { sectionBytes: 100 });
    expect(r.entries[0].indexLine).toMatch(/^- The role_map rule: alpha /);
    expect(r.entries[1].indexLine).toMatch(/^- The rolemap rule: beta /);
    expect(claudeMdIssues(checkout(r.claudeMd, r.files))).toEqual([]);
    expect(rebuild(r)).toBe(src);
  });

  // 300 generated files, 50 a test, as above.
  let generated = 0;
  let kept = 0;
  let lines = 0;
  it.each(CHUNKS)("over 300 generated files (seeds %i to %i): take the inside-a-word underscores out of an index line and it is, character for character, the line earlier releases wrote; and the check passes", (from, to) => {
    const words = ["Sequel_Ortho", "MAX_RETRIES", "x__y", "é_ñ", "`user_id`", "`**/*.ts`", "_shared.tsx", "__init__", "trail_", "*a_b*", "*a*_b", "``a`b_c``", "[`role_map`](x_y.md)", "[a]\\*(b)", "[a]\\`(b)", "\\`", "\\*", "\\\\", "\\\\_b", "c\\\\_", "x\\__a", "a\\_b", "`", "_"];
    for (let seed = from; seed <= to; seed += 1) {
      generated += 1;
      const r = splitClaudeMd(seeded(seed, words), { sectionBytes: 2000 });
      // The hub's own check over the written result: every line is the start of exactly one entry.
      if (r.moved) expect(claudeMdIssues(checkout(r.claudeMd, r.files)), `seed ${seed}`).toEqual([]);
      for (const e of r.entries) {
        const now = wordsOf(e.indexLine);
        lines += 1;
        expect(now, `seed ${seed}`).not.toMatch(/[`*]/);
        expect(now, `seed ${seed}: ${now}`).not.toMatch(EDGE_UNDERSCORE);
        if (now.includes("_")) kept += 1;
        // A line is lengthened in steps of 60 until it fits one entry; both rules stop at the same step.
        let before = "";
        for (let chars = 180; chars <= 1080 && before !== now.replace(/_/g, ""); chars += 60) before = titleBefore(e.text, chars);
        expect(now.replace(/_/g, ""), `seed ${seed}`).toBe(before);
      }
    }
  });
  it("over those 300 generated files, there were index lines to compare, and names with underscores among them", () => {
    expect(generated).toBe(300);
    expect(lines).toBeGreaterThan(1000);
    expect(kept).toBeGreaterThan(500);
  });
});

describe("splitClaudeMd and code fences", () => {
  const long = (w: string) => `${w} `.repeat(900);
  it("a '## ' line inside a fence is part of the entry that quotes it, and the next entry keeps its own index line", () => {
    const src = [
      "# CLAUDE.md", "", "## Rules", "",
      `- **PR template ruling**: alpha ${long("alpha")}`, "  ```md", "## Summary", "  - what changed", "  ```", `  Owner: never drop the Summary heading. gamma ${long("gamma")}`, "",
      `- another ${long("beta")}`, "",
      `- tilde ${long("delta")}`, "~~~", "## Not a heading", "", "- not a bullet", "~~~", "  the tail of tilde", "",
    ].join("\n");
    const r = splitClaudeMd(src);
    expect(Object.keys(r.files)).toEqual(["rules"]);
    expect(r.moved).toBe(3);
    expect(r.entries[0].text).toContain("alpha alpha");
    expect(r.entries[0].text).toContain("gamma gamma");
    expect(r.entries[0].text).toContain("## Summary");
    expect(r.entries[1].indexLine).toMatch(/^- another beta/);
    expect(r.entries[2].text).toContain("the tail of tilde");
    expect(r.claudeMd).not.toContain("## Summary");
    expect(rebuild(r)).toBe(src);
    expect(claudeMdIssues(checkout(r.claudeMd, r.files))).toEqual([]);
  });

  it("a four-mark fence that quotes a three-mark one, and a fence with a language, stay one entry", () => {
    const src = [
      "# CLAUDE.md", "", "## Rules", "",
      `- **PR template ruling**: alpha ${long("alpha")}`, "````md", "```", "## Summary", "", "- what changed", "```", "````", `  gamma ${long("gamma")}`, "",
      `- another ${long("beta")}`, "```bash", "npm test", "```bash", "## Still code", "", "- still code", "```", "  the tail of another", "",
      `- inline \`\`\`not a fence\`\`\` ${long("delta")}`, "",
      "- short", "",
    ].join("\n");
    const r = splitClaudeMd(src);
    expect(Object.keys(r.files)).toEqual(["rules"]);
    expect(r.moved).toBe(3);
    expect(r.entries[0].text).toContain("## Summary");
    expect(r.entries[0].text).toContain("gamma gamma");
    expect(r.entries[1].text).toContain("## Still code");
    expect(r.entries[1].text).toContain("the tail of another");
    expect(r.entries[2].indexLine).toMatch(/^- inline/);
    expect(r.claudeMd).not.toMatch(/^## (Summary|Still code)$/m);
    expect(r.claudeMd).toContain("\n- short\n");
    expect(rebuild(r)).toBe(src);
    expect(claudeMdIssues(checkout(r.claudeMd, r.files))).toEqual([]);
  });

  it("the layout section goes before the first real heading, not one quoted in a fence above it", () => {
    const src = ["# CLAUDE.md", "", "```md", "## Quoted", "```", "", "## Big", "", `- First ${long("word")}`, ""].join("\n");
    const r = splitClaudeMd(src, { sectionBytes: 1000 });
    expect(r.moved).toBe(1);
    const lines = r.claudeMd.split("\n");
    expect(lines.indexOf(`## ${CLAUDE_INDEX_HEADING}`)).toBeGreaterThan(lines.indexOf("```", lines.indexOf("## Quoted")));
    expect(lines.indexOf(`## ${CLAUDE_INDEX_HEADING}`)).toBeLessThan(lines.indexOf("## Big"));
    expect(rebuild(r)).toBe(src);
  });
});

describe("what a moved entry leaves behind", () => {
  const long = (name: string) => `- ${name} ${"word ".repeat(4000)}`;
  const left = (...lines: string[]) => splitClaudeMd(["# CLAUDE.md", "", "## Big", "", ...lines, ""].join("\n")).leftBehind;

  it("names a sub-heading and a lead-in line, with the file and the number of entries", () => {
    expect(left("### Choices, not rulings", "", "How to read them, **not rulings**:", "", long("One"), "", "- short", "", long("Two"))).toEqual([
      { line: "### Choices, not rulings", kind: "heading", names: ["big"], entries: 2 },
      { line: "How to read them, **not rulings**:", kind: "lead-in", names: ["big"], entries: 2 },
    ]);
  });
  it("a heading speaks up to the next of its level or above; a deeper one stands beside it", () => {
    expect(left("### A", "", "#### A1", "", long("One"), "", "#### A2", "", long("Two"), "", "### B", "", "- short").map(({ line, entries }) => [line, entries])).toEqual([["### A", 2], ["#### A1", 1], ["#### A2", 1]]);
  });
  it("a sub-heading with no blank line above it is one too: under a bullet, a paragraph or another heading", () => {
    const seen = (...lines: string[]) => left(...lines).map(({ line, entries }) => [line, entries]);
    expect(seen("### A, rulings", "", "- short", "### B, not rulings", "", long("One"), "", long("Two"))).toEqual([["### B, not rulings", 2]]);
    expect(seen("Intro.", "### B, not rulings", "", long("One"))).toEqual([["### B, not rulings", 1]]);
    expect(seen("### A", "#### B, not rulings", long("One"))).toEqual([["### A", 1], ["#### B, not rulings", 1]]);
    expect(seen("### A", "", "- short", "  ```", "### quoted", "  ```", "", long("One"))).toEqual([["### A", 1]]);
  });
  it("a sub-heading that moved with its own paragraph is not named, and the one before it speaks for nothing after", () => {
    const words = "word ".repeat(4000);
    expect(left("### A, not rulings", "", "- short", "", `### B, rulings\n${words}`, "", long("One"), "", long("Two"))).toEqual([]);
    expect(left("### A", "", `#### B\n${words}`, "", long("One")).map(({ line, entries }) => [line, entries])).toEqual([["### A", 2]]);
    expect(left("### A", "", `${long("One")}\n### B`, "", long("Two")).map(({ line, entries }) => [line, entries])).toEqual([["### A", 1]]);
  });
  it("a lead-in speaks for its own run of bullets only", () => {
    expect(left("Choices:", "", long("One"), "", "A paragraph of its own.", "", long("Two"))).toEqual([{ line: "Choices:", kind: "lead-in", names: ["big"], entries: 1 }]);
    expect(left("Choices:", "", `A paragraph ${"word ".repeat(4000)}`, "", long("Two"))).toEqual([]);
  });
  it("a paragraph under its heading with no blank line between can be the lead-in; a marked colon counts", () => {
    expect(left("### A", "*Choices, not rulings:*", long("One")).map(({ line }) => line)).toEqual(["### A", "*Choices, not rulings:*"]);
  });
  it("nothing, where no line speaks for a moved entry, and a line whose entries stay is not named", () => {
    expect(left(long("One"), "", "### Later", "", "- short")).toEqual([]);
  });
});

describe("scripts/slim-claude-md.mjs", () => {
  const script = join(process.cwd(), "scripts", "slim-claude-md.mjs");
  const run = (root: string, ...args: string[]) => spawnSync(process.execPath, [script, root, ...args], { encoding: "utf8" });
  const big = (heading: string) => [`## ${heading}`, "", `- ${heading} first ${"word ".repeat(4000)}`, "", `- ${heading} second ${"word ".repeat(4000)}`, ""];
  const src = ["# CLAUDE.md", "", ...big("Alpha"), ...big("Beta")].join("\n");
  const tree = (root: string) => (existsSync(join(root, "docs")) ? readdirSync(join(root, "docs", "claude")).sort() : null);

  it("writes a result that passes the check, and a second run moves nothing", () => {
    const root = checkout(src);
    const first = run(root);
    expect(first.status).toBe(0);
    expect(tree(root)).toEqual(["alpha.md", "beta.md"]);
    expect(claudeMdIssues(root)).toEqual([]);
    const after = readFileSync(join(root, "CLAUDE.md"), "utf8");
    const second = run(root);
    expect(second.status).toBe(0);
    expect(second.stdout).toContain("Nothing to move.");
    expect(readFileSync(join(root, "CLAUDE.md"), "utf8")).toBe(after);
  });

  it("names the lines left behind, in a dry run too, and says nothing when there are none", () => {
    const text = src.replace("## Alpha\n", "## Alpha\n\nChoices, not rulings:\n");
    for (const args of [["--dry-run"], []]) {
      const ran = run(checkout(text), ...args);
      expect(ran.status).toBe(0);
      expect(ran.stdout).toContain("say it in the file's first paragraph too:\n  Choices, not rulings:\n    2 entries now in alpha.md\n");
    }
    expect(run(checkout(src)).stdout).not.toContain("These lines stay");
  });

  it("--dry-run writes nothing", () => {
    const root = checkout(src);
    expect(run(root, "--dry-run").status).toBe(0);
    expect(readFileSync(join(root, "CLAUDE.md"), "utf8")).toBe(src);
    expect(tree(root)).toBeNull();
  });

  it("a file that would stay over the limit is refused with nothing written", () => {
    const over = ["# CLAUDE.md", "", "## Working with the owner", "", `- ${"word ".repeat(40_000)}`, ""].join("\n");
    const root = checkout(over);
    const r = run(root);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/still over the limit/);
    expect(readFileSync(join(root, "CLAUDE.md"), "utf8")).toBe(over);
    expect(tree(root)).toBeNull();
  });

  it("a write that fails part-way puts the checkout back as it was", () => {
    const root = checkout(src);
    // beta.md cannot be written: a folder has its name. alpha.md is written first.
    mkdirSync(join(root, "docs", "claude", "beta.md"), { recursive: true });
    const r = run(root);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/put back as it was; writing failed/);
    expect(readFileSync(join(root, "CLAUDE.md"), "utf8")).toBe(src);
    expect(tree(root)).toEqual(["beta.md"]);
  });

  it("a written result that fails the check is put back, the new folder included", () => {
    // The stray line makes the hub's check fail once the layout section is in.
    const bad = `${src}\n- a stray pointer → \`gone\`\n`;
    const root = checkout(bad);
    const r = run(root);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/did not pass:\n\s+An index line names gone/);
    expect(readFileSync(join(root, "CLAUDE.md"), "utf8")).toBe(bad);
    expect(existsSync(join(root, "docs", "claude"))).toBe(false);
  });
});

// Two options of the script (added for this repository's own file): a section named to
// stay whole, and a smaller result than the usual four fifths of the limit.
describe("scripts/slim-claude-md.mjs --keep and --under", () => {
  const script = join(process.cwd(), "scripts", "slim-claude-md.mjs");
  const run = (root: string, ...args: string[]) => spawnSync(process.execPath, [script, root, ...args], { encoding: "utf8" });
  const read = (root: string) => readFileSync(join(root, "CLAUDE.md"), "utf8");
  const tree = (root: string) => (existsSync(join(root, "docs")) ? readdirSync(join(root, "docs", "claude")).sort() : null);
  const big = (heading: string) => [`## ${heading}`, "", `- ${heading} first ${"word ".repeat(4000)}`, "", `- ${heading} second ${"word ".repeat(4000)}`, ""];
  const src = ["# CLAUDE.md", "", ...big("Alpha (how we release)"), ...big("Beta"), ...big("Gamma")].join("\n");
  const sectionOf = (text: string, heading: string) => {
    const lines = text.split("\n");
    const from = lines.findIndex((l) => l.startsWith(`## ${heading}`));
    const to = lines.findIndex((l, i) => i > from && l.startsWith("## "));
    return lines.slice(from, to === -1 ? undefined : to).join("\n");
  };

  it("--keep leaves a named section whole and unchanged, by the first words of its heading, and may be given more than once", () => {
    const root = checkout(src);
    expect(run(root, "--keep", "Alpha", "--keep", "## Gamma").status).toBe(0);
    expect(tree(root)).toEqual(["beta.md"]);
    for (const heading of ["Alpha", "Gamma"]) expect(sectionOf(read(root), heading)).toBe(sectionOf(src, heading));
    expect(sectionOf(read(root), "Beta")).not.toBe(sectionOf(src, "Beta"));
    expect(claudeMdIssues(root)).toEqual([]);
  });

  it("without --keep the same file is split as before: every long section moves", () => {
    const root = checkout(src);
    expect(run(root).status).toBe(0);
    expect(tree(root)).toEqual(["alpha.md", "beta.md", "gamma.md"]);
  });

  it("--keep that names no section, or has no value, changes nothing and says so", () => {
    const root = checkout(src);
    const unknown = run(root, "--keep", "Delta");
    expect([unknown.status, unknown.stderr]).toEqual([1, expect.stringMatching(/--keep names no section of CLAUDE\.md: Delta/)]);
    const bare = run(root, "--keep");
    expect([bare.status, bare.stderr]).toEqual([1, expect.stringMatching(/--keep needs a value/)]);
    const flag = run(root, "--keep", "--dry-run");
    expect([flag.status, flag.stderr]).toEqual([1, expect.stringMatching(/--keep needs a value/)]);
    expect(read(root)).toBe(src);
    expect(tree(root)).toBeNull();
  });

  it("an option's value is never taken for the folder, and an unknown option is refused", () => {
    const root = checkout(src);
    // The folder comes after the option here: "Beta" must not be read as it.
    const r = spawnSync(process.execPath, [script, "--keep", "Beta", root], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(tree(root)).toEqual(["alpha.md", "gamma.md"]);
    const other = checkout(src);
    const typo = run(other, "--kep", "Beta");
    expect([typo.status, typo.stderr]).toEqual([1, expect.stringMatching(/unknown option --kep/)]);
    expect(read(other)).toBe(src);
  });

  // Short entries under small sections: the usual run stops at four fifths of the limit.
  const many = ["# CLAUDE.md", ""];
  for (let section = 0; section < 60; section += 1) {
    many.push(`## Notes ${section}`, "");
    for (let entry = 0; entry < 4; entry += 1) many.push(`- Note ${section}.${entry} ${"word ".repeat(120)}`, "");
  }
  const small = many.join("\n");

  it("--under moves shorter entries to get under the size asked for; without it the same file is left as it is", () => {
    expect(Buffer.byteLength(small)).toBeLessThan(CLAUDE_MD_LIMIT_BYTES);
    const usual = checkout(small);
    expect(run(usual).stdout).toContain("Nothing to move.");
    expect(read(usual)).toBe(small);
    const root = checkout(small);
    const r = run(root, "--under", "100000");
    expect(r.status).toBe(0);
    expect(Buffer.byteLength(read(root))).toBeLessThan(100_000);
    expect(claudeMdIssues(root)).toEqual([]);
  });

  it("--under that can't be met writes nothing; a value that is no size is refused", () => {
    const root = checkout(small);
    const r = run(root, "--under", "20000");
    expect([r.status, r.stderr]).toEqual([1, expect.stringMatching(/not under 20000; nothing written/)]);
    for (const value of ["0", "ten", "-5", String(CLAUDE_MD_LIMIT_BYTES + 1)]) {
      const bad = run(root, "--under", value);
      expect([value, bad.status, bad.stderr]).toEqual([value, 1, expect.stringMatching(/--under (takes a number of bytes|needs a value)/)]);
    }
    expect(read(root)).toBe(small);
    expect(tree(root)).toBeNull();
  });
});

describe("scripts/slim-claude-md.mjs --keep and --under: what the options rest on", () => {
  const script = join(process.cwd(), "scripts", "slim-claude-md.mjs");
  const run = (root: string, ...args: string[]) => spawnSync(process.execPath, [script, root, ...args], { encoding: "utf8" });
  const read = (root: string) => readFileSync(join(root, "CLAUDE.md"), "utf8");
  const tree = (root: string) => (existsSync(join(root, "docs")) ? readdirSync(join(root, "docs", "claude")).sort() : null);
  const entries = (heading: string, count: number, words: number) => [`## ${heading}`, "", ...Array.from({ length: count }, (_, i) => [`- ${heading} entry ${i} ${"word ".repeat(words)}`, ""]).flat()];

  // Long entries that the first rungs move, and middling ones that only a later rung does.
  const mixed = ["# CLAUDE.md", "", ...entries("Long", 12, 800), ...entries("Middling", 60, 180), ...entries("Short", 80, 40)].join("\n");

  it("--under decides where the run stops: the usual run stops sooner on the same file", () => {
    const usual = checkout(mixed);
    expect(run(usual).status).toBe(0);
    const usualBytes = Buffer.byteLength(read(usual));
    expect(usualBytes).toBeLessThan(CLAUDE_MD_LIMIT_BYTES * 0.8);
    expect(usualBytes).toBeGreaterThan(60_000);
    const root = checkout(mixed);
    expect(run(root, "--under", "60000").status).toBe(0);
    expect(Buffer.byteLength(read(root))).toBeLessThan(60_000);
    expect(claudeMdIssues(root)).toEqual([]);
  });

  it("--keep adds to the sections that always stay: it never frees one of them", () => {
    const src = ["# CLAUDE.md", "", ...entries("Working with the owner", 2, 4000), ...entries("The review gate", 2, 4000), ...entries("Beta", 2, 4000), ...entries("Gamma", 2, 4000)].join("\n");
    const root = checkout(src);
    expect(run(root, "--keep", "Beta").status).toBe(0);
    expect(tree(root)).toEqual(["gamma.md"]);
    for (const line of src.split("\n").filter((l) => /^- (Working with the owner|The review gate|Beta) /.test(l))) expect(read(root)).toContain(line);
  });

  it("an --under that is not met fails also when nothing is left to move", () => {
    const short = ["# CLAUDE.md", "", ...entries("Short", 150, 40)].join("\n");
    expect(Buffer.byteLength(short)).toBeGreaterThan(30_000);
    const root = checkout(short);
    const r = run(root, "--under", "30000");
    expect([r.status, r.stderr]).toEqual([1, expect.stringMatching(/nothing long enough to move, and the file is \d+ bytes, not under 30000/)]);
    expect(read(root)).toBe(short);
    const met = run(root, "--under", String(CLAUDE_MD_LIMIT_BYTES));
    expect([met.status, met.stdout]).toEqual([0, expect.stringContaining("Nothing to move.")]);
  });

  it("--keep goes by the file's real headings: one that is only quoted in a code block names no section", () => {
    const src = ["# CLAUDE.md", "", ...entries("Alpha", 2, 4000), "```", "## Quoted", "```", "", ...entries("Beta", 2, 4000)].join("\n");
    const root = checkout(src);
    const r = run(root, "--keep", "Quoted");
    expect([r.status, r.stderr]).toEqual([1, expect.stringMatching(/--keep names no section of CLAUDE\.md: Quoted/)]);
    expect(read(root)).toBe(src);
    expect(tree(root)).toBeNull();
    expect(claudeSectionHeadings(src)).toEqual(["Alpha", "Beta"]);
  });

  // An index line lengthened by hand, to carry a ruling its first words stopped short of, is
  // longer than the entries a later run moves. It is a pointer: it stays.
  it("a later run never moves an index line, however long it has been made", () => {
    const first = ["# CLAUDE.md", "", ...entries("Alpha", 3, 4000)].join("\n");
    const root = checkout(first);
    expect(run(root).status).toBe(0);
    const lines = read(root).split("\n");
    const at = lines.findIndex((line) => line.startsWith("- Alpha entry 1 ") && line.endsWith(" → `alpha`"));
    expect(at).toBeGreaterThan(-1);
    // The entry's own next words, in place of the cut: still the start of that entry and of no other.
    const long = `- Alpha entry 1 ${"word ".repeat(400).trim()}… → \`alpha\``;
    expect(Buffer.byteLength(long)).toBeGreaterThan(1500);
    lines[at] = long;
    const grown = [...lines, "", ...entries("Later", 180, 150), ...entries("Much later", 3, 4000)].join("\n");
    writeFileSync(join(root, "CLAUDE.md"), grown);
    // Too large again, and nothing else wrong: the lengthened line is still its entry's index line.
    expect(claudeMdIssues(root)).toEqual([expect.stringMatching(/^CLAUDE\.md is \d+ bytes; the limit is/)]);
    for (const args of [[], ["--under", "100000"]]) {
      const again = checkout(grown, Object.fromEntries(readdirSync(join(root, "docs", "claude")).map((name) => [name.slice(0, -3), readFileSync(join(root, "docs", "claude", name), "utf8")])));
      const r = run(again, ...args);
      expect([args, r.status, r.stderr]).toEqual([args, 0, ""]);
      expect(read(again).split("\n")).toContain(long);
      expect(claudeMdIssues(again)).toEqual([]);
    }
  });

  it("a heading given without its quotes is refused, not read as a shorter heading and a folder", () => {
    const src = ["# CLAUDE.md", "", ...entries("The fleet", 2, 4000), ...entries("The rest", 2, 4000)].join("\n");
    const root = checkout(src);
    const r = spawnSync(process.execPath, [script, root, "--keep", "The", "fleet"], { encoding: "utf8" });
    expect([r.status, r.stderr]).toEqual([1, expect.stringMatching(/"fleet" is a second folder; put a heading of more than one word in quotes/)]);
    expect(read(root)).toBe(src);
    expect(tree(root)).toBeNull();
  });
});

// This repository's own file, slimmed with the script and those two options.
describe("this repository's CLAUDE.md", () => {
  const text = readFileSync("CLAUDE.md", "utf8");
  it("passes the check a hub runs, with room for the next releases' entries", () => {
    expect(claudeMdIssues(process.cwd())).toEqual([]);
    expect(Buffer.byteLength(text)).toBeLessThan(CLAUDE_MD_LIMIT_BYTES * 0.8);
  });
  it("keeps its standing sections whole: an index line stands only under a dated Lessons learned heading", () => {
    let heading = "";
    const under = new Set<string>();
    for (const line of text.split("\n")) {
      if (line.startsWith("## ")) heading = line.slice(3);
      else if (claudeIndexLines(line).length) under.add(heading.startsWith("Lessons learned (") ? "Lessons learned" : heading);
    }
    expect([...under]).toEqual(["Lessons learned"]);
    for (const kept of ["What this repo is", "Commands", "Releasing", "The review gate", "Working with the owner", "The fleet (apps pinning this package)"]) {
      expect(text).toContain(`\n## ${kept}\n`);
    }
  });
  it("a long entry added under any open dated heading can still be moved: the file name it is given is free", () => {
    const existing = Object.fromEntries(readdirSync(join("docs", "claude")).map((name) => [name.slice(0, -3), readFileSync(join("docs", "claude", name), "utf8")]));
    // A folded section is closed: its one line points at the file that holds it whole.
    const headings = text.split("\n").filter((line, i, all) => line.startsWith("## Lessons learned (") && !/→ `lessons-learned-2026-\d`$/.test(all[i + 2] ?? ""));
    expect(headings.length).toBeGreaterThan(30);
    for (const heading of headings) {
      const grown = text.replace(`${heading}\n`, `${heading}\n\n- A new lesson of this section. ${"word ".repeat(400)}\n`);
      const moved = splitClaudeMd(grown, { existing, sectionBytes: 0, entryBytes: 1500 }).entries.map((e) => e.text);
      expect(moved.filter((entry) => entry.startsWith("- A new lesson of this section.")), heading).toHaveLength(1);
    }
  });
  it("every notes file says where its links start", () => {
    const names = readdirSync(join("docs", "claude"));
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(readFileSync(join("docs", "claude", name), "utf8"), name).toContain("Links and paths in it are written from the repository root");
  });
});

describe("claudeMdIssues", () => {
  const split = () => splitClaudeMd(["# CLAUDE.md", "", "## Big", "", `- First ${"word ".repeat(4000)}`, "", `- Second ${"word ".repeat(4000)}`, ""].join("\n"));

  it("a file at the limit fails, one byte under passes, and a repository with no notes folder is held to the size only", () => {
    expect(claudeMdIssues(checkout("x".repeat(CLAUDE_MD_LIMIT_BYTES - 1)))).toEqual([]);
    expect(claudeMdIssues(checkout("x".repeat(CLAUDE_MD_LIMIT_BYTES)))).toHaveLength(1);
    expect(claudeMdIssues(checkout("small", {}), { limitBytes: 3 })[0]).toMatch(/limit is 3/);
  });

  it("names an index line whose file is gone and a file no line names", () => {
    const r = split();
    expect(claudeMdIssues(checkout(r.claudeMd, {}))).toEqual([expect.stringMatching(/^An index line names big, and big\.md does not exist\./)]);
    expect(claudeMdIssues(checkout(r.claudeMd, { ...r.files, stray: "x" }))).toEqual(["stray.md is named by no index line in CLAUDE.md."]);
  });

  it("an index line whose entry was removed or reworded, or that fits two entries, is reported", () => {
    const r = split();
    const gone = { big: r.files.big.replace(/- Second [^\n]*/, "") };
    expect(claudeMdIssues(checkout(r.claudeMd, gone))[0]).toMatch(/^big: 0 entries start "Second/);
    const twice = { big: `${r.files.big}\n${r.entries[0].text}\n` };
    expect(claudeMdIssues(checkout(r.claudeMd, twice))[0]).toMatch(/^big: 2 entries start "First/);
  });

  it("an index line that stands twice is reported, word for word or cut to another length, once for the entry", () => {
    const r = split();
    const line = r.entries[0].indexLine;
    const two = [expect.stringMatching(/^big: 2 index lines in CLAUDE\.md point at the entry that starts "First .*"; keep one\.$/)];
    expect(claudeMdIssues(checkout(r.claudeMd.replace(line, `${line}\n${line}`), r.files))).toEqual(two);
    expect(claudeMdIssues(checkout(`${r.claudeMd}\n- First word word… → \`big\`\n`, r.files))).toEqual(two);
    expect(claudeMdIssues(checkout(r.claudeMd, r.files))).toEqual([]);
  });

  it("an index line written the first way (the start of the entry's first line) passes", () => {
    const entry = "- **Money by year (year-limits fix, 2026-10-08)**: project money lives in `ProjectFinancialYear` and more words follow here";
    const claudeMd = "# CLAUDE.md\n\n## Notes\n\n- Money by year (year-limits fix, 2026-10-08): project money lives in… → `notes`\n";
    expect(claudeMdIssues(checkout(claudeMd, { notes: `# Notes (notes)\n\nPart of this repository's CLAUDE.md.\n\n${entry}\n` }))).toEqual([]);
  });

  it("an entry whose index line was dropped from CLAUDE.md is reported", () => {
    const r = split();
    const dropped = r.claudeMd.split("\n").filter((l) => l !== r.entries[1].indexLine).join("\n");
    expect(claudeMdIssues(checkout(dropped, r.files))).toEqual([expect.stringMatching(/^big: the entry that starts "Second .*has no index line/)]);
    // An entry added by hand needs its line too.
    const added = { big: `${r.files.big}\n- Third ruling, added later\n` };
    expect(claudeMdIssues(checkout(r.claudeMd, added))).toEqual([expect.stringMatching(/^big: the entry that starts "Third ruling/)]);
    expect(claudeMdIssues(checkout(`${r.claudeMd}\n- Third ruling → \`big\`\n`, added))).toEqual([]);
  });

  it("a line of prose that ends in an arrow and back-quoted words is not an index line", () => {
    const prose = "# CLAUDE.md\n\n- To add a user: Settings → `Users`\n- Run it → `npm test`\n- Sign-in path: /auth → `signin`\n";
    // No notes folder and no layout section: held to the size only.
    expect(claudeMdIssues(checkout(prose))).toEqual([]);
    expect(claudeIndexLines("- Run it → `npm test`\n- up → `../etc`\n```\n- in a fence → `big`\n```\n~~~\n- and here → `big`\n~~~")).toEqual([]);
    // Beside a real split, a menu path is still prose; a lower-case word reads as a file name, and the message says what to do.
    expect(claudeMdIssues(checkout(`${split().claudeMd}\n- Sign in at /auth → \`signin\`\n`, split().files))).toEqual([expect.stringMatching(/signin\.md does not exist\. \(Put the file back or correct the index line; if the line is prose, reword it/)]);
    // A paragraph at the margin after a blank line is an entry of its own.
    const loose = { big: `${split().files.big}\nA second paragraph at the margin.\n` };
    expect(claudeMdIssues(checkout(split().claudeMd, loose))).toEqual([expect.stringMatching(/starts "A second paragraph.*indent a paragraph/)]);
    expect(claudeMdIssues(checkout(split().claudeMd, { big: `${split().files.big}\n  A second paragraph, indented.\n` }))).toEqual([]);
    const r = split();
    expect(claudeMdIssues(checkout(`${r.claudeMd}\n- Settings → \`Users\`\n`, r.files))).toEqual([]);
  });

  it("the layout section's example line is not an index line", () => {
    expect(claudeIndexLines("ending `→ `name``, which\n- real → `stack`")).toEqual([{ stem: "- real", name: "stack" }]);
    expect(plainText("- **Bold** [link](x) `code` a\\_b…")).toBe("Bold link code ab");
  });
});

describe("this repository's own CLAUDE.md", () => {
  it("is under the limit, with its index lines and notes files in step", () => {
    expect(claudeMdIssues(process.cwd())).toEqual([]);
  });
});
