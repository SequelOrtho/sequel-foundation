import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// scripts/theme-stamp-browser-check.mjs tallies "N of <loads>" rows. With a
// count of 0 no page is opened, every row reads "0 of 0" and the script said
// "all inside their rules" with exit 0. It now refuses such a count with exit
// 1, before Playwright is looked for: exit 2 is "Playwright is missing", so
// exit 1 here, with NODE_PATH emptied, shows the refusal came first and no
// browser was launched (this package does not depend on Playwright).
const script = join(__dirname, "../scripts/theme-stamp-browser-check.mjs");
const run = (...args: string[]) =>
  spawnSync(process.execPath, [script, ...args], { encoding: "utf8", timeout: 20_000, env: { ...process.env, NODE_PATH: "" } });

describe("the theme stamp browser check refuses a count it cannot run", () => {
  it.each([["--loads=0"], ["--loads="], ["--loads=1.5"], ["--loads=-3"], ["--loads=ten"], ["--loads", "0"], ["--loads", "many"], ["--loads"]])(
    "%s %s: exit 1, one line, nothing run",
    (...args) => {
      const r = run(...args.filter((a) => a !== undefined));
      expect(r.status).toBe(1);
      expect(r.stderr.trim()).toBe("theme-stamp-browser-check: --loads takes a whole number, 1 or more (--loads=50). Nothing was run.");
      expect(r.stdout).toBe("");
    },
  );

  it("reads the spaced form as the same count: `--loads 3` is not refused", () => {
    // With Playwright not resolvable the script stops at exit 2, after the count was accepted.
    const spaced = run("--loads", "3");
    const joined = run("--loads=3");
    expect(spaced.status).toBe(2);
    expect(joined.status).toBe(2);
    expect(spaced.stderr).not.toContain("--loads takes");
  });
});
