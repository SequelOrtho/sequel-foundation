import { describe, expect, it } from "vitest";
import { writeLimitsNotRead, writeLimitsRead } from "../testing/ended-sessions";
import { STORE_PATH, expected, generatedStore } from "./_write-limit-sources";

// What the wiring check reads of a store's two write limits, and what it says it
// could not read. The rule: "too short" and "enough" only where the source says
// so with certainty; everything else is "not read", never a guess.

const TYPE = 'import type { EndedSessionStore } from "@sequel/foundation/session/policy";\n';
const store = (options: string, more = "") => `${TYPE}${more}\nexport const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows.map((row) => a(row)), ${options}) };`;
const client = (text: string) => ({ path: "lib/db.ts", source: `new PrismaClient({ adapter, ${text} });` });
/** "maxWait / timeout", each as "verdict said" or "not read". */
const read = (source: string, ...more: { path: string; source: string }[]) =>
  writeLimitsRead([{ path: STORE_PATH, source }, ...more]).map(({ verdict, said }) => (verdict === "not read" ? verdict : `${verdict} ${said}`)).join(" / ");

describe("writeLimitsRead", () => {
  it.each<[string, string, string]>([
    ["plain numbers", "{ maxWait: 10_000, timeout: 15_000 }", "enough 10000 / enough 15000"],
    ["five seconds exactly, and a millisecond more", "{ maxWait: 5000, timeout: 5001 }", "too short 5000 / enough 5001"],
    ["quoted keys", "{ 'maxWait': 3000, \"timeout\": 15_000 }", "too short 3000 / enough 15000"],
    ["quoted keys in brackets", "{ ['maxWait']: 3000, [\"timeout\"]: 15_000 }", "too short 3000 / enough 15000"],
    ["an exponent and hex", "{ maxWait: 3e3, timeout: 0x3A98 }", "too short 3000 / enough 15000"],
    ["base two and a decimal point", "{ maxWait: 0b1010, timeout: 5000.5 }", "too short 10 / enough 5000.5"],
    ["the same key twice: the later one counts", "{ timeout: 3000, maxWait: 10_000, timeout: 15_000 }", "enough 10000 / enough 15000"],
    ["the same key twice, the later one in brackets", "{ timeout: 15_000, maxWait: 10_000, ['timeout']: 3000 }", "enough 10000 / too short 3000"],
    ["one left out", "{ timeout: 15_000 }", "too short Prisma's own 2000 / enough 15000"],
    ["an empty object", "{}", "too short Prisma's own 2000 / too short Prisma's own 5000"],
    ["a type after the object", "{ maxWait: 10_000, timeout: 15_000 } as const", "enough 10000 / enough 15000"],
    ["a longer name beside them", "{ maxWaitMs: 1, timeoutMs: 1, maxWait: 10_000 }", "enough 10000 / too short Prisma's own 5000"],
    ["the same keys inside another value", "{ inner: { timeout: 1 }, onDone: () => ({ maxWait: 1 }), maxWait: 10_000, timeout: 15_000 }", "enough 10000 / enough 15000"],
    ["a string and a pattern with brackets and commas beside them", "{ label: \"a, timeout: 1 }\", skip: /[,}]/, maxWait: 10_000, timeout: 15_000 }", "enough 10000 / enough 15000"],
    ["a division either side", "{ half: total / 2, maxWait: 10_000, timeout: 15_000, third: total / 3 }", "enough 10000 / enough 15000"],
    ["a division after a bracket, either side", "{ half: (total) / 2, maxWait: 10_000, timeout: 15_000, third: (total) / 3 }", "enough 10000 / enough 15000"],
    ["a division after TypeScript's !, either side", "{ half: total! / 2, maxWait: 10_000, timeout: 15_000, third: total! / 3 }", "enough 10000 / enough 15000"],
    ["a division after .in and .of", "{ half: r.in / 2, maxWait: 10_000, timeout: 15_000, third: r.of / 3 }", "enough 10000 / enough 15000"],
    ["a pattern after !", "{ ok: !/[,}]/.test(key), maxWait: 10_000, timeout: 15_000 }", "enough 10000 / enough 15000"],
  ])("read: %s", (_name, options, said) => {
    expect(read(store(options))).toBe(said);
  });

  it.each<[string, string, string]>([
    ["a conditional", "{ maxWait: 10_000, timeout: slow ? 5_000 : 15_000 }", "enough 10000 / not read"],
    ["a conditional that ends in a long number", "{ maxWait: 10_000, timeout: slow ? 5_000 : 60_000 }", "enough 10000 / not read"],
    ["??", "{ maxWait: given ?? 10_000, timeout: 15_000 }", "not read / enough 15000"],
    ["||", "{ maxWait: 10_000, timeout: given || 15_000 }", "enough 10000 / not read"],
    ["a sum", "{ maxWait: 10 * 1000, timeout: 15_000 }", "not read / enough 15000"],
    ["a division", "{ maxWait: 10_000, timeout: 30_000 / 2 }", "enough 10000 / not read"],
    ["a sign", "{ maxWait: +10_000, timeout: -1 }", "not read / not read"],
    ["brackets round the number", "{ maxWait: (10_000), timeout: 15_000 }", "not read / enough 15000"],
    ["a call", '{ maxWait: 10_000, timeout: Number("15000") }', "enough 10000 / not read"],
    ["a string and a template string", '{ maxWait: "10000", timeout: `15000` }', "not read / not read"],
    ["a name", "{ maxWait: WAIT, timeout: LIMITS.write }", "not read / not read"],
    ["a shorthand", "{ maxWait, timeout: 15_000 }", "not read / enough 15000"],
    ["a method", "{ maxWait: 10_000, timeout() { return 15_000; } }", "enough 10000 / not read"],
    ["base eight as it used to be written", "{ maxWait: 10_000, timeout: 05000 }", "enough 10000 / not read"],
    ["a whole number of another kind, and one past what a number holds", "{ maxWait: 10_000n, timeout: 1e999 }", "not read / not read"],
    ["the same key twice, the later one not a number", "{ timeout: 15_000, maxWait: 10_000, timeout: LIMIT }", "enough 10000 / not read"],
    ["a key that is worked out: it may be either", "{ maxWait: 10_000, [KEY]: 15_000 }", "not read / not read"],
    ["a key in brackets that is a template string", "{ maxWait: 10_000, [`timeout`]: 15_000 }", "not read / not read"],
    ["a key written with an escape", "{ maxWait: 10_000, 'time\\u006fut': 15_000 }", "not read / not read"],
    ["a spread", "{ ...LATE, timeout: 15_000 }", "not read / not read"],
    ["a getter", "{ maxWait: 10_000, get timeout() { return 15_000; } }", "not read / not read"],
    ["type arguments in a value, whose comma is not the object's", "{ maxWait: 10_000, make: f<A, B>(x), timeout: 15_000 }", "not read / not read"],
    ["a constant for the options", "LATE", "not read / not read"],
    ["a conditional for the options", "slow ? { maxWait: 10_000, timeout: 15_000 } : { maxWait: 1, timeout: 1 }", "not read / not read"],
    ["something after the options", "{ maxWait: 3000, timeout: 3000 }.late", "not read / not read"],
    ["a division after a closing brace: a block's end or an object's", "{ half: {} / 2, maxWait: 10_000, timeout: 15_000 }", "not read / not read"],
    ["a division after await: a name or a keyword", "{ half: await / 2, maxWait: 10_000, timeout: 15_000 }", "not read / not read"],
  ])("not read: %s", (_name, options, said) => {
    expect(read(store(options))).toBe(said);
  });

  it.each<[string, string, string]>([
    ["a spread for the arguments", `${TYPE}export const s: EndedSessionStore = { end: (...args) => prisma.$transaction(...args) };`, "not read / not read"],
    ["type arguments in the first argument", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(make<A, B>(rows), { maxWait: 10_000, timeout: 15_000 }) };`, "not read / not read"],
    ["a call by a quoted name", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma["$transaction"](rows, { maxWait: 10_000, timeout: 3000 }) };`, "enough 10000 / too short 3000"],
    ["a call that may not be one", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction?.(rows, { maxWait: 1, timeout: 1 }) };`, "not read / not read"],
    ["a call by another name", `${TYPE}const run = prisma.$transaction.bind(prisma);\nexport const s: EndedSessionStore = { end: (rows) => run(rows, { maxWait: 1, timeout: 1 }) };`, "not read / not read"],
    ["a call inside a template string", `${TYPE}export const s: EndedSessionStore = { end: async (rows) => void \`\${await prisma.$transaction(rows, { maxWait: 1, timeout: 1 })}\` };`, "not read / not read"],
    ["a call named in a string and in a comment, beside a real one", `${TYPE}const failed = "the $transaction(rows, { timeout: 1 }) failed"; // prisma.$transaction(rows, { timeout: 1 })\nexport const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows, { maxWait: 10_000, timeout: 15_000 }) };`, "enough 10000 / enough 15000"],
    ["a template string with // in it, on the call's line", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows.map((r) => q(\`http://x/\${r.key}\`)), { maxWait: 10_000, timeout: 3000 }) };`, "enough 10000 / too short 3000"],
    ["a template string inside a template string", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows.map((r) => q(\`\${r.ok ? \`)\` : \`,{\`}\`)), { maxWait: 10_000, timeout: 3000 }) };`, "enough 10000 / too short 3000"],
    ["a pattern after if (…), with brackets in it", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows.filter((r) => { if (r.key) /[)}]/.test(r.key); return true; }), { maxWait: 10_000, timeout: 3000 }) };`, "enough 10000 / too short 3000"],
    ["two calls, both long", `${store("{ maxWait: 10_000, timeout: 15_000 }")}\nprisma.$transaction([], { maxWait: 6000, timeout: 6000 });`, "enough 10000 / enough 15000"],
    ["two calls, one long and one short", `${store("{ maxWait: 10_000, timeout: 15_000 }")}\nprisma.$transaction([], { maxWait: 10_000, timeout: 300 });`, "enough 10000 / not read"],
    ["no call in the file", `${TYPE}export const s: EndedSessionStore = { end: (rows) => pool.query(sql) };`, "not read / not read"],
    ["a string that never ends", `${TYPE}const broken = "\nexport const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows) };`, "not read / not read"],
  ])("the call: %s", (_name, source, said) => {
    expect(read(source)).toBe(said);
  });

  it.each<[string, { path: string; source: string }[], string]>([
    ["written out", [client("transactionOptions: { maxWait: 10_000, timeout: 3000 }")], "enough 10000 / too short 3000"],
    ["under a quoted key, and one in brackets", [client('"transactionOptions": { maxWait: 10_000 }'), client("['transactionOptions']: { maxWait: 10_000 }")], "enough 10000 / too short Prisma's own 5000"],
    ["one that says nothing of them", [client('transactionOptions: { isolationLevel: "Serializable" }')], "too short Prisma's own 2000 / too short Prisma's own 5000"],
    ["a type, a comment and a string that name it", [{ path: "lib/x.ts", source: 'interface O { transactionOptions?: { maxWait?: number } }\n// transactionOptions: { timeout: 60_000 }\nconst note = "transactionOptions: { timeout: 60_000 }";' }], "too short Prisma's own 2000 / too short Prisma's own 5000"],
    ["by name", [client("transactionOptions")], "not read / not read"],
    ["a constant", [client("transactionOptions: OPTIONS")], "not read / not read"],
    ["a conditional", [client("transactionOptions: slow ? { maxWait: 10_000, timeout: 15_000 } : OPTIONS")], "not read / not read"],
    ["something after the object", [client("transactionOptions: { maxWait: 10_000, timeout: 15_000 } ?? OPTIONS")], "not read / not read"],
    ["not a key: one side of a conditional", [{ path: "lib/x.ts", source: "const o = slow ? c.transactionOptions : { maxWait: 10_000, timeout: 15_000 };" }], "not read / not read"],
    ["a type with required keys", [{ path: "lib/x.ts", source: "type O = { transactionOptions: { maxWait: 10000; timeout: 15000 } };" }], "not read / not read"],
    ["set in a .tsx file, where text between tags is not code", [{ path: "app/db.tsx", source: "new PrismaClient({ transactionOptions: { maxWait: 10_000, timeout: 15_000 } });" }], "not read / not read"],
    ["two that are both long", [client("transactionOptions: { maxWait: 10_000, timeout: 15_000 }"), client("transactionOptions: { maxWait: 6000, timeout: 20_000 }")], "enough 6000 / enough 15000"],
    ["two that are both short", [client("transactionOptions: { maxWait: 1000, timeout: 3000 }"), client("transactionOptions: { maxWait: 2000, timeout: 300 }")], "too short 2000 / too short 3000"],
    ["two, one long and one short, or one that leaves it out", [client("transactionOptions: { maxWait: 10_000, timeout: 15_000 }"), client("transactionOptions: { timeout: 1000 }")], "not read / not read"],
  ])("left out of the call, with a client's: %s", (_name, clients, said) => {
    expect(read(store("{}"), ...clients)).toBe(said);
  });

  it("the call's own count before a client's, and a file that is no store's is not read at all", () => {
    expect(read(store("{ maxWait: 3000, timeout: 15_000 }"), client("transactionOptions: { maxWait: 10_000, timeout: 1 }"))).toBe("too short 3000 / enough 15000");
    expect(writeLimitsRead([{ path: "lib/other.ts", source: "prisma.$transaction([], { timeout: 1 })" }])).toEqual([]);
    expect(writeLimitsRead([{ path: "lib\\auth\\store.ts", source: store("{}") }]).map(({ path }) => path)).toEqual(["lib/auth/store.ts", "lib/auth/store.ts"]);
    // The type's name in a comment or a string does not make a file a store's.
    expect(writeLimitsRead([{ path: "lib/x.ts", source: '// EndedSessionStore\nconst n = "EndedSessionStore"; prisma.$transaction([])' }])).toEqual([]);
  });
});

describe("writeLimitsNotRead", () => {
  it("is empty when both were read, long enough or not", () => {
    expect(writeLimitsNotRead([{ path: STORE_PATH, source: store("{ maxWait: 10_000, timeout: 15_000 }") }])).toEqual([]);
    expect(writeLimitsNotRead([{ path: STORE_PATH, source: store("{ maxWait: 1, timeout: 1 }") }])).toEqual([]);
  });
  it("names the file, the limit and the reason, one line a limit", () => {
    expect(writeLimitsNotRead([{ path: STORE_PATH, source: store("{ maxWait: 10_000, timeout: slow ? 5_000 : 15_000 }") }])).toEqual([
      `${STORE_PATH}: timeout was not read (it is not written as one plain number), so it was not checked. It must be more than 5000 ms.`,
    ]);
    // The store of ADOPTING.md's own example: a constant, so neither is read.
    expect(writeLimitsNotRead([{ path: STORE_PATH, source: store("LATE_WRITE", "const LATE_WRITE = { maxWait: 10_000, timeout: 15_000 };") }])).toEqual([
      `${STORE_PATH}: maxWait was not read (the options are not written out in the call), so it was not checked. It must be more than 5000 ms.`,
      `${STORE_PATH}: timeout was not read (the options are not written out in the call), so it was not checked. It must be more than 5000 ms.`,
    ]);
  });
});

describe("over generated stores (fixed seeds)", () => {
  /** Hazards the check is meant to read through: with one of these, a limit a reader of JavaScript can say must be read. */
  const MAY_STAY_UNREAD = new Set(["type arguments with a comma", "a method or a getter", "a key that is worked out", "a spread", "a key written with an escape"]);
  const SEEDS = 6000;
  const CHUNK = 1000;

  it.each(Array.from({ length: SEEDS / CHUNK }, (_, chunk) => chunk * CHUNK + 1))("seeds %i and the 999 after: never a wrong verdict or number, and never unread what it is meant to read", (from) => {
    for (let seed = from; seed < from + CHUNK; seed++) {
      const { hazard, files, truth } = generatedStore(seed);
      const limits = writeLimitsRead(files);
      expect(limits.map(({ path, limit }) => `${path} ${limit}`), `seed ${seed}`).toEqual([`${STORE_PATH} maxWait`, `${STORE_PATH} timeout`]);
      for (const { limit, verdict, said, why } of limits) {
        const want = expected(limit, truth[limit]);
        const shown = `seed ${seed} (${hazard}) ${limit}\n${files.map((file) => file.source).join("\n")}`;
        if (verdict === "not read") {
          expect(why, shown).not.toBe("");
          if (want && !MAY_STAY_UNREAD.has(hazard)) expect(verdict, shown).toBe(want.verdict);
        } else expect({ verdict, said }, shown).toEqual(want);
      }
    }
  });

  it("the seeds cover every hazard, and both answers and no answer", () => {
    const seen = new Map<string, number>();
    const answers = new Map<string, number>();
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { hazard, files } = generatedStore(seed);
      seen.set(hazard, (seen.get(hazard) ?? 0) + 1);
      for (const { verdict } of writeLimitsRead(files)) answers.set(verdict, (answers.get(verdict) ?? 0) + 1);
    }
    expect(seen.size).toBe(57);
    expect(Math.min(...seen.values())).toBeGreaterThanOrEqual(10);
    expect(Object.fromEntries(answers)).toEqual({ "too short": expect.any(Number), enough: expect.any(Number), "not read": expect.any(Number) });
    for (const count of answers.values()) expect(count).toBeGreaterThan(1000);
  });
});
