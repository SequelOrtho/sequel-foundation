// "A session can be ended on the server" as a unit-test check of a hub's own
// wiring (DESIGN-CONVENTIONS §4; ADOPTING.md "Ending a session on the server"
// has the test to copy).
//
// Every way of wiring this wrong is silent: the hub builds, its tests pass, and
// an ended session goes on working. So this signs in, signs out and reads the
// session through the sign-in library itself, with the hub's real config, its
// real sign-out route and a list kept in memory, and says what is wrong. No
// network and no database.
//
// The test hands it the library and the pieces: this package depends on no
// sign-in library, and has no React, no next/* and no node:* here. It checks the
// hub's wiring, not its storage: the hub tests its own store against its own
// database. It does not look at whether each page and route asks `auth()`.
//
// What it reads from source, and what it can't see there: it counts the calls of
// next-auth's default export, under whatever name the file imports it, and
// compares the total with the number of set-ups handed in. It compares totals,
// not which call is which, so an unlisted set-up is missed where the total still
// comes out right: two listed set-ups made by one call (a shared helper, a loop),
// or an entry in `others` with no call of its own, leave room for one more. A
// call by a second name (`const make = NextAuth`, a re-export from the hub's own
// module) is not counted, nor is a call through the whole module
// (`import * as Library from "next-auth"`, then `Library.default(…)`), nor one
// after a comment opener that stands inside a pattern or a template string (the
// text up to the comment's end is dropped with it), nor a set-up reached another
// way (a dynamic import, `Auth` of the library itself, a session cookie opened by
// hand), nor anything in a file left out of `files`. An expression given to
// `recheckOnRefusal` is taken at its word; only a written-out `false` is refused.
// What `secondsLeft` is given is taken at its word too.
//
// It also reads the two limits of a Prisma store's write (`maxWait`, `timeout`)
// in the file that names `EndedSessionStore`, and reports only what is certain:
// every `$transaction` there leaves one out, or writes it as a plain number that
// is too short. Where a call leaves one out, the client's `transactionOptions`
// count. Anything else is not read, and is not reported here: a sum, a
// conditional, a constant's name, a shorthand, a spread, a key that is worked
// out, a getter, a file that can't be told apart into code, strings and patterns
// with certainty. `writeLimitsNotRead` lists those, so that "nothing reported" is
// not taken for "read and long enough". ADOPTING.md step 7 lists what that misses.
import type { EndedSession, EndedSessionStore } from "../session/ended-sessions";
import { END_PERSON_WRITE_LIMIT_MS, LONGEST_SESSION_SECONDS, SIGN_OUT_PATH, endPersonSessions, sessionCookieNames } from "../session/policy";
import type { SourceFile } from "./scrollers.mjs";
import { withoutComments } from "./without-comments";

type Args = Record<string, unknown>;
type Config = { callbacks?: { jwt?: (args: never) => unknown } };
/** One request, as the hub's stand-ins for `headers()` and `cookies()` must show it: the same `headers` object until the next one. */
export type TestRequest = { headers: Headers; cookies: Record<string, string> };

export type EndedSessionsWiring = {
  /** The object the hub's server code passes to `NextAuth(…)`: behind `auth()`, `signOut` and `/api/auth/*`. */
  config: object;
  /** The object the set-up that `proxy.ts` uses passes to `NextAuth(…)`. */
  proxy: object;
  /** Any further set-up the hub makes with `NextAuth(…)`, by name. The calls in the source are counted against this list; the header says what that misses. */
  others?: Record<string, object>;
  /** `import * as library from "@auth/core"`: the library `next-auth` is built on. */
  library: { Auth: (req: Request, config: never) => Promise<unknown>; raw: symbol; skipCSRFCheck: symbol };
  /** The hub's real `POST` from `app/auth/sign-out/route.ts`. */
  POST: (req: Request) => Response | Promise<Response>;
  /** Makes this the store the hub's set-ups read and write (the test's stand-in for the hub's store module). */
  setStore: (store: EndedSessionStore) => void;
  /** Makes this the current request (the test's stand-in for next/headers). */
  setRequest: (request: TestRequest) => void;
  /** Makes this the `signOut` the hub's route calls (the test's stand-in for next-auth's, which only runs inside Next.js). */
  setSignOut: (signOut: () => Promise<unknown>) => void;
  /** The test's sign-in: the arguments the hub's `jwt` callback gets beyond the library's own, e.g. a `profile` with two addresses. */
  signIn: { user: { email: string }; profile?: Args } & Args;
  /** Every address that sign-in is known by. Ending any one of them must end the session. */
  addresses: readonly string[];
  /** The hub's source: `collectSourceFiles(process.cwd(), ["app", "components", "lib"])` from `testing/scrollers`, and `proxy.ts` beside it. */
  files: readonly SourceFile[];
  /** The module holding the proxy's set-up, by the last part of its path. Only `proxy.ts` may import it. */
  proxyModule?: string;
  /** The module holding the server's set-up, by the last part of its path (`/index` aside). `proxy.ts` must not import it. */
  serverModule?: string;
};

const HUB = "https://hub.example";
const MINUTE = 60_000;
/** Moves on with every run, so the one-line-a-minute log starts each run ready to speak. */
let runs = 0;

/** What is wrong with the wiring, in words; empty when a session can be ended on the server. */
export async function endedSessionIssues(wiring: EndedSessionsWiring): Promise<string[]> {
  const { proxy, others = {}, library, POST, setStore, setRequest, setSignOut, addresses, files, proxyModule = "proxy-auth", serverModule = "auth" } = wiring;
  const main = wiring.config;
  const checked: [string, object][] = [["the server's set-up", main], ...Object.entries(others)];
  const issues = sourceIssues(files, { proxyModule, serverModule, setUps: 2 + Object.keys(others).length });

  // The list, in memory, with what the hub asked of it.
  const rows = new Map<string, EndedSession>();
  let finds: string[][] = [];
  let ends: EndedSession[] = [];
  let down = false;
  const store: EndedSessionStore = {
    async end(added) {
      if (down) throw new Error("endedSessionIssues: the list is down");
      ends.push(...added);
      for (const row of added) if (!((rows.get(row.key)?.endedAt ?? 0) > row.endedAt)) rows.set(row.key, row);
    },
    async find(keys) {
      finds.push([...keys]);
      if (down) throw new Error("endedSessionIssues: the list is down");
      return keys.flatMap((key) => rows.get(key) ?? []);
    },
  };

  const realNow = Date.now;
  const realError = console.error;
  const printed: string[] = [];
  let ahead = ++runs * 10 * MINUTE;
  // Only Date.now moves. The library opens a cookie by `new Date()`, so an old
  // session's cookie still opens and what refuses it is the hub's own rule.
  Date.now = () => realNow() + ahead;
  console.error = (...args: unknown[]) => void printed.push(args.map(String).join(" "));
  setStore(store);

  const show = (jar: Jar) => setRequest({ headers: new Headers({ cookie: cookieHeader(jar) }), cookies: Object.fromEntries(jar) });
  /** The library's own answer to one of its addresses, as next-auth asks it. */
  const ask = async (config: object, path: string, jar: Jar, extra: object = {}, init: RequestInit = {}) => {
    const { basePath = "/api/auth", secret = "for-this-test-only", ...rest } = config as { basePath?: string; secret?: unknown };
    const request = new Request(`${HUB}${basePath}${path}`, { ...init, headers: { cookie: cookieHeader(jar) } });
    return library.Auth(request, { ...rest, basePath, secret, trustHost: true, logger: { error() {}, warn() {}, debug() {} }, ...extra } as never);
  };
  /** A sign-in through the hub's real `jwt` callback, sealed by the library, with no identity provider. */
  const signIn = async (): Promise<Jar> => {
    const { user, ...more } = wiring.signIn;
    const { callbacks, providers } = main as Config & { providers?: unknown[] };
    const jar: Jar = new Map();
    show(jar);
    const answer = (await ask(main, "/callback/for-this-test", jar, {
      providers: [...(providers ?? []), { id: "for-this-test", type: "credentials", credentials: {}, authorize: () => ({ ...user }) }],
      callbacks: { ...callbacks, signIn: () => true, jwt: (args: Args) => callbacks?.jwt?.({ ...args, ...structuredClone(more) } as never) },
      skipCSRFCheck: library.skipCSRFCheck,
    }, { method: "POST", body: new URLSearchParams() })) as Response;
    keepCookies(jar, answer);
    return jar;
  };
  /** Who a set-up says is signed in with these cookies; `again` stays in the same request. */
  const read = async (config: object, jar: Jar, again = false) => {
    if (!again) show(jar);
    const answer = (await ask(config, "/session", jar)) as Response;
    const body = await answer.text();
    return { signedIn: answer.ok && body !== "null", body, answer };
  };
  const signOut = async (jar: Jar) => {
    show(jar);
    setSignOut(() => ask(main, "/signout", jar, { raw: library.raw, skipCSRFCheck: library.skipCSRFCheck }, { method: "POST", body: new URLSearchParams() }));
    return POST(new Request(HUB + SIGN_OUT_PATH, { method: "POST", headers: { cookie: cookieHeader(jar), "sec-fetch-site": "same-origin" } }));
  };
  /** The set-ups that still accept a session they must refuse. */
  const stillAccepts = async (jar: Jar, setUps = checked) => {
    const names: string[] = [];
    for (const [name, config] of setUps) if ((await read(config, jar)).signedIn) names.push(name);
    return names;
  };

  try {
    // A sign-in that works, and what it asks of the list.
    const first = await signIn();
    if (!sessionCookies(first).length) return [...issues, "The test's sign-in was refused, so nothing was checked: pass what the jwt callback needs in `signIn`."];
    const readers: string[] = [];
    for (const [name, config] of checked) {
      finds = [];
      const { signedIn, body } = await read(config, first);
      if (!signedIn) return [...issues, `${name} refuses a session nobody ended, so nothing more was checked.`];
      if (!finds.length) {
        issues.push(`${name} never reads the list of ended sessions: pass \`endedSessions\` with the hub's store to its holdSignOut.`);
        continue;
      }
      readers.push(name);
      const ids = finds.flat().filter((key) => key.startsWith("session:")).map((key) => key.slice("session:".length));
      if (ids.some((id) => body.includes(id))) issues.push(`${name} hands the sign-in's id to the browser: leave it out of the session callback.`);
      await read(config, first, true);
      if (finds.length > 1) issues.push(`${name} reads the list ${finds.length} times in one request: perRequest must give the same object for the whole request, e.g. () => headers().`);
    }

    // The proxy's set-up: no list, and the same seal both ways.
    finds = [];
    const throughProxy = await read(proxy, first);
    if (finds.length) issues.push('The proxy\'s set-up reads the list: pass `endedSessions: "proxy"` to its holdSignOut, and import no store there.');
    const renewed = new Map(first);
    keepCookies(renewed, throughProxy.answer);
    if (!throughProxy.signedIn || !(await read(main, renewed)).signedIn) {
      issues.push("The proxy's set-up and the server's do not open each other's cookies: both must have the same secret, cookie names and callbacks.");
    }

    // Sign Out: this sign-in is over, by the copy the proxy renewed as well; another one is not.
    const second = await signIn();
    ends = [];
    ahead += 1000;
    await signOut(first);
    const recorded = ends.some(({ key, reason }) => key.startsWith("session:") && reason === "signed-out");
    if (!recorded) issues.push("Sign Out records nothing in the list: add `events: { signOut: recordSignOut(store) }` to the server's set-up.");
    if (recorded && readers.length) {
      for (const name of await stillAccepts(renewed, only(readers))) issues.push(`${name} still accepts a session after its Sign Out: the list's answer is kept from an earlier request, or not acted on.`);
    }
    if (!(await read(main, second)).signedIn) issues.push("One Sign Out also ended the person's other sign-in.");

    // An administrator's end: every earlier session under any address, and no later one.
    for (const address of addresses) {
      const before = await signIn();
      for (const [, config] of checked) await read(config, before); // an answer to keep, if anything keeps one
      ahead += 1000;
      await endPersonSessions(store, [address], "ended-by-admin");
      for (const name of await stillAccepts(before, only(readers))) {
        issues.push(`${name} still accepts a session of ${address} after all of that person's were ended: return every address from \`addresses\`, and keep no answer between requests.`);
      }
      ahead += 1000;
      if (!(await read(main, await signIn())).signedIn) issues.push(`A sign-in by ${address} after their sessions were ended is refused.`);
    }

    // Seven days, in every set-up.
    const old = await signIn();
    const signedInAhead = ahead;
    const all: [string, object][] = [["The proxy's set-up", proxy], ...checked];
    ahead = signedInAhead + LONGEST_SESSION_SECONDS * 1000 - MINUTE;
    for (const [name, config] of all) if (!(await read(config, old)).signedIn) issues.push(`${name} refuses a session a minute before its seven days are up.`);
    // The last hour's line: what the page is told a minute before the end. Null, missing, or in another unit, it would show late or never.
    const told = await read(main, old);
    const { secondsLeft } = (told.signedIn ? JSON.parse(told.body) : { secondsLeft: 60 }) as { secondsLeft?: unknown };
    if (typeof secondsLeft !== "number" || secondsLeft < 1 || secondsLeft > 60) {
      issues.push("The session does not say how long is left before its seven days are up, so the page can't warn: return `withSecondsLeft(session, token)` from the session callback.");
    }
    ahead = signedInAhead + LONGEST_SESSION_SECONDS * 1000;
    for (const name of await stillAccepts(old, all)) issues.push(`${name} accepts a session seven days after its sign-in: pass \`endedSessions\` to its holdSignOut.`);
    ahead = signedInAhead + 2 * MINUTE;

    // The list can't be read: people carry on, and one line says so.
    down = true;
    printed.length = 0;
    for (const [name, config] of checked.filter(([name]) => readers.includes(name))) {
      for (let request = 0; request < 3; request++) {
        const { signedIn, answer } = await read(config, old);
        if (signedIn && !deletesSession(answer)) continue;
        issues.push(`${name} signs people out when the list can't be read: they must carry on.`);
        break;
      }
    }
    if (readers.length) {
      const lines = printed.filter((line) => line.includes("ended sessions could not be read"));
      if (lines.length !== 1) issues.push(`A list that can't be read must be logged once, not ${lines.length} times: let the store throw, and let holdSignOut report it.`);
      if (printed.some((line) => addresses.some((address) => line.toLowerCase().includes(address.toLowerCase())))) issues.push("The log names the person when the list can't be read.");
    }
    // …and Sign Out still signs this browser out.
    const left = new Map(old);
    let failed: Response | null = null;
    try {
      failed = await signOut(left);
    } catch {}
    if (failed?.status !== 303) issues.push("Sign Out fails when the list can't be written: it must sign this browser out all the same.");
  } finally {
    Date.now = realNow;
    console.error = realError;
    setRequest({ headers: new Headers(), cookies: {} });
  }
  return issues;

  function only(names: readonly string[]) {
    return checked.filter(([name]) => names.includes(name));
  }
}

type Jar = Map<string, string>;
const cookieHeader = (jar: Jar) => [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
const sessionCookies = (jar: Jar) => [...jar].filter(([name, value]) => value && sessionCookieNames(`${name}=x`).length);

function keepCookies(jar: Jar, answer: Response): void {
  for (const cookie of answer.headers.getSetCookie()) {
    const [pair] = cookie.split(";");
    const name = pair.slice(0, pair.indexOf("="));
    const value = pair.slice(pair.indexOf("=") + 1);
    if (value) jar.set(name, value);
    else jar.delete(name);
  }
}

const deletesSession = (answer: Response) => answer.headers.getSetCookie().some((cookie) => sessionCookieNames(cookie.split("=")[0] + "=x").length > 0 && /^[^=]+=;/.test(cookie));

/** The modules a file imports; a type-only import brings no code and is left out. */
const importsOf = (source: string) =>
  [...source.replace(/\bimport\s+type\b[^"';]*["'][^"']*["']/g, "").matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((found) => found[1]);

/** The last part of a module's path, without its extension or `/index`. */
const moduleName = (specifier: string) => specifier.replace(/\.[cm]?[jt]s$/, "").replace(/\/index$/, "").split("/").pop();

/** How many times a file calls next-auth's default export, by the name it gave it. */
function setUpsIn(source: string): number {
  const names = [...source.matchAll(/\bimport\s+(?!type\b)(?:(\w+)|\{[^}]*\bdefault\s+as\s+(\w+)[^}]*\})[^;"']*\bfrom\s*["']next-auth["']/g)].map((found) => found[1] ?? found[2]);
  return names.reduce((calls, name) => calls + [...source.matchAll(new RegExp(`\\b${name}\\s*\\(`, "g"))].length, 0);
}

// ── The write's limits, read from source ─────────────────────────────────────
//
// The file is read token by token: comments, strings, template strings and
// regular expressions are told apart first, so a bracket, a comma or a name
// inside one is never taken for the code's. Where that reading is not certain
// the answer is "not read", never a guess.

type Token = { kind: "word" | "number" | "string" | "template" | "pattern" | "mark"; text: string; partner?: number; heads?: boolean };

/** Words a regular expression may follow; after any other word a slash divides. */
const BEFORE_PATTERN = new Set(["return", "typeof", "case", "in", "instanceof", "void", "delete", "throw", "new", "else", "do"]);
/** Words that are also plain names, so a slash after one could be either. */
const EITHER_WAY = new Set(["of", "await", "yield"]);
const NUMBER = /(?:0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?)n?/y;
/** A number JavaScript reads exactly as written: not `010`, not `10n`, no stray underscore. */
const PLAIN_NUMBER =
  /^(?:0[xX][\da-fA-F]+(?:_[\da-fA-F]+)*|0[oO][0-7]+(?:_[0-7]+)*|0[bB][01]+(?:_[01]+)*|(?:(?:0|[1-9]\d*(?:_\d+)*)(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:[eE][+-]?\d+(?:_\d+)*)?)$/;
const WORD = /[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/uy;
const PATTERN = /\/(?:\\[^\n]|\[(?:\\[^\n]|[^\]\\\n])*\]|[^/\\[\n])+\/[\p{ID_Continue}$]*/uy;
const OPENERS = "([{";
const CLOSERS = ")]}";

/** The end of the template string that opens at `from`, or -1. */
function templateEnd(source: string, from: number): number {
  for (let i = from + 1; i < source.length; i++) {
    if (source[i] === "\\") i++;
    else if (source[i] === "`") return i;
    else if (source[i] === "$" && source[i + 1] === "{") {
      const inner = tokensOf(source, i + 2, true);
      if (inner === null) return -1;
      i = inner.end;
    }
  }
  return -1;
}

/** Source as tokens, each bracket with its partner; null where it can't be read with certainty. `inTemplate` stops at the brace that ends a `${`. */
function tokensOf(source: string, from = 0, inTemplate = false): { tokens: Token[]; end: number } | null {
  const tokens: Token[] = [];
  const open: number[] = [];
  /** Does the token at `at` end a value? Then a slash after it divides. Null where the text alone does not say. */
  const endsValue = (at: number): boolean | null => {
    const token = tokens[at];
    if (!token) return false;
    if (token.kind === "word") return tokens[at - 1]?.text === "." ? true : BEFORE_PATTERN.has(token.text) ? false : EITHER_WAY.has(token.text) ? null : true;
    if (token.kind !== "mark") return true;
    if (token.text === ")") return !token.heads; // after `if (…)` a statement starts
    if (token.text === "]" || token.text === "++" || token.text === "--") return true;
    if (token.text === "}") return null; // the end of a block, or of an object
    if (token.text === "!") return endsValue(at - 1); // after a value it is TypeScript's `!`, and the value goes on
    return false;
  };
  let i = from;
  while (i < source.length) {
    const char = source[i];
    if (/\s/.test(char)) i++;
    else if (char === "/" && source[i + 1] === "/") {
      const end = source.indexOf("\n", i);
      i = end < 0 ? source.length : end;
    } else if (char === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end < 0) return null;
      i = end + 2;
    } else if (char === '"' || char === "'") {
      let end = i + 1;
      while (end < source.length && source[end] !== char && source[end] !== "\n") end += source[end] === "\\" ? 2 : 1;
      if (source[end] !== char) return null;
      tokens.push({ kind: "string", text: source.slice(i, end + 1) });
      i = end + 1;
    } else if (char === "`") {
      const end = templateEnd(source, i);
      if (end < 0) return null;
      tokens.push({ kind: "template", text: source.slice(i, end + 1) });
      i = end + 1;
    } else if (char === "/") {
      const divides = endsValue(tokens.length - 1);
      PATTERN.lastIndex = i;
      const pattern = divides === false ? PATTERN.exec(source) : null;
      if (divides === null || (!divides && !pattern)) return null;
      tokens.push(pattern ? { kind: "pattern", text: pattern[0] } : { kind: "mark", text: "/" });
      i += pattern ? pattern[0].length : 1;
    } else if ((char >= "0" && char <= "9") || (char === "." && /\d/.test(source[i + 1] ?? ""))) {
      NUMBER.lastIndex = i;
      const text = NUMBER.exec(source)?.[0];
      if (!text) return null;
      tokens.push({ kind: "number", text });
      i += text.length;
    } else if (((WORD.lastIndex = i), WORD.test(source))) {
      tokens.push({ kind: "word", text: source.slice(i, WORD.lastIndex) });
      i = WORD.lastIndex;
    } else {
      const text = ["...", "++", "--", "=>"].find((mark) => source.startsWith(mark, i)) ?? char;
      if (inTemplate && text === "}" && !open.length) return { tokens, end: i };
      const token: Token = { kind: "mark", text };
      if (OPENERS.includes(text)) open.push(tokens.length);
      if (CLOSERS.includes(text)) {
        const partner = open.pop();
        if (partner === undefined || OPENERS.indexOf(tokens[partner].text) !== CLOSERS.indexOf(text)) return null;
        token.partner = partner;
        tokens[partner].partner = tokens.length;
        token.heads = text === ")" && ["if", "while", "for", "with"].includes(tokens[partner - 1]?.text) && tokens[partner - 2]?.text !== ".";
      }
      tokens.push(token);
      i += text.length;
    }
  }
  return inTemplate || open.length ? null : { tokens, end: i };
}

const isMark = (token: Token | undefined, text: string) => token?.kind === "mark" && token.text === text;
/** What a quoted key says, when it says it plainly. */
const plainString = (token: Token | undefined) => (token?.kind === "string" && !token.text.includes("\\") ? token.text.slice(1, -1) : null);
/** A template string that runs code: a name inside it may be a call. */
const runsCode = (token: Token, name: string) => token.kind === "template" && token.text.includes("${") && token.text.includes(name);

/** The tokens between the bracket at `open` and its partner, split at the commas of that level; null where a mark of that level shows it is not a plain list. */
function partsAt(tokens: readonly Token[], open: number, notPlain: RegExp): Token[][] | null {
  const parts: Token[][] = [[]];
  for (let i = open + 1; i < tokens[open].partner!; i++) {
    const token = tokens[i];
    if (token.kind === "mark" && notPlain.test(token.text)) return null;
    if (isMark(token, ",")) parts.push([]);
    else if (token.partner !== undefined && token.partner > i) {
      parts[parts.length - 1].push(...tokens.slice(i, token.partner + 1));
      i = token.partner;
    } else parts[parts.length - 1].push(token);
  }
  if (!parts[parts.length - 1].length) parts.pop(); // a trailing comma
  return parts.some((part) => !part.length) ? null : parts;
}

const WRITE_LIMITS = ["maxWait", "timeout"] as const;
export type WriteLimit = (typeof WRITE_LIMITS)[number];
const PRISMAS_OWN = { maxWait: 2000, timeout: 5000 } as const;
/** A limit as written: its number, "left out", or why it was not read. */
type Written = number | "left out" | { why: string };
type Limits = Record<WriteLimit, Written>;
const both = (written: Written): Limits => ({ maxWait: written, timeout: written });
const notRead = (why: string): Limits => both({ why });

/** After an object's closing brace, `as const` or a type changes nothing; anything else may. */
const onlyAType = (rest: readonly Token[]) =>
  !rest.length || (rest.length > 1 && rest[0].kind === "word" && /^(?:as|satisfies)$/.test(rest[0].text) && rest.slice(1).every((token) => token.kind === "word" || /^[.<>[\]]$/.test(token.text)));

/** Each limit as written in the object that opens at `open`. */
function limitsIn(tokens: readonly Token[], open: number): Limits {
  // A `<` or `>` may open type arguments, whose commas are not the object's; a `;` is a type's, not an object's.
  const parts = partsAt(tokens, open, /^[;<>]$/);
  if (!parts) return notRead("the options are not a plain list of keys and values");
  const found: Record<string, Written> = {};
  for (const part of parts) {
    const [first, second, third, fourth] = part;
    let key: string | null = null;
    let value: Token[] | null = null;
    if (isMark(first, "[") && plainString(second) !== null && isMark(third, "]") && isMark(fourth, ":")) [key, value] = [plainString(second), part.slice(4)];
    else if (isMark(second, ":") && first.kind === "word") [key, value] = [first.text, part.slice(2)];
    else if (isMark(second, ":") && plainString(first) !== null) [key, value] = [plainString(first), part.slice(2)];
    else if (isMark(second, ":") && first.kind === "number") [key, value] = ["", part.slice(2)];
    else if (first.kind === "word" && (part.length === 1 || isMark(second, "("))) key = first.text; // a shorthand, or a method
    // A spread, a key that is worked out, a getter: any of them can give any name a value.
    if (key === null || key === "__proto__") return notRead("the options hold a spread, a getter or a key that is not written out plainly");
    const plain = value?.length === 1 && value[0].kind === "number" && PLAIN_NUMBER.test(value[0].text) ? Number(value[0].text.replaceAll("_", "")) : NaN;
    found[key] = Number.isFinite(plain) ? plain : { why: value ? "it is not written as one plain number" : "it is a shorthand or a method" };
  }
  return { maxWait: found.maxWait ?? "left out", timeout: found.timeout ?? "left out" };
}

/** The limits each `$transaction` in a store's file is given: one entry a call, or a mention that may be one. */
function callsIn(tokens: readonly Token[]): Limits[] {
  return tokens.flatMap((token, at): Limits[] => {
    if (runsCode(token, "$transaction")) return [notRead("a $transaction is named inside a template string")];
    let open = at + 1;
    if (plainString(token) === "$transaction") {
      if (!isMark(tokens[at - 1], "[") || !isMark(tokens[open++], "]")) return [notRead("a $transaction is named, not called")]; // prisma["$transaction"](…) is a call
    } else if (token.kind !== "word" || token.text !== "$transaction") return [];
    if (isMark(tokens[open], "<")) {
      // Its type arguments, as far as the bracket that opens the call.
      let depth = 0;
      for (; open < tokens.length; open++) {
        const { kind, text } = tokens[open];
        if (kind === "mark" && !/^[<>,.[\]|&]$/.test(text)) return [notRead("a $transaction is named, not called")];
        if (text === "<") depth++;
        if (text === ">" && --depth === 0) break;
      }
      open++;
    }
    if (!isMark(tokens[open], "(")) return [notRead("a $transaction is named, not called")];
    const parts = partsAt(tokens, open, /^(?:[;<>]|\.\.\.)$/);
    if (!parts) return [notRead("the call's arguments are not written out one by one")];
    const options = parts[1];
    if (!options) return [both("left out")];
    const start = tokens.indexOf(options[0]);
    if (!isMark(options[0], "{") || !onlyAType(options.slice(options[0].partner! - start + 1))) return [notRead("the options are not written out in the call")];
    return [limitsIn(tokens, start)];
  });
}

/** The limits each `transactionOptions` in a file gives a client: one entry a mention. */
function clientsIn(tokens: readonly Token[]): Limits[] {
  const elsewhere = notRead("a client's transactionOptions are not written out where they are named");
  return tokens.flatMap((token, at): Limits[] => {
    if (runsCode(token, "transactionOptions")) return [elsewhere];
    let key = at;
    let next = at + 1;
    if (plainString(token) === "transactionOptions") {
      if (isMark(tokens[at - 1], "[") && isMark(tokens[next], "]")) [key, next] = [at - 1, next + 1];
    } else if (token.kind !== "word" || token.text !== "transactionOptions") return [];
    // Not `transactionOptions?:`, the type in Prisma's generated client, which a hub keeps under lib/.
    if (isMark(tokens[next], "?")) return [];
    const open = next + 1;
    // A key of an object, with an object written out as its whole value.
    if (!/^[{,]$/.test(tokens[key - 1]?.text ?? "") || tokens[key - 1].kind !== "mark" || !isMark(tokens[next], ":") || !isMark(tokens[open], "{")) return [elsewhere];
    let end = tokens[open].partner! + 1;
    while (end < tokens.length && !(tokens[end].kind === "mark" && /^[,})\];(]$/.test(tokens[end].text))) end++;
    if (!/^[,}]$/.test(tokens[end]?.text ?? "") || !onlyAType(tokens.slice(tokens[open].partner! + 1, end))) return [elsewhere];
    return [limitsIn(tokens, open)];
  });
}

/** One limit of one store's write, as the check read it. */
export type WriteLimitRead = {
  /** The file that names `EndedSessionStore`. */
  path: string;
  limit: WriteLimit;
  /** "too short" and "enough" are certain. "not read" says nothing either way. */
  verdict: "too short" | "enough" | "not read";
  /** What was read: a number of milliseconds, or "Prisma's own 2000". Empty when not read. */
  said: string;
  /** Why it was not read. Empty when it was. */
  why: string;
};

/**
 * The two limits of each store's write, as far as the source says them with
 * certainty. `endedSessionIssues` reports the ones that are "too short"; this
 * also tells "enough" from "not read", which that list can't.
 */
export function writeLimitsRead(files: readonly SourceFile[]): WriteLimitRead[] {
  const read = files
    .map(({ path, source }) => ({ path: path.replaceAll("\\", "/"), source }))
    .filter(({ source }) => /EndedSessionStore|transactionOptions/.test(source))
    // In a .tsx or .jsx file the text between tags is not code, and this does not tell the two apart.
    .map(({ path, source }) => ({ path, source, tokens: /\.[cm]?[jt]sx$/.test(path) ? null : (tokensOf(source)?.tokens ?? null) }));
  const unsure = notRead("a file that names transactionOptions could not be read with certainty");
  const clients = read.flatMap(({ source, tokens }) => (tokens ? clientsIn(tokens) : /\btransactionOptions\b/.test(source) ? [unsure] : []));
  const stores = read.filter(({ source, tokens }) => (tokens ? tokens.some((token) => token.kind === "word" && token.text === "EndedSessionStore") : /\bEndedSessionStore\b/.test(source)));
  return stores.flatMap(({ path, tokens }) => {
    const calls = tokens ? callsIn(tokens) : [notRead("the file could not be read with certainty")];
    return WRITE_LIMITS.map((limit): WriteLimitRead => {
      const short = (written: Written) => written === "left out" || (typeof written === "number" && written <= END_PERSON_WRITE_LIMIT_MS);
      const said = calls.map((call): Written => {
        if (call[limit] !== "left out") return call[limit];
        // Left out of the call: the client's count, where every client says the same of it.
        const theirs = clients.map((client) => client[limit]);
        const unread = theirs.find((written) => typeof written === "object");
        if (unread) return unread;
        if (theirs.every((written) => written === "left out")) return "left out";
        const numbers = theirs.filter((written) => typeof written === "number");
        if (numbers.length < theirs.length) return { why: "one client sets it and another leaves it out" };
        const longest = Math.max(...numbers);
        return short(longest) ? longest : short(Math.min(...numbers)) ? { why: "one client gives it enough and another does not" } : Math.min(...numbers);
      });
      const words = (written: Written) => (written === "left out" ? `Prisma's own ${PRISMAS_OWN[limit]}` : String(written));
      const unread = said.find((written) => typeof written === "object");
      if (!said.length) return { path, limit, verdict: "not read", said: "", why: "no $transaction is written in this file" };
      if (unread) return { path, limit, verdict: "not read", said: "", why: unread.why };
      if (said.every(short)) return { path, limit, verdict: "too short", said: words(said[0]), why: "" };
      if (!said.some(short)) return { path, limit, verdict: "enough", said: words(said[0]), why: "" };
      return { path, limit, verdict: "not read", said: "", why: "one $transaction in the file is given enough and another is not" };
    });
  });
}

/**
 * The limits the check could not read, in words; empty when it read them all.
 * Not an issue: a limit written as a constant or a sum may be long enough. It is
 * what `endedSessionIssues` says nothing about, so someone has to look.
 */
export function writeLimitsNotRead(files: readonly SourceFile[]): string[] {
  return writeLimitsRead(files)
    .filter(({ verdict }) => verdict === "not read")
    .map(({ path, limit, why }) => `${path}: ${limit} was not read (${why}), so it was not checked. It must be more than ${END_PERSON_WRITE_LIMIT_MS} ms.`);
}

function sourceIssues(given: readonly SourceFile[], { proxyModule, serverModule, setUps }: { proxyModule: string; serverModule: string; setUps: number }): string[] {
  const issues: string[] = [];
  const files = given.map(({ path, source }) => ({ path: path.replaceAll("\\", "/"), source: withoutComments(source) }));
  const imports = (source: string, name: string) => importsOf(source).some((specifier) => moduleName(specifier) === name);
  const isProxyFile = (path: string) => /^(?:src\/)?(?:proxy|middleware)\.[cm]?[jt]s$/.test(path);
  const users = files.filter(({ source }) => imports(source, proxyModule));
  if (!users.some(({ path }) => isProxyFile(path))) {
    issues.push(`proxy.ts does not import ${proxyModule}, or is not in \`files\`: the proxy must use the set-up that reads no list.`);
  }
  for (const { path, source } of files) {
    if (isProxyFile(path) && imports(source, serverModule)) issues.push(`${path} imports ${serverModule}, the server's set-up, which brings the list's store with it: import ${proxyModule} only.`);
  }
  for (const { path } of users) {
    if (!isProxyFile(path)) issues.push(`${path} imports ${proxyModule}, whose auth() never reads the list: an ended session would be let in there. Import the server's auth.`);
  }
  const made = files.flatMap(({ path, source }) => Array<string>(setUpsIn(source)).fill(path));
  if (made.length !== setUps) {
    issues.push(
      `The source makes ${made.length} sign-in set-ups with NextAuth(…) (${made.join(", ") || "none"}) and this check was given ${setUps}: ` +
        (made.length > setUps ? "one that is not checked may let an ended session in. Remove it, or pass its config in `others`." : "call NextAuth once for each set-up, in a file in `files`, so that one more would be seen."),
    );
  }
  const limits = writeLimitsRead(given);
  for (const path of new Set(limits.map((limit) => limit.path))) {
    const short = limits.filter((limit) => limit.path === path && limit.verdict === "too short").map((limit) => `${limit.limit} is ${limit.said} ms`);
    if (short.length) {
      issues.push(`${path}: the write of an end is given up too soon (${short.join(", ")}). The foundation waits ${END_PERSON_WRITE_LIMIT_MS} ms, and an end the database answers after that would be lost. Pass { maxWait: 10_000, timeout: 15_000 } to its $transaction.`);
    }
  }
  const watches = files.flatMap(({ source }) => source.match(/<SessionWatch\b[\s\S]*?\/>/g) ?? []);
  if (!watches.length || !watches.every((tag) => /\brecheckOnRefusal\b(?!\s*=\s*\{\s*false\s*\})/.test(tag))) {
    issues.push("No <SessionWatch recheckOnRefusal>, or one without it: a person whose session was ended would see only the route's own refusal.");
  }
  if (watches.length && !watches.every((tag) => /\bsecondsLeft\s*=/.test(tag))) {
    issues.push("A <SessionWatch> without secondsLeft: nobody is warned in the last hour before the seven days are up. Pass it the session's secondsLeft.");
  }
  return issues;
}
