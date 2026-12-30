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
// in the file that names `EndedSessionStore`, and reports what is written out
// too short: every `$transaction` there leaves one out, or writes it as a plain
// number of five seconds or less. Where a call leaves one out, the clients'
// `transactionOptions` count. Anything else is not read, and is not reported
// here: a sum, a conditional, a constant's name, a shorthand, a spread or a
// worked-out key before the limit, a getter, a file that can't be told apart
// into code, strings and patterns with certainty. `writeLimitsNotRead` lists
// those, and every limit that reads as long enough while something in the
// source leaves room for another answer, so that "nothing reported" is not
// taken for "read and long enough". ADOPTING.md step 7 lists what that misses.
import type { EndedSession, EndedSessionStore } from "../session/ended-sessions";
import { END_PERSON_WRITE_LIMIT_MS, LONGEST_SESSION_SECONDS, SIGNED_OUT_AT_COOKIE, SIGN_OUT_ALREADY_POSTED, SIGN_OUT_AS_PAGE_WENT_PARAM, SIGN_OUT_PATH, TAKES_LEFTOVER, endPersonSessions, sessionCookieNames } from "../session/policy";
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
/** What the library takes when the hub's settings name no secret. */
const secretFromTheEnvironment = () => (typeof process === "undefined" ? undefined : process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || undefined);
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
    const { basePath = "/api/auth", secret = secretFromTheEnvironment() ?? "for-this-test-only", ...rest } = config as { basePath?: string; secret?: unknown };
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
    if (!sessionCookies(first).length) return [...issues, "The test's sign-in was refused, so nothing was checked: pass what the jwt callback needs in `signIn`; or the session cookie has a name the library's reader does not open (it opens authjs.session-token, with or without __Secure-): keep the library's own cookie name."];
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
    const signedOut = await signOut(first);
    const recorded = ends.some(({ key, reason }) => key.startsWith("session:") && reason === "signed-out");
    if (!recorded) issues.push("Sign Out records nothing in the list: add `events: { signOut: recordSignOut(store) }` to the server's set-up.");
    if (recorded && readers.length) {
      for (const name of await stillAccepts(renewed, only(readers))) issues.push(`${name} still accepts a session after its Sign Out: the list's answer is kept from an earlier request, or not acted on.`);
    }
    if (!(await read(main, second)).signedIn) issues.push("One Sign Out also ended the person's other sign-in.");

    // The leftover of a held Sign Out (v0.62.1): the route changes no cookie for it, and must still write its session on the list.
    // One the route did not open acts as a Sign Out (303), and then nothing is known of the list: that is said too, never passed over. `signOutHoldsIssues` speaks of a route given no `leftover`.
    if (TAKES_LEFTOVER in POST) {
      const back = new Map(first);
      const set: Jar = new Map();
      keepCookies(set, signedOut);
      back.set(SIGNED_OUT_AT_COOKIE, set.get(SIGNED_OUT_AT_COOKIE) ?? "");
      show(back);
      setSignOut(async () => undefined);
      ends = [];
      const answer = await POST(new Request(`${HUB}${SIGN_OUT_PATH}?${SIGN_OUT_AS_PAGE_WENT_PARAM}=${SIGN_OUT_ALREADY_POSTED}`, { method: "POST", headers: { cookie: cookieHeader(back), "sec-fetch-site": "same-origin" } }));
      if (answer.status !== 204) {
        issues.push("The second post of a held Sign Out was not taken for one, so what it writes on the list was not checked: the `secret` or `getToken` in the route's `leftover` does not open the session this test sealed, or the session cookie has a name the library's reader does not open (it opens authjs.session-token, with or without __Secure-). Pass the value the library gets, set AUTH_SECRET in the test before the hub's files load, and keep the library's own cookie name.");
      } else if (!ends.some(({ key }) => key.startsWith("session:"))) {
        issues.push("The second post of a held Sign Out writes nothing on the list: pass `recordEnded: recordSignOut(store)` in the route's `leftover`, with the store the server's set-up reads. `null` is only for a hub with no list.");
      }
    }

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
// inside one is never taken for the code's. Two rules hold what is said:
// "too short" is said of what is written out, as before; "enough" only where
// nothing in the source leaves room for another answer. The rest is "not read".

type Token = {
  kind: "word" | "number" | "string" | "template" | "pattern" | "mark";
  text: string;
  /** A bracket's other half. */
  partner?: number;
  /** A closing bracket: what a slash after it is. True divides, false starts a pattern, null is not known. */
  value?: boolean | null;
  /** A template string: the code of each `${…}` in it. */
  inner?: Token[][];
};

/** Words a regular expression may follow; after any other word a slash divides. */
const BEFORE_PATTERN = new Set(["return", "typeof", "case", "in", "instanceof", "void", "delete", "throw", "else", "do", "await", "yield"]);
/** Words an object may follow, where a block may not. */
const BEFORE_OBJECT = new Set(["return", "typeof", "case", "in", "instanceof", "void", "delete", "throw", "await", "yield", "of"]);
const NUMBER = /(?:0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?)n?/y;
const WORD = /[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/uy;
const PATTERN = /\/(?:\\[^\n]|\[(?:\\[^\n]|[^\]\\\n])*\]|[^/\\[\n])+\/[\p{ID_Continue}$]*/uy;
const OPENERS = "([{";
const CLOSERS = ")]}";
/** Marks of more than one character that must not be read as their parts: `=>` and `>=` close no type arguments, `<<` opens none. */
const MARKS = ["...", "++", "--", "=>", ">=", "<<"];

const isMark = (token: Token | undefined, ...texts: string[]) => token?.kind === "mark" && texts.includes(token.text);
const isWord = (token: Token | undefined, ...texts: string[]) => token?.kind === "word" && texts.includes(token.text);

/** The end of the template string that opens at `from` and the code inside it, or null. */
function templateAt(source: string, from: number): { end: number; inner: Token[][] } | null {
  const inner: Token[][] = [];
  for (let i = from + 1; i < source.length; i++) {
    if (source[i] === "\\") i++;
    else if (source[i] === "`") return { end: i, inner };
    else if (source[i] === "$" && source[i + 1] === "{") {
      const code = tokensOf(source, i + 2, true);
      if (!code) return null;
      inner.push(code.tokens);
      i = code.end;
    }
  }
  return null;
}

/** Source as tokens, each bracket with its partner; null where it can't be read with certainty. `inTemplate` stops at the brace that ends a `${`. */
function tokensOf(source: string, from = 0, inTemplate = false): { tokens: Token[]; end: number } | null {
  const tokens: Token[] = [];
  const open: number[] = [];
  /** Does the token at `at` end a value? Then a slash after it divides. Null where the text alone does not say. */
  const endsValue = (at: number): boolean | null => {
    const token = tokens[at];
    if (!token) return false;
    if (token.kind === "word") {
      if (isMark(tokens[at - 1], ".")) return true; // a property, whatever its name
      // `of` is a word of its own only between a name and what is looped over.
      if (token.text === "of") return !(tokens[at - 1]?.kind === "word" || isMark(tokens[at - 1], "]", "}"));
      return !BEFORE_PATTERN.has(token.text);
    }
    if (token.kind !== "mark") return true;
    if (CLOSERS.includes(token.text)) return token.value!;
    if (token.text === "!") return endsValue(at - 1); // after a value it is TypeScript's `!`, and the value goes on
    return token.text === "++" || token.text === "--";
  };
  /** What a slash after the closing bracket whose partner is at `partner` is. */
  const afterClosing = (text: string, partner: number): boolean | null => {
    const before = tokens[partner - 1];
    if (text === "]") return true;
    // After `if (…)` a statement starts.
    if (text === ")") return !(isWord(before, "if", "while", "for", "with") && !isMark(tokens[partner - 2], "."));
    // A block's end starts a statement; an object's end is a value. A block follows `)`, `=>`, the end of a statement, or a word that is no operator.
    if (!before || isMark(before, ")", "=>", ";", "{", "}")) return false;
    if (before.kind === "word") return BEFORE_OBJECT.has(before.text);
    if (!isMark(before, ":")) return true;
    // After `:`: the block of a `case`, an object or a type (a value either way), or a labelled block, which reads like an object's first key.
    let at = partner - 2;
    while (at >= 0 && !isMark(tokens[at], ";", "{", "}", "(", "[") && !isWord(tokens[at], "case", "default")) at = (tokens[at].partner ?? at) - 1;
    if (isWord(tokens[at], "case", "default")) return false;
    return at === partner - 3 && tokens[partner - 2].kind === "word" ? null : true;
  };
  let i = from;
  while (i < source.length) {
    const char = source[i];
    if (/\s/.test(char)) i++;
    else if (char === "/" && source[i + 1] === "/") {
      const end = source.indexOf("\n", i);
      i = end === -1 ? source.length : end;
    } else if (char === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end === -1) return null;
      i = end + 2;
    } else if (char === '"' || char === "'") {
      let end = i + 1;
      while (end < source.length && source[end] !== char && source[end] !== "\n") end += source[end] === "\\" ? 2 : 1;
      if (source[end] !== char) return null;
      tokens.push({ kind: "string", text: source.slice(i, end + 1) });
      i = end + 1;
    } else if (char === "`") {
      const template = templateAt(source, i);
      if (!template) return null;
      tokens.push({ kind: "template", text: source.slice(i, template.end + 1), inner: template.inner });
      i = template.end + 1;
    } else if (char === "/") {
      const divides = endsValue(tokens.length - 1);
      PATTERN.lastIndex = i;
      const pattern = divides === false ? PATTERN.exec(source) : null;
      if (!divides && !pattern) return null;
      tokens.push(pattern ? { kind: "pattern", text: pattern[0] } : { kind: "mark", text: "/" });
      i += pattern ? pattern[0].length : 1;
    } else if ((char >= "0" && char <= "9") || (char === "." && /\d/.test(source[i + 1] ?? ""))) {
      NUMBER.lastIndex = i;
      const text = NUMBER.exec(source)![0];
      tokens.push({ kind: "number", text });
      i += text.length;
    } else if (((WORD.lastIndex = i), WORD.test(source))) {
      tokens.push({ kind: "word", text: source.slice(i, WORD.lastIndex) });
      i = WORD.lastIndex;
    } else {
      const text = MARKS.find((mark) => source.startsWith(mark, i)) ?? char;
      if (inTemplate && text === "}" && !open.length) return { tokens, end: i };
      const token: Token = { kind: "mark", text };
      if (OPENERS.includes(text)) open.push(tokens.length);
      if (CLOSERS.includes(text)) {
        const partner = open.pop();
        if (partner === undefined || OPENERS.indexOf(tokens[partner].text) !== CLOSERS.indexOf(text)) return null;
        token.partner = partner;
        tokens[partner].partner = tokens.length;
        token.value = afterClosing(text, partner);
      }
      tokens.push(token);
      i += text.length;
    }
  }
  return open.length ? null : { tokens, end: i };
}

/** What a quoted string says; null for what is no string, and where an escape in it is not one of the plain ones. */
function stringValue(token: Token | undefined): string | null {
  if (token?.kind !== "string") return null;
  let plain = true;
  const value = token.text.slice(1, -1).replace(/\\(u\{[\da-fA-F]+\}|u[\da-fA-F]{4}|x[\da-fA-F]{2}|\r?\n|[^])/g, (_all, escape: string) => {
    if (/^[\r\n]/.test(escape)) return ""; // the string goes on, on the next line
    const code = /^[ux]./.test(escape) ? parseInt(escape.replace(/^u\{?|^x|\}$/g, ""), 16) : NaN;
    if (code <= 0x10ffff) return String.fromCodePoint(code);
    if (/[\dux]/.test(escape)) plain = false; // `\0`, an old octal escape, a broken `\u`, or a character past the last one
    return { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v" }[escape] ?? escape;
  });
  return plain ? value : null;
}

/** A number as JavaScript reads it, or null where it is not one plain number. Underscores are taken out wherever they stand, as before. */
function numberValue(value: readonly Token[]): number | null {
  if (value.length !== 1 || value[0].kind !== "number") return null;
  const text = value[0].text.replaceAll("_", "");
  const number = /^0[0-7]+$/.test(text) ? parseInt(text, 8) : Number(text); // `010` is eight, as it was before `0o10`; `10n` is no number
  return Number.isFinite(number) ? number : null;
}

/** The places of the tokens between the bracket at `open` and its partner, at that level: a bracket inside stands for all it holds. */
function ownTokens(tokens: readonly Token[], open: number): number[] {
  const own: number[] = [];
  for (let i = open + 1; i < tokens[open].partner!; i = (tokens[i].partner ?? i) + 1) own.push(i);
  return own;
}

/**
 * The tokens between the bracket at `open` and its partner, split at the commas
 * of that level; null where it can't be told which commas those are. A comma
 * between `<` and `>` belongs to type arguments where what stands between could
 * be types and TypeScript would read them as such (by what follows the `>`),
 * and to the list otherwise.
 */
function partsAt(tokens: readonly Token[], open: number): Token[][] | null {
  const parts: Token[][] = [[]];
  /** Open `<`s of this level; for the outermost, how many parts there were when it opened, and whether what stands inside could be types. */
  let angles = 0;
  let partsBefore = 0;
  let types = true;
  for (const i of ownTokens(tokens, open)) {
    const token = tokens[i];
    if (isMark(token, ";")) return null; // a type's, or a block's: no list
    if (isMark(token, ",")) {
      parts.push([]);
      continue;
    }
    parts[parts.length - 1].push(...tokens.slice(i, (token.partner ?? i) + 1));
    if (isMark(token, "<") && angles++ === 0) [partsBefore, types] = [parts.length, true];
    else if (token.kind === "mark" && token.partner === undefined && !["<", ">", ".", "|", "&", "?", ":", "=>", "-"].includes(token.text)) types = false;
    if (!isMark(token, ">") || !angles || --angles > 0 || parts.length === partsBefore || !types) continue;
    // Commas since the `<`, and types between them: the type arguments', or two comparisons'?
    const next = tokens[i + 1];
    const closesTypes =
      i + 1 === tokens[open].partner ||
      isMark(next, "(", ",", "=>", ".", ":", "|", "&", "?", "{") ||
      (isMark(next, "[") && next.partner === i + 2) || // `Type<A, B>[]`
      isWord(next, "as", "satisfies", "implements", "in", "instanceof");
    if (closesTypes) parts.splice(partsBefore - 1, Infinity, parts.slice(partsBefore - 1).flat());
    else if (!["word", "number", "string", "pattern"].includes(next.kind) && !isMark(next, "!", "-", "+", "~")) return null;
  }
  if (!parts[parts.length - 1].length) parts.pop(); // a trailing comma, or nothing at all
  return parts;
}

const WRITE_LIMITS = ["maxWait", "timeout"] as const;
export type WriteLimit = (typeof WRITE_LIMITS)[number];
const PRISMAS_OWN = { maxWait: 2000, timeout: 5000 } as const;
/** A limit as written: its number, "left out", or why it was not read. */
type Written = number | "left out" | { why: string };
/** `byName`: of a call by a quoted name, which the reader before this one did not see. */
type Limits = Record<WriteLimit, Written> & { byName?: boolean };
const both = (written: Written): Limits => ({ maxWait: written, timeout: written });
const notRead = (why: string): Limits => both({ why });
/** What was read of one kind of thing in a file, and what leaves room for another answer than the one read. */
type Found = { limits: Limits[]; doubts: string[] };

/** After an object's closing brace, from `from` up to `to`: nothing, a type, or `||` and `??`, which an object always wins. Anything else may change it. */
function keepsTheObject(tokens: readonly Token[], from: number, to: number): boolean {
  if (from === to || (isMark(tokens[from], "|") && isMark(tokens[from + 1], "|")) || (isMark(tokens[from], "?") && isMark(tokens[from + 1], "?"))) return true;
  if (!isWord(tokens[from], "as", "satisfies")) return false;
  // A type, as far as it goes: names, literals, brackets and what joins types. `&&` joins values.
  for (let i = from + 1; i < to; i = (tokens[i].partner ?? i) + 1) {
    if (tokens[i].kind === "mark" && tokens[i].partner === undefined && (!isMark(tokens[i], ".", "<", ">", "|", "&") || (isMark(tokens[i], "&") && isMark(tokens[i + 1], "&")))) return false;
  }
  return true;
}

/** The key a part of an object sets and the value it gives it: null for a key that could be any name, no value for one that is not `key: value`. */
function entryOf(part: readonly Token[]): { key: string; value?: Token[] } | null {
  let at = 0;
  // `async name() {}`, `*name() {}`, `get name() {}`: a word before the key, where a key follows it.
  while ((isMark(part[at], "*") || isWord(part[at], "get", "set", "async")) && part.length > at + 1 && !isMark(part[at + 1], ":", "(")) at++;
  const first = part[at];
  const inBrackets = isMark(first, "[");
  const after = inBrackets ? at + 3 : at + 1;
  // In brackets, only a string alone is a key that can be read. A number is neither limit's name.
  const key = inBrackets ? (isMark(part[at + 2], "]") ? stringValue(part[at + 1]) : null) : first?.kind === "word" ? first.text : first?.kind === "number" ? "" : stringValue(first);
  // A spread, a key that is worked out: either can give any name a value. `__proto__` can give every name one.
  if (key === null || key === "__proto__") return null;
  return isMark(part[after], ":") ? { key, value: part.slice(after + 1) } : { key };
}

/** Each limit as written in the object that opens at `open`. */
function limitsIn(tokens: readonly Token[], open: number): Limits {
  const parts = partsAt(tokens, open);
  if (!parts) return notRead("the options are not a plain list of keys and values");
  let found: Record<string, Written> = {};
  /** What a limit is where no key names it: left out, or not known once a spread or a worked-out key may have set it. */
  let unnamed: Written = "left out";
  for (const part of parts) {
    const entry = entryOf(part);
    if (!entry) {
      // It may set either limit, and a key written after it still has the last word.
      found = {};
      unnamed = { why: "the options hold a spread or a key that is not written out plainly" };
      continue;
    }
    const number = entry.value ? numberValue(entry.value) : null;
    found[entry.key] = number ?? { why: entry.value ? "it is not written as one plain number" : "it is a shorthand, a method or a getter" };
  }
  return { maxWait: found.maxWait ?? unnamed, timeout: found.timeout ?? unnamed };
}

/** The same search in the code of every `${…}` of the file's template strings. */
function inTemplates(tokens: readonly Token[], search: (tokens: readonly Token[]) => Found): Found {
  const found = tokens.flatMap((token) => (token.inner ?? []).map(search));
  return { limits: found.flatMap(({ limits }) => limits), doubts: found.flatMap(({ doubts }) => doubts) };
}

/** The limits each `$transaction` in a store's file is given: one entry a call. A doubt is a mention that may be a call the reader can't follow. */
function callsIn(tokens: readonly Token[]): Found {
  const { limits, doubts } = inTemplates(tokens, callsIn);
  tokens.forEach((token, at) => {
    const byName = stringValue(token) === "$transaction";
    if (!byName && !isWord(token, "$transaction")) return;
    if (isMark(tokens[at + 1], ">")) return; // a type's argument, as in Pick<Client, "$transaction">
    // prisma["$transaction"](…) is a call. A string anywhere else may be one, by that name.
    if (byName && !(isMark(tokens[at - 1], "[") && isMark(tokens[at + 1], "]"))) return void doubts.push("a $transaction is named in a string, where it may be called by that name");
    let open = byName ? at + 2 : at + 1;
    if (isMark(tokens[open], "<")) {
      // Its type arguments, as far as the bracket that opens the call. A round bracket among them is not followed: it may open the call.
      let depth = 0;
      for (; open < tokens.length && !isMark(tokens[open], "(", ")", ";"); open = (tokens[open].partner ?? open) + 1) {
        if (isMark(tokens[open], "<")) depth++;
        else if (isMark(tokens[open], ">") && --depth === 0) break;
      }
      open = isMark(tokens[open], ">") ? open + 1 : tokens.length;
    }
    if (!isMark(tokens[open], "(")) return void doubts.push("a $transaction is named and not called there, so it may be called another way");
    const parts = partsAt(tokens, open);
    const options = parts?.[1];
    /** The options, where they are an object written out in the call and nothing after it may change it. */
    const written = (options: Token[]) =>
      isMark(options[0], "{") && keepsTheObject(tokens, options[0].partner! + 1, tokens.indexOf(options.at(-1)!) + 1) ? limitsIn(tokens, tokens.indexOf(options[0])) : notRead("the options are not written out in the call");
    const read = !parts || isMark(parts[0]?.[0], "...") ? notRead("the call's arguments are not written out one by one") : options ? written(options) : both("left out");
    limits.push({ ...read, byName });
  });
  return { limits, doubts };
}

/** The limits each `transactionOptions` in a file gives a client: one entry a mention. A doubt is one that a client may not get as written. */
function clientsIn(tokens: readonly Token[]): Found {
  const { limits, doubts } = inTemplates(tokens, clientsIn);
  tokens.forEach((token, at) => {
    if (stringValue(token) !== "transactionOptions" && !isWord(token, "transactionOptions")) return;
    const inBrackets = token.kind === "string" && isMark(tokens[at - 1], "[") && isMark(tokens[at + 1], "]");
    const [key, colon] = inBrackets ? [at - 1, at + 2] : [at, at + 1];
    const open = colon + 1;
    // Not `transactionOptions?:`, the type in Prisma's generated client, which a hub keeps under lib/.
    if (isMark(tokens[colon], "?")) return;
    if (!isMark(tokens[colon], ":") || !isMark(tokens[open], "{")) return void limits.push(notRead("a client's transactionOptions are not written out where they are named"));
    // A `;` between the braces: a type that says what the options may be, not options.
    if (ownTokens(tokens, open).some((i) => isMark(tokens[i], ";"))) return;
    limits.push(limitsIn(tokens, open));
    // Certain only as a key of the object that a `new …(` is given first, kept as written, with nothing after it that could take its place.
    let holder = key - 1;
    while (tokens[holder] && !OPENERS.includes(tokens[holder].text)) holder = (tokens[holder].partner ?? holder) - 1;
    const parts = isMark(tokens[holder], "{") ? partsAt(tokens, holder) : null;
    /** The part of that object that ends with these options: where it does not, something after them may change them. */
    const mine = parts?.find((part) => part.at(-1) === tokens[tokens[open].partner!]);
    let made = holder - 2;
    while (isMark(tokens[made - 1], ".")) made -= 2; // `new Prisma.Client(`
    const given = isMark(tokens[holder - 1], "(") && isWord(tokens[made - 1], "new") && isMark(tokens[tokens[holder]?.partner! + 1], ")", ",");
    if (!mine || !given || !parts!.slice(parts!.indexOf(mine) + 1).every(entryOf)) doubts.push("a client's transactionOptions are written where a client may not get them as they stand");
  });
  return { limits, doubts };
}

/** One limit of one store's write, as the check read it. */
export type WriteLimitRead = {
  /** The file that names `EndedSessionStore`. */
  path: string;
  limit: WriteLimit;
  /**
   * "too short": every `$transaction` written out in the file gets five seconds or less, as written.
   * "enough": each gets more, and nothing in the source leaves room for another answer.
   * "not read" says nothing either way.
   */
  verdict: "too short" | "enough" | "not read";
  /** What was read: a number of milliseconds, or "Prisma's own 2000". Empty when not read. */
  said: string;
  /** Why it was not read. Empty when it was. */
  why: string;
};

/**
 * The two limits of each store's write, as far as the source says them.
 * `endedSessionIssues` reports the ones that are "too short"; this also tells
 * "enough" from "not read", which that list can't.
 */
export function writeLimitsRead(files: readonly SourceFile[]): WriteLimitRead[] {
  const read = files
    .map(({ path, source }) => ({ path: path.replaceAll("\\", "/"), source }))
    .filter(({ source }) => /EndedSessionStore|transactionOptions/.test(source))
    // In a .tsx or .jsx file the text between tags is not code. One with no closing tag in it has no tags.
    .map(({ path, source }) => ({ path, source, tokens: /\.[cm]?[jt]sx$/.test(path) && /<\/|\/>/.test(source) ? null : (tokensOf(source)?.tokens ?? null) }));
  const unsure: Found = { limits: [notRead("a file that names transactionOptions could not be read with certainty")], doubts: [] };
  const clients = read.map(({ source, tokens }) => (tokens ? clientsIn(tokens) : /\btransactionOptions\b/.test(source) ? unsure : { limits: [], doubts: [] }));
  const theirs = { limits: clients.flatMap(({ limits }) => limits), doubts: clients.flatMap(({ doubts }) => doubts) };
  // The type's name anywhere but in a comment, as before.
  const stores = read.filter(({ source, tokens }) => (tokens ? tokens.some((token) => /\bEndedSessionStore\b/.test(token.text)) : /\bEndedSessionStore\b/.test(source)));
  return stores.flatMap(({ path, tokens }) => {
    const calls: Found = tokens ? callsIn(tokens) : { limits: [notRead("the file could not be read with certainty")], doubts: [] };
    return WRITE_LIMITS.map((limit): WriteLimitRead => {
      const short = (written: Written) => written === "left out" || (typeof written === "number" && written <= END_PERSON_WRITE_LIMIT_MS);
      const doubts = [...calls.doubts];
      const each = calls.limits.map((call): Written => {
        if (call[limit] !== "left out") return call[limit];
        // Left out of the call: the clients' count, where they all say the same of it.
        const written = theirs.limits.map((client) => client[limit]);
        const unread = written.find((each) => typeof each === "object");
        if (unread) return unread;
        if (written.every((each) => each === "left out")) return "left out";
        const numbers = written.filter((each) => typeof each === "number");
        if (numbers.length < written.length) return { why: "one client sets it and another leaves it out" };
        const longest = Math.max(...numbers);
        if (short(longest)) return longest;
        doubts.push(...theirs.doubts);
        return short(Math.min(...numbers)) ? { why: "one client gives it enough and another does not" } : Math.min(...numbers);
      });
      // Beside a plain call, one by a quoted name counts where it is too short. Where it is not, it only takes "enough" away: it may not be the write.
      const plain = calls.limits.some((call) => !call.byName);
      const said = each.filter((written, at) => !plain || !calls.limits[at].byName || short(written));
      if (said.length < each.length) doubts.push("a $transaction called by a quoted name is given another limit, or one that was not read");
      const words = (written: Written) => (written === "left out" ? `Prisma's own ${PRISMAS_OWN[limit]}` : String(written));
      const unread = said.find((written) => typeof written === "object");
      const not = (why: string): WriteLimitRead => ({ path, limit, verdict: "not read", said: "", why });
      if (!said.length) return not(doubts[0] ?? "no $transaction is written in this file");
      if (unread) return not(unread.why);
      if (said.every(short)) return { path, limit, verdict: "too short", said: words(said[0]), why: "" };
      if (said.some(short)) return not("one $transaction in the file is given enough and another is not");
      return doubts.length ? not(doubts[0]) : { path, limit, verdict: "enough", said: words(said[0]), why: "" };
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
