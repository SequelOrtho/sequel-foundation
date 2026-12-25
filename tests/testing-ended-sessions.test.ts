import { describe, expect, it } from "vitest";
import {
  holdSignOut,
  recordSignOut,
  signOutRoute,
  type EndedSession,
  type EndedSessionStore,
  type EndedSessionsCheck,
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
const COOKIE = "__Secure-authjs.session-token";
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

const files = (more: Record<string, string> = {}) =>
  Object.entries({
    "proxy.ts": 'import { auth } from "@/lib/auth/proxy-auth";',
    "lib/auth/index.ts": 'import { store } from "./store";',
    "app/layout.tsx": "<SessionWatch idleTimeoutSeconds={60 * 60} recheckOnRefusal />",
    ...more,
  }).map(([path, source]) => ({ path, source }));

type Break = {
  server?: Partial<EndedSessionsCheck>; endedSessions?: EndedSessionsCheck | "proxy" | null; proxyEnded?: "proxy" | "store" | null;
  store?: (real: EndedSessionStore) => EndedSessionStore; signOut?: "none" | "person"; secret?: string; proxySecret?: string;
  other?: "unchecked"; session?: (args: { session: Claims; token: Claims }) => Claims; own?: (token: Claims, signingIn: boolean) => Claims | null;
  files?: Record<string, string>; POST?: EndedSessionsWiring["POST"];
};

/** A hub in miniature, right unless told otherwise. */
function hub(wrong: Break = {}): EndedSessionsWiring {
  let given: EndedSessionStore;
  let request: TestRequest = { headers: new Headers(), cookies: {} };
  let signOut = async (): Promise<unknown> => undefined;
  const forward: EndedSessionStore = { end: (rows) => given.end(rows), find: (keys) => given.find(keys) };
  const store = wrong.store?.(forward) ?? forward;
  const check: EndedSessionsCheck = { store, addresses: (t) => [t.email, t.altEmails], perRequest: () => request.headers, ...wrong.server };
  const setUp = (endedSessions?: EndedSessionsCheck | "proxy", secret?: string) => ({
    providers: [],
    ...(secret && { secret }),
    callbacks: {
      jwt: holdSignOut({ readCookie: (name) => request.cookies[name], endedSessions }, (args: { token: Claims; account?: object; profile?: Claims }) => {
        if (args.profile) args.token.altEmails = [args.profile.upn];
        return wrong.own ? wrong.own(args.token, !!args.account) : args.token;
      }),
      session: wrong.session,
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
    POST: wrong.POST ?? signOutRoute({ endSession: () => signOut() }).POST,
    setStore: (s) => void (given = s),
    setRequest: (r) => void (request = r),
    setSignOut: (s) => void (signOut = s),
    signIn: { user: { email: "pat@example.test" }, profile: { upn: "Pat.Upn@example.test" } },
    addresses: ["pat@example.test", "pat.upn@example.test"],
    files: files(wrong.files),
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
    await only({ files: { "proxy.ts": 'import { auth } from "@/lib/auth";' } }, /^proxy\.ts does not import proxy-auth/);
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
    await only({ session: ({ session, token }) => ({ ...session, id: token.sid }) }, /hands the sign-in's id to the browser/);
  });
  it("no re-check on the page after a refused call", async () => {
    await only({ files: { "app/layout.tsx": "<SessionWatch idleTimeoutSeconds={1} />" } }, /^No <SessionWatch recheckOnRefusal>/);
  });
  it("never passes without checking: a refused test sign-in, or a session refused at once, is an issue", async () => {
    await only({ own: () => null }, /nothing was checked/);
    await only({ own: (token, signingIn) => (signingIn ? token : null) }, /refuses a session nobody ended/);
  });
});
