import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { THEME_STAMP_HOLD_ATTRIBUTE } from "../theme/theme";
import { compileThemeCss, flattenCss } from "./_tailwind";

// brand/theme.css is plain CSS, so these are source-text invariants: the rules
// that make dark mode safe by default for every consumer. If one disappears,
// un-darkened hub code silently regresses to invisible text — lock them here.
const css = readFileSync(join(__dirname, "../brand/theme.css"), "utf8");

describe("theme.css page ground", () => {
  it("owns body background/color from the theme vars, inside @layer base", () => {
    const base = css.match(/@layer base \{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(base).toContain("background: var(--background)");
    expect(base).toContain("color: var(--foreground)");
  });

  it("syncs color-scheme with the stamped theme", () => {
    expect(css).toMatch(/:root \{\s*color-scheme: light;/);
    expect(css).toMatch(/:root\[data-theme="dark"\] \{\s*color-scheme: dark;/);
  });

  it("gives native <select> options a dark ground in dark mode, unlayered", () => {
    const rule = css.match(
      /\[data-theme="dark"\] option,\s*\[data-theme="dark"\] optgroup \{([^}]*)\}/,
    );
    expect(rule?.[1]).toContain("background-color: var(--brand-surface)");
    expect(rule?.[1]).toContain("color: var(--foreground)");
    const base = css.match(/@layer base \{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(base).not.toContain("option");
  });
});

// v0.61.0: ThemeToggle puts THEME_STAMP_HOLD_ATTRIBUTE on <html> for the one
// stamp it makes on a page the inline script did not stamp; this rule is the
// other half. Without it the attribute holds nothing and the controls fade.
//
// WHERE IT SITS. For !important declarations CSS turns the layer order round:
// the earliest layer wins and an unlayered !important rule loses to every
// layered one. Tailwind's order is theme, base, components, utilities, with
// `properties` put before them when an app uses a utility that registers a
// --tw-* variable (`border`). The rule is in @layer theme, where it outranks
// an important transition utility (`transition-colors!`, compiled into
// utilities); `properties` is earlier still and must hold no transition. The
// second test reads that from the sheet an app gets (compiled with `border`
// too); unlayered, as the rule was first written, it fails.
describe("the first theme stamp holds transitions off", () => {
  const hold = `:root[${THEME_STAMP_HOLD_ATTRIBUTE}]`;

  it("answers the hold attribute with transition: none, on everything, inside @layer theme and !important", () => {
    const at = css.indexOf(`\n  ${hold},\n  ${hold} *,\n  ${hold} *::before,\n  ${hold} *::after {`);
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at, css.indexOf("}", at))).toMatch(/\{\s*transition: none !important;\s*$/);
    // The block the rule is in is `@layer theme {`, itself at the top level.
    const before = css.slice(0, at).replace(/\/\*[\s\S]*?\*\//g, "");
    const open: number[] = [];
    for (let i = 0; i < before.length; i += 1) {
      if (before[i] === "{") open.push(i);
      else if (before[i] === "}") open.pop();
    }
    expect(open).toHaveLength(1);
    expect(before.slice(0, open[0]).trimEnd().split("\n").pop()).toBe("@layer theme");
  });

  it("outranks an important transition utility in the compiled sheet: its layer comes first", async () => {
    const out = await compileThemeCss(["transition-colors!", "border"]);
    // Every layer-order statement of the sheet, in order: `properties` alone first, then Tailwind's four.
    const order = [...out.matchAll(/@layer ([a-z, ]+);/g)].flatMap((m) => m[1].split(", "));
    expect(order).toEqual(["properties", "theme", "base", "components", "utilities"]);
    const rules = flattenCss(out);
    const layerOf = (r: { within: string[] }) => r.within.find((w) => w.startsWith("@layer "))?.slice(7) ?? "(unlayered)";
    const held = rules.filter((r) => r.selector.includes(`[${THEME_STAMP_HOLD_ATTRIBUTE}]`));
    expect(held).toHaveLength(1);
    expect(held[0].decls).toEqual(["transition: none !important"]);
    const utility = rules.filter((r) => r.selector === ".transition-colors\\!");
    expect(utility).toHaveLength(1);
    const important = utility[0].decls.filter((d) => /^transition-/.test(d));
    expect(important.length).toBeGreaterThan(0);
    for (const d of important) expect(d).toMatch(/!important$/);
    // Both !important: the one in the earlier layer wins. -1 would be an unlayered rule, which loses.
    const rank = (layer: string) => order!.indexOf(layer);
    expect(rank(layerOf(held[0]))).toBeGreaterThan(-1);
    expect(rank(layerOf(held[0]))).toBeLessThan(rank(layerOf(utility[0])));
    // Nothing in a layer earlier than the hold's sets a transition at all (`properties` holds --tw-* defaults only).
    for (const r of rules) {
      if (layerOf(r) === "(unlayered)" || rank(layerOf(r)) >= rank(layerOf(held[0]))) continue;
      expect(r.decls.filter((d) => /^transition/.test(d)), `${layerOf(r)} ${r.selector}`).toEqual([]);
    }
    // And no other layered !important transition in the sheet sits in a layer as early as the hold's (an unlayered one loses to it).
    for (const r of rules) {
      if (r === held[0] || layerOf(r) === "(unlayered)" || !r.decls.some((d) => /^transition(-[a-z-]+)?:.*!important$/.test(d))) continue;
      expect(rank(layerOf(r)), r.selector).toBeGreaterThan(rank(layerOf(held[0])));
    }
  });

  it("is the only rule that names the attribute", () => {
    expect(css.split(`[${THEME_STAMP_HOLD_ATTRIBUTE}]`).length - 1).toBe(4);
  });
});

// ui/FrozenTableHeaders.tsx sets data-frozen + --frozen-offset; these rules
// are the other half. Unlayered, like the option rule, so a cell's own
// bg-* / z-* / sticky utilities (all layered) cannot undo them.
describe("frozen table headers", () => {
  const rule = (selector: string) => {
    const at = css.indexOf(`\n${selector} {`);
    expect(at, selector).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf("}", at));
  };

  it("moves the header cells by the offset, on an opaque ground in both themes", () => {
    const light = rule("thead[data-frozen] > tr > *");
    expect(light).toContain("transform: translateY(var(--frozen-offset, 0px))");
    expect(light).toContain("background-color: var(--color-white)");
    expect(rule('[data-theme="dark"] thead[data-frozen] > tr > *')).toContain("background-color: var(--color-zinc-900)");
  });

  it("never repositions a header cell that is itself sticky (a held first column)", () => {
    const positioned = rule("thead[data-frozen] > tr > :not([data-sticky-column], [data-frozen-sticky])");
    expect(positioned).toContain("position: relative");
    expect(rule("thead[data-frozen] > tr > :is([data-sticky-column], [data-frozen-sticky])")).not.toContain("position");
  });

  it("stacks above a held body column (z-10) and below sticky bars and popovers (z-20)", () => {
    const z = (s: string) => Number(rule(s).match(/z-index: (\d+)/)?.[1]);
    const cell = z("thead[data-frozen] > tr > :not([data-sticky-column], [data-frozen-sticky])");
    const held = z("thead[data-frozen] > tr > :is([data-sticky-column], [data-frozen-sticky])");
    expect(cell).toBeGreaterThan(10);
    expect(held).toBeGreaterThan(cell);
    expect(held).toBeLessThan(20);
  });

  it("is unlayered, and prints where the table drew it", () => {
    for (const layer of css.matchAll(/@layer [a-z]+ \{([\s\S]*?)\n\}/g)) expect(layer[1]).not.toContain("data-frozen");
    const print = css.slice(css.indexOf("thead[data-frozen] > tr > * {", css.indexOf("@media print {\n  thead")));
    expect(print.slice(0, print.indexOf("}"))).toContain("transform: none");
  });
});

describe("entity typography", () => {
  it("body text reads the entity body face, with Montserrat as the default", () => {
    expect(css).toMatch(
      /\nbody \{\s*--brand-font-body: var\(--font-montserrat, "Montserrat"\);\s*--brand-font-heading: var\(--font-montserrat, "Montserrat"\);\s*font-family: var\(--brand-font-body\)/,
    );
    expect(css).toContain("--font-sans: var(--brand-font-body);");
  });

  it("font roles are declared on body, never :root (next/font vars live on <body>)", () => {
    // A var() inside a custom property resolves where it is declared; on :root
    // --font-montserrat is undefined and the role collapses to its fallback.
    for (const block of [':root {', ':root[data-entity="FVO"] {', ':root[data-entity="ON"] {']) {
      const start = css.indexOf(block);
      expect(css.slice(start, css.indexOf("\n}", start))).not.toContain("--brand-font-");
    }
  });

  it("FVO body is Open Sans and its headings Montserrat, inside @layer base", () => {
    expect(css).toMatch(/:root\[data-entity="FVO"\] body \{\s*--brand-font-body: var\(--font-open-sans, "Open Sans"\);/);
    const base = css.match(/@layer base \{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(base).toContain(':root[data-entity="FVO"] :where(h1, h2, h3, h4, h5, h6)');
    expect(base).toContain("var(--brand-font-heading)");
  });

  it("no unscoped heading font rule — SEQ/ON headings keep inheriting", () => {
    expect(css).not.toMatch(/^\s*h1,\s*$/m);
  });
});

describe("dark-mode contrast rescue", () => {
  it("rescues un-darkened mid-gray text across all five gray families", () => {
    for (const fam of ["gray", "slate", "zinc", "neutral", "stone"]) {
      expect(css).toContain(`.text-${fam}-500`);
      expect(css).toContain(`.text-${fam}-600`);
      expect(css).toContain(`.text-${fam}-900`);
    }
  });

  it("rescues un-darkened light borders", () => {
    expect(css).toContain(".border-zinc-200");
    expect(css).toContain(".border-zinc-300");
  });

  it("leaves elements that declare their own dark: styles alone", () => {
    const guards = css.match(/:not\(\[class\*="dark:text"\]\)/g) ?? [];
    expect(guards.length).toBeGreaterThanOrEqual(3);
    expect(css).toContain(':not([class*="dark:border"])');
  });

  it("stays scoped to the stamped dark theme, never the media query", () => {
    const rescue = css.slice(css.indexOf("Dark-mode contrast rescue"));
    expect(rescue).toContain('[data-theme="dark"]');
    expect(rescue).not.toContain("prefers-color-scheme");
  });
});

describe("ui components use theme-aware muted text", () => {
  it.each(["Field", "SaveState"])("%s has no un-darkened zinc text", (name) => {
    const src = readFileSync(join(__dirname, `../ui/${name}.tsx`), "utf8");
    const unpaired = src
      .match(/className="[^"]*"/g)
      ?.filter((c) => /text-(gray|slate|zinc|neutral|stone)-[2-9]/.test(c) && !c.includes("dark:text"));
    expect(unpaired ?? []).toEqual([]);
  });
});
