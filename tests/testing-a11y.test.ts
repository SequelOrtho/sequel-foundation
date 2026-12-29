import { describe, expect, it } from "vitest";
import {
  A11Y_TAGS,
  blockingViolations,
  findBrokenLinks,
  formatBrokenLinks,
  formatViolations,
  isConnectionReset,
  sameOriginLinks,
  themeInitFor,
  type AxeViolation,
} from "../testing/a11y.mjs";

const v = (id: string, impact: AxeViolation["impact"], nodes = 1): AxeViolation => ({
  id,
  impact,
  help: `${id} help`,
  helpUrl: `https://dequeuniversity.com/rules/axe/${id}`,
  nodes: Array.from({ length: nodes }, (_, i) => ({ target: [`#el${i}`] })),
});

describe("a11y CI helpers (UX audit Q5 / FND-22)", () => {
  it("scans WCAG 2.2 AA", () => {
    expect(A11Y_TAGS).toContain("wcag22aa");
    expect(A11Y_TAGS).toContain("wcag2aa");
  });

  it("fails on serious and critical only, minus reasoned exceptions", () => {
    const results = { violations: [v("color-contrast", "serious"), v("region", "moderate"), v("label", "critical"), v("x", null)] };
    expect(blockingViolations(results).map((x) => x.id)).toEqual(["color-contrast", "label"]);
    expect(blockingViolations(results, { allow: { label: "third-party widget, ticket 12" } }).map((x) => x.id)).toEqual(["color-contrast"]);
    expect(() => blockingViolations(results, { allow: { label: " " } })).toThrow(/needs a reason/);
  });

  it("reports rule, help link and up to five elements", () => {
    const text = formatViolations([v("color-contrast", "serious", 7)], "/master (dark)");
    expect(text).toContain("/master (dark): 1 blocking");
    expect(text).toContain("color-contrast: color-contrast help (https://dequeuniversity.com/rules/axe/color-contrast)");
    expect(text).toContain("#el4");
    expect(text).not.toContain("#el5");
    expect(text).toContain("…and 2 more");
    expect(formatViolations([], "/")).toBe("/: no blocking accessibility issues");
  });

  it("checks same-origin pages only, once each, without fragments", () => {
    const links = sameOriginLinks(
      ["/admin", "/admin#users", "https://hub.example/admin", "https://other.example/x", "mailto:a@b.c", "#top", "tel:1", null, "", "help?x=1"],
      "https://hub.example/schedule/provider",
    );
    expect(links).toEqual(["https://hub.example/admin", "https://hub.example/schedule/help?x=1"]);
  });

  it("finds broken links: 4xx/5xx and failed requests", async () => {
    const answers: Record<string, number | Error> = { "/a": 200, "/b": 404, "/c": new Error("timeout"), "/d": 500, "/e": 302 };
    const broken = await findBrokenLinks(Object.keys(answers), async (u) => {
      const a = answers[u];
      if (a instanceof Error) throw a;
      return { status: a };
    });
    expect(broken.map((b) => b.url)).toEqual(["/b", "/c", "/d"]);
    expect(formatBrokenLinks(broken, "/")).toContain("/c → failed (timeout)");
    expect(formatBrokenLinks([], "/")).toBe("/: no broken links");
    expect(await findBrokenLinks([], async () => ({ status: 200 }))).toEqual([]);
  });

  // v0.60.6: a kept-alive connection the server closes as the request is written
  // to it fails the ask with a reset. That ask, and no other, is made once more.
  describe("the link check asks once more after a connection reset, and after nothing else", () => {
    /** A fetcher that gives each url its answers in turn, and counts the asks. */
    const scripted = (script: Record<string, (number | Error)[]>) => {
      const asks: Record<string, number> = {};
      const fetcher = async (u: string) => {
        const i = (asks[u] = (asks[u] ?? 0) + 1) - 1;
        const a = script[u][Math.min(i, script[u].length - 1)];
        if (a instanceof Error) throw a;
        return { status: a };
      };
      return { asks, fetcher };
    };
    const reset = () => new Error("apiRequestContext.get: read ECONNRESET\nCall log:\n  - → GET http://localhost:3000/a");
    const withCode = (message: string, code: string) => Object.assign(new Error(message), { code });

    it("a reset and then 200 is not broken, and was asked twice", async () => {
      const { asks, fetcher } = scripted({ "/a": [reset(), 200] });
      expect(await findBrokenLinks(["/a"], fetcher)).toEqual([]);
      expect(asks["/a"]).toBe(2);
    });

    it("\"socket hang up\" and then 200 is not broken", async () => {
      const { asks, fetcher } = scripted({ "/a": [new Error("apiRequestContext.get: socket hang up"), 200] });
      expect(await findBrokenLinks(["/a"], fetcher)).toEqual([]);
      expect(asks["/a"]).toBe(2);
    });

    it("a reset known by the error's code, or its cause's, is asked again", async () => {
      const { asks, fetcher } = scripted({
        "/a": [withCode("read failed", "ECONNRESET"), 200],
        "/b": [new TypeError("fetch failed", { cause: withCode("read failed", "ECONNRESET") }), 200],
      });
      expect(await findBrokenLinks(["/a", "/b"], fetcher)).toEqual([]);
      expect(asks).toEqual({ "/a": 2, "/b": 2 });
    });

    it("two resets is a broken link, asked twice and not a third time, and the report says so", async () => {
      const { asks, fetcher } = scripted({ "/a": [reset(), new Error("apiRequestContext.get: read ECONNRESET")] });
      const broken = await findBrokenLinks(["/a"], fetcher);
      expect(broken).toEqual([
        { url: "/a", status: 0, error: "apiRequestContext.get: read ECONNRESET (asked twice: the first ask ended in a connection reset)" },
      ]);
      expect(asks["/a"]).toBe(2);
    });

    it("the second ask decides: a wrong status after a reset is the broken link, and another error is too", async () => {
      const { asks, fetcher } = scripted({ "/a": [reset(), 500], "/b": [reset(), new Error("Timeout 30000ms exceeded")] });
      const broken = await findBrokenLinks(["/a", "/b"], fetcher);
      expect(broken).toEqual([
        { url: "/a", status: 500 },
        { url: "/b", status: 0, error: "Timeout 30000ms exceeded (asked twice: the first ask ended in a connection reset)" },
      ]);
      expect(asks).toEqual({ "/a": 2, "/b": 2 });
    });

    it.each([404, 500, 502, 401])("an answer of %i is broken and asked once", async (status) => {
      const { asks, fetcher } = scripted({ "/a": [status, 200] });
      expect(await findBrokenLinks(["/a"], fetcher)).toEqual([{ url: "/a", status }]);
      expect(asks["/a"]).toBe(1);
    });

    it.each([
      ["a timeout", new Error("apiRequestContext.get: Timeout 30000ms exceeded.")],
      ["a refused connection", new Error("apiRequestContext.get: connect ECONNREFUSED 127.0.0.1:3000")],
      ["a refused connection, by its code", withCode("connect failed", "ECONNREFUSED")],
      ["a failed name lookup", new Error("apiRequestContext.get: getaddrinfo ENOTFOUND hub.example.test")],
      ["a code that is not a reset beside a message that names one", withCode("socket hang up", "ETIMEDOUT")],
      ["an error whose call log, not its first line, names a reset", new Error("apiRequestContext.get: Timeout 30000ms exceeded.\nCall log:\n  - Received ECONNRESET, will retry after 0ms.")],
      ["a word that only contains the code", new Error("NOT_ECONNRESETTING")],
    ])("%s is broken and asked once", async (_name, error) => {
      const { asks, fetcher } = scripted({ "/a": [error, 200] });
      const broken = await findBrokenLinks(["/a"], fetcher);
      expect(broken).toEqual([{ url: "/a", status: 0, error: error.message }]);
      expect(asks["/a"]).toBe(1);
      expect(isConnectionReset(error)).toBe(false);
    });

    it("says what a reset is, for a thrown value of any kind", () => {
      expect(isConnectionReset(reset())).toBe(true);
      expect(isConnectionReset("read ECONNRESET")).toBe(true);
      expect(isConnectionReset(new Error("socket hang up"))).toBe(true);
      expect(isConnectionReset(undefined)).toBe(false);
      expect(isConnectionReset(null)).toBe(false);
      expect(isConnectionReset({ status: 0 })).toBe(false);
    });

    it("{ retryReset: false } asks once, as before", async () => {
      const { asks, fetcher } = scripted({ "/a": [reset(), 200] });
      const broken = await findBrokenLinks(["/a"], fetcher, { retryReset: false });
      expect(broken).toEqual([{ url: "/a", status: 0, error: reset().message }]);
      expect(asks["/a"]).toBe(1);
    });

    it("keeps the limit on asks at once, the second ask included, and the order of the report", async () => {
      const urls = ["/h", "/g", "/f", "/e", "/d", "/c", "/b", "/a"];
      const asks: Record<string, number> = {};
      let open = 0;
      let most = 0;
      const fetcher = async (u: string) => {
        const first = (asks[u] = (asks[u] ?? 0) + 1) === 1;
        most = Math.max(most, ++open);
        await new Promise((r) => setTimeout(r, 5));
        open--;
        if (first && (u === "/b" || u === "/g")) throw reset();
        if (u === "/c" || u === "/f") return { status: 404 };
        if (u === "/g") return { status: 503 };
        return { status: 200 };
      };
      const broken = await findBrokenLinks(urls, fetcher, { concurrency: 3 });
      expect(broken).toEqual([{ url: "/c", status: 404 }, { url: "/f", status: 404 }, { url: "/g", status: 503 }]);
      expect(most).toBe(3);
      expect(asks).toEqual({ "/a": 1, "/b": 2, "/c": 1, "/d": 1, "/e": 1, "/f": 1, "/g": 2, "/h": 1 });
    });
  });

  it("pins the theme before load with the app's key", () => {
    const store = new Map<string, string>();
    const localStorage = { setItem: (k: string, val: string) => store.set(k, val) };
    new Function("localStorage", themeInitFor('sch.theme"', "dark"))(localStorage);
    expect(store.get('sch.theme"')).toBe("dark");
  });
});

// a11y.mjs and a11y.d.mts are edited by hand side by side (Playwright can't
// load TypeScript from node_modules); keep their exports in step.
describe("testing/a11y ships matching JS and types", () => {
  it("declares every runtime export and nothing else", async () => {
    const { readFileSync } = await import("node:fs");
    const runtime = Object.keys(await import("../testing/a11y.mjs")).sort();
    const dts = readFileSync(new URL("../testing/a11y.d.mts", import.meta.url), "utf8");
    const declared = [...dts.matchAll(/export declare (?:const|function) (\w+)/g)].map((m) => m[1]).sort();
    expect(declared).toEqual(runtime);
  });
});
