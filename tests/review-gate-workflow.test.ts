import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The review gate holds a token that can write commit statuses on a hub, on a
// `pull_request_target` run. These tests pin the shape that keeps that safe.
// The wrong versions: a checkout of the calling repository or of a pull
// request's head, an install step, an input that says which pull request to
// judge, a wider token, or a checkout that falls back to a branch.
const code = (path: string) => readFileSync(path, "utf8").replace(/^\s*#.*$/gm, "");
const version = JSON.parse(readFileSync("package.json", "utf8")).version as string;

describe("the reusable review-gate workflow", () => {
  const src = code(".github/workflows/review-gate.yml");

  it("can only be called, with no inputs and no secrets", () => {
    expect(src).toMatch(/\non:\n  workflow_call:\n\npermissions: \{\}\n/);
    expect(src).not.toMatch(/inputs:|secrets:|workflow_dispatch|\n  pull_request(_target)?:|\n  issue_comment:|\n  push:|\n  schedule:/);
  });

  it("holds read access and the status write, nothing else, and has a time limit", () => {
    const job = src.slice(src.indexOf("\n  gate:"));
    const perms = job.slice(job.indexOf("    permissions:"), job.indexOf("    steps:"));
    expect(perms.trim().split("\n").map((l) => l.trim())).toEqual(["permissions:", "contents: read", "pull-requests: read", "issues: read", "statuses: write"]);
    expect(job).toMatch(/\n    timeout-minutes: 5\n/);
    expect(job).toMatch(/\n    runs-on: ubuntu-24\.04\n/);
  });

  it("checks out this repository only, at the workflow's own commit, and stops when that commit is unknown", () => {
    const uses = [...src.matchAll(/- uses: (\S+)/g)].map((m) => m[1]);
    expect(uses).toEqual(["actions/checkout@v4", "actions/setup-node@v4"]);
    expect(src).toMatch(/GATE_REPOSITORY: \$\{\{ job\.workflow_repository \}\}/);
    expect(src).toMatch(/GATE_SHA: \$\{\{ job\.workflow_sha \}\}/);
    expect(src).toMatch(/if \[ "\$GATE_REPOSITORY" != "SequelOrtho\/sequel-foundation" \]; then\n.*\n\s+exit 1/);
    expect(src).toMatch(/if ! printf '%s' "\$GATE_SHA" \| grep -Eq '\^\[0-9a-f\]\{40\}\$'; then\n.*\n\s+exit 1/);
    const checkout = src.slice(src.indexOf("- uses: actions/checkout@v4"), src.indexOf("- uses: actions/setup-node@v4"));
    expect(checkout).toMatch(/repository: SequelOrtho\/sequel-foundation\n/);
    expect(checkout).toMatch(/ref: \$\{\{ steps\.pin\.outputs\.sha \}\}\n/);
    expect(checkout).toMatch(/persist-credentials: false/);
    // The pin step comes before the checkout.
    expect(src.indexOf("id: pin")).toBeLessThan(src.indexOf("- uses: actions/checkout@v4"));
  });

  it("runs the gate script and nothing from a pull request", () => {
    const runs = [...src.matchAll(/\n\s+- run: (.+)/g)].map((m) => m[1].trim());
    expect(runs).toEqual(["node review-gate/review-gate.mjs"]);
    expect([...src.matchAll(/\n\s+run: \|/g)]).toHaveLength(1); // the pin step
    expect(src).not.toMatch(/head\.(sha|ref)|refs\/pull|npm (ci|install)|npx |github\.repository\b|github\.sha|github\.ref\b/);
    expect(src).toMatch(/PR_NUMBER: \$\{\{ github\.event\.pull_request\.number \|\| github\.event\.issue\.number \}\}/);
    expect(src).toMatch(/DEFAULT_BRANCH: \$\{\{ github\.event\.repository\.default_branch \}\}/);
  });

  // A cache restored on `pull_request_target` can be one a pull request's own
  // run wrote (cache poisoning); this job holds a status-write token.
  it("restores no cache", () => {
    expect(src).not.toMatch(/\bcache(-dependency-path)?:|actions\/cache/);
  });
});

describe("the caller a hub copies (review-gate/caller.yml)", () => {
  const src = code("review-gate/caller.yml");

  it("runs on pull requests into main and on PR comments, never on the pull request's own copy", () => {
    expect(src).toMatch(/\n  pull_request_target:\n\s+branches: \[main\]\n\s+types: \[opened, reopened, synchronize, ready_for_review\]/);
    expect(src).toMatch(/\n  issue_comment:\n\s+types: \[created, edited, deleted\]/);
    expect(src).not.toMatch(/\n  pull_request:|workflow_dispatch/);
    expect(src).toMatch(/group: review-gate-\$\{\{ github\.event\.pull_request\.number \|\| github\.event\.issue\.number \}\}/);
    expect(src).toMatch(/if: github\.event_name == 'pull_request_target' \|\| github\.event\.issue\.pull_request/);
  });

  it("has no steps of its own and passes on only the gate's permissions", () => {
    expect(src).not.toMatch(/steps:|- uses:|\brun:|secrets:|with:/);
    expect(src).toMatch(/\npermissions: \{\}\n/);
    const job = src.slice(src.indexOf("\n  gate:"));
    const perms = job.slice(job.indexOf("    permissions:"), job.indexOf("    uses:"));
    expect(perms.trim().split("\n").map((l) => l.trim())).toEqual(["permissions:", "contents: read", "pull-requests: read", "issues: read", "statuses: write"]);
  });

  // The wrong versions: a pin on a branch (it moves with every merge), on a
  // release from before the gate existed or one not cut yet, or docs that show
  // a different pin from the file hubs copy. Tags are safe to pin because
  // release tags are protected (docs/REVIEW-GATE.md); the docs must say so.
  it("pins an exact release that carries the gate, the same one the docs show", () => {
    const pins = [...src.matchAll(/\n    uses: (\S+)@(\S+)/g)];
    expect(pins).toHaveLength(1);
    expect(pins[0][1]).toBe("SequelOrtho/sequel-foundation/.github/workflows/review-gate.yml");
    const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(pins[0][2]);
    expect(m, pins[0][2]).not.toBeNull();
    const num = (v: string[]) => Number(v[0]) * 1e6 + Number(v[1]) * 1e3 + Number(v[2]);
    expect(num(m!.slice(1, 4))).toBeGreaterThanOrEqual(num(["0", "38", "0"]));
    expect(num(m!.slice(1, 4))).toBeLessThanOrEqual(num(version.split(".")));
    const docs = readFileSync("docs/REVIEW-GATE.md", "utf8");
    expect(docs).toContain(`review-gate.yml@${pins[0][2]}`);
    expect(docs).toMatch(/tag ruleset/);
    // The ruleset stops a tag being moved, not being created early on the
    // wrong commit: the docs must carry the check that catches that, and the
    // hub's own copy must send its reader to both (independent review).
    // The tag is checked under its exact name: every tag is fetched into a
    // namespace of its own and the one named vX.Y.Z is tested. The wrong
    // versions: ids read off a listing, or one tag fetched by name — both can
    // be satisfied by a look-alike ref (refs/tags/a/vX.Y.Z,
    // refs/heads/refs/tags/vX.Y.Z) while the real tag is absent or elsewhere.
    expect(docs).toContain('git fetch --prune origin "+refs/heads/main:refs/remotes/origin/main" "+refs/tags/*:refs/gatecheck/tags/*"');
    // …and read back by `show-ref --verify`, which takes only that full name:
    // handing the name to merge-base or log lets git fall back to a tag
    // called refs/gatecheck/tags/vX.Y.Z when the real ref is absent.
    expect(docs).toContain('T=$(git show-ref --verify --hash refs/gatecheck/tags/vX.Y.Z) && git merge-base --is-ancestor "$T^{commit}" refs/remotes/origin/main && git log -1 --format=\'%H %s\' "$T^{commit}"');
    expect(docs).not.toMatch(/(merge-base|log)[^\n]*"refs\/gatecheck\/tags\/vX\.Y\.Z/);
    expect(docs).not.toMatch(/```bash\s+git ls-remote/);
    expect(docs).not.toMatch(/refs\/tags\/vX\.Y\.Z:refs\/tags\/vX\.Y\.Z/);
    expect(docs).toMatch(/does not stop[\s\S]{0,120}creating a release's tag early/);
    expect(readFileSync("review-gate/caller.yml", "utf8")).toMatch(/safe only while release\s+#?\s*tags there are protected/);
  });
});

// This repository's own pull requests are judged by a second caller that calls
// the reusable workflow by path, so main's copy of the caller, the reusable
// workflow and review-gate.mjs judges every pull request, one that changes the
// gate included (docs/REVIEW-GATE.md "The foundation's own pull requests"). It
// runs on pull-request comments ONLY: this repository is public, and GitHub
// blocks `pull_request_target` on public repositories by default (v0.53.1's
// caller had it, and its first run ended in startup failure: #134, run
// 50519181339; the owner chose comments only, "Option 2", 2026-12-19). It holds
// a token that writes statuses here, so it is held to the hub caller's shape
// line for line, but for its trigger block, its job filter and its last line.
// The wrong versions, each a counter-example below: `pull_request_target` put
// back, any other trigger, a checkout of a pull request's head (or any step),
// a release tag, branch or another repository instead of `./`, a wider token,
// a cache, an input or a secret.
const SELF_CALLER = ".github/workflows/review-gate-self.yml";
const SELF_USES = "./.github/workflows/review-gate.yml";
const SELF_TRIGGERS = ["on:", "  issue_comment:", "    types: [created, edited, deleted]"];
const SELF_IF = "    if: github.event.issue.pull_request";
const strip = (yml: string) => yml.replace(/^\s*#.*$/gm, "");
const lines = (yml: string) => strip(yml).split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => l !== "");
/** The lines from `on:` up to the next top-level key. */
const triggerBlock = (ls: string[]) => {
  const at = ls.indexOf("on:");
  if (at < 0) return [];
  const end = ls.findIndex((l, i) => i > at && /^\S/.test(l));
  return ls.slice(at, end < 0 ? undefined : end);
};

/** Every way `yml` departs from the self-caller's required shape; empty when it holds. */
function selfCallerProblems(yml: string, hubCaller: string): string[] {
  const src = strip(yml);
  const mine = lines(yml);
  const problems: string[] = [];
  if (/pull_request_target/.test(src)) problems.push("has pull_request_target, which GitHub blocks on public repositories by default (the run ends in startup failure)");
  if (JSON.stringify(triggerBlock(mine)) !== JSON.stringify(SELF_TRIGGERS)) problems.push("triggers are not exactly issue_comment (created, edited, deleted)");
  if (/\n  pull_request:|workflow_dispatch|\n  push:|\n  schedule:|\n  workflow_run:|\n  workflow_call:/.test(src)) problems.push("has a trigger other than issue_comment");
  if (/\n\s+steps:|\n\s+- uses:|\brun:|\n\s+with:|\n\s+secrets:|\binputs:/.test(src)) problems.push("has steps, a with, an input or a secret");
  if (/\bcache(-dependency-path)?:/.test(src)) problems.push("has a cache");
  if (/head\.(sha|ref)|refs\/pull|github\.head_ref/.test(src)) problems.push("names a pull request's head");
  const uses = [...src.matchAll(/^\s*(?:- )?uses:\s*(\S+)\s*$/gm)].map((m) => m[1]);
  if (uses.length !== 1 || uses[0] !== SELF_USES) problems.push(`calls ${JSON.stringify(uses)}, not exactly ${SELF_USES}`);
  if (/@/.test(uses.join(" "))) problems.push("pins a ref");
  // Exactly one job filter, and it is the required one: the comparison below
  // leaves the filter out, so a second `if:` must be caught here.
  const filters = mine.filter((l) => /^\s*if:/.test(l));
  if (filters.length !== 1 || filters[0] !== SELF_IF) problems.push(`job filter is not exactly a comment on a pull request (${filters.length} if: lines)`);
  const job = src.slice(src.indexOf("\n  gate:"));
  const perms = job.slice(job.indexOf("    permissions:"), job.indexOf("    uses:"));
  if (JSON.stringify(perms.trim().split("\n").map((l) => l.trim())) !== JSON.stringify(["permissions:", "contents: read", "pull-requests: read", "issues: read", "statuses: write"])) problems.push("job permissions are not exactly the gate's four");
  if (!/\npermissions: \{\}\n/.test(src)) problems.push("top-level permissions are not {}");
  // Line for line the hub caller, but for the trigger block, the job filter
  // and the line that says what to call (each checked exactly above).
  const rest = (ls: string[]) => {
    const t = triggerBlock(ls);
    return ls.filter((l, i) => !(i >= ls.indexOf("on:") && i < ls.indexOf("on:") + t.length) && !/^\s+uses:/.test(l) && !/^    if: /.test(l));
  };
  if (JSON.stringify(rest(mine)) !== JSON.stringify(rest(lines(hubCaller)))) problems.push("differs from review-gate/caller.yml beyond the triggers, the job filter and the uses line");
  return problems;
}

describe("this repository's own caller (.github/workflows/review-gate-self.yml)", () => {
  const yml = readFileSync(SELF_CALLER, "utf8");
  const hubCaller = readFileSync("review-gate/caller.yml", "utf8");

  it("is the hub caller on comments only, calling main's reusable workflow by path", () => {
    expect(selfCallerProblems(yml, hubCaller)).toEqual([]);
    expect(yml).toMatch(/^name: Review gate\n/);
    expect(triggerBlock(lines(yml))).toEqual(SELF_TRIGGERS);
    expect(strip(yml)).not.toMatch(/pull_request_target/);
    expect(strip(yml)).toMatch(/group: review-gate-\$\{\{ github\.event\.pull_request\.number \|\| github\.event\.issue\.number \}\}/);
    expect(strip(yml)).toMatch(/\n    uses: \.\/\.github\/workflows\/review-gate\.yml\n?$/);
  });

  it("is not the reusable workflow's own file, which must stay callable only", () => {
    expect(SELF_CALLER).not.toBe(".github/workflows/review-gate.yml");
    expect(strip(yml)).not.toMatch(/workflow_call/);
  });

  const swap = (from: string | RegExp, to: string) => {
    const out = yml.replace(from, to);
    if (out === yml) throw new Error(`counter-example did not apply: ${from}`);
    return out;
  };
  const head = "    uses: ./.github/workflows/review-gate.yml";
  const comment = "\n  issue_comment:";
  const counterExamples: [string, () => string, RegExp][] = [
    [
      "pull_request_target put back",
      () => swap(comment, "\n  pull_request_target:\n    branches: [main]\n    types: [opened, reopened, synchronize, ready_for_review]\n  issue_comment:"),
      /GitHub blocks on public repositories by default/,
    ],
    [
      "pull_request_target with the hub caller's job filter",
      () => swap(comment, "\n  pull_request_target:\n    branches: [main]\n  issue_comment:").replace(SELF_IF, "    if: github.event_name == 'pull_request_target' || github.event.issue.pull_request"),
      /GitHub blocks on public repositories by default/,
    ],
    [
      "a checkout of the pull request's head",
      () => swap(head, "    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@v4\n        with:\n          ref: ${{ github.event.pull_request.head.sha }}"),
      /has steps|names a pull request's head/,
    ],
    ["a pinned tag instead of ./", () => swap(head, "    uses: SequelOrtho/sequel-foundation/.github/workflows/review-gate.yml@v0.53.2"), /not exactly|pins a ref/],
    ["a branch instead of ./", () => swap(head, "    uses: SequelOrtho/sequel-foundation/.github/workflows/review-gate.yml@main"), /not exactly|pins a ref/],
    ["a local path with a ref", () => swap(head, `${head}@main`), /not exactly|pins a ref/],
    ["another workflow file", () => swap(head, "    uses: ./.github/workflows/ci.yml"), /not exactly/],
    ["a pull_request trigger", () => swap(comment, "\n  pull_request:\n    branches: [main]\n  issue_comment:"), /trigger other than issue_comment/],
    ["a workflow_dispatch trigger", () => swap(comment, "\n  workflow_dispatch:\n  issue_comment:"), /trigger other than issue_comment/],
    ["a workflow_run trigger", () => swap(comment, "\n  workflow_run:\n    workflows: [CI]\n  issue_comment:"), /trigger other than issue_comment/],
    ["a push trigger", () => swap(comment, "\n  push:\n  issue_comment:"), /trigger other than issue_comment/],
    ["a schedule trigger", () => swap(comment, "\n  schedule:\n    - cron: '0 * * * *'\n  issue_comment:"), /trigger other than issue_comment/],
    ["a comment type dropped", () => swap("types: [created, edited, deleted]", "types: [created]"), /not exactly issue_comment/],
    ["a wider token", () => swap("      statuses: write", "      statuses: write\n      contents: write"), /permissions are not exactly/],
    ["a top-level token", () => swap("\npermissions: {}\n", "\npermissions: write-all\n"), /top-level permissions/],
    [
      "a cache on a setup step",
      () => swap(head, "    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 22\n          cache: npm"),
      /has a cache/,
    ],
    ["a secret passed on", () => swap(head, `${head}\n    secrets: inherit`), /secret/],
    ["an input passed on", () => swap(head, `${head}\n    with:\n      pr: 1`), /with/],
    ["another job filter", () => swap(SELF_IF, "    if: always()"), /job filter is not exactly/],
    ["a second job filter above the required one", () => swap(SELF_IF, `    if: always()\n${SELF_IF}`), /job filter is not exactly.*2 if: lines/],
    ["a second trigger block", () => swap("\npermissions: {}\n", "\npermissions: {}\non:\n  workflow_dispatch:\n"), /trigger other than issue_comment|differs from review-gate/],
    ["a second uses line", () => swap(head, `${head}\n    uses: ./.github/workflows/ci.yml`), /not exactly/],
    ["no concurrency", () => swap(/\nconcurrency:\n.*\n.*\n/, "\n"), /differs from review-gate\/caller\.yml/],
  ];

  for (const [what, bad, why] of counterExamples) {
    it(`refuses ${what}`, () => {
      const problems = selfCallerProblems(bad(), hubCaller);
      expect(problems.join("; ")).toMatch(why);
    });
  }
});
