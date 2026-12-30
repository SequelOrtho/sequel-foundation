import { describe, expect, it, vi } from "vitest";
import {
  holdSignOut,
  recordSignOut,
  signOutRoute,
  withSecondsLeft,
  type EndedSession,
  type EndedSessionStore,
  type EndedSessionsCheck,
  type LeftoverSignOutOptions,
} from "../session/policy";
import { endedSessionIssues, type EndedSessionsWiring, type TestRequest } from "../testing/ended-sessions";

// The check a hub runs on its own wiring, tried on a right one and on the wrong
// ones it exists for. The library is stood in for here (this package does not
// depend on it): a small `Auth` that seals a session as JSON with its secret and
// does what the real one does at sign-in, at a session read and at sign-out.

type Claims = Record<string, unknown>;
type LibraryConfig = {
  basePath: string; secret: string | string[]; raw?: symbol;
  providers: { id: string; authorize: () => { email: string } }[];
  callbacks: { jwt: (args: Claims) => Promise<Claims | null>; session?: (args: { session: Claims; token: Claims }) => Claims };
  events?: { signOut?: (message: object) => Promise<void> };
};
let COOKIE = "__Secure-authjs.session-token";
const raw = Symbol("raw");
let subs = 0;
const seal = (token: Claims, secret: string | string[]) => btoa(JSON.stringify([[secret].flat()[0], token]));
const open = (value: string, secret: string | string[]): Claims | null => {
  const [sealedWith, token] = JSON.parse(atob(value)) as [string, Claims];
  return [secret].flat().includes(sealedWith) ? token : null;
};
async function Auth(req: Request, c: never): Promise<unknown> {
  const config = c as LibraryConfig;
  const action = new URL(req.url).pathname.slice(config.basePath.length + 1).split("/")[0];
  const sealed = new RegExp(`${COOKIE}=([^;]+)`).exec(req.headers.get("cookie") ?? "")?.[1];
  const answer = (body: unknown, token?: Claims | null) =>
    new Response(JSON.stringify(body), { headers: token === undefined ? {} : { "set-cookie": token ? `${COOKIE}=${seal(token, config.secret)}; Path=/` : `${COOKIE}=; Max-Age=0` } });
  if (action === "callback") {
    const user = config.providers.at(-1)!.authorize();
    return answer({}, await config.callbacks.jwt({ token: { email: user.email, sub: `s${++subs}` }, user, account: { type: "credentials" }, trigger: "signIn" }));
  }
  const token = sealed ? open(sealed, config.secret) : null;
  if (action === "signout") {
    if (token) await config.events?.signOut?.({ token }).catch(() => {});
    return config.raw === raw ? { redirect: "/", cookies: [] } : answer({}, null);
  }
  if (!token) return sealed ? answer(null, null) : answer(null);
  const next = await config.callbacks.jwt({ token }).catch(() => null);
  if (!next) return answer(null, null);
  const session = { user: { email: next.email } };
  return answer(config.callbacks.session?.({ session, token: next }) ?? session, next);
}

/** The library's reader, stood in for. */
const getToken = (async ({ req, secret }: { req: { headers: Headers }; secret: string | string[] }) =>
  open(new RegExp(`${COOKIE}=([^;]+)`).exec(req.headers.get("cookie") ?? "")?.[1] ?? "", secret)) as unknown as LeftoverSignOutOptions["getToken"];

const files = (more: Record<string, string> = {}) =>
  Object.entries({
    "proxy.ts": 'import { auth } from "@/lib/auth/proxy-auth";',
    "lib/auth/index.ts": 'import NextAuth from "next-auth";\nimport { store } from "./store";\nexport const { auth } = NextAuth({});',
    "lib/auth/proxy-auth.ts": 'import NextAuth, { type NextAuthConfig } from "next-auth";\nexport const { auth } = NextAuth(authConfig("proxy")); // NextAuth(…) once',
    "app/layout.tsx": "<SessionWatch idleTimeoutSeconds={60 * 60} recheckOnRefusal secondsLeft={session.secondsLeft} />",
    ...more,
  }).map(([path, source]) => ({ path, source }));

type Break = {
  server?: Partial<EndedSessionsCheck>; endedSessions?: EndedSessionsCheck | "proxy" | null; proxyEnded?: "proxy" | "store" | null;
  store?: (real: EndedSessionStore) => EndedSessionStore; signOut?: "none" | "person"; secret?: string; proxySecret?: string | string[];
  other?: "unchecked"; session?: (args: { session: Claims; token: Claims }) => Claims; own?: (token: Claims, signingIn: boolean) => Claims | null;
  files?: Record<string, string>; POST?: EndedSessionsWiring["POST"]; leftover?: Partial<LeftoverSignOutOptions> | null;
};

/** A hub in miniature, right unless told otherwise. */
function hub(wrong: Break = {}): EndedSessionsWiring {
  let given: EndedSessionStore;
  let request: TestRequest = { headers: new Headers(), cookies: {} };
  let signOut = async (): Promise<unknown> => undefined;
  const forward: EndedSessionStore = { end: (rows) => given.end(rows), find: (keys) => given.find(keys) };
  const store = wrong.store?.(forward) ?? forward;
  const check: EndedSessionsCheck = { store, addresses: (t) => [t.email, t.altEmails], perRequest: () => request.headers, ...wrong.server };
  const setUp = (endedSessions?: EndedSessionsCheck | "proxy", secret?: string | string[]) => ({
    providers: [],
    ...(secret && { secret }),
    callbacks: {
      jwt: holdSignOut({ readCookie: (name) => request.cookies[name], endedSessions }, (args: { token: Claims; account?: object; profile?: Claims }) => {
        if (args.profile) args.token.altEmails = [args.profile.upn];
        return wrong.own ? wrong.own(args.token, !!args.account) : args.token;
      }),
      session: wrong.session ?? (({ session, token }: { session: Claims; token: Claims }) => withSecondsLeft(session, token)),
    },
  });
  const record = recordSignOut(store);
  const personWide = async () => void (await store.end([{ key: "person:pat@example.test", endedAt: new Date(Date.now()), reason: "signed-out" }]));
  return {
    config: {
      ...setUp(wrong.endedSessions === null ? undefined : (wrong.endedSessions ?? check), wrong.secret),
      events: wrong.signOut === "none" ? {} : { signOut: async (m: object) => { await record(m); if (wrong.signOut === "person") await personWide(); } },
    },
    proxy: setUp(wrong.proxyEnded === null ? undefined : wrong.proxyEnded === "store" ? check : "proxy", wrong.proxySecret ?? wrong.secret),
    ...(wrong.other && { others: { "the connector's set-up": setUp("proxy") } }),
    library: { Auth, raw, skipCSRFCheck: Symbol("skip") },
    POST: wrong.POST ?? signOutRoute({
      endSession: () => signOut(),
      ...(wrong.leftover !== null && { leftover: { getToken, secret: wrong.secret ?? "for-this-test-only", recordEnded: record, ...wrong.leftover } }),
    }).POST,
    setStore: (s) => void (given = s),
    setRequest: (r) => void (request = r),
    setSignOut: (s) => void (signOut = s),
    signIn: { user: { email: "pat@example.test" }, profile: { upn: "Pat.Upn@example.test" } },
    addresses: ["pat@example.test", "pat.upn@example.test"],
    files: files({ ...(wrong.other && { "lib/connector/auth-2.ts": 'import NextAuth from "next-auth";\nNextAuth({});' }), ...wrong.files }),
  };
}
const only = async (wrong: Break, ...words: RegExp[]) => {
  const issues = await endedSessionIssues(hub(wrong));
  expect(issues, issues.join("\n")).toHaveLength(words.length);
  words.forEach((word, i) => expect(issues[i]).toMatch(word));
};

describe("endedSessionIssues", () => {
  it("finds nothing in a hub that is wired, run after run", async () => {
    for (let i = 0; i < 3; i++) await only({});
    await only({ secret: "the hub's own" });
  });
  it("leaves the clock and the console as they were", async () => {
    const [now, error] = [Date.now, console.error];
    await endedSessionIssues(hub());
    expect([Date.now, console.error]).toEqual([now, error]);
  });
  it("one auth() that forgets the check, in a set-up of its own or by importing the proxy's", async () => {
    await only({ other: "unchecked" }, /^the connector's set-up never reads the list/);
    await only({ files: { "app/api/export/route.ts": 'import { auth } from "../../../lib/auth/proxy-auth";' } }, /^app\/api\/export\/route\.ts imports proxy-auth/);
    await only({ files: { "proxy.ts": 'import { auth } from "@/lib/auth";' } }, /^proxy\.ts does not import proxy-auth/, /^proxy\.ts imports auth, the server's set-up/);
  });
  it("the check not wired at all, or the proxy's half of it in the server", async () => {
    await only({ endedSessions: "proxy" }, /^the server's set-up never reads the list/);
    await only({ endedSessions: null }, /never reads the list/, /the server's set-up accepts a session seven days after/);
  });
  it("an answer kept between requests, by the store or by perRequest", async () => {
    const caching = (real: EndedSessionStore): EndedSessionStore => {
      const kept = new Map<string, ReturnType<EndedSessionStore["find"]>>();
      return { ...real, find: (keys) => kept.get(keys.join()) ?? (kept.set(keys.join(), real.find(keys)), kept.get(keys.join())!) };
    };
    const always = {};
    for (const wrong of [{ store: caching }, { server: { perRequest: () => always } }]) {
      const issues = await endedSessionIssues(hub(wrong));
      expect(issues[0]).toMatch(/still accepts a session after its Sign Out/);
      expect(issues[1]).toMatch(/still accepts a session of pat@example\.test after all/);
    }
  });
  it("a list read again and again in one request", async () => {
    await only({ server: { perRequest: () => ({}) } }, /reads the list 2 times in one request/);
  });
  it("a person-wide end that is swallowed, for every address or for one", async () => {
    const sessionsOnly = (real: EndedSessionStore): EndedSessionStore => ({
      ...real,
      find: async (keys) => (await real.find(keys)).filter((row) => row.key.startsWith("session:")),
    });
    await only({ store: sessionsOnly }, /session of pat@example\.test after all/, /session of pat\.upn@example\.test after all/);
    await only({ server: { addresses: (t) => [t.email] } }, /session of pat\.upn@example\.test after all/);
  });
  it("a failed read that signs people out, is hidden from the log, or is logged each time", async () => {
    const failing = (find: (real: EndedSessionStore, keys: readonly string[]) => ReturnType<EndedSessionStore["find"]>) => (real: EndedSessionStore): EndedSessionStore => ({ ...real, find: (keys) => find(real, keys) });
    const long = new Date(Date.now() + 1e12);
    await only({ store: failing((real, keys) => real.find(keys).catch(() => keys.map((key) => ({ key, endedAt: long })))) }, /signs people out when the list can't be read/, /logged once, not 0 times/);
    await only({ store: failing((real, keys) => real.find(keys).catch(() => [])) }, /logged once, not 0 times/);
    const noisy = failing((real, keys) => real.find(keys).catch((e) => { console.error("ended sessions could not be read", keys.join()); throw e; }));
    await only({ store: noisy }, /logged once, not 4 times/, /log names the person/);
  });
  it("Sign Out that records nothing, or ends more than this sign-in", async () => {
    await only({ signOut: "none" }, /^Sign Out records nothing/);
    await only({ signOut: "person" }, /^One Sign Out also ended the person's other sign-in/);
    await only({ POST: () => new Response(null, { status: 303 }) }, /^Sign Out records nothing/);
  });
  it("the second post of a held Sign Out that writes nothing on the list", async () => {
    const said = /^The second post of a held Sign Out writes nothing on the list/;
    await only({ leftover: { recordEnded: null } }, said);
    await only({ leftover: { recordEnded: async () => undefined } }, said);
    await only({ leftover: null }); // a route given no `leftover`: signOutHoldsIssues says so
  });
  it("a leftover the route can't open: the list was not checked, and it says so, whatever `recordEnded` is", async () => {
    const said = /^The second post of a held Sign Out was not taken for one, so what it writes on the list was not checked/;
    for (const recordEnded of [null, async () => undefined, undefined]) {
      for (const secret of ["another", undefined]) await only({ leftover: { secret, ...(recordEnded !== undefined && { recordEnded }) } }, said);
    }
  });
  it("a session cookie under a name the library's reader does not open: the name is given as a cause", async () => {
    const usual = COOKIE;
    COOKIE = "__Secure-next-auth.session-token";
    try {
      await only({}, /was not checked: .*or the session cookie has a name the library's reader does not open \(it opens authjs\.session-token/);
    } finally {
      COOKIE = usual;
    }
  });
  it("a cookie under a name of the hub's own stops the check at its sign-in, and the message names that cause", async () => {
    const usual = COOKIE;
    COOKIE = "__Secure-hub.session-token";
    try {
      expect(await endedSessionIssues(hub())).toEqual([expect.stringMatching(/sign-in was refused.*a name the library's reader does not open.*keep the library's own cookie name/)]);
    } finally {
      COOKIE = usual;
    }
  });
  it("a hub whose settings name no secret: sealed with AUTH_SECRET, as the library does", async () => {
    vi.stubEnv("AUTH_SECRET", "from the environment");
    try {
      await only({ leftover: { secret: "from the environment" } });
      await only({ leftover: { secret: "from the environment", recordEnded: null } }, /writes nothing on the list/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("Sign Out that fails with the list down", async () => {
    const right = hub();
    const POST: EndedSessionsWiring["POST"] = async (req) => {
      await right.POST(req);
      if (failing) throw new Error("x");
      return new Response(null, { status: 303 });
    };
    let failing = false;
    const wiring = { ...right, POST, setStore: (s: EndedSessionStore) => right.setStore({ find: s.find, end: (rows: readonly EndedSession[]) => s.end(rows).catch((e) => { failing = true; throw e; }) }) };
    expect(await endedSessionIssues(wiring)).toEqual([expect.stringMatching(/^Sign Out fails when the list can't be written/)]);
  });
  it("the proxy's set-up: reads the list, forgets the seven days, or seals with another key", async () => {
    await only({ proxyEnded: "store" }, /^The proxy's set-up reads the list/);
    await only({ proxyEnded: null }, /^The proxy's set-up accepts a session seven days after/);
    const issues = await endedSessionIssues(hub({ proxySecret: "another" }));
    expect(issues[0]).toMatch(/do not open each other's cookies/);
  });
  it("the sign-in's id handed to the browser", async () => {
    await only({ session: ({ session, token }) => ({ ...withSecondsLeft(session, token), id: token.sid }) }, /hands the sign-in's id to the browser/);
  });
  it("no re-check on the page after a refused call", async () => {
    await only({ files: { "app/layout.tsx": "<SessionWatch idleTimeoutSeconds={1} secondsLeft={s} />" } }, /^No <SessionWatch recheckOnRefusal>/);
    await only({ files: { "app/layout.tsx": "<SessionWatch recheckOnRefusal={ false } secondsLeft={s} />" } }, /^No <SessionWatch recheckOnRefusal>/);
    await only({ files: { "app/layout.tsx": "<SessionWatch secondsLeft={s} />{/* <SessionWatch recheckOnRefusal /> */}" } }, /^No <SessionWatch recheckOnRefusal>/);
    await only({ files: { "app/layout.tsx": "// <SessionWatch recheckOnRefusal />" } }, /^No <SessionWatch recheckOnRefusal>/);
    await only({ files: { "app/two/layout.tsx": "<SessionWatch secondsLeft={s} />" } }, /^No <SessionWatch recheckOnRefusal>/);
  });
  it("the seconds left dropped on the way to the page: by the session callback, in the wrong unit, or by a SessionWatch that is not given them", async () => {
    const said = /^The session does not say how long is left/;
    await only({ session: ({ session }) => session }, said);
    await only({ session: ({ session }) => ({ ...session, secondsLeft: null }) }, said);
    await only({ session: ({ session, token }) => ({ ...session, secondsLeft: withSecondsLeft({}, token).secondsLeft! * 1000 }) }, said);
    await only({ session: ({ session }) => ({ ...session, secondsLeft: 7 * 86_400 }) }, said);
    await only({ files: { "app/two/layout.tsx": "<SessionWatch recheckOnRefusal />" } }, /^A <SessionWatch> without secondsLeft/);
  });
  it("a set-up the check was not given, whatever the file calls it, and one that can't be counted", async () => {
    for (const source of [
      'import NextAuth from "next-auth";\nimport { authConfig } from "@/lib/auth/config";\nconst { auth } = NextAuth(authConfig("proxy"));',
      "import Make, { type Session } from 'next-auth'\nexport const x = Make ({})",
      'import { type Session, default as Other } from "next-auth";\nOther({});',
    ]) {
      await only({ files: { "app/api/x/route.ts": source } }, /^The source makes 3 sign-in set-ups .*app\/api\/x\/route\.ts.* was given 2: one that is not checked/);
    }
    for (const source of ['import type NextAuth from "next-auth";\nNextAuth(', '// import NextAuth from "next-auth"; NextAuth({})', "function NextAuth() {}\nNextAuth();"]) await only({ files: { "app/x.ts": source } });
    await only({ files: { "lib/auth/index.ts": "export const { auth } = makeAuth();" } }, /^The source makes 1 sign-in set-ups .* call NextAuth once for each/);
  });
  describe("a Prisma store's limits for the write", () => {
    const path = "lib/auth/ended-session-store.ts";
    const TYPE = 'import type { EndedSessionStore } from "@sequel/foundation/session/policy";\n';
    const store = (options: string, more = "", call = "$transaction(") =>
      `${TYPE}${more}\nexport const endedSessionStore: EndedSessionStore = { end: (rows) => prisma.${call}rows.flatMap((row) => [a({ x: ")" }), b(row, 1)]), ${options}) };`;
    const client = (options: string) => ({ "lib/db.ts": `new PrismaClient({ adapter, transactionOptions: { ${options} } });` });
    const both = "maxWait: 10_000, timeout: 15_000";
    const withPattern = (options: string) =>
      `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows.filter((r) => /\\)$/.test(r.key) && r.n / 2 > 1 / r.m).map((r) => { return /\\}/.test(r.key) ? a(r) : b(r); }), ${options}) };`;

    it.each<[string, Record<string, string>, string]>([
      ["no options", { [path]: store("") }, "maxWait is Prisma's own 2000 ms, timeout is Prisma's own 5000 ms"],
      ["only a comment", { [path]: store("// { timeout: 15_000 }\n") }, "maxWait is Prisma's own 2000 ms, timeout is Prisma's own 5000 ms"],
      ["declared and never passed", { [path]: store("", `const LATE_WRITE = { ${both} };`) }, "maxWait is Prisma's own 2000 ms, timeout is Prisma's own 5000 ms"],
      ["none, after a regular expression with a lone closing bracket", { [path]: withPattern("") }, "maxWait is Prisma's own 2000 ms, timeout is Prisma's own 5000 ms"],
      ["short ones, after such an expression", { [path]: withPattern("{ maxWait: 3000, timeout: 5000 }") }, "maxWait is 3000 ms, timeout is 5000 ms"],
      ["another long timeout in the file", { [path]: store("", "fetch(url, { timeout: 60_000, maxWait: 60_000 });") }, "maxWait is Prisma's own 2000 ms, timeout is Prisma's own 5000 ms"],
      ["typed, with none", { [path]: store("", "", "$transaction<Row, Row[]>(") }, "maxWait is Prisma's own 2000 ms, timeout is Prisma's own 5000 ms"],
      ["the function form", { [path]: `${TYPE}prisma.$transaction(async (tx) => { await tx.a(1, 2); }, { maxWait: 9000 });` }, "timeout is Prisma's own 5000 ms"],
      ["no longer wait for a connection", { [path]: store("{ timeout: 15_000 }") }, "maxWait is Prisma's own 2000 ms"],
      ["five seconds exactly", { [path]: store('{ "maxWait": 5000, timeout: 5_000 }') }, "maxWait is 5000 ms, timeout is 5000 ms"],
      ["its own short one, over a client's long one", { [path]: store("{ maxWait: 10_000, timeout: 4000 }"), ...client(both) }, "timeout is 4000 ms"],
      ["none, beside Prisma's generated client and its types", { [path]: store(""), "lib/generated/prisma/internal/prismaNamespace.ts": "export interface PrismaClientOptions {\n  transactionOptions?: {\n    maxWait?: number\n    timeout?: number\n  }\n}\n$transaction<R>(fn: X, options?: { maxWait?: number, timeout?: number }): R" }, "maxWait is Prisma's own 2000 ms, timeout is Prisma's own 5000 ms"],
      ["the client's, too short", { [path]: store(""), ...client("maxWait: 10_000, timeout: 5000") }, "timeout is 5000 ms"],
      ["a client that says nothing of it", { [path]: store("{ maxWait: 10_000 }"), ...client('isolationLevel: "Serializable"') }, "timeout is Prisma's own 5000 ms"],
      ["two calls, both short", { [path]: `${store("{ maxWait: 10_000, timeout: 5000 }")}\nprisma.$transaction([], { maxWait: 10_000, timeout: 300 });` }, "timeout is 5000 ms"],
    ])("reported: %s", async (_name, files, said) => {
      const [issue, ...rest] = await endedSessionIssues(hub({ files }));
      expect(rest).toEqual([]);
      expect(issue).toContain(`${path}: the write of an end is given up too soon (${said}).`);
    });
    it.each<[string, Record<string, string>]>([
      ["both as numbers", { [path]: store(`{ ${both} }`) }],
      ["a trailing comma", { [path]: store(`{ ${both}, },\n`) }],
      ["a sum", { [path]: store("{ maxWait: 10 * 1000, timeout: 15 * 1000 }") }],
      ["a conditional that ends in a short number", { [path]: store("{ maxWait: slow ? 60_000 : 5_000, timeout: slow ? 60_000 : 5_000 }") }],
      ["keys in brackets", { [path]: store("{ ['maxWait']: 10_000, ['timeout']: 15_000 }") }],
      ["getters", { [path]: store("{ get maxWait() { return 10_000; }, get timeout() { return 15_000; } }") }],
      ["a regular expression with a lone closing bracket before the options", { [path]: withPattern(`{ ${both} }`) }],
      ["shorthands", { [path]: store("{ maxWait, timeout }", "const timeout = 15_000, maxWait = 10_000;") }],
      ["a constant", { [path]: store("LATE_WRITE", `const LATE_WRITE = { ${both} };`) }],
      ["constants inside, and a spread", { [path]: store("{ maxWait: WAIT, timeout: LIMITS.write }"), "lib/b.ts": store("{ ...LATE }") }],
      ["the client's, as numbers and as a sum", { [path]: store(""), ...client("maxWait: 10_000, timeout: 20 * 1000") }],
      ["the client's, by name", { [path]: store(""), "lib/db.ts": "new PrismaClient({ adapter, transactionOptions });" }],
      ["an unrelated short timeout beside it", { [path]: store(`{ ${both} }`, "fetch(url, { timeout: 200 });") }],
      ["typed", { [path]: store(`{ ${both} }`, "", "$transaction<Row>(") }],
      ["not Prisma", { [path]: `${TYPE}export const s: EndedSessionStore = { end: (rows) => pool.query(sql) };` }],
      ["another file's transaction", { "lib/other.ts": "prisma.$transaction([])" }],
    ])("taken as right: %s", async (_name, files) => {
      await only({ files });
    });
    it.each<[string, Record<string, string>]>([
      ["a constant that is too short", { [path]: store("LATE", "const LATE = { timeout: 3000 };") }],
      ["a sum that is too short", { [path]: store("{ maxWait: 1 * 1000, timeout: 3 * 1000 }") }],
      ["a transaction in a helper's file", { [path]: `${TYPE}export const s: EndedSessionStore = { end: (rows) => writeAll(rows) };`, "lib/write-all.ts": "prisma.$transaction([])" }],
      ["a second transaction in the file that is right", { [path]: `${store("")}\nprisma.$transaction([], { ${both} });` }],
      ["one of two clients that is right", { [path]: store(""), ...client(both), "lib/db2.ts": "new PrismaClient({ transactionOptions: { timeout: 1000 } });" }],
    ])("known limits, named in ADOPTING.md step 7: %s", async (_name, files) => {
      await only({ files });
    });

    // Shapes the reader of v0.57.1 got wrong, each named for what it did with them.
    const raw = (first: string, options: string, more = "") => `${TYPE}${more}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(${first}, ${options}) };`;
    const short = "{ maxWait: 3000, timeout: 4000 }";
    const said = "maxWait is 3000 ms, timeout is 4000 ms";
    const owns = "maxWait is Prisma's own 2000 ms, timeout is Prisma's own 5000 ms";
    const afterIf = "rows.filter((r) => { if (r.key) /[)}]/.test(r.key); return true; })";
    it.each<[string, Record<string, string>, string]>([
      ["was silent: short ones under quoted keys in brackets", { [path]: store("{ ['maxWait']: 3000, [\"timeout\"]: 4000 }") }, said],
      ["was silent: short ones as an exponent and in hex", { [path]: store("{ maxWait: 3e3, timeout: 0xfa0 }") }, said],
      ["was silent: the same key twice, the later one short and in brackets", { [path]: store("{ maxWait: 10_000, timeout: 15_000, ['timeout']: 4000 }") }, "timeout is 4000 ms"],
      ["was silent: none, after a template string with // in it", { [path]: `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(rows.map((r) => q(\`http://x/\${r.key}\`))) };` }, owns],
      ["was silent: none, beside a string that names a call with long ones", { [path]: store("", 'const failed = "the $transaction(rows, { maxWait: 60_000, timeout: 60_000 }) failed";') }, owns],
      ["was silent: a client's short one under a quoted key", { [path]: store(""), "lib/db.ts": 'new PrismaClient({ adapter, "transactionOptions": { maxWait: 10_000, timeout: 3000 } });' }, "timeout is 3000 ms"],
      ["was silent: none, beside a string that names a client's long ones", { [path]: store(""), "lib/db.ts": 'export const note = "transactionOptions: { maxWait: 60_000, timeout: 60_000 }";' }, owns],
      ["gave 5000 for a number that is 2560 in base eight", { [path]: store("{ maxWait: 10_000, timeout: 05000 }") }, "timeout is 2560 ms"],
      ["gave Prisma's own: short ones after a pattern that follows if (…)", { [path]: raw(afterIf, short) }, said],
      ["gave Prisma's own: short ones between two divisions after TypeScript's !", { [path]: store("{ half: total! / 2, maxWait: 3000, timeout: 4000, third: total! / 3 }") }, said],
      ["gave Prisma's own: short ones between two divisions after .in and .of", { [path]: store("{ half: r.in / 2, maxWait: 3000, timeout: 4000, third: r.of / 3 }") }, said],
    ])("reported, and the reader of v0.57.1 %s", async (_name, files, words) => {
      const [issue, ...rest] = await endedSessionIssues(hub({ files }));
      expect(rest).toEqual([]);
      expect(issue).toContain(`${path}: the write of an end is given up too soon (${words}).`);
    });
    // …and shapes it read rightly, which must still be reported.
    it.each<[string, Record<string, string>, string]>([
      ["a typed return on the callback, short ones", { [path]: raw("async (tx): Promise<void> => { await tx.a(1, 2); }", "{ maxWait: 1000, timeout: 1000 }") }, "maxWait is 1000 ms, timeout is 1000 ms"],
      ["a typed return on the callback, none", { [path]: `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(async (tx): Promise<void> => { await tx.a(1, 2); }) };` }, owns],
      ["a type that names $transaction in angle brackets", { [path]: raw("rows", short, 'type Tx = Pick<PrismaClient, "$transaction">;\n') }, said],
      ["a pattern on the line after a block's closing brace", { [path]: raw("rows", short, "function plain(key: string) {\n  if (!key) {\n    return false;\n  }\n  /^[a-z]+$/.test(key) || fail(key);\n  return true;\n}\n") }, said],
      ["the type named only in a string", { [path]: `export const kind = "an EndedSessionStore";\nexport const s = { end: (rows) => prisma.$transaction(rows, ${short}) };` }, said],
      ["a client's short one inside a spread conditional", { [path]: store(""), "lib/db.ts": "new PrismaClient({ ...(slow ? { transactionOptions: { maxWait: 10_000, timeout: 3000 } } : {}) });" }, "timeout is 3000 ms"],
    ])("reported, as by the reader of v0.57.1: %s", async (_name, files, words) => {
      const [issue, ...rest] = await endedSessionIssues(hub({ files }));
      expect(rest).toEqual([]);
      expect(issue).toContain(`${path}: the write of an end is given up too soon (${words}).`);
    });
    it.each<[string, Record<string, string>]>([
      ["a spread for the call's arguments", { [path]: `${TYPE}export const s: EndedSessionStore = { end: (...args) => prisma.$transaction(...args) };` }],
      ["long ones after a pattern that follows if (…)", { [path]: raw(afterIf, `{ ${both} }`) }],
      ["long ones between two divisions after TypeScript's !", { [path]: store(`{ half: total! / 2, ${both}, third: total! / 3 }`) }],
      ["long ones between two divisions after .in and .of", { [path]: store(`{ half: r.in / 2, ${both}, third: r.of / 3 }`) }],
      ["a long one under a key written with an escape", { [path]: store("{ maxWait: 10_000, 'time\\u006fut': 15_000 }") }],
    ])("not reported, where the reader of v0.57.1 reported: %s", async (_name, files) => {
      await only({ files });
    });
  });
  it("known limits: two shapes of an unlisted set-up it does not see (ADOPTING.md step 7 names them; closing one changes both)", async () => {
    for (const source of [
      'import * as Library from "next-auth";\nLibrary.default({});',
      'import NextAuth from "next-auth";\nconst files = `app/*`;\nNextAuth({}); /* a comment */',
    ]) {
      await only({ files: { "app/api/x/route.ts": source } });
    }
  });
  it("a proxy that takes from both set-ups", async () => {
    for (const other of ["@/lib/auth", "./lib/auth/index", "./lib/auth/index.ts"]) {
      await only({ files: { "proxy.ts": `import { x } from "@/lib/auth/proxy-auth";\nimport { auth } from "${other}";` } }, /^proxy\.ts imports auth, the server's set-up/);
    }
    await only({ files: { "proxy.ts": 'import { auth } from "@/lib/auth/proxy-auth";\nimport type { Session } from "@/lib/auth";\nimport { y } from "@/lib/auth/is-public";' } });
  });
  it("a proxy that seals with a key only it can open again", async () => {
    await only({ proxySecret: ["another", "for-this-test-only"] }, /do not open each other's cookies/);
  });
  it("a sign-in refused after the person's sessions were ended", async () => {
    const keepsEnding = (real: EndedSessionStore): EndedSessionStore => ({
      ...real,
      find: async (keys) => (await real.find(keys)).map((row) => ({ ...row, endedAt: new Date(row.endedAt.getTime() + 2000) })),
    });
    const issues = await endedSessionIssues(hub({ store: keepsEnding }));
    expect(issues[0]).toBe("A sign-in by pat@example.test after their sessions were ended is refused.");
  });
  it("a session refused before its seven days are up", async () => {
    const sixDays = (token: Claims) => (Date.now() - (token.signedInAt as number) > 6 * 86_400_000 ? null : token);
    await only({ own: sixDays }, /^The proxy's set-up refuses a session a minute before/, /^the server's set-up refuses a session a minute before/);
  });
  it("a failed read that answers who is signed in and deletes the cookie all the same", async () => {
    const right = hub();
    let failed = false;
    const wiring: EndedSessionsWiring = {
      ...right,
      setStore: (s) => right.setStore({ ...s, find: (keys) => s.find(keys).catch((e) => { failed = true; throw e; }) }),
      library: {
        ...right.library,
        Auth: async (req, config) => {
          const answer = await Auth(req, config);
          return failed && answer instanceof Response ? new Response(await answer.text(), { headers: { "set-cookie": `${COOKIE}=; Max-Age=0` } }) : answer;
        },
      },
    };
    expect(await endedSessionIssues(wiring)).toEqual([expect.stringMatching(/signs people out when the list can't be read/)]);
  });
  it("never passes without checking: a refused test sign-in, or a session refused at once, is an issue", async () => {
    await only({ own: () => null }, /nothing was checked/);
    await only({ own: (token, signingIn) => (signingIn ? token : null) }, /refuses a session nobody ended/);
  });
});
