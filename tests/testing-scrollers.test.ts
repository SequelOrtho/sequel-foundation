import { describe, expect, it } from "vitest";
import { join } from "node:path";
import {
  collectSourceFiles,
  findHorizontalScrollers,
  findUnpositionedScrollers,
  formatHorizontalScrollers,
  formatUnpositionedScrollers,
} from "../testing/scrollers.mjs";

const f = (source: string, path = "app/page.tsx") => [{ path, source }];
const hits = (source: string, opts?: Parameters<typeof findUnpositionedScrollers>[1]) =>
  findUnpositionedScrollers(f(source), opts);

describe("findUnpositionedScrollers", () => {
  it("flags a scrolling table wrapper with no position", () => {
    const r = hits(`<div className="overflow-x-auto rounded-md border">\n  <table>…<span className="sr-only">Actions</span></table>\n</div>`);
    expect(r).toEqual([{ path: "app/page.tsx", line: 1, scroller: "overflow-x-auto", classes: "overflow-x-auto rounded-md border" }]);
  });

  it("accepts a wrapper with relative, absolute, fixed or sticky", () => {
    for (const pos of ["relative", "absolute", "fixed", "sticky"]) {
      expect(hits(`<div className="${pos} overflow-x-auto">`)).toEqual([]);
    }
  });

  it("flags every sideways scroller: overflow-auto, -scroll, -x-scroll, and variant prefixes", () => {
    for (const cls of ["overflow-auto", "overflow-scroll", "overflow-x-scroll", "sm:overflow-x-auto", "md:max-lg:overflow-x-auto"]) {
      expect(hits(`<div className="p-2 ${cls}">`).map((h) => h.scroller)).toEqual([cls]);
    }
  });

  it("does not count a prefixed position: md:relative leaves the phone width unpositioned", () => {
    expect(hits(`<div className="md:relative overflow-x-auto">`)).toHaveLength(1);
  });

  it("does not mistake look-alike classes", () => {
    expect(hits(`<div className="overflow-x-hidden overflow-hidden overflow-x-autoplay relative-ish">`)).toEqual([]);
    expect(hits(`<div className="overflow-x-auto relative-ish">`)).toHaveLength(1);
  });

  it("leaves vertical-only scrollers alone unless asked", () => {
    const src = `<ul className="max-h-72 overflow-y-auto">`;
    expect(hits(src)).toEqual([]);
    expect(hits(src, { vertical: true }).map((h) => h.scroller)).toEqual(["overflow-y-auto"]);
  });

  it("reads a whole className expression: cn() arguments and conditional template parts", () => {
    expect(hits(`<div className={cn("overflow-x-auto", "relative")}>`)).toEqual([]);
    expect(hits("<div className={`overflow-x-auto ${wide ? \"relative\" : \"\"}`}>")).toEqual([]);
    expect(hits(`<div className={cn("overflow-x-auto", open && "p-2")}>`)).toHaveLength(1);
  });

  it("checks class constants outside JSX", () => {
    expect(hits(`const WRAP = "overflow-x-auto rounded";\nconst OK = 'relative overflow-x-auto';`)).toEqual([
      { path: "app/page.tsx", line: 1, scroller: "overflow-x-auto", classes: "overflow-x-auto rounded" },
    ]);
  });

  it("ignores comments and prose", () => {
    const src = [
      `// the overflow-x-auto wrapper needs "relative"`,
      `/* overflow-auto */`,
      `<p>Wrap a wide table in overflow-x-auto.</p>`,
      `<p>Don't let one apostrophe hide the rest</p>`,
      `<div className="relative overflow-x-auto" />`,
    ].join("\n");
    expect(hits(src)).toEqual([]);
  });

  it("reads a URL in JSX text as text, not a comment", () => {
    const r = hits(`<p>See http://x.y</p><div className="overflow-x-auto">`);
    expect(r.map((h) => h.line)).toEqual([1]);
  });

  it("counts the important marker and a clsx object key as the position class", () => {
    expect(hits(`<div className="overflow-x-auto relative!">`)).toEqual([]);
    expect(hits(`<div className="overflow-x-auto !relative">`)).toEqual([]);
    expect(hits(`<div className={clsx("overflow-x-auto", { relative: open })}>`)).toEqual([]);
    expect(hits(`<div className={clsx("overflow-x-auto", {relative:open})}>`)).toEqual([]);
    expect(hits(`<div className={cn("overflow-x-auto", "md:relative")}>`)).toHaveLength(1);
    expect(hits(`<div className="overflow-x-auto md:relative!">`)).toHaveLength(1);
  });

  it("does not read a word inside an arbitrary variant or value as a class", () => {
    expect(hits(`<div className="group-has-[relative]:p-1 overflow-x-auto">`)).toHaveLength(1);
    expect(hits(`<div className="[&_td]:relative overflow-x-auto">`)).toHaveLength(1);
    expect(hits(`<div className="has-[.sticky]:pt-2 overflow-x-auto">`)).toHaveLength(1);
    expect(hits(`<div className="has-[a,relative]:p-1 overflow-x-auto">`)).toHaveLength(1);
    expect(hits(`<div className="[&:is(.a,.b)]:relative overflow-x-auto">`)).toHaveLength(1);
    expect(hits(`<div className="grid-cols-[1fr,auto] relative overflow-x-auto">`)).toEqual([]);
    expect(hits(`<div className="w-[30rem] relative overflow-x-auto">`)).toEqual([]);
    expect(hits(`<div className={cn(["overflow-x-auto", "relative"])}>`)).toEqual([]);
    expect(hits(`<div className={cn("overflow-x-auto", [{relative:open}])}>`)).toEqual([]);
  });

  it("reports one hit per class string and the right line", () => {
    const src = `\n\n<div className="overflow-auto sm:overflow-x-auto">`;
    expect(hits(src)).toEqual([{ path: "app/page.tsx", line: 3, scroller: "overflow-auto", classes: "overflow-auto sm:overflow-x-auto" }]);
  });

  it("takes an allow-list by path or path:line, each with a reason", () => {
    const src = `<div className="overflow-x-auto">\n<div className="overflow-x-auto p-1">`;
    expect(hits(src, { allow: { "app/page.tsx:1": "holds only plain text" } }).map((h) => h.line)).toEqual([2]);
    expect(hits(src, { allow: { "app/page.tsx": "a code sample page" } })).toEqual([]);
    expect(() => hits(src, { allow: { "app/page.tsx": " " } })).toThrow(/needs a reason/);
  });

  it("formats a report that names the fix", () => {
    expect(formatUnpositionedScrollers([])).toMatch(/no unpositioned/);
    const report = formatUnpositionedScrollers(hits(`<div className="overflow-x-auto">`));
    expect(report).toContain("app/page.tsx:1");
    expect(report).toContain("relative");
  });
});

// The rule holds for the foundation's own components, vertical scrollers
// included (MultiSelectFilter's option list is `relative`).
describe("the foundation's own components", () => {
  it("have no unpositioned scrolling wrapper", () => {
    const root = join(__dirname, "..");
    const files = collectSourceFiles(root, ["ui", "session", "access", "undo", "theme", "brand"]);
    expect(files.length).toBeGreaterThan(40);
    expect(files.some((x) => x.path === join("ui", "MultiSelectFilter.tsx"))).toBe(true);
    const found = findUnpositionedScrollers(files, { vertical: true });
    expect(found, formatUnpositionedScrollers(found)).toEqual([]);
  });
});

// "No table scrolls sideways" (DESIGN-CONVENTIONS §3, v0.51.0): a sideways
// scroller is an exception with a written reason, positioned or not.
describe("findHorizontalScrollers", () => {
  const sideways = (source: string, opts?: Parameters<typeof findHorizontalScrollers>[1]) => findHorizontalScrollers(f(source), opts);

  it("flags a sideways scroller even when it is positioned", () => {
    expect(sideways(`<div className="relative overflow-x-auto rounded-md border">`)).toEqual([
      { path: "app/page.tsx", line: 1, scroller: "overflow-x-auto", classes: "relative overflow-x-auto rounded-md border" },
    ]);
    // the positioning check is content with the same line
    expect(hits(`<div className="relative overflow-x-auto rounded-md border">`)).toEqual([]);
  });

  it("flags each horizontal overflow utility: -x-auto, -x-scroll, -auto, -scroll", () => {
    for (const cls of ["overflow-x-auto", "overflow-x-scroll", "overflow-auto", "overflow-scroll"]) {
      expect(sideways(`<div className="relative ${cls}">`).map((h) => h.scroller), cls).toEqual([cls]);
    }
  });

  it("flags it under any variant prefix and with the important mark", () => {
    for (const cls of ["sm:overflow-x-auto", "md:max-lg:overflow-auto", "print:overflow-scroll", "[&>div]:overflow-x-auto", "!overflow-x-auto", "lg:!overflow-x-scroll", "overflow-x-auto!"]) {
      expect(sideways(`<div className="p-2 ${cls}">`), cls).toHaveLength(1);
    }
    expect(sideways(`<div className="p-2 lg:!overflow-x-scroll">`)[0].scroller).toBe("lg:!overflow-x-scroll");
  });

  it("does not flag what cannot scroll sideways", () => {
    for (const cls of ["overflow-y-auto", "overflow-y-scroll", "overflow-hidden", "overflow-x-hidden", "overflow-x-clip", "overflow-visible", "md:overflow-y-auto", "overflow-x-autoplay", "no-overflow-x-auto"]) {
      expect(sideways(`<div className="relative max-h-72 ${cls}">`), cls).toEqual([]);
    }
  });

  it("flags a vertical scroller only for the sideways class beside it", () => {
    expect(sideways(`<ul className="overflow-y-auto overflow-x-auto">`).map((h) => h.scroller)).toEqual(["overflow-x-auto"]);
  });

  it("reads class constants, cn() arguments and template literals, once per string", () => {
    expect(sideways(`const SCROLL = "relative overflow-x-auto";`).map((h) => h.line)).toEqual([1]);
    expect(sideways(`<div className={cn("relative", wide && "overflow-x-auto")}>`)).toHaveLength(1);
    expect(sideways("<div className={`relative ${wide ? \"overflow-x-auto\" : \"\"}`}>")).toHaveLength(1);
    expect(sideways(`<div className="overflow-auto sm:overflow-x-auto">`)).toHaveLength(1);
  });

  it("ignores comments and prose outside a string", () => {
    const src = [`// the old overflow-x-auto wrapper is gone`, `/* overflow-x-auto */`, `<p>overflow-x-auto is a class</p>`, `<div className="relative">`].join("\n");
    expect(sideways(src)).toEqual([]);
  });

  it("takes an allow-list by path or path:line, each with a written reason", () => {
    const src = `<pre className="relative overflow-x-auto">\n<div className="relative overflow-x-auto p-1">`;
    expect(sideways(src, { allow: { "app/page.tsx:1": "a calendar address shown on one line to copy; not a table" } }).map((h) => h.line)).toEqual([2]);
    expect(sideways(src, { allow: { "app/page.tsx": "code samples only" } })).toEqual([]);
    // an entry for another line or file excuses nothing
    expect(sideways(src, { allow: { "app/page.tsx:7": "stale", "app/other.tsx": "elsewhere" } })).toHaveLength(2);
    expect(() => sideways(src, { allow: { "app/page.tsx": "  " } })).toThrow(/needs a reason/);
  });

  it("formats a report that names the ways out", () => {
    expect(formatHorizontalScrollers([])).toBe("no sideways scrollers");
    const report = formatHorizontalScrollers(sideways(`<div className="relative overflow-x-auto">`));
    expect(report).toContain("app/page.tsx:1");
    expect(report).toContain("TableBox");
    expect(report).toContain("ColumnWindowBox");
    expect(report).toContain("allow");
  });

  it("leaves the positioning check's answers as they were", () => {
    const src = `<div className="overflow-x-auto rounded">\n<div className="relative overflow-x-auto">\n<ul className="overflow-y-auto">`;
    expect(hits(src)).toEqual([{ path: "app/page.tsx", line: 1, scroller: "overflow-x-auto", classes: "overflow-x-auto rounded" }]);
    expect(hits(src, { vertical: true }).map((h) => h.line)).toEqual([1, 3]);
  });

  it("the foundation's own components have no sideways scroller", () => {
    const files = collectSourceFiles(join(__dirname, ".."), ["ui", "session", "access", "undo", "theme", "brand", "alerts", "assistant"]);
    const found = findHorizontalScrollers(files);
    expect(found, formatHorizontalScrollers(found)).toEqual([]);
  });
});
