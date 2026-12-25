import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CALLBACK_URL_FIELD,
  SIGN_IN_START_PATH,
  bypassOnSignOut,
  isCrossSiteRequest,
  isSignInStartPath,
  setsOrEndsSession,
  signInStartRoute,
  signOutRoute,
} from "../session/policy";
import { pressFrom } from "../session/own-site";

// The sign-in button posts to a fixed address (v0.55.0). The table is the one of
// the hub this was lifted from, with that hub's front door (/projects). The
// library is stood in for here: this package does not depend on it. `signIn`
// answers as next-auth's does with redirect: false, the address to go to, and
// keeps the page to come back to. `testing/sign-in-start` runs the real one in
// each hub.

const ORIGIN = "https://hub.test";
const AUTHORIZE = "https://login.idp.test/authorize?client_id=client";
const signIn = vi.fn(async (_provider: string, _options: { redirectTo: string; redirect: false }): Promise<unknown> => AUTHORIZE);
const onError = vi.fn();
const route = signInStartRoute({ signIn, provider: "microsoft-entra-id", fallback: "/projects", onError });

async function press(body?: BodyInit, headers: Record<string, string> = {}, { POST } = route) {
  const res = await POST(new Request(ORIGIN + SIGN_IN_START_PATH, { method: "POST", body, headers }));
  return { status: res.status, location: res.headers.get("location"), cacheControl: res.headers.get("cache-control"), cookies: res.headers.getSetCookie(), text: await res.text() };
}
const form = (callbackUrl: string) => new URLSearchParams({ [CALLBACK_URL_FIELD]: callbackUrl });
const comesBackTo = () => signIn.mock.calls.map(([, options]) => options.redirectTo);
const REFUSED = { status: 303, location: "/auth/signin?callbackUrl=%2Fhealth", cacheControl: "no-store", cookies: [], text: "" };

beforeEach(() => {
  signIn.mockClear();
  onError.mockClear();
  vi.stubEnv("AUTH_URL", "");
  vi.stubEnv("NEXTAUTH_URL", undefined);
});
afterEach(() => void vi.unstubAllEnvs());

describe("signInStartRoute", () => {
  it("POST goes to the identity provider with a 303 and comes back to the page asked for", async () => {
    expect(await press(form("/projects/12?tab=tasks"))).toEqual({ status: 303, location: AUTHORIZE, cacheControl: "no-store", cookies: [], text: "" });
    expect(signIn.mock.calls).toEqual([["microsoft-entra-id", { redirectTo: "/projects/12?tab=tasks", redirect: false }]]);
  });

  it.each([
    ["another site", "https://elsewhere.test/x"],
    ["another site with no scheme", "//elsewhere.test/x"],
    ["a backslash", "/\\elsewhere.test"],
    ["a script address", "javascript:alert(1)"],
    ["a line break", "/x\r\nset-cookie: a=b"],
    ["an API address", "/api/projects"],
    ["an auth page", "/auth/signin"],
    ["nothing", ""],
  ])("%s as the page to come back to: the hub's fallback instead", async (_what, callbackUrl) => {
    expect((await press(form(callbackUrl))).location).toBe(AUTHORIZE);
    expect(comesBackTo()).toEqual(["/projects"]);
  });

  it("no form, a form of another kind, or a file in the field: the fallback, never an error", async () => {
    const file = new FormData();
    file.set(CALLBACK_URL_FIELD, new File(["/health"], "x.txt"));
    for (const body of [undefined, JSON.stringify({ callbackUrl: "/health" }), file]) expect((await press(body)).location).toBe(AUTHORIZE);
    expect(comesBackTo()).toEqual(["/projects", "/projects", "/projects"]);
  });

  // Differs from the source hub, which read this one. Its button never sends it, nor does any plain form.
  it("a multipart form's page is not read: the fallback", async () => {
    const multipart = new FormData();
    multipart.set(CALLBACK_URL_FIELD, "/health");
    await press(multipart);
    expect(comesBackTo()).toEqual(["/projects"]);
  });

  it("the fallback is / unless the hub says otherwise", async () => {
    await press(form(""), {}, signInStartRoute({ signIn, provider: "x" }));
    expect(signIn.mock.calls).toEqual([["x", { redirectTo: "/", redirect: false }]]);
  });

  it.each(["cross-site", "same-site", "a-new-word"])("a form the browser says is %s starts nothing and shows the sign-in page", async (site) => {
    expect(await press(form("/health"), { "sec-fetch-site": site })).toEqual(REFUSED);
    expect((await press(form("https://elsewhere.test/x"), { "sec-fetch-site": site })).location).toBe("/auth/signin?callbackUrl=%2Fprojects");
    expect(signIn).not.toHaveBeenCalled();
  });

  describe("with no Sec-Fetch-Site, the Origin is read", () => {
    const DEPLOY = { host: "deploy-1.internal.test" };
    it.each([
      ["another site", { origin: "https://elsewhere.test", host: "hub.test" }],
      ["another site, over a forwarded host", { origin: "https://elsewhere.test", "x-forwarded-host": "hub.test", ...DEPLOY }],
      ["a sister subdomain", { origin: "https://other.hub.test", host: "hub.test" }],
      ["a page that hides where it is", { origin: "null", host: "hub.test" }],
      ["something that is no address", { origin: "hub.test", host: "hub.test" }],
    ])("%s starts nothing and shows the sign-in page, with the hub's address configured or not", async (_what, headers) => {
      for (const authUrl of [ORIGIN, ""]) {
        vi.stubEnv("AUTH_URL", authUrl);
        expect(await press(form("/health"), headers)).toEqual(REFUSED);
      }
      expect(signIn).not.toHaveBeenCalled();
    });

    it.each([
      ["AUTH_URL's host, behind a deploy address", { origin: ORIGIN, ...DEPLOY }, ORIGIN],
      ["the forwarded host", { origin: ORIGIN, "x-forwarded-host": "hub.test, inner.test", ...DEPLOY }, ""],
      ["the plain host", { origin: ORIGIN, host: "hub.test" }, ""],
      ["no Origin at all", { host: "hub.test" }, ORIGIN],
    ])("%s goes through", async (_what, headers, authUrl) => {
      vi.stubEnv("AUTH_URL", authUrl);
      expect((await press(form("/health"), headers)).location).toBe(AUTHORIZE);
    });
  });

  it.each(["same-origin", "none"])("a press with Sec-Fetch-Site %s goes through", async (site) => {
    expect((await press(form("/health"), { "sec-fetch-site": site })).location).toBe(AUTHORIZE);
  });

  it("someone already signed in goes to the identity provider too; the route touches no cookie of theirs", async () => {
    expect(await press(form("/health"), { cookie: "__Secure-authjs.session-token=theirs" })).toMatchObject({ location: AUTHORIZE, cookies: [] });
  });

  it.each([
    ["throws", async () => { throw new Error("not today"); }],
    ["throws nothing at all", async () => { throw null; }],
    ["gives no address", async () => undefined],
    ["gives an empty address", async () => ""],
  ])("a signIn that %s: back to the sign-in page with the library's code, and reported", async (_what, broken) => {
    signIn.mockImplementationOnce(broken);
    expect(await press(form("/health"))).toEqual({ ...REFUSED, location: "/auth/signin?callbackUrl=%2Fhealth&error=Configuration" });
    expect(onError).toHaveBeenCalledOnce();
  });

  // What next-auth answers with redirect: false when it could not start: it mostly does not throw.
  const ERROR = "/auth/signin?callbackUrl=%2Fhealth&error=Configuration";
  it.each([
    ["its error page (the identity provider can't be reached)", `${ORIGIN}/api/auth/error?error=Configuration`],
    ["its sign-in address (no secret, or a host it does not trust)", `${ORIGIN}/api/auth/signin/microsoft-entra-id?`],
    ["its sign-in page (no such provider)", `${ORIGIN}/api/auth/signin?callbackUrl=%2Fhealth`],
    ["the hub's sign-in page, set as its error page", `${ORIGIN}/auth/signin?error=Configuration`],
    ["the hub's sign-in page, bare", `${ORIGIN}/auth/signin`],
    ["an error page of the hub's own", `${ORIGIN}/oops?error=Configuration`],
    ["its error page, under a base path the hub moved", `${ORIGIN}/login/error?error=Configuration`],
    ["its sign-in address, under a base path the hub moved", `${ORIGIN}/login/signin/microsoft-entra-id?`],
    ["a relative address", "/api/auth/error?error=Configuration"],
    ["something that is no address", "https://"],
  ])("a signIn that returns %s: a failed start, reported", async (_what, answer) => {
    signIn.mockResolvedValueOnce(answer);
    expect(await press(form("/health"))).toEqual({ ...REFUSED, location: ERROR });
    expect(onError).toHaveBeenCalledOnce();
  });

  it("knows the hub's own address by AUTH_URL, the forwarded host and the plain host, behind a deploy address", async () => {
    vi.stubEnv("AUTH_URL", "https://hub.example");
    for (const [host, failed] of [["hub.example", true], ["front.test", true], ["plain.test", true], ["login.idp.test", false]] as const) {
      signIn.mockResolvedValueOnce(`https://${host}/api/auth/error?error=Configuration`);
      const { location } = await press(form("/health"), { "sec-fetch-site": "same-origin", "x-forwarded-host": "front.test", host: "plain.test" });
      expect(location === ERROR, host).toBe(failed);
    }
  });

  it.each([
    ["only the older NEXTAUTH_URL is set", "https://hub.example", { host: "deploy-1.internal.test" }],
    ["the forwarded host carries the default port", undefined, { "x-forwarded-host": "hub.example:443", host: "deploy-1.internal.test" }],
    ["the forwarded host is in capitals", undefined, { "x-forwarded-host": "Hub.Example", host: "deploy-1.internal.test" }],
    ["the plain host is both", undefined, { host: "HUB.example:443" }],
  ])("a failed start is known behind a deploy address where %s", async (_what, older, headers) => {
    vi.stubEnv("AUTH_URL", undefined);
    vi.stubEnv("NEXTAUTH_URL", older);
    for (const page of ["error?error=Configuration", "signin/microsoft-entra-id?"]) {
      signIn.mockResolvedValueOnce(`https://hub.example/api/auth/${page}`);
      expect((await press(form("/health"), { "sec-fetch-site": "same-origin", ...headers })).location).toBe(ERROR);
    }
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it.each([
    `${AUTHORIZE}&error=none&redirect_uri=${encodeURIComponent(`${ORIGIN}/api/auth/callback/x`)}`,
    "https://login.idp.test/api/auth/signin/microsoft-entra-id",
    "https://hub.test:8443/auth/signin",
    `${ORIGIN}/idp/authorize?client_id=client`,
  ])("the identity provider's address is never taken for a failure: %s", async (answer) => {
    signIn.mockResolvedValueOnce(answer);
    expect((await press(form("/health"))).location).toBe(answer);
    expect(onError).not.toHaveBeenCalled();
  });

  it("the report names the library's page and its code, and not the page the person asked for", async () => {
    signIn.mockResolvedValueOnce(`${ORIGIN}/api/auth/signin?callbackUrl=%2Fpeople%2Frobin`);
    await press(form("/people/robin"));
    expect(String(onError.mock.calls[0][0])).toBe("Error: the sign-in library answered with a page of the hub's own, /api/auth/signin (error: none given)");
  });

  it("reports to console.error when the hub passes no onError", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("not today");
    const failing = signInStartRoute({ signIn: () => Promise.reject(error), provider: "x", fallback: "/auth/never" });
    // A fallback the sign-in page cannot carry leaves a well-formed address too.
    expect((await press(form(""), {}, failing)).location).toBe("/auth/signin?error=Configuration");
    expect(logged).toHaveBeenCalledWith("[auth] sign-in could not be started", error);
    logged.mockRestore();
  });

  it("a framework redirect thrown by a hub's signIn is passed on as it is, not reported as a failure", async () => {
    const thrown = Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;push;${AUTHORIZE};307;` });
    signIn.mockImplementationOnce(async () => { throw thrown; });
    await expect(press(form("/health"))).rejects.toBe(thrown);
    expect(onError).not.toHaveBeenCalled();
  });

  it("GET starts nothing and goes to the sign-in page; there is no other method", () => {
    const res = route.GET();
    expect([res.status, res.headers.get("location"), res.headers.getSetCookie()]).toEqual([303, "/auth/signin", []]);
    expect(signIn).not.toHaveBeenCalled();
    expect(Object.keys(route).sort()).toEqual(["GET", "POST"]);
  });
});

describe("the proxy and the sign-in start address", () => {
  const paths = { [SIGN_IN_START_PATH]: true, [`${SIGN_IN_START_PATH}/`]: true, "/auth/signin": false, [`${SIGN_IN_START_PATH}/x`]: false, "/auth/signin/started": false, [`/x${SIGN_IN_START_PATH}`]: false };
  it("bypassOnSignOut keeps the auth-wrapped proxy off it, on any method, and off nothing beside it", () => {
    const proxy = bypassOnSignOut((_req: { nextUrl: { pathname: string }; method: string }) => "gated");
    for (const [pathname, skipped] of Object.entries(paths)) {
      expect(isSignInStartPath(pathname)).toBe(skipped);
      for (const method of ["GET", "POST"]) expect(proxy({ nextUrl: { pathname }, method })).toBe(skipped ? undefined : "gated");
    }
  });
  it("it is not a path that sets or ends a session", () => {
    expect(setsOrEndsSession(SIGN_IN_START_PATH)).toBe(false);
  });
});

// One rule for both routes (session/own-site.ts). Sign Out read Sec-Fetch-Site
// alone before v0.55.0: every combination, old answer beside new.
describe("the own-site rule", () => {
  const ALL = {
    site: [undefined, "same-origin", "none", "same-site", "cross-site", "", "a-new-word"],
    origin: [undefined, ORIGIN, "http://hub.test", "https://hub.test:8443", "https://elsewhere.test", "https://other.hub.test", "null", "hub.test"],
    host: [undefined, "hub.test", "deploy-1.internal.test"],
    forwarded: [undefined, "hub.test", "hub.test, inner.test", "deploy-1.internal.test"],
    authUrl: ["", "hub.test", ORIGIN],
  };
  const cases = ALL.site.flatMap((site) => ALL.origin.flatMap((origin) => ALL.host.flatMap((host) => ALL.forwarded.flatMap((forwarded) => ALL.authUrl.map((authUrl) => ({ site, origin, host, forwarded, authUrl }))))));
  const headersOf = ({ site, origin, host, forwarded }: (typeof cases)[number]) =>
    new Headers(Object.entries({ "sec-fetch-site": site, origin, host, "x-forwarded-host": forwarded }).filter((e): e is [string, string] => e[1] !== undefined));

  it("Sign Out's answer changes only for an Origin naming another host, with no Sec-Fetch-Site, where the hub's address is configured", () => {
    const changed = cases.filter((c) => {
      vi.stubEnv("AUTH_URL", c.authUrl);
      const before = c.site === "cross-site";
      const now = isCrossSiteRequest(headersOf(c));
      expect(before && !now, JSON.stringify(c)).toBe(false); // nothing refused before is allowed now
      return now !== before;
    });
    const elsewhere = ["https://hub.test:8443", "https://elsewhere.test", "https://other.hub.test"];
    const foreign = cases.filter((c) => c.site === undefined && c.authUrl === ORIGIN && elsewhere.includes(c.origin ?? ""));
    expect(changed).toEqual(foreign);
    expect([cases.length, changed.length]).toEqual([2016, 36]);
  });

  it("a sign-in starts from the hub's own pages and nowhere else, in every combination", () => {
    // The scheme is not compared, only the host: a TLS-ending host in front of the app may report either.
    const hubOwn = [ORIGIN, "http://hub.test"];
    for (const c of cases) {
      const known = c.authUrl === ORIGIN || c.host === "hub.test" || c.forwarded?.startsWith("hub.test");
      const own = c.site === undefined ? c.origin === undefined || Boolean(known && hubOwn.includes(c.origin)) : c.site === "same-origin" || c.site === "none";
      expect(pressFrom(headersOf(c), c.authUrl) === "own", JSON.stringify(c)).toBe(own);
    }
  });

  // The same comparison over what a header or an older setting may hold: capitals,
  // a default port written out, and NEXTAUTH_URL.
  it("how the hub's host is written makes no difference, and NEXTAUTH_URL stands in for AUTH_URL where that is not set", () => {
    const origins = { own: [ORIGIN, "http://hub.test"], elsewhere: ["https://elsewhere.test", "https://hub.test:8443", "https://hub.test:80", "http://hub.test:443", "https://other.hub.test"] };
    const hosts = [undefined, "hub.test", "HUB.test", "Hub.Test:443", "hub.test:80", "deploy-1.internal.test"];
    const counts = { all: 0, changed: 0 };
    for (const site of ALL.site) for (const origin of [...origins.own, ...origins.elsewhere]) for (const host of hosts) for (const forwarded of hosts)
      for (const authUrl of [undefined, "", ORIGIN, "HTTPS://HUB.test:443/"]) for (const older of [undefined, ORIGIN]) {
        const c = { site, origin, host, forwarded, authUrl };
        vi.stubEnv("AUTH_URL", authUrl);
        vi.stubEnv("NEXTAUTH_URL", older);
        const headers = headersOf(c as (typeof cases)[number]);
        const label = JSON.stringify({ ...c, older });
        const now = isCrossSiteRequest(headers);
        const own = origins.own.includes(origin);
        // "https://hub.test:80" is own to a hub that says it is on that host and port, as before.
        const port = new URL(origin).port;
        const exact = port !== "" && [host, forwarded].some((h) => h?.toLowerCase() === `hub.test:${port}`);
        const configured = Boolean(authUrl ?? older);
        expect(now, label).toBe(site === "cross-site" || (site === undefined && configured && !own && !exact));
        if (site === undefined) {
          const named = [host, forwarded].some((h) => h !== undefined && ["hub.test", `hub.test:${origin.startsWith("https") ? 443 : 80}`].includes(h.toLowerCase()));
          expect(pressFrom(headers) === "own", label).toBe(exact || (own && (configured || named)));
        }
        counts.all++;
        if (now !== (site === "cross-site")) counts.changed++;
      }
    expect(counts).toEqual({ all: 14112, changed: 790 });
  });

  it("both routes ask it: a foreign Origin alone neither starts a sign-in nor signs anyone out", async () => {
    vi.stubEnv("AUTH_URL", ORIGIN);
    const headers = { origin: "https://elsewhere.test", host: "hub.test" };
    const endSession = vi.fn(async () => undefined);
    const { POST } = signOutRoute({ endSession });
    const out = await POST(new Request(`${ORIGIN}/auth/sign-out`, { method: "POST", headers }));
    expect([out.headers.get("location"), out.headers.getSetCookie()]).toEqual(["/", []]);
    expect(endSession).not.toHaveBeenCalled();
    await press(form("/health"), headers);
    expect(signIn).not.toHaveBeenCalled();
    // The hub's own page, in the same browser: both go through.
    expect((await POST(new Request(`${ORIGIN}/auth/sign-out`, { method: "POST", headers: { origin: ORIGIN, host: "deploy-1.internal.test" } }))).headers.get("location")).toBe("/auth/signin?signedOut=1");
    expect(endSession).toHaveBeenCalledOnce();
  });

  it("Sign Out goes through where the Origin names no host: the hub's own page sends that under a no-referrer policy", () => {
    vi.stubEnv("AUTH_URL", ORIGIN);
    expect(isCrossSiteRequest(new Headers({ origin: "null", host: "hub.test" }))).toBe(false);
  });

  // A known limit, held so a change to it is made on purpose (ADOPTING.md states it).
  it("known limit: no Sec-Fetch-Site, on an address of the hub's other than AUTH_URL's, where the route sees only a deploy host: Sign Out is refused", async () => {
    vi.stubEnv("AUTH_URL", ORIGIN);
    const endSession = vi.fn(async () => undefined);
    const out = (headers: Record<string, string>) => signOutRoute({ endSession }).POST(new Request("https://deploy-1.internal.test/auth/sign-out", { method: "POST", headers }));
    const second = { origin: "https://second.hub.test", host: "deploy-1.internal.test", "x-forwarded-host": "deploy-1.internal.test" };
    const refused = await out(second);
    expect([refused.status, refused.headers.get("location"), refused.headers.getSetCookie()]).toEqual([303, "/", []]);
    expect(endSession).not.toHaveBeenCalled();
    // Any one of the three missing, and it goes through.
    for (const headers of [{ ...second, "sec-fetch-site": "same-origin" }, { ...second, origin: ORIGIN }, { ...second, "x-forwarded-host": "second.hub.test" }]) {
      expect((await out(headers)).headers.get("location")).toBe("/auth/signin?signedOut=1");
    }
    expect(endSession).toHaveBeenCalledTimes(3);
  });

  it("Sign Out on a hub with no configured address answers as it did before v0.55.0", () => {
    vi.stubEnv("AUTH_URL", undefined);
    expect(isCrossSiteRequest(new Headers({ origin: ORIGIN, host: "deploy-1.internal.test" }))).toBe(false);
    expect(isCrossSiteRequest(new Headers({ "sec-fetch-site": "cross-site" }))).toBe(true);
  });
});
