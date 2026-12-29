import { describe, expect, it } from "vitest";
import {
  A11Y_TAGS,
  blockingViolations,
  findBrokenLinks,
  pageAtRest,
  waitForPageAtRest,
  type PageAtRestEnv,
  formatBrokenLinks,
  formatViolations,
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

  it("pins the theme before load with the app's key", () => {
    const store = new Map<string, string>();
    const localStorage = { setItem: (k: string, val: string) => store.set(k, val) };
    new Function("localStorage", themeInitFor('sch.theme"', "dark"))(localStorage);
    expect(store.get('sch.theme"')).toBe("dark");
  });
});

// v0.61.0. A scan that reads a control part-way through a colour fade reports
// a contrast pair that is on screen for a frame. The scan waits for the page
// to be at rest; the rule is a function of what the page holds, tested here on
// a stand-in for the page.
describe("a scan reads the page at rest", () => {
  class CSSTransition {}
  class CSSAnimation {}
  const env = (theme: string | null, stored: string | null, running: object[] = [], extra: Partial<PageAtRestEnv> = {}): PageAtRestEnv => ({
    localStorage: { getItem: (key) => (key === "hub.theme" ? stored : "dark") },
    document: { documentElement: { getAttribute: (name) => (name === "data-theme" ? theme : "x") }, getAnimations: () => running },
    CSSTransition,
    ...extra,
  });
  const ask = { storageKey: "hub.theme" };

  it("needs the stored light or dark theme on <html>", () => {
    expect(pageAtRest(ask, env("dark", "dark"))).toBe(true);
    expect(pageAtRest(ask, env("light", "light"))).toBe(true);
    expect(pageAtRest(ask, env("light", "dark"))).toBe(false);
    expect(pageAtRest(ask, env(null, "dark"))).toBe(false);
    expect(pageAtRest(ask, env("dark", "light"))).toBe(false);
  });

  it("takes either stamped theme for the Browser mode or nothing stored, and no other value", () => {
    for (const stored of ["system", null, "blue"]) {
      expect(pageAtRest(ask, env("dark", stored))).toBe(true);
      expect(pageAtRest(ask, env("light", stored))).toBe(true);
      expect(pageAtRest(ask, env(null, stored))).toBe(false);
      expect(pageAtRest(ask, env("", stored))).toBe(false);
    }
  });

  it("a mode given by the check decides, whatever is stored", () => {
    expect(pageAtRest({ ...ask, mode: "dark" }, env("dark", "light"))).toBe(true);
    expect(pageAtRest({ ...ask, mode: "dark" }, env("light", "light"))).toBe(false);
    expect(pageAtRest({ ...ask, mode: "light" }, env("light", null))).toBe(true);
    expect(pageAtRest({ ...ask, mode: null }, env("dark", "dark"))).toBe(true);
  });

  it("waits out a CSS transition and never a CSS animation", () => {
    expect(pageAtRest(ask, env("dark", "dark", [new CSSTransition()]))).toBe(false);
    expect(pageAtRest(ask, env("dark", "dark", [new CSSAnimation(), new CSSTransition()]))).toBe(false);
    expect(pageAtRest(ask, env("dark", "dark", [new CSSAnimation(), {}]))).toBe(true);
    // The theme is asked first: a wrong theme with nothing running is not rest.
    expect(pageAtRest(ask, env("light", "dark", []))).toBe(false);
  });

  it("reads the theme alone where the page cannot list its animations, or storage refuses", () => {
    expect(pageAtRest(ask, env("dark", "dark", [], { CSSTransition: undefined }))).toBe(true);
    const bare = env("dark", "dark");
    delete bare.document.getAnimations;
    expect(pageAtRest(ask, bare)).toBe(true);
    const refused: PageAtRestEnv = { ...env("dark", null), localStorage: { getItem: () => { throw new Error("denied"); } } };
    expect(pageAtRest(ask, refused)).toBe(true);
    expect(pageAtRest(ask, { ...refused, document: env(null, null).document })).toBe(false);
  });

  it("is sent to the page whole: its text names nothing outside itself", () => {
    // Playwright sends the function's text. Rebuilt from that text alone, with a stand-in for the page's globals, it answers the same.
    const rebuilt = new Function("globalThis", `return (${pageAtRest.toString()});`);
    expect(rebuilt(env("dark", "dark"))({ storageKey: "hub.theme", mode: null })).toBe(true);
    expect(rebuilt(env("dark", "dark", [new CSSTransition()]))({ storageKey: "hub.theme", mode: null })).toBe(false);
    expect(rebuilt(env("light", "dark"))({ storageKey: "hub.theme", mode: null })).toBe(false);
  });

  it("waitForPageAtRest hands the page that function, the key and the mode, and changes nothing else", async () => {
    const calls: unknown[][] = [];
    const page = { waitForFunction: async (...args: unknown[]) => void calls.push(args) };
    await waitForPageAtRest(page, "hub.theme");
    await waitForPageAtRest(page, "hub.theme", { mode: "dark", timeout: 5000 });
    expect(calls).toEqual([
      [pageAtRest, { storageKey: "hub.theme", mode: null }, undefined],
      [pageAtRest, { storageKey: "hub.theme", mode: "dark" }, { timeout: 5000 }],
    ]);
  });

  it("rejects when the page never comes to rest, as Playwright's wait does", async () => {
    const page = { waitForFunction: async () => Promise.reject(new Error("Timeout 30000ms exceeded")) };
    await expect(waitForPageAtRest(page, "hub.theme")).rejects.toThrow(/Timeout/);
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
