import { describe, expect, it } from "vitest";
import { writeLimitsNotRead, writeLimitsRead } from "../testing/ended-sessions";
import { STORE_PATH, expected, generatedStore } from "./_write-limit-sources";

// What the wiring check reads of a store's two write limits, and what it says it
// could not read. Two rules: "too short" is said of what is written out, and no
// source the reader of v0.57.1 reported rightly goes unreported; "enough" is said
// only where nothing in the source leaves room for another answer. Everything
// else is "not read", never a guess.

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
    ["a number that starts with its point", "{ maxWait: .5, timeout: 15_000 }", "too short 0.5 / enough 15000"],
    ["keys that are numbers, the last character there is, and words that only stand before a key elsewhere", "{ maxWait: 10_000, timeout: 3000, 1: 2, get: 3, async: 4, set: 5, '\\u{10FFFF}': 6 }", "enough 10000 / too short 3000"],
    ["methods and shorthands named like those words", "{ maxWait: 10_000, timeout: 3000, get() {}, async() {}, set, async }", "enough 10000 / too short 3000"],
    ["a setter of the limit's name is no value, and one of another name is nothing", "{ set timeout(v) {}, set other(v) {}, maxWait: 10_000 }", "enough 10000 / not read"],
    ["a string that goes on, on the next line, and a letter that needs no escape", "{ 'max\\\nWait': 10_000, 't\\imeout': 3000 }", "enough 10000 / too short 3000"],
    ["type arguments with every mark that joins types, and a bracket after their comma", "{ maxWait: 10_000, timeout: 3000, a: f<A.B, (C)>(n), b: f<A | B, (C)>(n), c: f<A & B, (C)>(n), d: f<A extends B ? C : D, (E)>(n), e: f<() => A, (B)>(n), g: f<-1, (C)>(n) }", "enough 10000 / too short 3000"],
    ["type arguments before every mark that may follow them", "{ maxWait: 10_000, timeout: 3000, a: n as F<A, (B)>, b: (c): F<A, (B)> => c, d: F<A, (B)>.e, g: h ? i as F<A, (B)> : j, k: l as F<A, (B)> | null, m: n as F<A, (B)> & O, p: q as F<A, (B)> ? 1 : 2, r: s as F<A, (B)>[], t: class extends U implements F<A, (B)> {} }", "enough 10000 / too short 3000"],
    ["type arguments before every word that may follow them, and at the very end", "{ maxWait: 10_000, timeout: 3000, a: n as F<A, (B)> as G, b: n as F<A, (B)> satisfies G, c: class implements F<A, (B)> implements G {}, d: n as F<A, (B)> in o, e: n as F<A, (B)> instanceof O, g: n as F<A, (B)> }", "enough 10000 / too short 3000"],
    ["a > that closes nothing before type arguments", "{ maxWait: 10_000, timeout: 3000, a: b > c, d: f<X, (Y)>(n) }", "enough 10000 / too short 3000"],
    ["comparisons before every kind of value", "{ maxWait: 10_000, a: n < 9, timeout: 3000, b: m > 1, c: n < 9, d: m > \"s\", e: n < 9, g: m > /x/.source.length, h: n < 9, i: m > !o, j: n < 9, k: m > -1, l: n < 9, p: m > +o, q: n < 9, r: m > ~o }", "enough 10000 / too short 3000"],
    ["comparisons with what could be no type between them, whatever follows", "{ maxWait: 10_000, a: n < o + 1, timeout: 3000, b: m > (k) }", "enough 10000 / too short 3000"],
    [">= is no bracket", "{ maxWait: 10_000, a: n < 9, timeout: 3000, b: m >= (k) }", "enough 10000 / too short 3000"],
    ["<< is no bracket", "{ maxWait: 10_000, a: 1 << 2, timeout: 3000, b: c >> (d) }", "enough 10000 / too short 3000"],
    ["a type after the options with brackets, dots and what joins types", "{ maxWait: 10_000, timeout: 3000 } satisfies Prisma.Options<A> & (B | C)[] | { d: 1 }", "enough 10000 / too short 3000"],
    ["a division after ], ++ and --", "{ a: list[0] / 2, b: i++ / 2, maxWait: 10_000, timeout: 15_000, c: list[1] / 3, d: i-- / 3 }", "enough 10000 / enough 15000"],
    ["a division after an object's closing brace", "{ a: f({}) + {} / 2, maxWait: 10_000, timeout: 15_000, b: [{}][0] + {} / 3 }", "enough 10000 / enough 15000"],
    ["base eight as it used to be written, and a number that only looks like it", "{ maxWait: 05000, timeout: 09000 }", "too short 2560 / enough 9000"],
    ["underscores anywhere among the digits, as the reader of v0.57.1 took them", "{ maxWait: 1__0, timeout: 15_000_ }", "too short 10 / enough 15000"],
    ["a key written with an escape", "{ maxWait: 10_000, 'time\\u006fut': 15_000, 't\\x69meout': 3000, \"\\u{74}imeout\": 300 }", "enough 10000 / too short 300"],
    ["a getter and a method of other names", "{ get other() { return 1; }, async later() {}, static: 1, get: 2, maxWait: 10_000, timeout: 15_000 }", "enough 10000 / enough 15000"],
    ["type arguments in a value, whose comma is not the object's", "{ maxWait: 10_000, make: f<A, B>(x), timeout: 15_000 }", "enough 10000 / enough 15000"],
    ["two comparisons, whose comma is the object's", "{ few: n < 9, timeout: 3000, many: n > 99, maxWait: 10_000 }", "enough 10000 / too short 3000"],
    ["a comparison and a type's array", "{ few: n < 9, list: [] as Map<A, B>[], timeout: 3000, maxWait: 10_000 }", "enough 10000 / too short 3000"],
    ["|| and ?? after the options: an object always wins", "{ maxWait: 10_000, timeout: 3000 } || LATE", "enough 10000 / too short 3000"],
    ["a type of any shape after the options", "{ maxWait: 10_000, timeout: 3000 } satisfies { maxWait: number; timeout: number } & Parameters<typeof run>[1]", "enough 10000 / too short 3000"],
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
    ["a whole number of another kind, and one past what a number holds", "{ maxWait: 10_000n, timeout: 1e999 }", "not read / not read"],
    ["the same key twice, the later one not a number", "{ timeout: 15_000, maxWait: 10_000, timeout: LIMIT }", "enough 10000 / not read"],
    ["a key that is worked out: it may be either", "{ maxWait: 10_000, [KEY]: 15_000 }", "not read / not read"],
    ["a key in brackets that is a template string", "{ maxWait: 10_000, [`timeout`]: 15_000 }", "not read / not read"],
    ["a key that is worked out, and one limit written after it: the later key has the last word", "{ maxWait: 10_000, [KEY]: 1, timeout: 15_000 }", "not read / enough 15000"],
    ["a key whose escape is not a plain one", "{ maxWait: 10_000, 'time\\1out': 15_000 }", "not read / not read"],
    ["a spread before one limit and after the other", "{ maxWait: 10_000, ...LATE, timeout: 15_000 }", "not read / enough 15000"],
    ["a spread after both", "{ maxWait: 10_000, timeout: 15_000, ...LATE }", "not read / not read"],
    ["__proto__, which can give every name a value", "{ __proto__: base, timeout: 15_000 }", "not read / enough 15000"],
    ["a getter, a setter and methods with a word before them, of the limit's name", "{ get maxWait() { return 10_000; }, async timeout() {} }", "not read / not read"],
    ["a generator of the limit's name", "{ maxWait: 10_000, *timeout() {} }", "enough 10000 / not read"],
    ["type arguments and then something that is neither a type's end nor a value", "{ maxWait: 10_000, made: f<A, B>`x`, timeout: 15_000 }", "not read / not read"],
    ["&& after the options", "{ maxWait: 3000, timeout: 3000 } && LATE", "not read / not read"],
    ["one | or one ? after the options", "{ maxWait: 3000, timeout: 3000 } | LATE ? 1 : 2", "not read / not read"],
    ["a ? and then a | after the options", "{ maxWait: 3000, timeout: 3000 } ? LATE | 1 : 2", "not read / not read"],
    ["a word that names no type after the options", "{ maxWait: 3000, timeout: 3000 } instanceof Late", "not read / not read"],
    ["a type and then a sum after the options", "{ maxWait: 3000, timeout: 3000 } as Options + 1", "not read / not read"],
    ["options in square brackets, which are no object", "[1, 2]", "not read / not read"],
    ["a name that is nothing once its underscores are out", "{ maxWait: _, timeout: 15_000 }", "not read / enough 15000"],
    ["TypeScript's ! and then || or ?? after the options", "{ maxWait: 3000, timeout: 3000 }! || LATE", "not read / not read"],
    ["TypeScript's ! and then ?? after the options", "{ maxWait: 3000, timeout: 3000 }! ?? LATE", "not read / not read"],
    ["a ; between the braces", "{ maxWait: 10_000; timeout: 15_000 }", "not read / not read"],
    ["a key in brackets that is more than a string", "{ maxWait: 10_000, timeout: 15_000, ['time' + 'out']: 1 }", "not read / not read"],
    ["a key whose escape names no character", "{ maxWait: 10_000, timeout: 15_000, '\\u{110000}': 1 }", "not read / not read"],
    ["type arguments before a bracket that holds something", "{ maxWait: 10_000, timeout: 15_000, a: n as F<A, (B)>[0] }", "not read / not read"],
    ["a type and then && after the options", "{ maxWait: 3000, timeout: 3000 } as Options && LATE", "not read / not read"],
    ["a constant for the options", "LATE", "not read / not read"],
    ["a conditional for the options", "slow ? { maxWait: 10_000, timeout: 15_000 } : { maxWait: 1, timeout: 1 }", "not read / not read"],
    ["something after the options", "{ maxWait: 3000, timeout: 3000 }.late", "not read / not read"],
    ["a slash after a closing brace that reads as an object's first value and as a labelled block alike", "{ half: {} / 2, maxWait: 10_000, timeout: 15_000 }", "not read / not read"],
  ])("not read: %s", (_name, options, said) => {
    expect(read(store(options))).toBe(said);
  });

  it.each<[string, string, string]>([
    ["a spread for the arguments", `${TYPE}export const s: EndedSessionStore = { end: (...args) => prisma.$transaction(...args) };`, "not read / not read"],
    ["type arguments in the first argument", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(make<A, B>(rows), { maxWait: 10_000, timeout: 3000 }) };`, "enough 10000 / too short 3000"],
    ["two comparisons in the arguments, whose comma is the call's", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(a < b, { maxWait: 10_000, timeout: 3000 }, c > d) };`, "enough 10000 / too short 3000"],
    ["a spread after the options", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows, { maxWait: 10_000, timeout: 3000 }, ...more) };`, "enough 10000 / too short 3000"],
    ["a spread for the options", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows, ...more) };`, "not read / not read"],
    ["arguments whose commas can't be told apart", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(make<A, B>\`x\`, { maxWait: 1, timeout: 1 }) };`, "not read / not read"],
    ["type arguments on the call with a round bracket inside square ones", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction<[(a: A) => B]>(rows, { maxWait: 10_000, timeout: 3000 }) };`, "enough 10000 / too short 3000"],
    ["a < after the name, and a > further on inside round brackets", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction < (n > (rows, { maxWait: 1, timeout: 1 })) };`, "not read / not read"],
    ["a < after the name, a round bracket's end, and a > further on", `${TYPE}export const s: EndedSessionStore = { end: (rows) => (prisma.$transaction < n) || m > (rows, { maxWait: 1, timeout: 1 }) };`, "not read / not read"],
    ["a < after the name, a statement's end, and a > further on", `${TYPE}export const s: EndedSessionStore = { end: (rows) => { a = prisma.$transaction < n; b = m > (rows, { maxWait: 1, timeout: 1 }); } };`, "not read / not read"],
    ["a < after the name, a round bracket's end, and a round bracket", `${TYPE}export const s: EndedSessionStore = { end: (rows) => (prisma.$transaction < n)(rows, { maxWait: 1, timeout: 1 }) };`, "not read / not read"],
    ["a quoted name that ends square brackets it did not open", `${TYPE}export const s: EndedSessionStore = { end: (rows) => [prisma, "$transaction"](rows, { maxWait: 1, timeout: 1 }) };`, "not read / not read"],
    ["type arguments on the call, one inside another", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction<Map<K, V>, Row>(rows, { maxWait: 10_000, timeout: 3000 }) };`, "enough 10000 / too short 3000"],
    ["a label at the very start of the file, which reads like an object's first key", `b: {} / 2 / 1;\n${store("{ maxWait: 10_000, timeout: 15_000 }")}`, "not read / not read"],
    ["a < after the name at the very end of the file", `${TYPE}export const s: EndedSessionStore = {};\nconst less = prisma.$transaction < n`, "not read / not read"],
    ["a pattern at the very start of the file, and one that names the type", `/[)}]/.test(x);\nexport const s = { kind: /EndedSessionStore/, end: (rows) => prisma.$transaction(rows, { maxWait: 10_000, timeout: 3000 }) };`, "enough 10000 / too short 3000"],
    ["a block at the very start of the file, and a pattern after it", `{ a(); }\n/[)}]/.test(x);\n${store("{ maxWait: 10_000, timeout: 3000 }")}`, "enough 10000 / too short 3000"],
    ["the type named at the very end of a template string", "export const s = { kind: `an EndedSessionStore`, end: (rows) => prisma.$transaction(rows, { maxWait: 10_000, timeout: 3000 }) };", "enough 10000 / too short 3000"],
    ["a closing brace too many at the end of the file", `${store("{ maxWait: 10_000, timeout: 15_000 }")}\n}`, "not read / not read"],
    ["a closing bracket too many at the end of the file", `${store("{ maxWait: 10_000, timeout: 15_000 }")}\n)`, "not read / not read"],
    ["a string that never ends, at the end of the file", `${store("{ maxWait: 10_000, timeout: 15_000 }")}\nconst broken = 'x`, "not read / not read"],
    ["type arguments on the call, of any shape", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction<{ a: string; b: Map<K, V> }[], Row>(rows, { maxWait: 10_000, timeout: 3000 }) };`, "enough 10000 / too short 3000"],
    ["a < after the name that opens no type arguments", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction < (rows, { maxWait: 1, timeout: 1 }) };`, "not read / not read"],
    ["a call by a quoted name", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma["$transaction"](rows, { maxWait: 10_000, timeout: 3000 }) };`, "enough 10000 / too short 3000"],
    ["a call that may not be one", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction?.(rows, { maxWait: 1, timeout: 1 }) };`, "not read / not read"],
    ["a call by another name", `${TYPE}const run = prisma.$transaction.bind(prisma);\nexport const s: EndedSessionStore = { end: (rows) => run(rows, { maxWait: 1, timeout: 1 }) };`, "not read / not read"],
    ["a call inside a template string", `${TYPE}export const s: EndedSessionStore = { end: async (rows) => void \`\${await prisma.$transaction(rows, { maxWait: 1, timeout: 1 })}\` };`, "too short 1 / too short 1"],
    ["a call inside a template string, beside one that is long", `${TYPE}const note = \`\${await prisma.$transaction([], { maxWait: 1, timeout: 15_000 })}\`;\nexport const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows, { maxWait: 10_000, timeout: 15_000 }) };`, "not read / enough 15000"],
    ["a call named in the text of a template string, beside a real one", `${TYPE}log(\`$transaction(\${n}, { timeout: 1 })\`);\nexport const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows, { maxWait: 10_000, timeout: 15_000 }) };`, "enough 10000 / enough 15000"],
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
    ["assigned, not given as a key", [{ path: "lib/x.ts", source: "client.transactionOptions = { maxWait: 1000, timeout: 1000 };" }], "not read / not read"],
    ["a key that is worked out from a name", [client("[transactionOptions]: { maxWait: 1000, timeout: 1000 }")], "not read / not read"],
    ["in a .tsx file, as text between tags", [{ path: "app/tip.tsx", source: "export const tip = <b>new PrismaClient({ transactionOptions: { maxWait: 10_000, timeout: 15_000 } })</b>;" }], "not read / not read"],
    ["in a .ts file that has a closing tag in a string", [client("transactionOptions: { maxWait: 10_000, timeout: 15_000 }"), { path: "lib/tag.ts", source: 'export const tag = "</p>", other = "transactionOptions";' }], "not read / not read"],
    ["in a .ts file that has a closing tag in a pattern", [{ path: "lib/db.ts", source: "const tag = /<\\/p>|<br\\/>/;\nnew PrismaClient({ transactionOptions: { maxWait: 10_000, timeout: 15_000 } });" }], "enough 10000 / enough 15000"],
    ["beside a second store's file that can't be read and names no client", [{ path: "lib/auth/other-store.ts", source: `${TYPE}export const other: EndedSessionStore = { end: () => 1 }; /*` }], "too short Prisma's own 2000 / too short Prisma's own 5000 / not read / not read"],
    ["named in a string that is no key", [{ path: "lib/x.ts", source: 'const name = "transactionOptions";' }], "not read / not read"],
    ["a longer name, and the name inside a longer string", [{ path: "lib/x.ts", source: 'const _transactionOptions_ = { timeout: 15_000 }; const note = "no transactionOptions here";' }], "too short Prisma's own 2000 / too short Prisma's own 5000"],
    ["a conditional", [client("transactionOptions: slow ? { maxWait: 10_000, timeout: 15_000 } : OPTIONS")], "not read / not read"],
    ["something after the object", [client("transactionOptions: { maxWait: 10_000, timeout: 15_000 } ?? OPTIONS")], "not read / not read"],
    ["not a key: one side of a conditional", [{ path: "lib/x.ts", source: "const o = slow ? c.transactionOptions : { maxWait: 10_000, timeout: 15_000 };" }], "not read / not read"],
    ["set in a .tsx file with a tag in it, where text between tags is not code", [{ path: "app/db.tsx", source: "new PrismaClient({ transactionOptions: { maxWait: 10_000, timeout: 15_000 } });\nexport const Page = () => <p>it's</p>;" }], "not read / not read"],
    ["set in a .tsx file with no tag in it", [{ path: "app/db.tsx", source: "new PrismaClient({ transactionOptions: { maxWait: 10_000, timeout: 15_000 } });" }], "enough 10000 / enough 15000"],
    ["set inside a template string", [{ path: "lib/x.ts", source: "const made = `${new PrismaClient({ transactionOptions: { maxWait: 10_000, timeout: 15_000 } })}`;" }], "enough 10000 / enough 15000"],
    ["a type with required keys, read as a type", [{ path: "lib/x.ts", source: "type O = { transactionOptions: { nested: { a: 1 }; maxWait: 10000; timeout: 15000 } };" }], "too short Prisma's own 2000 / too short Prisma's own 5000"],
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
    // The type's name in a comment does not make a file a store's. In a string it does, as it did for the reader of v0.57.1.
    expect(writeLimitsRead([{ path: "lib/x.ts", source: "// EndedSessionStore\nprisma.$transaction([])" }])).toEqual([]);
    expect(writeLimitsRead([{ path: "lib/x.ts", source: 'const n = "an EndedSessionStore"; prisma.$transaction([])' }]).map(({ verdict }) => verdict)).toEqual(["too short", "too short"]);
  });
});

describe("what the reader of v0.57.1 reported is still reported", () => {
  const callback = (options: string) => `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(async (tx): Promise<void> => { await tx.a(rows, 2); }${options}) };`;
  const short = "{ maxWait: 1000, timeout: 1000 }";
  const direct = `export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows, ${short}) };`;
  it.each<[string, string, string]>([
    ["a typed return on the callback, with short limits", callback(`, ${short}`), "too short 1000 / too short 1000"],
    ["a typed return on the callback, with none", callback(""), "too short Prisma's own 2000 / too short Prisma's own 5000"],
    ["a typed return with a comma in it", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(async (tx): Promise<Map<A, B>> => tx.a(rows), ${short}) };`, "too short 1000 / too short 1000"],
    ["a comparison in the first argument", `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows.length > 0 ? rows : [], ${short}) };`, "too short 1000 / too short 1000"],
    ["a type that names $transaction between angle brackets", `${TYPE}type Tx = Pick<PrismaClient, "$transaction">;\n${direct}`, "too short 1000 / too short 1000"],
    ["a type that looks $transaction up by its name", `${TYPE}type Run = PrismaClient["$transaction"];\n${direct}`, "too short 1000 / too short 1000"],
    ["a $transaction that is named and not called, beside the call", `${TYPE}const run = prisma.$transaction.bind(prisma);\n${direct}`, "too short 1000 / too short 1000"],
    ["a pattern on the line after a block's closing brace", `${TYPE}function plain(key: string) {\n  if (!key) {\n    return false;\n  }\n  /^[a-z})]+$/.test(key) || fail(key);\n  return true;\n}\n${direct}`, "too short 1000 / too short 1000"],
    ["a pattern after the block of a case", `${TYPE}function f(n: number) { switch (n) { case 1: { n++; }\n /x[})]/.test(String(n)); break; default: { n--; }\n /y[})]/.test(String(n)); } }\n${direct}`, "too short 1000 / too short 1000"],
    ["a pattern after the body of a class, a function and an arrow", `${TYPE}class A { n = 1 }\n/a[})]/.test(x);\nfunction b() {}\n/b[})]/.test(x);\nconst c = () => { d(); }\n/c[})]/.test(x);\n${direct}`, "too short 1000 / too short 1000"],
    ["a pattern after else, try and do", `${TYPE}function f() { if (a) { b(); } else { c(); }\n /a[})]/.test(x); try { d(); } finally { e(); }\n /b[})]/.test(x); do { g(); } while (h); }\n${direct}`, "too short 1000 / too short 1000"],
    ["a pattern after await, yield and the of of a loop", `${TYPE}async function* f(keys: string[]) { for (const key of /a[})]/.exec(x) ?? keys) yield /b[})]/.test(key); return await /c[})]/.exec(x); }\n${direct}`, "too short 1000 / too short 1000"],
    ["a division after a name that is spelled of", `${TYPE}const half = of / 2, third = Array.of / 3;\n${direct}`, "too short 1000 / too short 1000"],
    ["a short call by a quoted name beside it", `${TYPE}prisma["$transaction"]([], { maxWait: 1, timeout: 1 });\n${direct}`, "too short 1 / too short 1"],
    ["a long call by a quoted name beside it, which the reader of v0.57.1 did not see", `${TYPE}prisma["$transaction"]([], { maxWait: 10_000, timeout: LATE });\n${direct}`, "too short 1000 / too short 1000"],
  ])("%s", (_name, source, said) => {
    expect(read(source)).toBe(said);
  });
  it("a store in a .tsx file, where there is no tag in it", () => {
    const verdicts = (source: string) => writeLimitsRead([{ path: "lib/auth/store.tsx", source }]).map(({ verdict }) => verdict);
    expect(verdicts(`${TYPE}${direct}`)).toEqual(["too short", "too short"]);
    expect(verdicts(`${TYPE}${direct}\nexport const Tip = () => <b>prisma.$transaction(rows)</b>;`)).toEqual(["not read", "not read"]);
    expect(verdicts(`${TYPE}${direct}\nexport const Rule = () => <hr />;`)).toEqual(["not read", "not read"]);
  });
  it("a client's short limits are reported wherever they are written; its long ones count only where a client certainly gets them", () => {
    const short = "{ maxWait: 1000, timeout: 3000 }";
    const long = "{ maxWait: 10_000, timeout: 15_000 }";
    const where = (options: string) => [
      `new PrismaClient({ ...(slow ? { transactionOptions: ${options} } : {}) });`,
      `new PrismaClient({ transactionOptions: ${options}, ...overrides });`,
      `new PrismaClient({ transactionOptions: ${options}, [key]: other });`,
      `new PrismaClient({ transactionOptions: ${options}, __proto__: base });`,
      `export const options = { transactionOptions: ${options} };`,
      `makeClient({ transactionOptions: ${options} });`,
      `new PrismaClient(merge({ transactionOptions: ${options} }));`,
      `new PrismaClient(defaults, { transactionOptions: ${options} }.late);`,
      `new PrismaClient({ transactionOptions: ${options} && other });`,
      `new PrismaClient({ transactionOptions: ${options} }.late);`,
      `new PrismaClient({ transactionOptions: ${options} } && other);`,
      `export const pair = [new Thing, { transactionOptions: ${options} }, 1];`,
      `new Thing<{ transactionOptions: ${options} }>();`,
      `PrismaClient({ transactionOptions: ${options} });`,
      `new (PrismaClient)({ transactionOptions: ${options} });`,
      `use({ a: [{ transactionOptions: ${options} }] });`,
    ];
    for (const source of where(short)) expect(read(store("{}"), { path: "lib/db.ts", source }), source).toBe("too short 1000 / too short 3000");
    for (const source of where(long)) {
      expect(read(store("{}"), { path: "lib/db.ts", source }), source).toBe("not read / not read");
      expect(writeLimitsNotRead([{ path: STORE_PATH, source: store("{}") }, { path: "lib/db.ts", source }])[0], source).toContain("a client's transactionOptions are written where a client may not get them as they stand");
    }
    // …and where one certainly does.
    for (const source of [
      `new PrismaClient({ adapter, transactionOptions: ${long} });`,
      `new PrismaClient({ ...defaults, [key]: other, transactionOptions: ${long}, log: ["error"], });`,
      `export const prisma = new Prisma.Client.PrismaClient({ transactionOptions: ${long} }, more).$extends(x);`,
      `new PrismaClient({ "transactionOptions": ${long} });`,
      `new PrismaClient({ ["transactionOptions"]: ${long}, adapter });`,
    ]) {
      expect(read(store("{}"), { path: "lib/db.ts", source }), source).toBe("enough 10000 / enough 15000");
    }
    // The call's own long limits need no client, so a doubtful one takes nothing from them.
    expect(read(store(long), { path: "lib/db.ts", source: where(long)[0] })).toBe("enough 10000 / enough 15000");
  });
  it("a mention that may be a call takes away \"enough\" and nothing else", () => {
    const long = `export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows, { maxWait: 10_000, timeout: 15_000 }) };`;
    for (const [mention, why] of [
      ["const run = prisma.$transaction.bind(prisma);", "a $transaction is named and not called there, so it may be called another way"],
      ["prisma.$transaction?.([], { timeout: 1 });", "a $transaction is named and not called there, so it may be called another way"],
      ["const { $transaction } = prisma;", "a $transaction is named and not called there, so it may be called another way"],
      ['const name = "$transaction";', "a $transaction is named in a string, where it may be called by that name"],
      ['type Run = PrismaClient["$transaction"];', "a $transaction is named and not called there, so it may be called another way"],
      ['prisma["$transaction"]([], LATE);', "a $transaction called by a quoted name is given another limit, or one that was not read"],
      ['prisma["$transaction" + s]([], { timeout: 1 });', "a $transaction is named in a string, where it may be called by that name"],
    ]) {
      const files = [{ path: STORE_PATH, source: `${TYPE}${mention}\n${long}` }];
      expect(read(files[0].source), mention).toBe("not read / not read");
      expect(writeLimitsNotRead(files)[0], mention).toBe(`${STORE_PATH}: maxWait was not read (${why}), so it was not checked. It must be more than 5000 ms.`);
    }
    // Not a call, with certainty: a type's argument, text in a longer string, a comment.
    for (const mention of ['type Tx = Pick<PrismaClient, "$transaction">;', "type Run = Wrap<typeof prisma.$transaction>;", 'const failed = "the $transaction(rows) failed";', "// prisma.$transaction.bind(prisma)", "const _$transaction_ = 1;"]) {
      expect(read(`${TYPE}${mention}\n${long}`), mention).toBe("enough 10000 / enough 15000");
    }
    // A mention alone is no call to read.
    expect(writeLimitsNotRead([{ path: STORE_PATH, source: `${TYPE}const run = prisma.$transaction.bind(prisma);` }])[0]).toContain("a $transaction is named and not called there");
  });
});

describe("where a slash divides, and where it starts a pattern", () => {
  // A slash wrongly taken for a pattern's start runs on to the next one and takes `timeout` with it.
  // A pattern wrongly taken for a division leaves its quote and brackets to be read as code.
  const framed = (value: string) => read(store(`{ maxWait: 10_000, a: ${value}, timeout: 3000, z: 1 / 1 }`));
  const P = "/[,'\"})]/";
  const propertiesNamedLikeKeywords = ["return", "typeof", "case", "in", "instanceof", "void", "delete", "throw", "else", "do", "await", "yield", "of"].map((name) => `x.${name} / 2`);
  it.each([
    "x / 2", "x /(2)", "/x/ / 2", "n*2 / 2", "x[0] / 2", "i++ / 2", "i-- / 2", "(x) / 2", "x! / 2", "x[0]! / 2", "f()! / 2", '"s" / 2', "`t` / 2", "2 / 2", "this / 2", "of / 2", "(of) / 2 + of / 2",
    ...propertiesNamedLikeKeywords,
    "x.if(1) / 2", "x.while(1) / 2", "x.for(1) / 2", "x.with(1) / 2",
    // The closing brace of an object: after an operator, a bracket, a comma, or a word an expression follows.
    "1 + {} / 2", "[{} / 2]", "f({} / 2)", "f(1, {} / 2)", "b ? {} / 2 : 0", "b ? 0 : {} / 2", "!{} / 2", "(b = {} / 2)", "{} / 2", "b < {} / 2", "b > {} / 2",
    "() => { return {} / 2; }", "typeof {} / 2", "void {} / 2", "delete {} / 2", "b in {} / 2", "b instanceof {} / 2", "() => { throw {} / 2; }", "async () => { await {} / 2; }", "function* () { yield {} / 2; }",
    "() => { for (const k of {} / 2) k; }", "() => { switch (b) { case {} / 2: } }", "{ b: 1, c: {} / 2 }", "(b: { c: 1 } = {} / 2) => b", "{ b: f(1), c: [2], d: {} / 2 }", '{ "b": {} / 2 }', "{ 1: {} / 2 }", "f(b ? c : {} / 2)", "[b ? c : {} / 2]",
    "() => { switch (b) { case f(c ? d : {} / 2): } }", "() => { switch (b) { case [c ? d : {} / 2][0]: } }",
    "() => { switch (b) { case 1: return 1 + {} / 2; } }",
  ])("divides: %s", (value) => {
    expect(framed(value)).toBe("enough 10000 / too short 3000");
  });
  it.each([
    `(${P})`, `[${P}]`, `b = ${P}`, `b ? ${P} : 0`, `b ? 0 : ${P}`, `!${P}.test(c)`, `b && ${P}`, `b || ${P}`, `1 + ${P}.source.length`, `1 - ${P}.source.length`, `b < ${P}.source.length`, `b > ${P}.source.length`, `b <= ${P}.source.length`, `b >= ${P}.source.length`, `b << ${P}.source.length`, `() => ${P}`, `{ b: ${P} }`,
    `typeof ${P}`, `void ${P}`, `delete ${P}`, `"s" in ${P}`, `b instanceof ${P}`,
    `() => { switch (b) { case ${P}: } }`, `() => { throw ${P}; }`, `() => { return ${P}; }`, `() => { if (b) c(); else ${P}.test(d); }`, `() => { do ${P}.test(d); while (b); }`, `async () => { await ${P}.exec(d); }`, `function* () { yield ${P}; }`,
    `() => { for (const k of ${P}.exec(d)) k; }`, `() => { for (const [k] of ${P}.exec(d)) k; }`, `() => { for (const { k } of ${P}.exec(d)) k; }`,
    // After the bracket of if, while, for and with a statement starts.
    `() => { if (b) ${P}.test(d); }`, `() => { while (b) ${P}.test(d); }`, `() => { for (;;) ${P}.test(d); }`, `() => { with (b) ${P}.test(d); }`,
    // The closing brace of a block: after `)`, `=>`, `;`, `{`, `}`, a word that is no operator, or the `:` of a case.
    `() => { if (b) { c(); } ${P}.test(d); }`, `() => { const f = () => { c(); }\n ${P}.test(d); }`, `() => { c(); { e(); } ${P}.test(d); }`, `() => { { e(); } ${P}.test(d); }`, `() => { { e(); } { g(); } ${P}.test(d); }`,
    `() => { if (b) { c(); } else { e(); } ${P}.test(d); }`, `() => { try { c(); } finally { e(); } ${P}.test(d); }`, `() => { do { c(); } while (b); ${P}.test(d); }`, `() => { class A { n = 1 } ${P}.test(d); }`,
    `() => { switch (b) { case 1: { c(); } ${P}.test(d); } }`, `() => { switch (b) { case f(1) + [2][0]: { c(); } ${P}.test(d); } }`, `() => { switch (b) { default: { c(); } ${P}.test(d); } }`,
  ])("starts a pattern: %s", (value) => {
    expect(framed(value)).toBe("enough 10000 / too short 3000");
  });
  it.each([
    // Each with a second slash, so that it reads whole both as a division and as a pattern.
    ["an object's first value, or a labelled block", "{ b: {} / 2 / 1 }"],
    ["the same after a statement's end", "() => { c(); b: {} / 2 / 1; }"],
    ["the same after a block", "() => { { c(); } b: {} / 2 / 1; }"],
    ["a template string whose code holds a bracket closed by another kind", "`${(b]}`"],
    ["a pattern that does not end on its line", "b = /[,\n]/"],
    ["a string that does not end on its line", "'b\n'"],
    ["a template string that does not end", "`b"],
    ["a template string whose code does not end", "`${b"],
    ["a bracket closed by another kind", "(b]"],
    ["a bracket closed and never opened", "b)"],
  ])("not read: %s", (_name, value) => {
    expect(framed(value)).toBe("not read / not read");
  });
  it("a bracket never closed, and a pattern or a string with every kind of escape in it", () => {
    expect(read(`${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows, { maxWait: 1, timeout: 1 }) ;`)).toBe("not read / not read");
    expect(framed("/\\/[/\\]'\"})]\\//u")).toBe("enough 10000 / too short 3000");
    expect(framed("'\\'' + \"\\\"\" + 'it\\\n continues' + `\\`${`\\${`}` + /`/.source")).toBe("enough 10000 / too short 3000");
  });
});

describe("comments", () => {
  const long = "prisma.$transaction(rows, { maxWait: 10_000, timeout: 15_000 })";
  it.each<[string, string, string]>([
    ["an empty one before the call, and another after it", `${TYPE}/**/ export const s: EndedSessionStore = { end: (rows) => ${long} }; /* the end */`, "enough 10000 / enough 15000"],
    ["one that opens with /*/, which does not close it", `${TYPE}/*/ prisma.$transaction(rows, { timeout: 1 }) */ export const s: EndedSessionStore = { end: (rows) => ${long} };`, "enough 10000 / enough 15000"],
    ["a line comment at the end of the file", `${TYPE}export const s: EndedSessionStore = { end: (rows) => ${long} }; // prisma.$transaction(rows)`, "enough 10000 / enough 15000"],
    ["one that never ends", `${TYPE}export const s: EndedSessionStore = { end: (rows) => ${long} }; /* prisma.$transaction(rows)`, "not read / not read"],
  ])("%s", (_name, source, said) => {
    expect(read(source)).toBe(said);
  });
});

describe("why a limit was not read", () => {
  const why = (source: string, ...more: { path: string; source: string }[]) => writeLimitsRead([{ path: STORE_PATH, source }, ...more]).map((limit) => limit.why);
  it.each<[string, string[]]>([
    ["{ maxWait, timeout() {} }", ["it is a shorthand, a method or a getter", "it is a shorthand, a method or a getter"]],
    ["{ maxWait: 10 * 1000, timeout: 15_000 }", ["it is not written as one plain number", ""]],
    ["{ maxWait: 10_000, ...LATE }", ["the options hold a spread or a key that is not written out plainly", "the options hold a spread or a key that is not written out plainly"]],
    ["{ maxWait: 10_000; timeout: 15_000 }", ["the options are not a plain list of keys and values", "the options are not a plain list of keys and values"]],
    ["LATE", ["the options are not written out in the call", "the options are not written out in the call"]],
    ["...LATE", ["the options are not written out in the call", "the options are not written out in the call"]],
  ])("%s", (options, said) => {
    expect(why(store(options))).toEqual(said);
  });
  it("of the call, the file and the clients", () => {
    const one = (said: string) => [said, said];
    expect(why(`${TYPE}export const s: EndedSessionStore = { end: (...args) => prisma.$transaction(...args) };`)).toEqual(one("the call's arguments are not written out one by one"));
    expect(why(`${TYPE}export const s: EndedSessionStore = { end: (rows) => pool.query(sql) };`)).toEqual(one("no $transaction is written in this file"));
    expect(why(`${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows) }; /*`)).toEqual(one("the file could not be read with certainty"));
    expect(why(`${store("{ maxWait: 10_000, timeout: 15_000 }")}\nprisma.$transaction([], { maxWait: 10_000, timeout: 300 });`)).toEqual(["", "one $transaction in the file is given enough and another is not"]);
    expect(why(store("{}"), client("transactionOptions"))).toEqual(one("a client's transactionOptions are not written out where they are named"));
    expect(why(store("{}"), { path: "lib/db.ts", source: "new PrismaClient({ transactionOptions: { timeout: 15_000 } }); /*" })).toEqual(one("a file that names transactionOptions could not be read with certainty"));
    expect(why(store("{}"), client("transactionOptions: { maxWait: 10_000, timeout: 15_000 }"), client("transactionOptions: { timeout: 1000 }"))).toEqual(["one client sets it and another leaves it out", "one client gives it enough and another does not"]);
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
        // Null: only "not read" will do. Else the verdict and the number, and never "not read": what can be known is read.
        expect(verdict === "not read" ? null : { verdict, said }, shown).toEqual(want);
        expect(why === "", shown).toBe(verdict !== "not read");
      }
    }
  });

  it.each(Array.from({ length: 4 }, (_, chunk) => chunk * CHUNK + 1))("seeds %i and the 999 after, any number of hazards in one source: the same", (from) => {
    for (let seed = from; seed < from + CHUNK; seed++) {
      const { hazard, files, truth } = generatedStore(seed, true);
      for (const { limit, verdict, said } of writeLimitsRead(files)) {
        expect(verdict === "not read" ? null : { verdict, said }, `seed ${seed} (${hazard}) ${limit}\n${files.map((file) => file.source).join("\n")}`).toEqual(expected(limit, truth[limit]));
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
    expect(seen.size).toBe(86);
    expect(Math.min(...seen.values())).toBeGreaterThanOrEqual(2);
    expect(Object.fromEntries(answers)).toEqual({ "too short": expect.any(Number), enough: expect.any(Number), "not read": expect.any(Number) });
    for (const count of answers.values()) expect(count).toBeGreaterThan(1000);
  });
});
