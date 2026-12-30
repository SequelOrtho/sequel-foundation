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

  it("no test reads the variable another way", () => {
    const reads = readdirSync(__dirname, { recursive: true, encoding: "utf8" })
      .filter((name) => /\.(ts|tsx|mjs)$/.test(name) && !/(^|\/)_?local-postgres/.test(name))
      .filter((name) => /process\.env\.UNDO_PG_URL|env\[["']UNDO_PG_URL/.test(readFileSync(join(__dirname, name), "utf8")));
    expect(reads).toEqual([]);
  });
});
