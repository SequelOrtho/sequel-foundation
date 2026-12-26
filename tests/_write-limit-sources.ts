// Generated store sources for the check of a write's limits
// (testing/ended-sessions.ts, `writeLimitsRead`), each with what a reader of
// JavaScript would say of it. One hazard a source, so a wrong answer has a name.

/** What a limit comes to: milliseconds (`own`: Prisma's default, nothing written), or "unknown" where only running the code would say. */
export type Truth = { ms: number; own: boolean } | "unknown";
export type GeneratedStore = {
  /** The one shape in this source that a reader of text can get wrong. */
  hazard: string;
  files: { path: string; source: string }[];
  truth: { maxWait: Truth; timeout: Truth };
};

export const STORE_PATH = "lib/auth/ended-session-store.ts";
const OWN = { maxWait: 2000, timeout: 5000 } as const;
const LIMITS = ["maxWait", "timeout"] as const;
type Limit = (typeof LIMITS)[number];

function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Numbers on both sides of the foundation's five seconds, the edge included. */
const NUMBERS = [0, 1, 300, 2000, 3000, 4999, 5000, 5001, 6000, 9000, 10000, 15000, 20000, 60000];

/** A first argument that says nothing of the limits, and tries the reader's sense of where code ends. */
const FIRST_ARGUMENTS: [string, string][] = [
  ["plain", "rows.map((row) => a(row))"],
  ["plain", "async (tx) => { await tx.a(1, 2); }"],
  ["a division", "rows.slice(0, rows.length / 2)"],
  ["two divisions", "rows.filter((r) => r.a / 2 > r.b / 3)"],
  ["a division after a bracket", "rows.filter((r) => (r.n) / 2 > (r.m) / 3)"],
  ["a division after a name that is also a keyword", "f(r.in / 2, { timeout: 1, maxWait: 1 }, r.of / 3)"],
  ["a division after TypeScript's !", "f(rows.length! / 2, { timeout: 1, maxWait: 1 }, rows.length! / 3)"],
  ["a pattern with a bracket", "rows.filter((r) => /\\)$/.test(r.key))"],
  ["a pattern with a bracket", "rows.map((r) => { return /\\}/.test(r.key) ? a(r) : b(r); })"],
  ["a pattern with a comma and a quote", "rows.filter((r) => /[,'\"{]/.test(r.key))"],
  ["a pattern after if (…)", "rows.filter((r) => { if (r.key) /[)}]/.test(r.key); return true; })"],
  ["a string with a comment opener", 'rows.map((r) => q("http://x/", r))'],
  ["a template string with a comment opener", "rows.map((r) => q(`http://x/${r.key}`))"],
  ["a template string with brackets", "rows.map((r) => q(`a,${r.key}),{`))"],
  ["a template string inside a template string", "rows.map((r) => q(`${r.ok ? `)` : `,{`}`))"],
  ["a comment with brackets", "rows.map((r) => a(r)) /* ), { timeout: 1 } */"],
  ["type arguments with a comma", "make<A, B>(rows)"],
  ["a spread for the arguments", "...args"],
];

type Entry = { text: string; sets?: Limit; value?: Truth; all?: true };
const known = (ms: number): Truth => ({ ms, own: false });

/** One limit, written one way: [hazard, text, what it comes to]. */
function entryFor(limit: Limit, pick: () => number, n: number): [string, Entry][] {
  const under = n >= 1000 ? `${Math.floor(n / 1000)}_${String(n % 1000).padStart(3, "0")}` : String(n);
  const other = NUMBERS[Math.floor(pick() * NUMBERS.length)];
  const says = (text: string, value: Truth): Entry => ({ text, sets: limit, value });
  return [
    ["plain", says(`${limit}: ${n}`, known(n))],
    ["plain", says(`${limit}: ${under}`, known(n))],
    ["a quoted key", says(`'${limit}': ${n}`, known(n))],
    ["a quoted key", says(`"${limit}": ${under}`, known(n))],
    ["a key in brackets, quoted", says(`['${limit}']: ${n}`, known(n))],
    ["a key in brackets, quoted", says(`["${limit}"]: ${under}`, known(n))],
    ["a key that is worked out", { text: `[KEY]: ${n}`, all: true }],
    ["a key that is worked out", { text: `[\`${limit}\`]: ${n}`, all: true }],
    ["a key written with an escape", says(`'${limit.replace("t", "\\u0074")}': ${n}`, known(n))],
    ["a conditional", says(`${limit}: slow ? ${n} : ${other}`, "unknown")],
    ["a conditional", says(`${limit}: given ?? ${n}`, "unknown")],
    ["a conditional", says(`${limit}: given || ${n}`, "unknown")],
    ["a conditional", says(`${limit}: ${other} && ${n}`, "unknown")],
    ["a sum", says(`${limit}: ${n} * 1`, "unknown")],
    ["a sum", says(`${limit}: 1000 + ${n}`, "unknown")],
    ["a sum", says(`${limit}: ${n} / 1`, "unknown")],
    ["a sign or brackets", says(`${limit}: -${n}`, "unknown")],
    ["a sign or brackets", says(`${limit}: (${n})`, "unknown")],
    ["a sign or brackets", says(`${limit}: ${n} as number`, "unknown")],
    ["a call", says(`${limit}: Number("${n}")`, "unknown")],
    ["a string or a template for the number", says(`${limit}: "${n}"`, "unknown")],
    ["a string or a template for the number", says(`${limit}: \`${n}\``, "unknown")],
    ["an exponent", says(`${limit}: ${n / 1000}e3`, known(n))],
    ["hex", says(`${limit}: 0x${n.toString(16)}`, known(n))],
    ["a decimal point", says(`${limit}: ${n}.0`, known(n))],
    ["a number JavaScript reads another way", says(`${limit}: 0${n}`, "unknown")],
    ["a number JavaScript reads another way", says(`${limit}: ${n}n`, "unknown")],
    ["a name", says(`${limit}: LIMIT`, "unknown")],
    ["a name", says(`${limit}: LIMITS.${limit}`, "unknown")],
    ["a shorthand", says(limit, "unknown")],
    ["a method or a getter", says(`${limit}() { return ${n}; }`, "unknown")],
    ["a method or a getter", says(`get ${limit}() { return ${n}; }`, "unknown")],
    ["a spread", { text: "...LATE", all: true }],
    ["the same key twice", says(`${limit}: ${other}, ${limit}: ${n}`, known(n))],
    ["the same key twice", says(`${limit}: ${n}, ['${limit}']: ${other}`, known(other))],
    ["the same key twice", says(`${limit}: ${n}, ${limit}: slow ? 1 : 2`, "unknown")],
  ];
}

/** Entries beside the limits that set neither, and try where a value ends. */
const BESIDE: [string, string][] = [
  ["plain", 'isolationLevel: "Serializable"'],
  ["a string with brackets beside it", 'label: "a, timeout: 1 }"'],
  ["a pattern beside it", "skip: /[,}]/"],
  ["an object with the same keys inside", "inner: { timeout: 1, maxWait: 1 }"],
  ["a function with the same keys inside", "onDone: () => ({ timeout: 1, maxWait: 1 })"],
  ["a longer name beside it", "timeoutMs: 1, maxWaitMs: 1"],
];
/** Pairs that stand either side of the limits: a reader that takes the first slash for a pattern's start swallows what is between. */
const AROUND: [string, string, string][] = [
  ["a division either side", "half: total / 2", "third: total / 3"],
  ["a division after a bracket, either side", "half: (total) / 2", "third: (total) / 3"],
  ["a division after a name that is also a keyword, either side", "half: r.in / 2", "third: r.of / 3"],
  ["a division after TypeScript's !, either side", "half: total! / 2", "third: total! / 3"],
];

const TYPE = 'import type { EndedSessionStore } from "@sequel/foundation/session/policy";\n';

/** One generated store, from its seed. */
export function generatedStore(seed: number): GeneratedStore {
  const pick = random(seed);
  const of = <T>(list: readonly T[]) => list[Math.floor(pick() * list.length)];
  const number = () => of(NUMBERS);
  const plain = <T extends [string, ...unknown[]]>(list: readonly T[]) => of(list.filter(([hazard]) => hazard === "plain"));
  let hazard = "plain";
  /** Takes the hazard for this source if none is taken yet; else gives a plain one. */
  const maybe = <T extends [string, ...unknown[]]>(list: readonly T[]): T => {
    if (hazard !== "plain" || pick() < 0.5) return plain(list);
    const chosen = of(list);
    hazard = chosen[0];
    return chosen;
  };
  const truth: { maxWait: Truth; timeout: Truth } = { maxWait: { ms: OWN.maxWait, own: true }, timeout: { ms: OWN.timeout, own: true } };
  let more = "";
  const others: { path: string; source: string }[] = [];

  /** An options object, and what it sets; a limit it leaves out is not in the answer. */
  const object = (): { text: string; sets: Partial<Record<Limit, Truth>> } => {
    const sets: Partial<Record<Limit, Truth>> = {};
    const texts: string[] = [];
    const add = ({ text, sets: limit, value, all }: Entry) => {
      texts.push(text);
      if (all) for (const each of LIMITS) sets[each] = "unknown";
      else sets[limit!] = value!;
    };
    const around = pick() < 0.15 ? maybe(AROUND.map(([name, before, after]) => [name, before, after] as [string, string, string]).concat([["plain", "", ""]])) : null;
    if (around?.[1]) texts.push(around[1]);
    for (const limit of pick() < 0.5 ? LIMITS : [...LIMITS].reverse()) {
      if (pick() < 0.2) continue; // left out
      add(maybe(entryFor(limit, pick, number()))[1]);
      if (pick() < 0.2) texts.push(maybe(BESIDE)[1]);
    }
    if (around?.[2]) texts.push(around[2]);
    const comma = pick() < 0.2 && texts.length ? "," : "";
    return { text: `{ ${texts.join(", ")}${comma} }`, sets };
  };

  // The call's own options.
  const [firstHazard, first] = maybe(FIRST_ARGUMENTS);
  let call = "prisma.$transaction(";
  let options = "";
  let callUnknown = firstHazard === "a spread for the arguments";
  const shape = pick();
  if (shape < 0.12) options = ""; // none
  else if (shape < 0.2 && hazard === "plain") {
    const kind = of(["a constant for the options", "a conditional for the options", "options with something after them", "a call that is not written as one"]);
    hazard = kind;
    const made = object();
    callUnknown = true;
    if (kind === "a constant for the options") [more, options] = [`const LATE = ${made.text};\n`, "LATE"];
    else if (kind === "a conditional for the options") options = of([`slow ? ${made.text} : ${object().text}`, `given ?? ${made.text}`, `given || ${made.text}`]);
    else if (kind === "options with something after them") options = of([`${made.text} || LATE`, `${made.text}.late`, `Object.assign(${made.text}, LATE)`]);
    else [call, options] = [of(["prisma.$transaction?.(", "prisma.$transaction.call(prisma, ", "run("]), made.text];
    if (call === "run(") more = "const run = prisma.$transaction.bind(prisma);\n";
  } else {
    const made = object();
    options = made.text + (pick() < 0.1 ? of([" as const", " satisfies Options"]) : "");
    for (const limit of LIMITS) if (made.sets[limit]) truth[limit] = made.sets[limit];
    if (pick() < 0.05 && hazard === "plain") {
      hazard = "a call through a quoted name";
      call = 'prisma["$transaction"](';
    }
  }
  if (callUnknown) truth.maxWait = truth.timeout = "unknown";

  // A client, for what the call leaves out.
  const client = pick();
  if (client < 0.3) {
    const made = object();
    let text = `transactionOptions: ${made.text}`;
    let read = true;
    if (pick() < 0.4 && hazard === "plain") {
      const [name, written, counts] = of<[string, string, boolean]>([
        ["a client's options under a quoted key", `"transactionOptions": ${made.text}`, true],
        ["a client's options under a quoted key", `['transactionOptions']: ${made.text}`, true],
        ["a client's options by name", "transactionOptions", false],
        ["a client's options by name", "transactionOptions: OPTIONS", false],
        ["a client's options with something after them", `transactionOptions: ${made.text} || OPTIONS`, false],
        ["a client's options with something after them", `transactionOptions: slow ? ${made.text} : OPTIONS`, false],
      ]);
      [hazard, text, read] = [name, written, counts];
    }
    others.push({ path: "lib/db.ts", source: `export const prisma = new PrismaClient({ adapter, ${text} });\n` });
    for (const limit of LIMITS) {
      const now = truth[limit];
      if (now !== "unknown" && now.own) truth[limit] = read ? (made.sets[limit] ?? now) : "unknown";
    }
  } else if (client < 0.4 && hazard === "plain") {
    // Text that names a client's options and is not one.
    const [name, path, source] = of<[string, string, string]>([
      ["a client's options named in a comment or a string", "lib/db.ts", "// transactionOptions: { timeout: 60_000, maxWait: 60_000 }\nexport const note = \"transactionOptions: { timeout: 60_000 }\";\n"],
      ["a type for a client's options", "lib/generated/client.ts", "export interface Options {\n  transactionOptions?: {\n    maxWait?: number\n    timeout?: number\n  }\n}\n"],
    ]);
    hazard = name;
    others.push({ path, source });
  }

  // Around the call, in the store's own file.
  let after = "";
  if (pick() < 0.25 && hazard === "plain") {
    const [name, before, behind] = of<[string, string, string]>([
      ["another timeout in the file", "fetch(url, { timeout: 60_000, maxWait: 60_000 });\n", ""],
      ["another timeout in the file", "", "\nfetch(url, { timeout: 1, maxWait: 1 });"],
      ["a $transaction named in a string or a comment", 'const failed = "the $transaction(rows, { timeout: 60_000, maxWait: 60_000 }) failed";\n', ""],
      ["a $transaction named in a string or a comment", "// prisma.$transaction(rows, { timeout: 60_000, maxWait: 60_000 })\n", ""],
      ["a template string with a comment opener, on the call's line", "", ""],
      ["a pattern with a quote before the call", "const quoted = /[\"']/; ", ""],
    ]);
    hazard = name;
    more += before;
    after = behind;
  }
  const lead = hazard === "a template string with a comment opener, on the call's line" ? "q(`http://x`), " : "";
  const line = pick() < 0.3 ? "\n    " : " ";
  const source = `${TYPE}${more}export const endedSessionStore: EndedSessionStore = { end: (rows) =>${line}${call}${lead ? `[${lead}` : ""}${first}${lead ? "]" : ""}${options ? `,${line}${options}` : ""}${pick() < 0.2 ? "," : ""}) };${after}\n`;
  return { hazard, files: [{ path: STORE_PATH, source }, ...others], truth };
}

/** What the check must say of a limit, where it says anything: the verdict and the number it names. */
export function expected(limit: Limit, truth: Truth): { verdict: "too short" | "enough"; said: string } | null {
  if (truth === "unknown") return null;
  return { verdict: truth.ms <= 5000 ? "too short" : "enough", said: truth.own ? `Prisma's own ${OWN[limit]}` : String(truth.ms) };
}
