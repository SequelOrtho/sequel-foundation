import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { localPostgresUrl } from "./_local-postgres";

describe("localPostgresUrl", () => {
  it.each(["postgresql://postgres:pg@localhost:5432/undo", "postgres://u@127.0.0.1/x", "postgresql://u@[::1]:5432/x"])("takes %s", (url) => {
    expect(localPostgresUrl(url)).toBe(url);
  });

  it("answers nothing when it is not set, so the suites skip", () => {
    expect(localPostgresUrl("")).toBeUndefined();
  });

  it.each([
    "postgresql://owner:hunter2@db.example.com/main",
    "postgresql://owner:hunter2@localhost.example.com/main",
    "postgresql://owner:hunter2@localhost/main?host=db.example.com",
    "postgresql://owner:hunter2@localhost/main?hostaddr=203.0.113.7",
    "postgresql://owner:hunter2@localhost/main?service=live",
    "postgresql://owner:hunter2@localhost/main?connectionString=postgresql%3A%2F%2Fdb.example.com%2Flive",
    " postgresql://owner:hunter2@localhost:5432/main",
    "postgresql://owner:hunter2@localhost:5432/main\n",
    "mysql://owner:hunter2@localhost/main",
    "postgresql:///main",
    "hunter2",
  ])("refuses %s, and does not repeat it", (url) => {
    let said = "";
    try {
      localPostgresUrl(url);
    } catch (error) {
      said = String(error);
    }
    expect(said).toContain("UNDO_PG_URL is not a Postgres address on this machine");
    expect(said).not.toMatch(/hunter2|example|203/);
  });

  /** The words in which today's tests may name it: that CI has to set it. */
  const SAID = ["(UNDO_PG_URL is set there)", "CI must set UNDO_PG_URL so"];
  /** The lines of a test that name the variable, its comment lines and those words aside. */
  const namesIt = (source: string) => source.split("\n").filter((line) => !/^\s*(\/\/|\*)/.test(line) && SAID.reduce((rest, words) => rest.replace(words, ""), line).includes("UNDO_PG_URL"));

  it("no other test names the variable: each takes the address from here", () => {
    const own = ["_local-postgres.ts", "local-postgres.test.ts", "ci-workflow.test.ts"]; // the last reads CI's file
    const others = readdirSync(__dirname, { recursive: true, encoding: "utf8" }).filter((name) => /\.(ts|tsx|mjs)$/.test(name) && !own.includes(name));
    expect(others.length).toBeGreaterThan(50);
    expect(others.filter((name) => namesIt(readFileSync(join(__dirname, name), "utf8")).length)).toEqual([]);
  });

  it.each([
    "const URL = process.env.UNDO_PG_URL;",
    "const { UNDO_PG_URL } = process.env;",
    "const url = env?.UNDO_PG_URL;",
    "const url = process.env[`UNDO_PG_URL`];",
    'it("x", () => wipe(process.env.UNDO_PG_URL));',
    "/* x */ const url = process.env.UNDO_PG_URL;",
  ])("would see %s", (line) => {
    expect(namesIt(line)).toEqual([line]);
  });
});
