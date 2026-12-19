import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// .sequel-review.json is read by the sequel-hub-independent-review skill: its
// triage script reads `rules` (pattern, tier, lenses, why) and `noise`, and the
// skill pastes `reviewNotes` into every reviewer prompt. Nothing else in the
// file is read, so nothing else is allowed in it. A pattern that matches no
// file here is a rule for a folder that does not exist (a typo, or a folder
// that moved), and it would silently leave that folder at the default tier.
const LENSES = ["access", "data", "runtime", "correctness", "conventions"];
const config = JSON.parse(readFileSync(".sequel-review.json", "utf8")) as {
  rules: { pattern: string; tier: number; lenses: string[]; why: string }[];
  noise?: string[];
  reviewNotes?: string[];
};

function files(dir = ".", out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".git") continue;
    const path = dir === "." ? name : join(dir, name);
    if (statSync(path).isDirectory()) files(path, out);
    else out.push(path.split("\\").join("/"));
  }
  return out;
}
const tree = files();

/** The highest tier this file's own rules give a path (the skill's built-in rules come on top). */
const tierOf = (path: string) => Math.max(-1, ...config.rules.filter((r) => new RegExp(r.pattern).test(path)).map((r) => r.tier));

describe("the foundation's review tiers (.sequel-review.json)", () => {
  it("holds only the keys the review skill reads, in the shapes it reads them", () => {
    expect(Object.keys(config).every((k) => ["rules", "noise", "reviewNotes"].includes(k))).toBe(true);
    expect(config.rules.length).toBeGreaterThan(0);
    for (const r of config.rules) {
      expect(Object.keys(r).sort()).toEqual(["lenses", "pattern", "tier", "why"]);
      expect([0, 1, 2, 3]).toContain(r.tier);
      expect(r.lenses.length).toBeGreaterThan(0);
      for (const l of r.lenses) expect(LENSES).toContain(l);
      expect(r.why.trim()).not.toBe("");
    }
    for (const n of config.reviewNotes ?? []) expect(typeof n).toBe("string");
  });

  it("names only folders and files that exist here", () => {
    for (const p of [...config.rules.map((r) => r.pattern), ...(config.noise ?? [])]) {
      const re = new RegExp(p);
      expect(tree.filter((f) => re.test(f)).length, p).toBeGreaterThan(0);
    }
  });

  it("puts the gate, its workflows and the access rules at the top tier", () => {
    for (const p of [
      "review-gate/review-gate.mjs",
      "review-gate/caller.yml",
      ".github/workflows/review-gate.yml",
      ".github/workflows/review-gate-self.yml",
      "access/no-role.ts",
      "session/policy.ts",
      // A pull request that only weakens the tests holding the gate, or lowers
      // these tiers, gets the full review too.
      "tests/review-gate.test.ts",
      "tests/review-gate-workflow.test.ts",
      "tests/sequel-review-config.test.ts",
      ".sequel-review.json",
    ]) {
      expect(tree, p).toContain(p);
      expect(tierOf(p), p).toBe(3);
    }
  });
});
