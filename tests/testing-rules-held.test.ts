import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { holdSignOut, recordSignOut, signInStartRoute, signOutRoute, withSecondsLeft, type EndedSessionStore, type EndedSessionsCheck } from "../session/policy";
import { blockingViolations, findBrokenLinks, formatBrokenLinks, formatViolations, isBrokenLink } from "../testing/a11y.mjs";
import { chromiumLaunchOptions } from "../testing/browser.mjs";
import { CLAUDE_MD_LIMIT_BYTES, claudeIndexLines, claudeMdIssues, splitClaudeMd } from "../testing/claude-md.mjs";
import { CLOCK_REASON_MIN_LENGTH, collectSourceFiles, findClockReads, findClockReadsInSource, findStaleClockAllowances, formatStaleClockAllowances } from "../testing/clock-guard.mjs";
import { findGoogleFontImports } from "../testing/fonts.mjs";
import { findUnlockedModelCalls, formatUnlockedModelCalls } from "../testing/model-lock.mjs";
import { collectSourceFiles as collectScrollerFiles, findUnpositionedScrollers } from "../testing/scrollers.mjs";
import { endedSessionIssues, type EndedSessionsWiring, type TestRequest } from "../testing/ended-sessions";
import { signInStartIssues, type SignInStartWiring } from "../testing/sign-in-start";

// Rules of the wiring checks in testing/ that the other tests run through
// without holding: each test here fails when its rule is taken out of the check
// (a condition removed, a limit moved by one). A check that passes a wrong
// wiring is off without a word, so what it refuses is held case by case.

// ---------------------------------------------------------------------------
// testing/sign-in-start. A hub in miniature, as in testing-sign-in-start.test.ts:
// `Auth` answers as the library's does in raw mode.

const HUB = "https://hub.example";
const ASKED_BACK = /callbackUrl=([^&]*)/;
type Config = { provider: string; authorize: string; fixed?: boolean; trustHost?: boolean; asks?: string };
const library = {
  raw: Symbol("raw"),
  skipCSRFCheck: Symbol("skip"),
  Auth: async (req: Request, config: never) => {
    const { provider, authorize, fixed, trustHost, asks = "/.well-known/openid-configuration" } = config as Config;
    const url = new URL(req.url);
    if (!trustHost) return Response.json({ message: "There was a problem with the server configuration." }, { status: 500 });
    const failed = Response.redirect(`${url.origin}/api/auth/error?error=Configuration`);
    if (!url.pathname.endsWith(`/signin/${provider}`)) return failed;
    const answer = fixed ? Response.json({ authorization_endpoint: `${authorize}/authorize` }) : await fetch(`${authorize}${asks}`).catch(() => null);
    if (!answer) return failed;
    const list = (await answer.json()) as { authorization_endpoint: string };
    const back = new URL(String((await req.formData()).get("callbackUrl")), url.origin).href;
    return {
      redirect: `${list.authorization_endpoint}?redirect_uri=${encodeURIComponent(`${url.origin}/api/auth/callback/${provider}`)}`,
      cookies: [{ name: "authjs.state", value: "x" }, { name: "__Secure-authjs.callback-url", value: back }],
    };
  },
};
const page = (field: string) => `export default function Page() {
  return <form method="post" action={SIGN_IN_START_PATH}>${field}<Button>Sign In</Button></form>;
}`;
const PAGE = page("<input type=\"hidden\" name={CALLBACK_URL_FIELD} value={back} />");

/** A hub wired as it should be, whose route's answer is changed on its way out by `change`. */
function hub(change: (answer: Response) => Response | Promise<Response> = (answer) => answer, config: Config = { provider: "idp", authorize: "https://login.idp.test/t" }, source = PAGE): SignInStartWiring {
  let signIn: Parameters<SignInStartWiring["setSignIn"]>[0];
  const { POST } = signInStartRoute({ signIn: (...args) => signIn(...args), provider: "idp", onError: () => {} });
  return {
    config,
    library,
    POST: async (req) => change(await POST(req)),
    setSignIn: (fn) => void (signIn = fn),
    files: [{ path: "app/auth/signin/page.tsx", source }],
  };
}
const goTo = (location: string) => new Response(null, { status: 303, headers: { location } });
const whereTo = (answer: Response) => answer.headers.get("location") ?? "";

describe("signInStartIssues: where a press must lead", () => {
  const toProvider = (answer: Response) => whereTo(answer).startsWith("https://login.idp.test/");
  const leadingTo = (location: string) => signInStartIssues(hub((answer) => (toProvider(answer) ? goTo(location) : answer)));
  const wrong = [expect.stringMatching(/^A press does not lead to the identity provider; it answered 303 /)];
  const callback = encodeURIComponent(`${HUB}/api/auth/callback/idp`);

  it("the identity provider, with the hub's own address to come back to: nothing is found", async () => {
    expect(await leadingTo(`https://login.idp.test/t/authorize?redirect_uri=${callback}`)).toEqual([]);
  });

  it("a page of the hub's own is not the identity provider, though it carries the address to come back to", async () => {
    expect(await leadingTo(`${HUB}/somewhere?redirect_uri=${callback}`)).toEqual(wrong);
  });

  it("another site that is not told to come back to the hub is not the identity provider for it", async () => {
    expect(await leadingTo("https://login.idp.test/t/authorize")).toEqual(wrong);
    expect(await leadingTo(`https://login.idp.test/t/authorize?redirect_uri=${encodeURIComponent("https://elsewhere.example/api/auth/callback/idp")}`)).toEqual(wrong);
  });
});

describe("signInStartIssues: where a failed start must lead", () => {
  const failedStart = (answer: Response) => whereTo(answer).includes("error=");
  const asked = (answer: Response) => ASKED_BACK.exec(whereTo(answer))![1];
  const landing = (on: (asked: string) => Response, config?: Config) => signInStartIssues(hub((answer) => (failedStart(answer) ? on(asked(answer)) : answer), config));
  const down = [expect.stringMatching(/^When the identity provider can't be reached the person must be back on the sign-in page, with an error and the page asked for; it answered /)];

  it("the sign-in page, with an error and the page asked for: nothing is found", async () => {
    expect(await landing((back) => goTo(`/auth/signin?error=Configuration&callbackUrl=${back}`))).toEqual([]);
    expect(await landing((back) => goTo(`${HUB}/auth/signin?callbackUrl=${back}&error=Other`))).toEqual([]);
  });

  it.each([
    ["the sign-in page with no error on it", (back: string) => goTo(`/auth/signin?callbackUrl=${back}`)],
    ["the sign-in page with an error and no page to come back to", () => goTo("/auth/signin?error=Configuration")],
    ["the sign-in page with an error and another page to come back to", () => goTo("/auth/signin?error=Configuration&callbackUrl=%2F")],
    ["another page of the hub, with both", (back: string) => goTo(`/problem?error=Configuration&callbackUrl=${back}`)],
    ["another site's sign-in page, with both", (back: string) => goTo(`https://elsewhere.example/auth/signin?error=Configuration&callbackUrl=${back}`)],
    ["nowhere at all", () => new Response(null, { status: 500 })],
    ["an address that is none", () => goTo("http://[not an address")],
  ])("%s is reported", async (_what, on) => {
    expect(await landing(on)).toEqual(down);
  });

  it("the same holds for a library that will not begin, the only failed start a provider with a written address can show", async () => {
    const fixed = { provider: "idp", authorize: "https://login.idp.test/t", fixed: true };
    expect(await landing((back) => goTo(`/auth/signin?callbackUrl=${back}`), fixed)).toEqual([
      expect.stringMatching(/^When the library can't start a sign-in the person must be back on the sign-in page, with an error and the page asked for; it answered 303 /),
    ]);
  });
});

describe("signInStartIssues: the identity provider's stand-in", () => {
  it("answers for the provider's address list and nothing else: a library that asks for more gets no answer", async () => {
    const issues = await signInStartIssues(hub(undefined, { provider: "idp", authorize: "https://login.idp.test/t", asks: "/userinfo" }));
    expect(issues).toEqual([expect.stringMatching(/^A press does not lead to the identity provider; /)]);
  });
});

describe("signInStartIssues: reading the form's field as it is written", () => {
  const reading = (field: string) => signInStartIssues(hub(undefined, undefined, page(field)));
  const NAMED = "name={CALLBACK_URL_FIELD} value={back}";

  it("an apostrophe inside a quoted attribute is part of it", async () => {
    expect(await reading(`<input type="hidden" title="where you're going" ${NAMED} />`)).toEqual([]);
    expect(await reading(`<input type="hidden" title='the "next" page' ${NAMED} />`)).toEqual([]);
  });

  it("braces inside braces are matched, so a > in an expression does not end the tag", async () => {
    expect(await reading(`<Hidden onReady={() => { if (a) { b(); } return c > d; }} ${NAMED} />`)).toEqual([]);
  });

  it("a quote written with a backslash inside a string does not end the string", async () => {
    expect(await reading(`<input type="hidden" title={"5\\""} ${NAMED} />`)).toEqual([]);
    expect(await reading(`<input type="hidden" title={'it\\'s'} ${NAMED} />`)).toEqual([]);
  });

  it("and a field read so that has no value is still reported", async () => {
    expect(await reading(`<input type="hidden" title="where you're going" data-x={{ a: "}" }} name={CALLBACK_URL_FIELD} value="" />`)).toEqual([expect.stringMatching(/CALLBACK_URL_FIELD input has no value/)]);
  });
});

describe("signInStartIssues: what it says of a route that throws", () => {
  const throwing = (thrown: unknown): SignInStartWiring => ({
    ...hub(),
    POST: () => {
      throw thrown;
    },
  });

  it("names the error, in words that read as a sentence", async () => {
    expect(await signInStartIssues(throwing(new Error("boom")))).toEqual([
      "A press never reached the hub's signIn (it answered with an error (boom)): build the route with signInStartRoute, and check setSignIn is what the route calls.",
    ]);
  });

  it("names what was thrown when it is no error", async () => {
    expect((await signInStartIssues(throwing("a word")))[0]).toContain("(it answered with an error (a word))");
  });
});

// ---------------------------------------------------------------------------
// testing/ended-sessions. A hub in miniature, as in testing-ended-sessions.test.ts:
// a small `Auth` that seals a session as JSON and does what the library does at
// a sign-in, at a session read and at a sign-out.

type Claims = Record<string, unknown>;
type LibraryConfig = {
  basePath: string; secret: string; raw?: symbol;
  providers: { id: string; authorize: () => { email: string } }[];
  callbacks: { jwt: (args: Claims) => Promise<Claims | null>; session?: (args: { session: Claims; token: Claims }) => Claims };
  events?: { signOut?: (message: object) => Promise<void> };
};
const COOKIE = "__Secure-authjs.session-token";
const raw = Symbol("raw");
let subs = 0;
async function Auth(req: Request, c: never): Promise<unknown> {
  const config = c as LibraryConfig;
  const action = new URL(req.url).pathname.slice(config.basePath.length + 1).split("/")[0];
  const sealed = new RegExp(`${COOKIE}=([^;]+)`).exec(req.headers.get("cookie") ?? "")?.[1];
  const answer = (body: unknown, token?: Claims | null) =>
    new Response(JSON.stringify(body), { headers: token === undefined ? {} : { "set-cookie": token ? `${COOKIE}=${btoa(JSON.stringify(token))}; Path=/` : `${COOKIE}=; Max-Age=0` } });
  if (action === "callback") {
    const user = config.providers.at(-1)!.authorize();
    return answer({}, await config.callbacks.jwt({ token: { email: user.email, sub: `s${++subs}` }, user, account: { type: "credentials" }, trigger: "signIn" }));
  }
  const token = sealed ? (JSON.parse(atob(sealed)) as Claims) : null;
  if (action === "signout") {
    if (token) await config.events?.signOut?.({ token }).catch(() => {});
    return config.raw === raw ? { redirect: "/", cookies: [] } : answer({}, null);
  }
  if (!token) return answer(null);
  const next = await config.callbacks.jwt({ token }).catch(() => null);
  if (!next) return answer(null, null);
  const session = { user: { email: next.email } };
  return answer(config.callbacks.session?.({ session, token: next }) ?? session, next);
}

type Session = (args: { session: Claims; token: Claims }) => Claims;
/** A hub wired as it should be, but for the session callback and the source files it is given. */
function endedHub({ session, files = {} }: { session?: Session; files?: Record<string, string> } = {}): EndedSessionsWiring {
  let given: EndedSessionStore;
  let request: TestRequest = { headers: new Headers(), cookies: {} };
  let signOut = async (): Promise<unknown> => undefined;
  const store: EndedSessionStore = { end: (rows) => given.end(rows), find: (keys) => given.find(keys) };
  const check: EndedSessionsCheck = { store, addresses: (t) => [t.email], perRequest: () => request.headers };
  const setUp = (endedSessions: EndedSessionsCheck | "proxy") => ({
    providers: [],
    callbacks: {
      jwt: holdSignOut({ readCookie: (name) => request.cookies[name], endedSessions }, ({ token }: { token: Claims; account?: object }) => token),
      session: session ?? (({ session, token }: { session: Claims; token: Claims }) => withSecondsLeft(session, token)),
    },
  });
  return {
    config: { ...setUp(check), events: { signOut: recordSignOut(store) } },
    proxy: setUp("proxy"),
    library: { Auth, raw, skipCSRFCheck: Symbol("skip") },
    POST: signOutRoute({ endSession: () => signOut() }).POST,
    setStore: (s) => void (given = s),
    setRequest: (r) => void (request = r),
    setSignOut: (s) => void (signOut = s),
    signIn: { user: { email: "person@example.test" } },
    addresses: ["person@example.test"],
    files: Object.entries({
      "proxy.ts": 'import { auth } from "@/lib/auth/proxy-auth";',
      "lib/auth/index.ts": 'import NextAuth from "next-auth";\nexport const { auth } = NextAuth({});',
      "lib/auth/proxy-auth.ts": 'import NextAuth from "next-auth";\nexport const { auth } = NextAuth(authConfig("proxy"));',
      "app/layout.tsx": "<SessionWatch idleTimeoutSeconds={60 * 60} recheckOnRefusal secondsLeft={session.secondsLeft} />",
      ...files,
    }).map(([path, source]) => ({ path, source })),
  };
}

describe("endedSessionIssues: what the page is told a minute before the seven days are up", () => {
  const telling = (secondsLeft: number) => endedSessionIssues(endedHub({ session: ({ session }) => ({ ...session, secondsLeft }) }));
  const said = [expect.stringMatching(/^The session does not say how long is left before its seven days are up/)];

  it("finds nothing in the hub these tests start from", async () => {
    expect(await endedSessionIssues(endedHub())).toEqual([]);
  });

  it("from one second to sixty is a count of seconds", async () => {
    expect(await telling(1)).toEqual([]);
    expect(await telling(60)).toEqual([]);
  });

  it("none left, or more than the minute there is, is another unit or a wrong sum: reported", async () => {
    expect(await telling(0)).toEqual(said);
    expect(await telling(-30)).toEqual(said);
    expect(await telling(61)).toEqual(said);
  });
});

describe("endedSessionIssues: reading the hub's source", () => {
  it("any file but the proxy may import the server's set-up: that is what it is for", async () => {
    expect(await endedSessionIssues(endedHub({ files: { "app/page.tsx": 'import { auth } from "@/lib/auth";', "lib/people.ts": 'import { auth } from "./auth/index";' } }))).toEqual([]);
  });

  it("a source that makes no set-up at all is told so in words", async () => {
    const none = { "lib/auth/index.ts": "export const { auth } = makeAuth();", "lib/auth/proxy-auth.ts": "export const { auth } = makeAuth();" };
    expect(await endedSessionIssues(endedHub({ files: none }))).toEqual([
      expect.stringMatching(/^The source makes 0 sign-in set-ups with NextAuth\(…\) \(none\) and this check was given 2: call NextAuth once for each set-up/),
    ]);
  });
});

describe("endedSessionIssues: reading a store's write as it is written", () => {
  const path = "lib/auth/ended-session-store.ts";
  const TYPE = 'import type { EndedSessionStore } from "@sequel/foundation/session/policy";\n';
  const store = (write: string, options: string) => `${TYPE}export const s: EndedSessionStore = { end: (rows) => prisma.$transaction(${write}, ${options}) };`;
  const SHORT = "{ maxWait: 3000, timeout: 5000 }";
  const reported = [expect.stringContaining(`${path}: the write of an end is given up too soon (maxWait is 3000 ms, timeout is 5000 ms).`)];
  const reading = (write: string, options = SHORT) => endedSessionIssues(endedHub({ files: { [path]: store(write, options) } }));

  it("a slash that divides is not the start of a pattern, whatever stands between two of them", async () => {
    expect(await reading("rows.map((row) => { const half = row.n / 2; if (half) { return row.m / 2; } return 0; })")).toEqual(reported);
  });

  it("a string is passed over whole: its brackets and commas are not the code's", async () => {
    expect(await reading('rows.map((row) => log("ended, (so far", row))')).toEqual(reported);
    expect(await reading("rows.map((row) => log('one) and, two', row))")).toEqual(reported);
  });

  it("a quote written with a backslash does not end the string", async () => {
    expect(await reading('rows.map((row) => log("(no, said \\"" + row.key))')).toEqual(reported);
  });

  it("and the same writes with limits that are long enough are taken as right", async () => {
    const LONG = "{ maxWait: 10_000, timeout: 15_000 }";
    expect(await reading("rows.map((row) => { const half = row.n / 2; if (half) { return row.m / 2; } return 0; })", LONG)).toEqual([]);
    expect(await reading('rows.map((row) => log("ended, (so far", row))', LONG)).toEqual([]);
    expect(await reading('rows.map((row) => log("(no, said \\"" + row.key))', LONG)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// testing/clock-guard

describe("the clock guard: a format that names its zone", () => {
  const RULE = "a locale format with no timeZone";
  const rules = (source: string) => findClockReadsInSource(source).map(({ line, rule }) => [line, rule]);

  it("a timeZone named after the call has ended is not the call's: the call is still reported", () => {
    expect(rules('const day = at.toLocaleDateString();\nconst options = { timeZone: "UTC" };')).toEqual([[1, RULE]]);
    expect(rules('const day = at.toLocaleDateString("en-US"); log(timeZone);')).toEqual([[1, RULE]]);
  });

  it("the call runs to its own closing bracket, past the brackets inside it", () => {
    expect(rules('const day = at.toLocaleDateString(locale(person), { timeZone: zoneOf(person) });')).toEqual([]);
    expect(rules('const day = new Intl.DateTimeFormat(pick(a, (b)), { timeZone: "UTC" }).format(at);')).toEqual([]);
  });

  it("a read on the second line of a file that opens with an empty line is reported on line 2", () => {
    expect(rules("\nconst year = at.getFullYear();")).toEqual([[2, "a Date's local or UTC parts"]]);
  });
});

describe("the clock guard: a hub's own rules and exceptions", () => {
  const file = (source: string, path = "lib/a.ts") => ({ path, source });

  it("an extra rule may already look everywhere in a file, or not: both are run over the whole file", () => {
    const source = "moment(a);\nmoment(b);";
    for (const pattern of [/\bmoment\(/, /\bmoment\(/g, /\bmoment\(/gi]) {
      expect(findClockReadsInSource(source, { extraRules: [{ name: "moment", pattern }] }).map(({ line }) => line)).toEqual([1, 2]);
    }
  });

  it.each([
    ["nothing", null],
    ["a name that is no text", { name: 5, pattern: /x/ }],
    ["no name", { pattern: /x/ }],
    ["a pattern that is text", { name: "x", pattern: "x" }],
  ])("an extra rule that is %s is refused in words", (_what, rule) => {
    expect(() => findClockReadsInSource("", { extraRules: [rule as never] })).toThrow("clock-guard: an extra rule needs a name and a RegExp pattern");
  });

  it.each([
    ["nothing", null],
    ["a path that is no text", { path: 5 }],
    ["an empty path", { path: "" }],
  ])("an exception that is %s is refused in words", (_what, entry) => {
    expect(() => findClockReads([], { allow: [entry as never] })).toThrow("clock-guard: every allow entry needs a path");
    expect(() => findStaleClockAllowances([], [entry as never])).toThrow("clock-guard: every allow entry needs a path");
  });

  it.each([["a number", 5], ["empty", ""], ["a list", ["getFullYear"]]])("an exception whose snippet is %s is refused: leaving it out is how a whole file is allowed", (_what, snippet) => {
    expect(() => findClockReads([], { allow: [{ path: "lib/a.ts", snippet: snippet as never, reason: "x" }] })).toThrow("clock-guard: the allow entry for lib/a.ts has an empty snippet");
  });

  it("a reason of twenty characters is a reason; one of nineteen is not", () => {
    expect(CLOCK_REASON_MIN_LENGTH).toBe(20);
    const files = [file("const year = at.getFullYear();")];
    const stale = (reason: string) => findStaleClockAllowances(files, [{ path: "lib/a.ts", snippet: "getFullYear", reason }]).map(({ problem }) => problem);
    expect(stale("x".repeat(20))).toEqual([]);
    expect(stale(`  ${"x".repeat(19)}  `)).toEqual(["no-reason"]);
  });

  it("an exception for a whole file is in use while the file is there, whether or not a line of it is reported", () => {
    const whole = { path: "lib/a.ts", reason: "the hub's own date helpers, where a date is read on purpose" };
    expect(findStaleClockAllowances([file("export const nothing = 1;")], [whole])).toEqual([]);
    expect(findStaleClockAllowances([file("export const nothing = 1;", "lib/b.ts")], [whole])).toEqual([{ ...whole, problem: "stale" }]);
  });

  it("one stale exception is reported, by its file alone when it covers the whole file", () => {
    expect(formatStaleClockAllowances([{ path: "lib/a.ts", reason: "x", problem: "stale" }])).toBe("stale exception (it covers no flagged line; remove it): lib/a.ts");
    expect(formatStaleClockAllowances([{ path: "lib/a.ts", snippet: "getDate", reason: "x", problem: "no-reason" }])).toBe(
      "exception without a written reason of at least 20 characters: lib/a.ts: getDate",
    );
  });

  it("reads only the kinds of file it is asked for", () => {
    const paths = collectSourceFiles(process.cwd(), ["testing"], [".mjs"]).map(({ path }) => path);
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.filter((path) => !path.endsWith(".mjs"))).toEqual([]);
    expect(collectSourceFiles(process.cwd(), ["testing"]).some(({ path }) => path.endsWith(".ts"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// testing/a11y

describe("the accessibility report", () => {
  const violation = (id: string, impact: string | undefined, nodes = 1) => ({
    id,
    impact,
    help: `Fix ${id}`,
    helpUrl: `https://rules.example/${id}`,
    nodes: Array.from({ length: nodes }, (_, i) => ({ target: [`#el-${i + 1}`] })),
  });

  it("a hub may say which impacts fail its build", () => {
    const results = { violations: [violation("a", "moderate"), violation("b", "serious"), violation("c", "minor")] };
    expect(blockingViolations(results as never, { impacts: ["moderate", "minor"] }).map(({ id }) => id)).toEqual(["a", "c"]);
    expect(blockingViolations(results as never).map(({ id }) => id)).toEqual(["b"]);
  });

  it("names each rule's impact, and says so when there is none", () => {
    const report = formatViolations([violation("color-contrast", "serious"), violation("odd-one", undefined)] as never, "home");
    expect(report.split("\n")).toEqual([
      "home: 2 blocking accessibility issue(s)",
      "- [serious] color-contrast: Fix color-contrast (https://rules.example/color-contrast)",
      "    at #el-1",
      "- [unknown] odd-one: Fix odd-one (https://rules.example/odd-one)",
      "    at #el-1",
    ]);
  });

  it("lists the first five elements of a rule and counts the rest; five are listed with nothing more said", () => {
    const six = formatViolations([violation("label", "critical", 6)] as never).split("\n").slice(2);
    expect(six).toEqual(["    at #el-1", "    at #el-2", "    at #el-3", "    at #el-4", "    at #el-5", "    …and 1 more"]);
    const five = formatViolations([violation("label", "critical", 5)] as never).split("\n").slice(2);
    expect(five).toEqual(["    at #el-1", "    at #el-2", "    at #el-3", "    at #el-4", "    at #el-5"]);
  });
});

describe("the link check", () => {
  it("a link is broken from 400 up, when it got no answer, and when the request failed whatever status it shows", () => {
    expect(isBrokenLink({ url: "/a", status: 399 })).toBe(false);
    expect(isBrokenLink({ url: "/a", status: 400 })).toBe(true);
    expect(isBrokenLink({ url: "/a", status: 0 })).toBe(true);
    expect(isBrokenLink({ url: "/a", status: 200, error: "the connection was reset" })).toBe(true);
    expect(isBrokenLink({ url: "/a", status: 200 })).toBe(false);
    expect(isBrokenLink({ url: "/a", status: 1 })).toBe(false);
  });

  it("every link is asked for, the first one too", async () => {
    const asked: string[] = [];
    const broken = await findBrokenLinks(["/first", "/second", "/third"], async (url) => (asked.push(url), { status: url === "/first" ? 404 : 200 }));
    expect(asked).toEqual(["/first", "/second", "/third"]);
    expect(broken).toEqual([{ url: "/first", status: 404 }]);
  });

  it("four are asked for at a time unless the hub says otherwise", async () => {
    const most = async (options?: { concurrency: number }) => {
      let now = 0;
      let peak = 0;
      const fetcher = async () => {
        peak = Math.max(peak, ++now);
        await new Promise((resolve) => setTimeout(resolve, 1));
        now--;
        return { status: 200 };
      };
      await findBrokenLinks(Array.from({ length: 12 }, (_, i) => `/page-${i}`), fetcher, options);
      return peak;
    };
    expect(await most()).toBe(4);
    expect(await most({ concurrency: 2 })).toBe(2);
  });

  it("a request that throws is a broken link with no status, named by what was thrown", async () => {
    const broken = await findBrokenLinks(["/a", "/b"], async (url) => {
      throw url === "/a" ? new Error("the connection was reset") : "a word";
    });
    expect(broken).toEqual([
      { url: "/a", status: 0, error: "the connection was reset" },
      { url: "/b", status: 0, error: "a word" },
    ]);
  });

  it("the report gives a broken link's status, or why its request failed", () => {
    expect(formatBrokenLinks([{ url: "/a", status: 404 }, { url: "/b", status: 0, error: "the connection was reset" }], "/home").split("\n")).toEqual([
      "/home: 2 broken link(s)",
      "- /a → 404",
      "- /b → failed (the connection was reset)",
    ]);
  });
});

// ---------------------------------------------------------------------------
// testing/browser

describe("the browser a suite launches", () => {
  it("with the pinned build there, nothing is added to a hub's own launch options, not even an empty executablePath", () => {
    const options = chromiumLaunchOptions("/pinned/chromium", { env: {}, exists: (path: string) => path === "/pinned/chromium" });
    expect(Object.keys(options)).toEqual([]);
    expect({ executablePath: "/the/hub's/own", ...options }).toEqual({ executablePath: "/the/hub's/own" });
  });
});

// ---------------------------------------------------------------------------
// testing/fonts

describe("the Google-font check: reading a file as it is written", () => {
  const lines = (source: string) => findGoogleFontImports([{ path: "app/layout.tsx", source }]).map(({ line }) => line);
  const IMPORT = 'import { Inter } from "next/font/google";';

  it("an import after a comment in stars is found, also after an empty one", () => {
    expect(lines(`/* the body face */\n${IMPORT}`)).toEqual([2]);
    expect(lines(`/**/ ${IMPORT} /* and more */`)).toEqual([1]);
  });

  it("a comment in stars that never closes runs to the end of the file", () => {
    expect(lines(`/* not yet:\n${IMPORT}`)).toEqual([]);
  });

  it("two slashes after a colon are an address, not a comment: an import later on that line is found", () => {
    expect(lines('const link = <a>https://fonts.example</a>; const face = import("next/font/google");')).toEqual([1]);
  });

  it("a line number counts an empty first line", () => {
    expect(lines(`\n${IMPORT}`)).toEqual([2]);
  });

  it("a module written with a backslash before a character is that character", () => {
    expect(lines('import { Inter } from "next/font\\/google";')).toEqual([1]);
  });

  it("a quoted string that never closes ends with its line: an import on the next line is found", () => {
    expect(lines(`const broken = "oops\n${IMPORT}`)).toEqual([2]);
  });

  it("a template over several lines that quotes an import is text", () => {
    expect(lines(`const doc = \`\n${IMPORT}\n\`;`)).toEqual([]);
  });

  it("a string that quotes an import in the other kind of quotes is text", () => {
    expect(lines(`const hint = "import { Inter } from 'next/font/google'";`)).toEqual([]);
  });

  it("a template with a computed part is passed over: what it comes to can't be told", () => {
    expect(lines("const face = import(`next/font/google/${name}`);")).toEqual([]);
  });

  it("but a dollar or a brace alone computes nothing, and nothing is computed in plain quotes", () => {
    expect(lines("const face = import(`next/font/google/$name`);")).toEqual([1]);
    expect(lines("const face = import(`next/font/google/a{b}`);")).toEqual([1]);
    expect(lines('const face = require("next/font/google/${name}");')).toEqual([1]);
  });

  it("a hit carries its own line of the file, whole and trimmed, and nothing of the lines around it", () => {
    const source = `"use client";\n  ${IMPORT}  \nconst inter = Inter({ subsets: ["latin"] });\n`;
    expect(findGoogleFontImports([{ path: "app/layout.tsx", source }])).toEqual([{ path: "app/layout.tsx", line: 2, module: "next/font/google", statement: IMPORT }]);
    expect(findGoogleFontImports([{ path: "app/layout.tsx", source: IMPORT }])).toEqual([{ path: "app/layout.tsx", line: 1, module: "next/font/google", statement: IMPORT }]);
  });
});

// ---------------------------------------------------------------------------
// testing/model-lock

describe("the model lock's scan: what is code and what is not", () => {
  const CALL = "await client.messages.create({ model: picked, max_tokens: 1, messages });";
  const lines = (source: string) => findUnlockedModelCalls([{ path: "lib/llm/x.ts", source }]).map(({ line }) => line);

  it("a slash that divides, or a star that multiplies, opens no comment: a bare call later on is still reported", () => {
    expect(lines(`const half = total / 2; ${CALL}`)).toEqual([1]);
    expect(lines(`const area = wide * high;\n${CALL}`)).toEqual([2]);
  });

  it("a comment after two slashes ends with its line", () => {
    expect(lines(`// the summary\n${CALL}`)).toEqual([2]);
  });

  it("a comment in stars ends where it closes, also an empty one; one that never closes runs to the end", () => {
    expect(lines(`/* the summary */ ${CALL}`)).toEqual([1]);
    expect(lines(`/**/ ${CALL} /* done */`)).toEqual([1]);
    expect(lines(`/* not yet:\n${CALL}`)).toEqual([]);
  });

  it("a call quoted in a string of either kind, or in a template over several lines, is text", () => {
    expect(lines(`const hint = 'by hand: ${CALL}';`)).toEqual([]);
    expect(lines(`const hint = "by hand: ${CALL}";`)).toEqual([]);
    expect(lines(`const hint = \`by hand:\n${CALL}\n\`;`)).toEqual([]);
  });

  it("an empty string or template hides nothing after it", () => {
    expect(lines(`const none = ""; ${CALL}`)).toEqual([1]);
    expect(lines(`const none = ''; ${CALL}`)).toEqual([1]);
    expect(lines(`const none = \`\`; ${CALL}`)).toEqual([1]);
  });

  it("a string or template of any length ends at its own closing mark, and a comment over several lines keeps the lines' numbers", () => {
    expect(lines(`const kind = \`abc\`; ${CALL}`)).toEqual([1]);
    expect(lines(`const kind = \`abcd\`; ${CALL}`)).toEqual([1]);
    expect(lines(`const kind = "abc"; ${CALL}`)).toEqual([1]);
    expect(lines(`/* one\n   two\n   three */\n${CALL}`)).toEqual([4]);
  });

  it("a quote written with a backslash does not end its string, and a backslash written twice does not hide the quote that does", () => {
    expect(lines(`const hint = "say \\" ${CALL} \\" by hand";`)).toEqual([]);
    expect(lines(`const hint = \`say \\\` ${CALL} \\\` by hand\`;`)).toEqual([]);
    expect(lines(`const slash = "\\\\"; ${CALL}`)).toEqual([1]);
    expect(lines(`const slash = \`\\\\\`; ${CALL}`)).toEqual([1]);
  });

  it("an apostrophe in words on a page blanks its own line at most: a call on the next line is reported", () => {
    expect(lines(`const note = <p>Don't</p>;\n${CALL}`)).toEqual([2]);
  });
});

describe("the model lock's scan: the lock's callback and the request it builds", () => {
  const reasons = (source: string) => findUnlockedModelCalls([{ path: "lib/llm/x.ts", source }]).map(({ reason }) => reason);
  const locked = (request: string, callback = "(model) =>") => `await withModelFallback(primary, ${callback} client.messages.create(${request}));`;

  it("a callback written with no brackets round its parameter is read like one with them", () => {
    expect(reasons(locked("{ model, max_tokens: 1, messages }", "model =>"))).toEqual([]);
    expect(reasons(locked("{ model: m, max_tokens: 1, messages }", "async m =>"))).toEqual([]);
  });

  it("a request written with no spaces is read as it is", () => {
    expect(reasons(locked("{max_tokens:1,model,messages}"))).toEqual([]);
  });

  it("a model key inside something the request holds is not the request's own", () => {
    expect(reasons(locked("{ model, max_tokens: 1, messages: build({ notes, model: other }) }"))).toEqual([]);
    expect(reasons(locked("{ model, max_tokens: 1, messages: [first, { role, model: other }] }"))).toEqual([]);
  });

  it("a request that is not written out as one object can't be vouched for", () => {
    const NOT_FROM_LOCK = ["model-not-from-lock"];
    expect(reasons(locked(""))).toEqual(NOT_FROM_LOCK);
    expect(reasons(locked("request"))).toEqual(NOT_FROM_LOCK);
    expect(reasons(locked("{ model, max_tokens: 1, messages } || request"))).toEqual(NOT_FROM_LOCK);
  });

  it("a conditional spread after the model is let through only when neither branch can set a model", () => {
    const after = (spread: string) => reasons(locked(`{ model, max_tokens: 1, messages, ${spread} }`));
    expect(after("...(tools ? { tools, tool_choice } : {})")).toEqual([]);
    expect(after("...(tools ? { tools } : { model: other })")).toEqual(["model-not-from-lock"]);
    expect(after("...(tools ? { tools } : rest)")).toEqual(["model-not-from-lock"]);
    expect(after("...(tools ? { tools, ...rest } : {})")).toEqual(["model-not-from-lock"]);
    expect(after("...(tools ? { tools, [key]: other } : {})")).toEqual(["model-not-from-lock"]);
    expect(after('...(tools ? { tools, "model": other } : {})')).toEqual(["model-not-from-lock"]);
  });

  it("a bare call before a lock is outside it, as one after it is", () => {
    expect(reasons(`await client.messages.create({ model: picked, max_tokens: 1, messages });\n${locked("{ model, max_tokens: 1, messages }")}`)).toEqual(["outside-lock"]);
  });

  it("a callback that is not an arrow gives the scan no parameter to follow: its call can't be vouched for, and nothing is thrown", () => {
    expect(reasons("await withModelFallback(primary, function (model) { return client.messages.create({ model, max_tokens: 1, messages }); });")).toEqual(["model-not-from-lock"]);
  });

  it("a reviewed exception for a file covers every kind of hit in it", () => {
    const allow = { "lib/llm/x.ts": "reviewed: the vendor's own example, never run" };
    const allowed = (source: string, options: object = {}) => findUnlockedModelCalls([{ path: "lib/llm/x.ts", source }], { allow, ...options });
    expect(allowed("const send = client.messages.create;")).toEqual([]);
    expect(allowed("const { create } = client.messages;")).toEqual([]);
    expect(allowed("const all = client.messages;\nawait all.create(request);")).toEqual([]);
    expect(allowed("await traced(primary, (model) => run(model));", { lockWrappers: ["traced"] })).toEqual([]);
    // Without it each of them is a hit.
    for (const source of ["const send = client.messages.create;", "const { create } = client.messages;", "const all = client.messages;\nawait all.create(request);"]) expect(reasons(source), source).toEqual(["outside-lock"]);
  });

  it("a call on the second line of a file that opens with an empty line is reported on line 2", () => {
    expect(findUnlockedModelCalls([{ path: "lib/llm/x.ts", source: "\nawait client.messages.create({ model: picked, max_tokens: 1, messages });" }]).map(({ line }) => line)).toEqual([2]);
  });
});

describe("the model lock's scan: its report", () => {
  const BARE = "await client.messages.create({ model: picked, max_tokens: 1, messages });";

  it("hits come by file, then by line, however the files were handed over and whatever kind each hit is", () => {
    const hits = findUnlockedModelCalls([
      { path: "lib/b.ts", source: BARE },
      { path: "lib/a.ts", source: `${BARE}\nconst send = client.messages.create;\n${BARE}` },
    ]);
    expect(hits.map(({ path, line }) => `${path}:${line}`)).toEqual(["lib/a.ts:1", "lib/a.ts:2", "lib/a.ts:3", "lib/b.ts:1"]);
  });

  it("each kind of hit is told in its own words", () => {
    const hit = (reason: string) => ({ path: "lib/a.ts", line: 3, call: "client.messages.create(", reason });
    const told = (reason: string) => formatUnlockedModelCalls([hit(reason)] as never).split("\n")[1];
    expect(told("outside-lock")).toBe("lib/a.ts:3 client.messages.create( is not inside withModelFallback(…) — the model lock never sees it");
    expect(told("wrapper-not-locked")).toContain("is listed in lockWrappers, but no scanned file defines it handing its callback to withModelFallback(primary, call)");
    expect(told("model-not-from-lock")).toContain("sets its model from something other than the lock's callback parameter");
  });
});

describe("the model lock's scan: a hub's own wrapper", () => {
  const use = { path: "lib/llm/assist.ts", source: 'await traced("assist", primary, (model) => client.messages.create({ model, max_tokens: 1, messages }));' };
  const scan = (wrapper: string) => findUnlockedModelCalls([{ path: "lib/llm/traced.ts", source: wrapper }, use], { lockWrappers: ["traced"] }).map(({ reason }) => reason);
  const FORWARDS = "{ return withModelFallback(primary, call); }";

  it("is accepted when it hands its callback on, whatever its return type is written as", () => {
    expect(scan(`export function traced<T>(name: string, primary: string, call: (model: string) => Promise<T>) ${FORWARDS}`)).toEqual([]);
    expect(scan(`export function traced<T>(name: string, primary: string, call: (model: string) => Promise<T>): Promise<{ result: T }> ${FORWARDS}`)).toEqual([]);
    expect(scan(`export function traced<T>(name: string, primary: string, call: (model: string) => Promise<T>): { result: Promise<T> } ${FORWARDS}`)).toEqual([]);
    expect(scan(`export function traced<T>(name: string, primary: string, call: (model: string) => Promise<T>): Promise<() => { result: T }> ${FORWARDS}`)).toEqual([]);
  });

  it("a signature with no body before the definition is passed over, and the definition is read", () => {
    const signature = "export function traced<T>(name: string, primary: string, call: (model: string) => Promise<T>): Promise<T>;";
    expect(scan(`${signature}\nexport function traced(name: string, primary: string, call: (model: string) => Promise<unknown>) ${FORWARDS}`)).toEqual([]);
  });

  it("one that takes nothing hands nothing on: every use of it is reported, and nothing is thrown", () => {
    expect(scan("export function traced() { return withModelFallback(primary, call); }")).toEqual(["wrapper-not-locked", "outside-lock"]);
  });

  it("only its own body counts: another function in the file that hands a callback on says nothing of it", () => {
    const other = "export function other(primary: string, call: (model: string) => Promise<unknown>) { return withModelFallback(primary, call); }";
    expect(scan(`export function traced(name: string, primary: string, call: (model: string) => Promise<unknown>) { return call(primary); }\n${other}`)).toEqual(["wrapper-not-locked", "outside-lock"]);
  });
});

// ---------------------------------------------------------------------------
// testing/claude-md

describe("the CLAUDE.md check: what is a code fence", () => {
  const names = (text: string) => claudeIndexLines(text).map(({ name }) => name);
  const INDEX = "- An entry's first words → `notes`";

  it("three back-quotes with a back-quote later on the line open nothing: it is a word in code marks", () => {
    expect(names(["```one``` is how a fence is written", INDEX].join("\n"))).toEqual(["notes"]);
  });

  it("a fence in tildes may say anything on its first line, back-quotes too, and that line is the fence's own", () => {
    expect(names(["~~~ the `shape` of a line → `notes`", INDEX, "~~~"].join("\n"))).toEqual([]);
  });

  it("a fence closes only on its own mark: tildes inside a back-quote fence close nothing", () => {
    expect(names(["```", "~~~", INDEX, "```", INDEX].join("\n"))).toEqual(["notes"]);
    expect(names(["```", "~~~", INDEX, "```"].join("\n"))).toEqual([]);
    expect(names(["~~~", "```", INDEX, "~~~"].join("\n"))).toEqual([]);
  });
});

describe("the CLAUDE.md check: a checkout", () => {
  const dirs: string[] = [];
  function checkout(claudeMd: string | null, files: Record<string, string> = {}, notesDir = "docs/claude") {
    const root = mkdtempSync(join(tmpdir(), "claude-md-rules-"));
    dirs.push(root);
    if (claudeMd !== null) writeFileSync(join(root, "CLAUDE.md"), claudeMd);
    if (Object.keys(files).length) mkdirSync(join(root, notesDir), { recursive: true });
    for (const [name, content] of Object.entries(files)) writeFileSync(join(root, notesDir, `${name}.md`), content);
    return root;
  }
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const HEAD = "# Notes (notes)\n\nPart of this repository's CLAUDE.md, kept here word for word.\n\n";
  const ENTRY = "- An owner ruling of the eighth, written out in full and at some length, so that it is longer than sixty characters.";
  const INDEX = "- An owner ruling of the eighth, written out in full → `notes`";

  it("the limit is 150,000 bytes", () => {
    expect(CLAUDE_MD_LIMIT_BYTES).toBe(150_000);
  });

  it("no CLAUDE.md at all is said in words", () => {
    expect(claudeMdIssues(checkout(null))).toEqual(["CLAUDE.md is missing."]);
  });

  it("a notes folder with files in it is checked, though CLAUDE.md has no layout section", () => {
    expect(claudeMdIssues(checkout("# CLAUDE.md\n\nGuidance.\n", { notes: HEAD + ENTRY + "\n" }))).toEqual(["notes.md is named by no index line in CLAUDE.md."]);
  });

  it("a hub that keeps its notes in another folder says so, and that folder is read and named", () => {
    const root = checkout(`# CLAUDE.md\n\n${INDEX}\n`, { notes: HEAD + ENTRY + "\n" }, "docs/rulings");
    expect(claudeMdIssues(root, { notesDir: "docs/rulings" })).toEqual([]);
    const unnamed = checkout("# CLAUDE.md\n\nGuidance.\n", { notes: HEAD + ENTRY + "\n" }, "docs/rulings");
    expect(claudeMdIssues(unnamed, { notesDir: "docs/rulings" })).toEqual(["notes.md is named by no index line in CLAUDE.md."]);
    expect(claudeMdIssues(root, { notesDir: "docs/rulings", limitBytes: 10 })).toEqual([expect.stringContaining("Move its long entries to docs/rulings/ and leave one index line each")]);
    expect(claudeMdIssues(root, { limitBytes: 10 })).toEqual([expect.stringContaining("Move its long entries to docs/claude/ and leave one index line each")]);
  });

  it("a notes file that opens with an empty line has no entry made of nothing", () => {
    expect(claudeMdIssues(checkout(`# CLAUDE.md\n\n${INDEX}\n`, { notes: `\n\n${HEAD}${ENTRY}\n` }))).toEqual([]);
  });

  it("an index line with no words before its arrow points at nothing, though the file has one entry", () => {
    const issues = claudeMdIssues(checkout("# CLAUDE.md\n\n → `notes`\n", { notes: HEAD + ENTRY + "\n" }));
    expect(issues).toEqual([expect.stringMatching(/^notes: 0 entries start ""; an index line must be the start of exactly one entry\.$/), expect.stringMatching(/^notes: the entry that starts "/)]);
  });

  it("an entry is its bullet and the lines under it: a line with no indent straight after it is still the entry's", () => {
    const notes = `${HEAD}${ENTRY}\nand it goes on here, with no indent and no empty line before it.\n`;
    expect(claudeMdIssues(checkout(`# CLAUDE.md\n\n${INDEX}\n`, { notes }))).toEqual([]);
  });

  it("a bullet starts an entry though no empty line stands before it, and so does a paragraph after an empty line", () => {
    const second = "- A second ruling, of the ninth, that follows the first with no empty line between them.";
    const third = "A third ruling, written as a paragraph of its own after an empty line.";
    const notes = `${HEAD}${ENTRY}\n${second}\n\n${third}\n`;
    const index = `${INDEX}\n- A second ruling, of the ninth → \`notes\`\nA third ruling, written as a paragraph → \`notes\``;
    expect(claudeMdIssues(checkout(`# CLAUDE.md\n\n${index}\n`, { notes }))).toEqual([]);
  });

  it("an index line that starts no entry is quoted by its first sixty characters", () => {
    const stem = "- A ruling that is in no notes file at all, written out long enough to pass sixty characters";
    const issues = claudeMdIssues(checkout(`# CLAUDE.md\n\n${INDEX}\n${stem} → \`notes\`\n`, { notes: HEAD + ENTRY + "\n" }));
    expect(issues).toEqual([`notes: 0 entries start "${stem.slice(2, 62)}"; an index line must be the start of exactly one entry.`]);
  });

  it("an entry with no index line is named by its first sixty characters", () => {
    const [issue] = claudeMdIssues(checkout("# CLAUDE.md\n\n- Another line → `notes`\n", { notes: HEAD + ENTRY + "\n" })).filter((line) => line.includes("has no index line"));
    expect(issue).toContain(`the entry that starts "${ENTRY.slice(2, 62)}" has no index line in CLAUDE.md.`);
  });
});

describe("splitting a CLAUDE.md that is too large: its limits and options", () => {
  /** An entry of exactly this many bytes, in words. */
  const entry = (label: string, size: number) => {
    const text = `- ${label} ${"word ".repeat(Math.ceil(size / 5))}`.slice(0, size - 1);
    return `${text.replace(/ $/, "x")}.`;
  };
  const section = (heading: string, entries: string[]) => `## ${heading}\n\n${entries.join("\n\n")}\n`;
  const doc = (...sections: string[]) => `# CLAUDE.md\n\nGuidance.\n\n${sections.join("\n")}`;
  const fillers = Array.from({ length: 12 }, (_, i) => entry(`Short note ${i + 1}:`, 1400));
  const namesOf = (src: string, options?: object) => splitClaudeMd(src, options).entries.map(({ name }) => name);

  it("the helper here writes entries of the size asked for", () => {
    expect(Buffer.byteLength(entry("A ruling:", 1500))).toBe(1500);
    expect(Buffer.byteLength(entry("A ruling:", 50_001))).toBe(50_001);
  });

  it("an entry of 1,500 bytes stays; one of 1,501 moves, word for word, with nothing of the empty lines after it", () => {
    const stays = entry("The first ruling:", 1500);
    const moves = entry("The second ruling:", 1501);
    const result = splitClaudeMd(doc(section("Rulings on things", [stays, moves, ...fillers])));
    expect(result.entries.map(({ name, text }) => [name, text])).toEqual([["rulings-on-things", moves]]);
    expect(result.moved).toBe(1);
    expect(result.claudeMd).toContain(`${stays}\n\n${result.entries[0].indexLine}\n\n${fillers[0]}`);
    expect(result.files["rulings-on-things"].endsWith(`\n\n${moves}\n`)).toBe(true);
  });

  it("a section of 15,000 bytes is split; one a byte smaller is left whole, however long its entries", () => {
    const whole = (bytes: number) => doc(section("Rulings on things", [entry("One long ruling:", bytes - 2)]));
    expect(splitClaudeMd(whole(15_000)).moved).toBe(1);
    const smaller = whole(14_999);
    expect(splitClaudeMd(smaller)).toMatchObject({ moved: 0, claudeMd: smaller, files: {} });
  });

  it("a hub may set its own sizes for an entry and a section", () => {
    const small = doc(section("Rulings on things", [entry("A ruling of three hundred bytes:", 300)]));
    expect(splitClaudeMd(small).moved).toBe(0);
    expect(splitClaudeMd(small, { entryBytes: 100, sectionBytes: 200 }).moved).toBe(1);
    expect(splitClaudeMd(small, { entryBytes: 100 }).moved).toBe(0);
    expect(splitClaudeMd(small, { sectionBytes: 200 }).moved).toBe(0);
  });

  it("a notes file holds up to 100,000 bytes of entries: the entry that would pass it starts the next file", () => {
    const two = (second: number) => namesOf(doc(section("Rulings on things", [entry("The first ruling:", 50_000), entry("The second ruling:", second)])));
    expect(two(50_000)).toEqual(["rulings-on-things", "rulings-on-things"]);
    expect(two(50_001)).toEqual(["rulings-on-things-01", "rulings-on-things-02"]);
    const small = doc(section("Rulings on things", [entry("The first ruling:", 2000), entry("The second ruling:", 2000), ...fillers]));
    expect(namesOf(small, { partBytes: 3000 })).toEqual(["rulings-on-things-01", "rulings-on-things-02"]);
  });

  it("an entry larger than a whole notes file still goes in the first one", () => {
    const src = doc(section("Rulings on things", [entry("The first ruling:", 2000), entry("The second ruling:", 2000), ...fillers]));
    expect(namesOf(src, { partBytes: 1000 })).toEqual(["rulings-on-things-01", "rulings-on-things-02"]);
  });

  it("a notes file that is already there is never written over: the split refuses", () => {
    const src = doc(section("Rulings on things", [entry("A ruling on things:", 2000), ...fillers]));
    expect(() => splitClaudeMd(src, { existing: { "rulings-on-things-02": "x" } })).toThrow("rulings-on-things-02.md already exists; it would be overwritten.");
  });

  it("two entries that open with the same words get index lines long enough to tell them apart", () => {
    const opening = `- The same opening words, ${"again and ".repeat(25)}`; // 250 characters or so
    const first = `${opening}then the first ruling. ${"word ".repeat(300)}`.trim();
    const second = `${opening}then the second ruling. ${"word ".repeat(300)}`.trim();
    const { entries } = splitClaudeMd(doc(section("Rulings on things", [first, second, ...fillers])));
    expect(entries.map(({ text }) => text)).toEqual([first, second]);
    const [one, two] = entries.map(({ indexLine }) => indexLine.replace(/… → `[a-z0-9-]+`$/, ""));
    expect(one).not.toBe(two);
    expect([first.startsWith(one), second.startsWith(one), first.startsWith(two), second.startsWith(two)]).toEqual([true, false, false, true]);
  });

  it("an entry whose opening words are quoted inside another entry gets an index line found once in the file", () => {
    const quoted = `- An earlier ruling, ${"said once and ".repeat(15)}`.trim(); // longer than an index line
    const first = `${quoted} and then its own words. ${"word ".repeat(300)}`.trim();
    const second = `- A later ruling that repeats it: "${quoted.slice(2)}" and goes on. ${"word ".repeat(300)}`.trim();
    const { entries, files } = splitClaudeMd(doc(section("Rulings on things", [first, second, ...fillers])));
    const title = entries[0].indexLine.replace(/… → `[a-z0-9-]+`$/, "");
    expect(title.length).toBeGreaterThan(quoted.length);
    expect(files["rulings-on-things"].split(title.slice(2)).length - 1).toBe(1);
  });

  it("two entries that are the same text can't be told apart: the split refuses, and says which", () => {
    const same = entry("The same ruling, twice:", 2000);
    expect(() => splitClaudeMd(doc(section("Rulings on things", [same, same, ...fillers])))).toThrow(/^No index line can tell this entry from the others in rulings-on-things\.md: "The same ruling, twice:/);
  });

  it("a CLAUDE.md that already has the layout section is given no second one", () => {
    const layout = "## Where the rulings are (read this first)\n\nThis file is the part every session loads.\n";
    const src = doc(layout, section("Rulings on things", [entry("A ruling on things:", 2000), ...fillers]));
    const result = splitClaudeMd(src);
    expect(result).toMatchObject({ moved: 1, addedIndexSection: false });
    expect(result.claudeMd.split("## Where the rulings are (read this first)").length - 1).toBe(1);
  });

  it("a line of the original that reads exactly as a new index line would: the split refuses, since the two could not be told apart", () => {
    const things = section("Rulings on things", [entry("A ruling on things:", 2000), ...fillers]);
    const { indexLine } = splitClaudeMd(doc(things)).entries[0];
    expect(() => splitClaudeMd(doc(`## Earlier notes\n\n${indexLine}\n`, things))).toThrow(`The original already has this index line: ${indexLine}`);
  });

  it("an index line is cut at about 180 characters unless the hub asks for another length", () => {
    const src = doc(section("Rulings on things", [entry("The first ruling:", 2000), ...fillers]));
    const title = (options?: object) => splitClaudeMd(src, options).entries[0].indexLine.replace(/ → `[a-z0-9-]+`$/, "");
    expect(title().length).toBeGreaterThan(170);
    expect(title().length).toBeLessThanOrEqual(183);
    expect(title({ titleChars: 40 }).length).toBeLessThanOrEqual(43);
  });

  it("an entry no longer than the index line's length is its own index line, whole, with no mark that it was cut", () => {
    const letters = Array.from({ length: 300 }, (_, i) => i.toString(36)).join("");
    const words = Array.from({ length: 29 }, (_, i) => letters.slice(i * 5, i * 5 + 5)).join(" "); // no part of it comes twice
    const short = `- ${words} ending`; // 180 characters after its bullet
    expect(short.length).toBe(182);
    const result = splitClaudeMd(doc(section("Rulings on things", [short])), { entryBytes: 50, sectionBytes: 50 });
    expect(result.entries[0].indexLine).toBe(`${short} → \`rulings-on-things\``);
  });

  it("an entry that opens with one unbroken run of letters is cut at the length, not a letter short of it", () => {
    const letters = Array.from({ length: 300 }, (_, i) => i.toString(36)).join(""); // no part of it comes twice
    const run = `- ${letters} and the rest of the ruling`;
    const result = splitClaudeMd(doc(section("Rulings on things", [run])), { entryBytes: 50, sectionBytes: 50 });
    expect(result.entries[0].indexLine).toBe(`- ${letters.slice(0, 180)}… → \`rulings-on-things\``);
  });

  it("the sections that are never split are the hub's to name; named, they replace the usual ones", () => {
    const src = doc(section("The review gate (notes)", [entry("A ruling on the gate:", 2000), ...fillers]), section("Rulings on things", [entry("A ruling on things:", 2000), ...fillers]));
    expect(namesOf(src)).toEqual(["rulings-on-things"]);
    expect(namesOf(src, { exempt: ["Rulings"] })).toEqual(["the-review-gate"]);
  });

  it("the layout section it adds names the folder the hub keeps its notes in", () => {
    const src = doc(section("Rulings on things", [entry("A ruling on things:", 2000), ...fillers]));
    expect(splitClaudeMd(src).claudeMd).toContain("Its long entries live under `docs/claude/`");
    const moved = splitClaudeMd(src, { notesDir: "docs/rulings" }).claudeMd;
    expect(moved).toContain("Its long entries live under `docs/rulings/`");
    expect(moved).not.toContain("docs/claude");
  });

  it("a file is named by the first four words of its section's heading, without what is in brackets; a heading with no words gives notes", () => {
    const big = [entry("A ruling:", 2000), ...fillers];
    expect(namesOf(doc(section("Rulings on things, dates and names (2026-12, the second sweep)", big)))).toEqual(["rulings-on-things-dates"]);
    expect(namesOf(doc(section("(2026-12)", big)))).toEqual(["notes"]);
  });

  it("sections whose headings give the same name are told apart: the second is -s2, the third -s3", () => {
    const lessons = (when: string, label: string) => section(`Lessons learned (${when})`, [entry(`${label}:`, 2000), ...fillers.map((filler) => filler.replace("Short note", `${label} note`))]);
    expect(namesOf(doc(lessons("Aug 2026", "First"), lessons("Sep 2026", "Second"), lessons("Oct 2026", "Third")))).toEqual(["lessons-learned", "lessons-learned-s2", "lessons-learned-s3"]);
  });

  it("a section that already has notes files gets the next number, counting the unnumbered one and the numbered ones", () => {
    const src = doc(section("Rulings on things", [entry("A ruling on things:", 2000), ...fillers]));
    expect(namesOf(src, { existing: { "rulings-on-things": "x" } })).toEqual(["rulings-on-things-02"]);
    expect(namesOf(src, { existing: { "rulings-on-things-01": "x", "rulings-on-things-02": "x", "rulings-on-other-things-01": "x" } })).toEqual(["rulings-on-things-03"]);
  });
});

// ---------------------------------------------------------------------------
// testing/scrollers

describe("the scrolling-wrapper check: where a string begins and ends", () => {
  const found = (source: string) => findUnpositionedScrollers([{ path: "app/page.tsx", source }]).map(({ line, classes }) => [line, classes]);
  const WRAPPER = '<div className="overflow-x-auto p-2">';
  const SECOND = [[2, "overflow-x-auto p-2"]];

  it("a template ends at its closing mark: what follows it is read as code", () => {
    expect(found(`const a = \`x\`;\n${WRAPPER}`)).toEqual(SECOND);
    expect(found(`const a = \`p-1 $ m-1 { }\`;\n${WRAPPER}`)).toEqual(SECOND);
  });

  it("a closing mark written with a backslash does not end a template", () => {
    expect(found(`const a = \`p-1 \\\` m-1\`;\n${WRAPPER}`)).toEqual(SECOND);
  });

  it("a backslash written twice does not hide the closing mark after it", () => {
    expect(found(`const a = \`p-1 \\\\\`;\n${WRAPPER}`)).toEqual(SECOND);
  });

  it("a brace alone opens no computed part, and a star that multiplies opens no comment", () => {
    expect(found(`const a = \`p-1 { m-1\`;\n${WRAPPER}`)).toEqual(SECOND);
    expect(found(`const area = wide * high;\n${WRAPPER}`)).toEqual(SECOND);
  });

  it("a closing mark inside a string inside a computed part ends nothing", () => {
    expect(found(`const a = \`p-1 \${ok ? "\`" : ""} m-1\`;\n${WRAPPER}`)).toEqual(SECOND);
    expect(found(`const a = \`p-1 \${ok ? '\`' : ''} m-1\`;\n${WRAPPER}`)).toEqual(SECOND);
    expect(found('const a = `p-1 ${fn({ a: 1 }, "`")} overflow-x-auto`;')).toEqual([[1, 'p-1 ${fn({ a: 1 }, "`")} overflow-x-auto']]);
  });

  it("a template's computed part is read to its own closing brace, past the braces, strings and templates inside it", () => {
    expect(found(`const a = \`overflow-x-auto \${fn({ a: 1 })} border\`;\n${WRAPPER}`)).toEqual([[1, "overflow-x-auto ${fn({ a: 1 })} border"], ...SECOND]);
    expect(found(`const a = \`p-1 \${open ? "it's" : \`b\`} m-1\`;\n${WRAPPER}`)).toEqual(SECOND);
    expect(found('const a = `p-1 ${"}"} m-1`; const b = "overflow-x-auto p-2";')).toEqual([[1, "overflow-x-auto p-2"]]);
    expect(found("const a = `p-1 ${`}`} m-1`; const b = 'overflow-x-auto p-2';")).toEqual([[1, "overflow-x-auto p-2"]]);
  });

  it("a position class in a template's computed part counts for the whole template, in quotes or in a template of its own", () => {
    expect(found('const a = `overflow-x-auto ${open ? "relative" : ""}`;')).toEqual([]);
    expect(found('const a = `overflow-x-auto ${open ? `relative` : ""} p-1`;')).toEqual([]);
  });

  it("a quote written with a backslash does not end its string", () => {
    expect(found('const a = "it\\"s"; const b = "overflow-x-auto p-2";')).toEqual([[1, "overflow-x-auto p-2"]]);
  });

  it("an apostrophe in words on a page ends with its line: a class string on the next line is read", () => {
    expect(found(`const a = <p>Don't</p>;\nconst b = "overflow-x-auto p-2"; // it's the wrapper`)).toEqual(SECOND);
  });

  it("a line number counts an empty first line", () => {
    expect(found(`\n${WRAPPER}`)).toEqual(SECOND);
  });

  it("a className expression is read to its own closing brace, past an object written before the class string", () => {
    expect(found('<div className={cn({ "p-1": dense }, "overflow-x-auto", "relative")}>')).toEqual([]);
    expect(found('<div className={cn({ "p-1": dense }, "overflow-x-auto", "border")}>')).toEqual([[1, "overflow-x-auto"]]);
  });

  it("a class string quoted in a comment is not read, and a comment ends where it ends", () => {
    expect(found('// was: <div className="overflow-x-auto">\nconst a = 1;')).toEqual([]);
    expect(found('/* was: <div className="overflow-x-auto"> */ const a = 1;')).toEqual([]);
    expect(found(`// the table's wrapper\n${WRAPPER}`)).toEqual(SECOND);
    expect(found(`/* the table's wrapper */\n${WRAPPER}`)).toEqual(SECOND);
    expect(found(`/**/ ${WRAPPER}`)).toEqual([[1, "overflow-x-auto p-2"]]);
    expect(found(`/* never closed\n${WRAPPER}`)).toEqual([]);
  });

  it("a class string in single quotes is read as one in double quotes is", () => {
    expect(found("const wrapper = 'overflow-x-auto p-2';")).toEqual([[1, "overflow-x-auto p-2"]]);
  });
});

describe("the scrolling-wrapper check: the files it reads", () => {
  it("reads the kinds of file asked for under the folders named, and nothing in node_modules, .next or a folder that starts with a dot", () => {
    const root = mkdtempSync(join(tmpdir(), "scrollers-rules-"));
    try {
      const write = (path: string) => {
        mkdirSync(join(root, path, ".."), { recursive: true });
        writeFileSync(join(root, path), "export {};\n");
      };
      for (const path of ["app/page.tsx", "app/lib/a.ts", "app/styles.css", "app/types.d.ts", "app/node_modules/x/index.ts", "app/.next/server.js", "app/.cache/b.ts", "other/c.ts"]) write(path);
      expect(collectScrollerFiles(root, ["app"]).map(({ path }) => path.replaceAll("\\", "/"))).toEqual(["app/lib/a.ts", "app/page.tsx"]);
      expect(collectScrollerFiles(root, ["app"], [".css"]).map(({ path }) => path.replaceAll("\\", "/"))).toEqual(["app/styles.css"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
