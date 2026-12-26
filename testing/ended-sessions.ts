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
// count. Anything else is an expression and is taken at its word: a sum, a
// conditional, a constant's name, a shorthand, a spread, a key in brackets, a
// getter. ADOPTING.md step 7 lists what that misses.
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

/** A regular expression, from its first slash, and what must stand before one: elsewhere the slash divides. */
const PATTERN = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\//y;
const BEFORE_PATTERN = /(?:[(,=:[!&|?{};>]|\b(?:return|typeof|case|in|of|await|void|yield))\s*$/;

/** The parts between the bracket at `open` and its partner, split at the commas of that level; null when it has no partner. */
function partsAt(source: string, open: number): string[] | null {
  const parts = [""];
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const char = source[i];
    PATTERN.lastIndex = i;
    const pattern = char === "/" && BEFORE_PATTERN.test(source.slice(open, i)) ? PATTERN.exec(source)?.[0] : undefined;
    if (pattern) {
      parts[parts.length - 1] += pattern; // its brackets, quotes and commas are not the code's
      i += pattern.length - 1;
      continue;
    }
    if (/["'`]/.test(char)) {
      const from = i;
      do i += source[i] === "\\" ? 2 : 1; while (i < source.length && source[i] !== char);
      parts[parts.length - 1] += source.slice(from, i + 1);
      continue;
    }
    if (/[([{]/.test(char) && depth++ === 0) continue;
    if (/[)\]}]/.test(char) && --depth === 0) return parts.map((part) => part.trim()).filter(Boolean);
    if (char === "," && depth === 1) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return null;
}

const WRITE_LIMITS = ["maxWait", "timeout"] as const;
type WriteLimit = (typeof WRITE_LIMITS)[number];

/** A limit as written in an options object: its number, "left out", or "unread" for anything that is not certain. */
function limitIn(options: string | undefined, name: WriteLimit): number | "left out" | "unread" {
  if (options === undefined) return "left out";
  const parts = options.startsWith("{") ? partsAt(options, 0) : null;
  // A spread, a key in brackets or a getter can give any name a value.
  if (!parts || parts.some((part) => /^(?:\.\.\.|\[|get\s+["'\w[])/.test(part))) return "unread";
  const written = parts.filter((part) => new RegExp(`^["']?${name}\\b`).test(part)).at(-1);
  if (written === undefined) return "left out";
  // The whole value, tied to its key: not the last number of a longer expression.
  const value = /^["']?\w+["']?\s*:\s*(\d[\d_]*)$/.exec(written)?.[1];
  return value ? Number(value.replaceAll("_", "")) : "unread";
}

/** What is certainly too short in a store's write, in words; empty when nothing is. */
function shortLimits(store: string, sources: readonly string[]): string[] {
  const calls = [...store.matchAll(/\$transaction\s*(?:<[^()]*>\s*)?\(/g)].map((found) => partsAt(store, found.index + found[0].length - 1));
  // Not `transactionOptions?:`, the type in Prisma's generated client, which a hub keeps under lib/.
  const clients = sources.flatMap((source) => [...source.matchAll(/\btransactionOptions\b(?!\s*\?)\s*:?\s*/g)].map((found) => source.slice(found.index + found[0].length)));
  return WRITE_LIMITS.flatMap((name) => {
    const prismas = name === "timeout" ? "Prisma's own 5000" : "Prisma's own 2000";
    const said = calls.map((call) => {
      const own = call ? limitIn(call[1], name) : "unread";
      if (own !== "left out") return own;
      const theirs = clients.map((options) => limitIn(options, name));
      return theirs.every((limit) => limit === "left out") ? prismas : theirs.every((limit) => typeof limit === "number") ? Math.max(...theirs) : "unread";
    });
    const short = said.filter((limit) => limit === prismas || (typeof limit === "number" && limit <= END_PERSON_WRITE_LIMIT_MS));
    return said.length > 0 && short.length === said.length ? [`${name} is ${short[0]} ms`] : [];
  });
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
  for (const { path, source } of files) {
    const short = /\bEndedSessionStore\b/.test(source) ? shortLimits(source, files.map((file) => file.source)) : [];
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
