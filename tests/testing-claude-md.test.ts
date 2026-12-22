import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CLAUDE_INDEX_HEADING, CLAUDE_MD_LIMIT_BYTES, claudeIndexLines, claudeMdIssues, plainText, splitClaudeMd } from "../testing/claude-md.mjs";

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
  it("over 300 generated files: nothing is lost or reworded, every entry is whole in one file, and the written result passes the check", () => {
    let movedSomewhere = 0;
    for (let seed = 1; seed <= 300; seed += 1) {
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
 * Back-quotes in a line that pair with nothing, by CommonMark's rule, written
 * apart from the tool's own pairing: outside a code span a backslash makes
 * the next character a written one; a run of back-quotes pairs with the next
 * run of the same length, and inside the span a backslash is only a backslash.
 */
function unpairedBackquotes(line: string) {
  let alone = 0;
  for (let i = 0; i < line.length; ) {
    if (line[i] === "\\") {
      if (line[i + 1] === "`") alone += 1;
      i += 2;
      continue;
    }
    if (line[i] !== "`") {
      i += 1;
      continue;
    }
    let n = 0;
    while (line[i + n] === "`") n += 1;
    let j = i + n;
    let close = -1;
    while (j < line.length && close === -1) {
      if (line[j] !== "`") {
        j += 1;
        continue;
      }
      let m = 0;
      while (line[j + m] === "`") m += 1;
      if (m === n) close = j + m;
      j += m;
    }
    if (close === -1) {
      alone += n;
      i += n;
    } else i = close;
  }
  return alone;
}

describe("an index line keeps the names its entry opens with", () => {
  const tail = (w: string) => `${w} `.repeat(600);
  const one = (opening: string, w = "word") => {
    const src = ["# CLAUDE.md", "", "## Notes", "", `${opening} ${tail(w)}`, ""].join("\n");
    const r = splitClaudeMd(src, { sectionBytes: 100 });
    expect(r.moved).toBe(1);
    expect(rebuild(r)).toBe(src);
    expect(claudeMdIssues(checkout(r.claudeMd, r.files))).toEqual([]);
    return r.entries[0].indexLine;
  };
  /** The rule before v0.53.6, applied to a line the new rule wrote: every back-quote, asterisk and underscore dropped. */
  const oldForm = (line: string) => `${line.slice(0, line.lastIndexOf(" → ")).replace(/[`*_]/g, "")}${line.slice(line.lastIndexOf(" → "))}`;

  it("an underscore inside a name stays: a repository name, a constant, a file name", () => {
    expect(one("- **Sequel_Ortho pin sweep**: MAX_RETRIES is read from pin_foundation.sh, x__y too.")).toMatch(/^- Sequel_Ortho pin sweep: MAX_RETRIES is read from pin_foundation\.sh, x__y too\. word /);
    expect(one("Ünïcode_näme and item_2 open a paragraph entry.")).toMatch(/^Ünïcode_näme and item_2 open a paragraph entry\. word /);
  });

  it("a code span is kept as written, marks inside it included", () => {
    expect(one("- The glob `**/*.ts`, the helper `_shared.tsx`, ``a`b_c`` and `__init__` are named.")).toMatch(/^- The glob `\*\*\/\*\.ts`, the helper `_shared\.tsx`, ``a`b_c`` and `__init__` are named\. word /);
    // A link's words stay and its address goes, as before; a code span inside the link is kept.
    expect(one("- See [`lib/user_role.ts`](lib/user_role.ts) and [the role_map guide](docs/g.md).")).toMatch(/^- See `lib\/user_role\.ts` and the role_map guide\. word /);
  });

  it("emphasis marks still go: asterisks, and an underscore at the edge of a word", () => {
    expect(one("- **Bold** *must* _never_ __always__ **a**_b_ _two words_ and _lead.ts, trail_ end.")).toMatch(/^- Bold must never always ab two words and lead\.ts, trail end\. word /);
    // An underscore written with a backslash is a literal one, and stays as written.
    expect(one("- An escaped a\\_b stays.")).toMatch(/^- An escaped a\\_b stays\. word /);
  });

  it("a back-quote the cut left without its partner goes, and the spans before it stay", () => {
    const line = one(`- First \`user_id\` then \`${"long_name ".repeat(40)}\` closes late.`, "w");
    const stem = line.slice(0, line.lastIndexOf(" → "));
    expect(stem).toMatch(/^- First `user_id` then long_name long_name /);
    expect(stem.endsWith("…")).toBe(true);
    expect(stem.split("`").length - 1).toBe(2);
  });

  it("a back-quote or asterisk written with a backslash opens nothing and goes with its backslash; the code spans beside it stay whole", () => {
    // "\`" is a written back-quote: it must not pair with the span after it.
    const a = one("- Escaped \\`tick and `user_id` here.");
    expect(a).toMatch(/^- Escaped tick and `user_id` here\. word /);
    expect(unpairedBackquotes(a)).toBe(0);
    // Taking the asterisk alone would leave its backslash against the span.
    const b = one("- Use \\*`foo_bar` and \\**`baz`** here.");
    expect(b).toMatch(/^- Use `foo_bar` and `baz` here\. word /);
    expect(unpairedBackquotes(b)).toBe(0);
    // Two backslashes are a written backslash: the span after them is a real one.
    const c = one("- Even \\\\`code_x` and odd \\\\\\`not code` here.");
    expect(c).toMatch(/^- Even \\\\`code_x` and odd \\\\not code here\. word /);
    expect(unpairedBackquotes(c)).toBe(0);
    // Inside a span a backslash is only a backslash, so the span closes at the next back-quote.
    expect(one("- A path `C:\\tmp\\` and `user_id` here.")).toMatch(/^- A path `C:\\tmp\\` and `user_id` here\. word /);
    // Two spans with only an emphasis mark between them: the second gives up its marks, so no run is left alone.
    const d = one("- Joined `a_b`*``c_d``* here.");
    expect(d).toMatch(/^- Joined `a_b`c_d here\. word /);
    expect(unpairedBackquotes(d)).toBe(0);
  });

  it("a line written by the rule before v0.53.6 still passes the check beside the new one, and a second run rewrites neither", () => {
    const src = ["# CLAUDE.md", "", "## Notes", "", `- **Sequel_Ortho** reads \`MAX_RETRIES\` in _every_ hub. ${tail("alpha")}`, "", `- The \`user_id\` column ${tail("beta")}`, ""].join("\n");
    const r = splitClaudeMd(src, { sectionBytes: 100 });
    expect(r.entries[0].indexLine).toMatch(/^- Sequel_Ortho reads `MAX_RETRIES` in every hub\. alpha /);
    const before = oldForm(r.entries[0].indexLine);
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

  it("over 300 generated files: every code span in an index line is whole, no emphasis mark is left outside one, names keep their underscores, and the check passes", () => {
    let kept = 0;
    let spans = 0;
    for (let seed = 1; seed <= 300; seed += 1) {
      const r = splitClaudeMd(seeded(seed, ["Sequel_Ortho", "MAX_RETRIES", "`user_id`", "`**/*.ts`", "_shared.tsx", "__init__", "*a_b*", "``a`b_c``", "[`role_map`](x_y.md)", "\\`", "\\*", "\\\\", "\\*`x_y`", "`", "`a\\`"]), { sectionBytes: 2000 });
      // The hub's own check over the written result: every line is the start of exactly one entry.
      if (r.moved) expect(claudeMdIssues(checkout(r.claudeMd, r.files)), `seed ${seed}`).toEqual([]);
      for (const e of r.entries) {
        const stem = e.indexLine.slice(0, e.indexLine.lastIndexOf(" → "));
        // No back-quote is left without its partner, as CommonMark pairs them, in the stem or in the whole line.
        expect(unpairedBackquotes(stem), `seed ${seed}: ${stem}`).toBe(0);
        expect(unpairedBackquotes(e.indexLine), `seed ${seed}: ${e.indexLine}`).toBe(0);
        const outside = stem.replace(/(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, " ");
        expect(outside, `seed ${seed}`).not.toMatch(/[`*]/);
        expect(outside, `seed ${seed}`).not.toMatch(/(?<![\p{L}\p{N}_])_|_(?![\p{L}\p{N}_])/u);
        if (/[\p{L}\p{N}]_[\p{L}\p{N}]/u.test(outside)) kept += 1;
        if (outside !== stem) spans += 1;
        // The check reads the line as the start of its own entry, whatever marks it kept.
        expect(plainText(e.text).startsWith(plainText(stem)), `seed ${seed}`).toBe(true);
      }
    }
    expect(kept).toBeGreaterThan(100);
    expect(spans).toBeGreaterThan(100);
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
