import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The `test` job is the required check. Until 2026-12-25 it pulled a postgres
// image before its first step, and twice a registry refused the pull and the
// check went red with no code at fault. It now starts the runner image's own
// PostgreSQL 16. These tests hold that shape.
// The wrong versions: a service container or image again, a start step that
// can be skipped or no longer checks the version, a moving runner label, a
// database the undo test does not reach, or a test step that can be skipped.
const DIR = ".github/workflows";
const ci = readFileSync(`${DIR}/ci.yml`, "utf8");

/** The text without its whole-line comments and empty lines. */
const code = (text: string) =>
  text
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "" && !/^\s*#/.test(l))
    .join("\n");

const URL_LINE = "      UNDO_PG_URL: postgresql://postgres:pg@localhost:5432/undo";

/** Everything in the `test` job above its steps. */
const HEAD = ["  test:", "    runs-on: ubuntu-24.04", "    timeout-minutes: 15", "    env:", URL_LINE].join("\n");

/** The first two steps, whole: an edit here needs the same edit in ci.yml and a reviewer on both. */
const START = String.raw`      - name: Start the throwaway Postgres 16 (the runner's own)
        timeout-minutes: 3
        run: |
          set -euo pipefail
          sudo locale-gen en_US.UTF-8
          if [ -d /etc/postgresql/16/main ]; then sudo pg_dropcluster --stop 16 main; fi
          sudo pg_createcluster --locale en_US.UTF-8 --encoding UTF8 -p 5432 -o ssl=off -o timezone=Etc/UTC --start 16 main
          for attempt in $(seq 1 60); do
            if pg_isready -h localhost -p 5432 -q; then break; fi
            if [ "$attempt" = 60 ]; then echo "::error::The runner's Postgres did not start on port 5432"; exit 1; fi
            sleep 0.5
          done
          (cd / && sudo -u postgres psql -v ON_ERROR_STOP=1 -Atc "ALTER USER postgres PASSWORD 'pg'")
          url="postgresql://postgres:pg@localhost:5432/postgres"
          got="$(psql "$url" -v ON_ERROR_STOP=1 -Atc "SELECT current_setting('server_version_num') || ' ' || datcollate || ' ' || datctype || ' ' || pg_encoding_to_char(encoding) || ' ' || current_setting('TimeZone') || ' ' || current_setting('port') || ' ' || current_setting('ssl') FROM pg_database WHERE datname = 'template1'")"
          echo "$got"
          psql "$url" -v ON_ERROR_STOP=1 -Atc "SELECT version()"
          case "$got" in
            16[0-9][0-9][0-9][0-9]" en_US.UTF-8 en_US.UTF-8 UTF8 Etc/UTC 5432 off") ;;
            *) echo "::error::The throwaway Postgres is not major 16 with en_US.UTF-8, UTF8, Etc/UTC, port 5432 and no SSL: $got"; exit 1 ;;
          esac
      - name: Create the undo database on the throwaway Postgres
        run: psql "postgresql://postgres:pg@localhost:5432/postgres" -v ON_ERROR_STOP=1 -c "CREATE DATABASE undo"`;

/** Lines of a workflow that would pull a container image. */
const imageLines = (text: string) =>
  code(text)
    .split("\n")
    .filter((l) => /(?:^|[\s{,-])["']?(?:services|container|image)["']?\s*:|docker|ecr\.aws|postgres:\d/i.test(l));

const problems = (text: string): string[] => {
  const out = imageLines(text).map((l) => `pulls an image: ${l.trim()}`);
  const src = code(text);
  const from = src.indexOf("\n  test:\n") + 1;
  const job = src.slice(from, src.indexOf("\n  tag:\n"));
  // Everything up to `tag` is read as the test job, so a job between the two is refused by name.
  for (const [, name] of job.matchAll(/\n {2}(\S+):/g)) out.push(`the job "${name}" stands between test and tag: put it after tag`);
  const at = job.indexOf("\n    steps:\n");
  if (job.slice(0, at) !== HEAD) out.push("the test job's head changed");
  const steps = job.slice(at + "\n    steps:\n".length);
  if (!steps.startsWith(`${START}\n`)) out.push("the start steps are not first, or were edited");
  if (steps.split("\n").filter((l) => l === "      - run: npm test").length !== 1) out.push("npm test is not run once");
  // YAML folds an indented line under a plain `run:` into the command, so the next step must follow directly.
  if (!steps.includes("\n      - run: npm test\n      - name: Print the throwaway Postgres log\n")) out.push("npm test is not followed directly by the log step");
  // The only condition is the log step's, the last one.
  if (steps.split("\n").filter((l) => /^\s*(?:- )?["']?if["']?\s*:/.test(l)).join() !== "        if: always()") out.push("a step can be skipped");
  if (!/\n {6}- name: Print the throwaway Postgres log\n {8}if: always\(\)\n {8}run: sudo cat \S+ \|\| true$/.test(steps)) out.push("the log is not the last step");
  if (/UNDO_PG_URL/.test(src.replace(URL_LINE, ""))) out.push("UNDO_PG_URL is set or changed a second time");
  if (/^\s*(?:- )?["']?(?:defaults|continue-on-error|shell)["']?\s*:/m.test(src)) out.push("a failure can go unnoticed, or the steps run another way");
  return out;
};

describe("the CI workflow's test job (.github/workflows/ci.yml)", () => {
  it("starts the runner's own Postgres 16 and runs every test against it", () => {
    expect(problems(ci)).toEqual([]);
  });

  it.each(readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f)))("%s pulls no container image", (file) => {
    expect(imageLines(readFileSync(`${DIR}/${file}`, "utf8"))).toEqual([]);
  });

  const STEPS = "\n    steps:\n      - name: Start the";
  const wrong: [string, string, string, RegExp][] = [
    ["the service container again", STEPS, `\n    services:\n      postgres:\n        image: public.ecr.aws/docker/library/postgres:16${STEPS}`, /pulls an image: image:/],
    ["the job in a container", STEPS, `\n    container: node:22${STEPS}`, /pulls an image: container:/],
    ["a step that runs an image", "      - run: npm ci\n", "      - run: docker run -d postgres\n      - run: npm ci\n", /pulls an image/],
    ["a moving runner label", "    runs-on: ubuntu-24.04\n", "    runs-on: ubuntu-latest\n", /head changed/],
    ["no UNDO_PG_URL", `    env:\n${URL_LINE}\n`, "", /head changed/],
    ["UNDO_PG_URL emptied on the test step", "      - run: npm test\n", '      - run: npm test\n        env:\n          UNDO_PG_URL: ""\n', /second time/],
    ["another major accepted", "            16[0-9][0-9][0-9][0-9]", "            1[0-9][0-9][0-9][0-9][0-9]", /start steps/],
    ["a mismatch that does not stop the job", 'no SSL: $got"; exit 1 ;;', 'no SSL: $got" ;;', /start steps/],
    ["no undo database", '-c "CREATE DATABASE undo"', '-c "SELECT 1"', /start steps/],
    ["a start step that can be skipped", "        timeout-minutes: 3\n", "        if: false\n        timeout-minutes: 3\n", /can be skipped/],
    ["a test step that can be skipped", "      - run: npm test\n", "      - run: npm test\n        if: false\n", /can be skipped/],
    ["no test step", "      - run: npm test\n", "", /npm test is not run once/],
    ["a test command continued on the next line, its failure swallowed", "      - run: npm test\n", "      - run: npm test\n          || true\n", /not followed directly/],
    ["a test command continued on the next line, the undo test left out", "      - run: npm test\n", "      - run: npm test\n          -- --exclude tests/undo-postgres.test.ts\n", /not followed directly/],
    ["a job between test and tag", "\n  tag:\n", "\n  lint:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo\n  tag:\n", /the job "lint" stands between test and tag/],
    ["a test step whose failure is ignored", "      - run: npm test\n", "      - run: npm test\n        continue-on-error: true\n", /unnoticed/],
  ];

  it.each(wrong)("refuses %s", (_name, from, to, message) => {
    expect(ci.split(from)).toHaveLength(2);
    expect(problems(ci.replace(from, () => to)).join("\n")).toMatch(message);
  });
});
