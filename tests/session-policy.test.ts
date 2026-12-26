import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  SESSION_ENDED_MESSAGE,
  SIGNED_OUT_PATH,
  bypassOnSignOut,
  entraSignOutUrl,
  isCrossSiteRequest,
  isSignOutPath,
  safeCallbackUrl,
  sessionCookieNames,
  signInHref,
  signOutRoute,
  signedOutRequestKind,
  REFUSED_API_CACHE_CONTROL,
  signedOutResponse,
} from "../session/policy";

const req = (url: string, init: RequestInit = {}) => new Request(url, init);

describe("safeCallbackUrl", () => {
  it("keeps same-origin page paths with their query", () => {
    expect(safeCallbackUrl("/projects/12?tab=risks")).toBe("/projects/12?tab=risks");
  });
  it("strips Next's _rsc cache buster", () => {
    expect(safeCallbackUrl("/admin/roles?_rsc=abc123&q=x")).toBe("/admin/roles?q=x");
    expect(safeCallbackUrl("/admin/roles?_rsc=abc123")).toBe("/admin/roles");
  });
  it("refuses other origins and tricks", () => {
    for (const bad of ["https://evil.example/x", "//evil.example", "/\\evil.example", "javascript:alert(1)", "projects", "/a\nb"]) {
      expect(safeCallbackUrl(bad, "/home")).toBe("/home");
    }
  });
  it("refuses API and auth routes (dead ends after sign-in)", () => {
    expect(safeCallbackUrl("/api/ai-jobs/1")).toBe("/");
    expect(safeCallbackUrl("/auth/signin?signedOut=1")).toBe("/");
    expect(safeCallbackUrl("/auth/sign-out")).toBe("/");
  });
  it("falls back on empty input", () => {
    expect(safeCallbackUrl(undefined)).toBe("/");
    expect(safeCallbackUrl("", "/projects")).toBe("/projects");
  });
  it("falls back on anything that is not a string", () => {
    for (const value of [null, 7, {}, ["/projects"]]) {
      expect(safeCallbackUrl(value as unknown as string, "/home")).toBe("/home");
    }
  });
  it.each([
    "/.//other.example",
    "/..//other.example/x",
    "/a/..//other.example",
    "/a/b/../..//other.example?q=1#h",
    "/./\\other.example",
    "/a\\..\\\\other.example",
    "/%2e//other.example",
    "/%2E%2e//other.example",
    "/a/%2e.//other.example",
    "/.//",
    "/.///other.example",
    `/${"a/../".repeat(2000)}/other.example`,
  ])("answers with the fallback unless the address is on this site (case %#)", (value) => {
    expect(safeCallbackUrl(value, "/home")).toBe("/home");
    expect(signInHref(value)).toBe("/auth/signin");
  });
  it("refuses control characters anywhere in the value", () => {
    for (const value of ["/\t/other.example", "/\r\n/other.example", "/.\t//other.example", "/a#\n", "/a?b=\u0000"]) {
      expect(safeCallbackUrl(value, "/home")).toBe("/home");
    }
  });
  it("keeps a hub's own paths: dots, encoded characters, query and fragment", () => {
    const long = `/notes/${"x".repeat(20000)}`;
    for (const own of [
      "/",
      "/a//b",
      "/files/report.v1.2.pdf",
      "/.well-known/x",
      "/...",
      "/%2fa",
      "/a%2Fb%20c",
      "/people/J%C3%BCrgen",
      "/a?to=%2F%2Fother.example",
      "/a#//other.example",
      "/a?x=1&x=2#part",
      long,
    ]) {
      expect(safeCallbackUrl(own, "/home")).toBe(own);
    }
    expect(safeCallbackUrl("/a/../projects/./12?tab=risks")).toBe("/projects/12?tab=risks");
  });
  it("only ever answers with the fallback or an address on this site (generated values, fixed seed)", () => {
    const parts = ["/", "/", "/", "\\", ".", "..", "%2e", "%2E", "%2f", "%5c", "a", "other.example", "?", "#", "@", ":", " ", "\t", "\u2215", "\uff0f", "\uff0e"];
    let seed = 20261225;
    const next = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    const wrong: string[] = [];
    let kept = 0;
    for (let i = 0; i < 5000; i++) {
      const value = "/" + Array.from({ length: 1 + next(7) }, () => parts[next(parts.length)]).join("");
      const result = safeCallbackUrl(value, "FALLBACK");
      if (result === "FALLBACK") continue;
      kept++;
      const there = URL.canParse(result, "https://hub.example") ? new URL(result, "https://hub.example").origin : "";
      if (!/^\/(?![/\\])/.test(result) || there !== "https://hub.example") wrong.push(value);
    }
    expect(wrong).toEqual([]);
    expect(kept).toBeGreaterThan(1000);
  });
});

describe("signInHref", () => {
  it("round-trips the current page", () => {
    expect(signInHref("/admin/roles?x=1")).toBe("/auth/signin?callbackUrl=%2Fadmin%2Froles%3Fx%3D1");
  });
  it("drops an unsafe destination instead of carrying it", () => {
    expect(signInHref("/api/projects")).toBe("/auth/signin");
    expect(signInHref(null)).toBe("/auth/signin");
  });
});

describe("signedOutResponse", () => {
  it("answers /api/* with a 401 JSON error, never an HTML redirect", async () => {
    const res = signedOutResponse(req("https://hub.example/api/projects"));
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual({ error: SESSION_ENDED_MESSAGE, signIn: "/auth/signin" });
  });
  // v0.58.0: an unread "no-store" refusal is not reported to the page in Chromium, so
  // <SessionWatch recheckOnRefusal> never heard of it. The API 401 alone changed.
  it("the API 401 may be kept by the browser and is asked for again every time; every other answer is still no-store", () => {
    expect(REFUSED_API_CACHE_CONTROL).toBe("private, no-cache");
    for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
      for (const options of [undefined, { sayEnded: true }]) {
        const api = signedOutResponse(req("https://hub.example/api/projects", { method, headers: { cookie: "authjs.session-token=x" } }), options);
        expect(api.status).toBe(401);
        expect(api.headers.get("cache-control")).toBe("private, no-cache");
      }
    }
    const action = signedOutResponse(req("https://hub.example/admin", { method: "POST", headers: { "next-action": "abc" } }));
    const page = signedOutResponse(req("https://hub.example/projects"));
    const download = signedOutResponse(req("https://hub.example/api/export", { headers: { "sec-fetch-mode": "navigate" } }));
    for (const other of [action, page, download]) expect(other.headers.get("cache-control")).toBe("no-store");
    // The value is for a 401 only. Seen in Chromium 159 (a local page, not kept): a 403
    // with this value is shown again on Back with no request to the server after access
    // was given back; a 401 with it, and either status with no-store, is asked for again.
    expect(readFileSync("ADOPTING.md", "utf8")).toContain("**Only a 401: a 403 keeps `no-store`.**");
    // Nothing in the body is about anyone, and nothing lets a cache answer in the hub's place.
    for (const name of ["etag", "last-modified", "expires", "vary", "set-cookie"]) {
      expect(signedOutResponse(req("https://hub.example/api/projects")).headers.get(name)).toBeNull();
    }
  });
  it("answers a Server Action with Next's x-action-redirect back to this page", () => {
    const res = signedOutResponse(
      req("https://hub.example/admin/roles?q=1", { method: "POST", headers: { "next-action": "abc" } }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("x-action-redirect")).toBe("/auth/signin?callbackUrl=%2Fadmin%2Froles%3Fq%3D1;replace");
  });
  it("redirects a page to sign-in on its own origin, returning here afterwards", () => {
    const res = signedOutResponse(req("https://hub.example/projects?_rsc=z"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://hub.example/auth/signin?callbackUrl=%2Fprojects");
  });
  it("uses 303 for a non-GET page request so the browser follows with GET", () => {
    expect(signedOutResponse(req("https://hub.example/x", { method: "POST" })).status).toBe(303);
  });
  it("classifies requests", () => {
    const h = new Headers();
    expect(signedOutRequestKind("/api", h)).toBe("api");
    expect(signedOutRequestKind("/apis", h)).toBe("page");
    expect(signedOutRequestKind("/x", new Headers({ "next-action": "1" }))).toBe("action");
    expect(signedOutRequestKind("/api/export/deck", new Headers({ "sec-fetch-mode": "navigate" }))).toBe("page");
  });
});

describe("signOutRoute", () => {
  it("POST ends the session and 303s to the signed-out page, clearing the cache", async () => {
    const endSession = vi.fn().mockResolvedValue(undefined);
    const { POST } = signOutRoute({ endSession });
    const res = await POST(req("https://hub.example/auth/sign-out", { method: "POST", headers: { "sec-fetch-site": "same-origin" } }));
    expect(endSession).toHaveBeenCalledOnce();
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(SIGNED_OUT_PATH);
    expect(res.headers.get("clear-site-data")).toBe('"cache"');
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
  it("still clears the session cookies and lands signed out when endSession throws", async () => {
    const onError = vi.fn();
    const { POST } = signOutRoute({ endSession: () => Promise.reject(new Error("boom")), onError });
    const res = await POST(
      req("https://hub.example/auth/sign-out", {
        method: "POST",
        headers: { cookie: "pi.theme=dark; __Secure-authjs.session-token.0=a; __Secure-authjs.session-token.1=b" },
      }),
    );
    expect(onError).toHaveBeenCalledOnce();
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(SIGNED_OUT_PATH);
    const cookies = res.headers.getSetCookie();
    // The two deletions first, then the signed-out marker (v0.54.0).
    expect(cookies.map((c) => c.split("=")[0])).toEqual([
      "__Secure-authjs.session-token.0",
      "__Secure-authjs.session-token.1",
      "sequel.signed-out-at",
    ]);
    expect(cookies[0]).toMatch(/^__Secure-authjs\.session-token\.0=; Path=\/; Max-Age=0; .*Secure$/);
  });
  it("carries SessionWatch's callbackUrl on to the signed-out page, sanitised (round 2)", async () => {
    const { POST } = signOutRoute({ endSession: vi.fn().mockResolvedValue(undefined) });
    const post = (body: string) =>
      POST(
        req("https://hub.example/auth/sign-out", {
          method: "POST",
          headers: { "sec-fetch-site": "same-origin", "content-type": "application/x-www-form-urlencoded" },
          body,
        }),
      );
    expect((await post("callbackUrl=%2Fadmin%2Froles%3Fq%3D1")).headers.get("location")).toBe(
      `${SIGNED_OUT_PATH}&callbackUrl=${encodeURIComponent("/admin/roles?q=1")}`,
    );
    expect((await post("callbackUrl=https%3A%2F%2Fevil.example")).headers.get("location")).toBe(SIGNED_OUT_PATH);
    expect((await post("callbackUrl=%2Fapi%2Fx")).headers.get("location")).toBe(SIGNED_OUT_PATH);
  });
  it("refuses a cross-site POST without signing out", async () => {
    const endSession = vi.fn();
    const { POST } = signOutRoute({ endSession });
    const res = await POST(req("https://hub.example/auth/sign-out", { method: "POST", headers: { "sec-fetch-site": "cross-site" } }));
    expect(endSession).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe("/");
  });
  it("GET never signs out; it goes to the sign-in page", () => {
    const endSession = vi.fn();
    const res = signOutRoute({ endSession }).GET();
    expect(endSession).not.toHaveBeenCalled();
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/auth/signin");
  });
});

describe("bypassOnSignOut", () => {
  const at = (pathname: string) => ({ nextUrl: { pathname } });

  it("never hands the sign-out request to the auth-wrapped proxy", () => {
    // The proxy's session refresh would be appended after the route's
    // deletion on Netlify and undo the sign-out (Oct 14 2026).
    const inner = vi.fn(() => "gated");
    const proxy = bypassOnSignOut(inner);
    expect(proxy(at("/auth/sign-out"))).toBeUndefined();
    expect(proxy(at("/auth/sign-out/"))).toBeUndefined();
    expect(inner).not.toHaveBeenCalled();
  });

  it("passes every other request through with all its arguments", () => {
    const inner = vi.fn((_req: { nextUrl: { pathname: string } }, ev: string) => `gated:${ev}`);
    const proxy = bypassOnSignOut(inner);
    expect(proxy(at("/"), "ev")).toBe("gated:ev");
    expect(proxy(at("/auth/signin"), "ev")).toBe("gated:ev");
    expect(proxy(at("/auth/sign-out-later"), "ev")).toBe("gated:ev");
    expect(inner).toHaveBeenCalledTimes(3);
  });

  it("skips the two Auth.js routes whose answers set or end a session, on any method (v0.54.0)", () => {
    const inner = vi.fn((_req: { nextUrl: { pathname: string }; method: string }) => "gated");
    const proxy = bypassOnSignOut(inner);
    for (const method of ["GET", "POST"]) {
      for (const pathname of [
        "/api/auth/callback/microsoft-entra-id",
        "/api/auth/callback/credentials",
        "/api/auth/signout",
        "/api/auth/signout/",
      ]) {
        expect(proxy({ nextUrl: { pathname }, method })).toBeUndefined();
      }
    }
    expect(inner).not.toHaveBeenCalled();
  });

  it("still runs the proxy on every other path, the session read and look-alikes included", () => {
    const inner = vi.fn(() => "gated");
    const proxy = bypassOnSignOut(inner);
    const gated = [
      "/api/auth/session",
      "/api/auth/csrf",
      "/api/auth/providers",
      "/api/auth/signin/microsoft-entra-id",
      "/api/auth/callback",
      "/api/auth/callbacks/x",
      "/api/auth/signout-all",
      "/api/projects/api/auth/callback/x",
      "/x/api/auth/signout",
      "/auth/callback/x",
    ];
    for (const pathname of gated) expect(proxy(at(pathname))).toBe("gated");
    expect(inner).toHaveBeenCalledTimes(gated.length);
  });

  it("matches only the sign-out path", () => {
    expect(isSignOutPath("/auth/sign-out")).toBe(true);
    expect(isSignOutPath("/auth/signin")).toBe(false);
    expect(isSignOutPath("/api/auth/signout")).toBe(false);
  });
});

describe("helpers", () => {
  it("finds Auth.js session cookie names, chunks included", () => {
    expect(sessionCookieNames("a=1; authjs.session-token=x; authjs.csrf-token=y")).toEqual(["authjs.session-token"]);
    expect(sessionCookieNames(null)).toEqual([]);
  });
  it("a cookie with no value is no session: someone who idled out is not told that a session ended", () => {
    const emptied = "authjs.state=; __Secure-authjs.pkce.code_verifier=; authjs.session-token=; __Secure-authjs.session-token.0= ; authjs.session-token.1=";
    expect(sessionCookieNames(emptied)).toEqual([]);
    expect(sessionCookieNames(`${emptied}; authjs.session-token.2 = x`)).toEqual(["authjs.session-token.2"]);
    const asked = (cookie: string) => signedOutResponse(new Request("https://hub.example/orders", { headers: { cookie } }), { sayEnded: true }).headers.get("location");
    expect(asked(emptied)).toBe("https://hub.example/auth/signin?callbackUrl=%2Forders");
    expect(asked("authjs.session-token=x")).toContain("ended=1");
  });
  it("detects cross-site requests only when the browser says so", () => {
    expect(isCrossSiteRequest(new Headers({ "sec-fetch-site": "cross-site" }))).toBe(true);
    expect(isCrossSiteRequest(new Headers({ "sec-fetch-site": "same-origin" }))).toBe(false);
    expect(isCrossSiteRequest(new Headers())).toBe(false);
  });
  it("derives Microsoft's end-session URL from the Entra issuer", () => {
    expect(entraSignOutUrl("https://login.microsoftonline.com/tid-123/v2.0")).toBe(
      "https://login.microsoftonline.com/tid-123/oauth2/v2.0/logout",
    );
    expect(entraSignOutUrl("https://login.microsoftonline.com/tid/v2.0", "https://hub.example/auth/signin?signedOut=1")).toBe(
      "https://login.microsoftonline.com/tid/oauth2/v2.0/logout?post_logout_redirect_uri=https%3A%2F%2Fhub.example%2Fauth%2Fsignin%3FsignedOut%3D1",
    );
    expect(entraSignOutUrl(undefined)).toBeNull();
    expect(entraSignOutUrl("not a url")).toBeNull();
  });
});
