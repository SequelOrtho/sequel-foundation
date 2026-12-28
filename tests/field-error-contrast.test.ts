import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ENTITY_KEYS, type EntityKey } from "../brand/entities";
import { brandColors, type ThemeName } from "../brand/palette";
import { ASK_ERROR_CLASS } from "../assistant/panel-copy";
import { ExpiryBody } from "../session/SessionWatch";
import { AdaptiveSelect } from "../ui/AdaptiveSelect";
import { Field, FieldError, RequiredLegend, RequiredMark } from "../ui/Field";
import { SearchCombobox } from "../ui/SearchCombobox";
import { SectionSaveBar, type SaveRunner } from "../ui/SectionSave";
import { contrast, tailwindHex } from "./_contrast";
import { compareSpecificity, compileClasses, compileThemeCss, flattenCss, specificity, type CompiledRule } from "./_tailwind";

// A field's error words, its required asterisks, the Save row's refused-save
// line and the idle dialog's failure line meet 4.5:1 on every ground a form sits on, for every entity in both
// themes. v0.53.3: they were drawn in `--brand-danger` (#e51919 in the light
// theme), which as words passes on white and little else: 4.49:1 on zinc-50, 4.41:1 on
// the Sequel and OrthoNebraska surface, 4.24:1 on Fox Valley's. They now read
// the theme's red for words, `--ryg-red-text` (#b91c1c light, #f87171 dark).
// Decided in the session that built it; not an owner ruling.
//
// Nothing here is read from a class string's order or from a table of hexes:
// the inks come from the components' rendered markup, the rule that paints
// from the compiled stylesheet (the real Tailwind engine plus brand/theme.css,
// by specificity and then order), and each token's value from the same
// stylesheet's `:root` blocks, as `<html data-entity data-theme>` selects them.

const THEMES: ThemeName[] = ["light", "dark"];
const INK = "text-ryg-red-text";
const OPTIONS = [
  { id: 1, label: "One" },
  { id: 2, label: "Two" },
];
const noop = () => {};

// ── The inks, from the rendered markup ─────────────────────────────────────
type Tag = { tag: string; attrs: string; text: string };
const tags = (el: ReactElement): Tag[] => [...renderToStaticMarkup(el).matchAll(/<(\w+)((?:\s[^>]*)?)>([^<]*)/g)].map((m) => ({ tag: m[1], attrs: m[2], text: m[3] }));
const classOf = (t: Tag): string[] => (/\sclass="([^"]*)"/.exec(t.attrs)?.[1] ?? "").split(/\s+/).filter(Boolean);
const isErrorLine = (t: Tag) => /\srole="alert"/.test(t.attrs);
const isAsterisk = (t: Tag) => /\saria-hidden="true"/.test(t.attrs) && t.text.trim() === "*";
const isFailureLine = (t: Tag) => /\srole="status"/.test(t.attrs) && t.text.trim() !== "";

type Drawn = { name: string; classes: string[] };
function drawn(name: string, el: ReactElement, pick: (t: Tag) => boolean, count: number): Drawn[] {
  const hits = tags(el).filter(pick);
  if (hits.length !== count) throw new Error(`field-error-contrast: ${name} drew ${hits.length} such elements, expected ${count}`);
  return hits.map((t) => ({ name, classes: classOf(t) }));
}

const input = createElement("input", { type: "text" });
const group = createElement("div", null, input);
const ERROR_LINES: Drawn[] = [
  ...drawn("FieldError", createElement(FieldError, { id: "a-error", children: "Enter a name." }), isErrorLine, 1),
  ...drawn("Field error= round a plain input", createElement(Field, { label: "Name", error: "Enter a name.", required: true, children: input }), isErrorLine, 1),
  ...drawn("Field error= round a grouped control with an id", createElement(Field, { label: "Name", error: "Enter a name.", id: "g", children: group }), isErrorLine, 1),
  ...drawn("Field error= round a grouped control with no id", createElement(Field, { label: "Name", error: "Enter a name.", children: group }), isErrorLine, 1),
  ...drawn("AdaptiveSelect error=", createElement(AdaptiveSelect, { label: "Owner", options: OPTIONS, error: "Choose an owner.", required: true }), isErrorLine, 1),
  ...drawn("SearchCombobox error=", createElement(SearchCombobox, { label: "Owner", options: OPTIONS, value: null, onChange: noop, error: "Choose an owner.", required: true }), isErrorLine, 1),
];
const ASTERISKS: Drawn[] = [
  ...drawn("RequiredMark", createElement(RequiredMark), isAsterisk, 1),
  ...drawn("RequiredLegend", createElement(RequiredLegend), isAsterisk, 1),
  ...drawn("Field required", createElement(Field, { label: "Name", required: true, children: input }), isAsterisk, 1),
  ...drawn("AdaptiveSelect required", createElement(AdaptiveSelect, { label: "Owner", options: OPTIONS, required: true }), isAsterisk, 1),
  ...drawn("SearchCombobox required", createElement(SearchCombobox, { label: "Owner", options: OPTIONS, value: null, onChange: noop, required: true }), isAsterisk, 1),
];
// The Save row's refused-save line: role="alert" error words too. Until v0.53.3
// it was the raw pair text-red-700 dark:text-red-400 (#c10007 / #ff6467).
const refused: SaveRunner = { saving: false, savedAt: null, error: "Save failed.", run: async () => true };
const SAVE_ERROR_LINES: Drawn[] = [
  ...drawn("SectionSaveBar's refused-save line", createElement(SectionSaveBar, { dirty: true, runner: refused }), isErrorLine, 1),
  ...drawn("SectionSaveBar's refused-save line, floating", createElement(SectionSaveBar, { dirty: true, runner: refused, float: true }), isErrorLine, 1),
];
const FAILURE_LINES: Drawn[] = drawn("the idle dialog's failure line", createElement(ExpiryBody, { until: Date.now() + 60_000, failed: true }), isFailureLine, 1);
// Ask the Hub's error line (v0.58.7; until then the raw pair text-red-700
// dark:text-red-300). The panel shows it only after a refused request, so it
// is not drawn here: the class is the constant the panel puts on the line,
// and tests/assistant-panel.test.tsx holds that the rendered line carries it.
const ASK_ERROR_LINES: Drawn[] = [{ name: "Ask the Hub's error line", classes: ASK_ERROR_CLASS.split(/\s+/).filter(Boolean) }];
const ALL: Drawn[] = [...ERROR_LINES, ...ASTERISKS, ...SAVE_ERROR_LINES, ...FAILURE_LINES, ...ASK_ERROR_LINES];

// ── Which rule paints, from the compiled stylesheet ────────────────────────
const setsColour = (r: { props: string[] }) => r.props.includes("color");

/** The rule that paints the element's text for a theme: the last rule of the highest specificity among those that apply. */
function winner(rules: CompiledRule[], classes: string[], theme: ThemeName): CompiledRule {
  let best: CompiledRule | undefined;
  for (const rule of rules) {
    if (!setsColour(rule) || !classes.includes(rule.token)) continue;
    const variants = rule.token.split(":").slice(0, -1);
    for (const v of variants) if (v !== "dark") throw new Error(`field-error-contrast: unknown variant in "${rule.token}"`);
    if (variants.includes("dark") && theme !== "dark") continue;
    if (!best || compareSpecificity(specificity(rule.selector), specificity(best.selector)) >= 0) best = rule;
  }
  if (!best) throw new Error(`field-error-contrast: nothing paints "${classes.join(" ")}" in the ${theme} theme`);
  return best;
}

// ── What a custom property is worth, from the compiled stylesheet ──────────
type Flat = { selector: string; decls: string[]; within: string[] };
const sheets = new Map<string, Promise<Flat[]>>();
const sheet = (classes: string[]): Promise<Flat[]> => {
  const key = [...classes].sort().join(" ");
  if (!sheets.has(key)) sheets.set(key, compileThemeCss(classes).then(flattenCss));
  return sheets.get(key)!;
};

/**
 * The page a root rule is matched against. "light" and "dark" are an app as it
 * runs: a script has stamped `<html data-theme>`. "no-script dark" is the same
 * app with scripts off on a device set to dark: nothing stamps data-theme, and
 * `@media (prefers-color-scheme: dark)` is true (theme.css, "No-JS fallback").
 */
type PageMode = ThemeName | "no-script dark";

/** Does a `:root…` selector select this page's `<html>`? Null for a selector that is not about the root alone. */
function rootMatch(selector: string, entity: EntityKey, mode: PageMode): boolean | null {
  const m = /^(?::root|html)((?:\[[^\]]+\]|:not\(\[[^\]]+\]\))*)$/.exec(selector.trim());
  if (!m) return null;
  // Sequel is the page with no data-entity attribute (theme.css, "Entity brands").
  const html: Record<string, string | undefined> = { "data-entity": entity === "SEQ" ? undefined : entity, "data-theme": mode === "no-script dark" ? undefined : mode };
  for (const [, not, name, value] of m[1].matchAll(/(:not\()?\[([\w-]+)(?:="([^"]*)")?\]\)?/g)) {
    // data-main-button and the like are not set on this page.
    const has = name in html && html[name] !== undefined && (value === undefined || html[name] === value);
    if (not ? has : !has) return false;
  }
  return true;
}

/** Do a rule's at-rules hold on this page? Layers always do; the dark media query only with scripts off on a dark device. */
function withinApplies(within: string[], mode: PageMode): boolean {
  return within.every((w) => {
    if (/^@layer\b/.test(w)) return true;
    if (/^@media\s*\(prefers-color-scheme:\s*dark\)$/.test(w)) return mode === "no-script dark";
    return false; // print, reduced motion, @supports: not the page being read
  });
}

/** A custom property's value on `<html>`, by specificity then order, with `var()` followed. */
function rootVar(flat: Flat[], name: string, entity: EntityKey, theme: PageMode): string {
  let best: { value: string; spec: ReturnType<typeof specificity> } | undefined;
  for (const rule of flat) {
    if (!withinApplies(rule.within, theme)) continue;
    for (const part of rule.selector.split(",")) {
      if (rootMatch(part, entity, theme) !== true) continue;
      for (const decl of rule.decls) {
        const hit = new RegExp(`^${name}\\s*:\\s*(.+)$`).exec(decl);
        if (!hit) continue;
        const spec = specificity(part.trim());
        if (!best || compareSpecificity(spec, best.spec) >= 0) best = { value: hit[1].trim(), spec };
      }
    }
  }
  if (!best) throw new Error(`field-error-contrast: ${name} is not declared for ${entity} ${theme}`);
  const ref = /^var\((--[\w-]+)\)$/.exec(best.value);
  if (ref) return rootVar(flat, ref[1], entity, theme);
  if (!/^#[0-9a-f]{6}$/i.test(best.value)) throw new Error(`field-error-contrast: ${name} is "${best.value}", not a hex`);
  return best.value.toLowerCase();
}

/** The hex an element with these classes is painted in. */
async function inkHex(classes: string[], entity: EntityKey, theme: ThemeName): Promise<string> {
  const rule = winner(await compileClasses(classes), classes, theme);
  const decl = rule.decls.find((d) => /^color\s*:/.test(d))!;
  const ref = /^color\s*:\s*var\((--[\w-]+)\)$/.exec(decl);
  if (!ref) throw new Error(`field-error-contrast: "${rule.token}" paints "${decl}", not a theme token`);
  return rootVar(await sheet(classes), ref[1], entity, theme);
}

// ── The grounds ────────────────────────────────────────────────────────────
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** `top` at `alpha` over `under`, composited in sRGB as a browser does a translucent background. */
const over = (top: string, alpha: number, under: string): string => {
  const [t, u] = [channels(top), channels(under)];
  return `#${t.map((c, i) => Math.round(c * alpha + u[i] * (1 - alpha)).toString(16).padStart(2, "0")).join("")}`;
};

const TINTS = ["red", "amber", "emerald", "sky", "violet", "teal", "orange", "rose", "green", "yellow"];
const DARK_TINTS = ["red", "amber", "emerald", "sky"];

/** Every ground a field error is expected to be read on. */
async function grounds(entity: EntityKey, theme: ThemeName): Promise<[string, string][]> {
  const flat = await sheet([INK]);
  const v = (name: string) => rootVar(flat, name, entity, theme);
  const out: [string, string][] = [
    ["the page (--background)", v("--background")],
    ["the surface (--brand-surface)", v("--brand-surface")],
  ];
  if (theme === "light") {
    out.push(["white", "#ffffff"]);
    for (const step of [50, 100, 200]) out.push([`zinc-${step}`, tailwindHex(`zinc-${step}`)]);
    for (const hue of TINTS) for (const step of [50, 100]) out.push([`${hue}-${step}`, tailwindHex(`${hue}-${step}`)]);
    // bg-blue-50 / bg-blue-100 paint the entity's ramp (theme.css maps the blue ramp onto it).
    out.push(["blue-50 (--brand-ramp-50)", v("--brand-ramp-50")], ["blue-100 (--brand-ramp-100)", v("--brand-ramp-100")]);
    out.push(["bg-brand/10 on white", over(v("--brand-primary"), 0.1, "#ffffff")]);
  } else {
    for (const step of [950, 900, 800]) out.push([`zinc-${step}`, tailwindHex(`zinc-${step}`)]);
    for (const hue of DARK_TINTS) {
      out.push([`${hue}-950`, tailwindHex(`${hue}-950`)]);
      out.push([`${hue}-950 at 40% on zinc-900`, over(tailwindHex(`${hue}-950`), 0.4, tailwindHex("zinc-900"))]);
    }
  }
  return out;
}

/** Grounds measured and known to be under 4.5:1, before and after: a field error is not for these. */
async function knownLimits(entity: EntityKey, theme: ThemeName): Promise<[string, string][]> {
  const flat = await sheet([INK]);
  if (theme === "light") return [["bg-brand/30 on white", over(rootVar(flat, "--brand-primary", entity, theme), 0.3, "#ffffff")]];
  return [["zinc-700", tailwindHex("zinc-700")], ...DARK_TINTS.map((hue): [string, string] => [`${hue}-900`, tailwindHex(`${hue}-900`)])];
}

// ── The checks ─────────────────────────────────────────────────────────────
describe("the facts the checks below stand on", () => {
  it("the stylesheet's root values are the palette's, for every entity and theme", async () => {
    const flat = await sheet([INK]);
    for (const entity of ENTITY_KEYS) {
      for (const theme of THEMES) {
        const c = brandColors(theme, entity);
        expect(rootVar(flat, "--ryg-red-text", entity, theme), `${entity} ${theme}`).toBe(c.rygRedText);
        expect(rootVar(flat, "--brand-danger", entity, theme), `${entity} ${theme}`).toBe(c.danger);
        expect(rootVar(flat, "--brand-surface", entity, theme), `${entity} ${theme}`).toBe(c.surface);
        expect(rootVar(flat, "--background", entity, theme), `${entity} ${theme}`).toBe(c.background);
      }
    }
  });
  it("the surface differs by entity in the light theme, so one entity's check does not stand for the others", async () => {
    const flat = await sheet([INK]);
    expect(rootVar(flat, "--brand-surface", "SEQ", "light")).toBe("#f8f8f8");
    expect(rootVar(flat, "--brand-surface", "FVO", "light")).toBe("#f2f4f4");
    expect(rootVar(flat, "--brand-surface", "ON", "light")).toBe("#f8f8f8");
  });
  it("a translucent brand tint is mixed the way the report's hexes were", () => {
    expect(over("#006a9c", 0.1, "#ffffff")).toBe("#e6f0f5");
    expect(over("#006a9c", 0.3, "#ffffff")).toBe("#b3d2e1");
  });
});

describe("what the foundation draws its error words and asterisks in", () => {
  for (const { name, classes } of ALL) {
    it(`${name}: one text colour, the red for words, and no dark twin`, async () => {
      const rules = (await compileClasses(classes)).filter(setsColour);
      // One class on the element sets a colour, and it compiles to one rule.
      expect(rules.map((r) => r.token)).toEqual([INK]);
      expect(rules[0].selector).toBe(`.${INK}`);
      expect(rules[0].decls).toEqual(["color: var(--ryg-red-text)"]);
      for (const theme of THEMES) expect(winner(rules, classes, theme).token, theme).toBe(INK);
    });

    it(`${name}: no other rule of the compiled theme repaints it, in either theme`, async () => {
      // The dark-mode contrast rescue and every other unlayered rule of
      // brand/theme.css beat a utility wherever they match. None may name a
      // class this element carries, its tag, or the attributes it is found by.
      const tag = [...FAILURE_LINES, ...ASK_ERROR_LINES].some((d) => d.name === name) ? "p" : "span";
      const escaped = (token: string) => token.replace(/[^\w-]/g, "\\$&");
      const names = (selector: string, token: string) => selector.includes(`.${escaped(token)}`) && !/[\w-]/.test(selector[selector.indexOf(`.${escaped(token)}`) + escaped(token).length + 1] ?? "");
      const others = (await sheet(classes)).filter((r) => r.decls.some((d) => /^color\s*:/.test(d)) && r.selector !== `.${INK}`);
      expect(others.length).toBeGreaterThan(3); // the rescue's three rules are in the sheet being read
      for (const rule of others) {
        for (const token of classes) expect(names(rule.selector, token), `${rule.selector} names .${token}`).toBe(false);
        expect(new RegExp(`(^|[\\s,>+~(])${tag}(?![\\w-])`).test(rule.selector), `${rule.selector} names <${tag}>`).toBe(false);
        expect(/\[(role|aria-hidden|class\^|class\$)/.test(rule.selector) || /(^|[\s,>+~(])\*/.test(rule.selector), rule.selector).toBe(false);
      }
    });
  }

  it("the token is declared on the root and in the dark block only, so every entity reads the same red", async () => {
    const declared = (await sheet([INK])).filter((r) => r.decls.some((d) => /^--ryg-red-text\s*:/.test(d))).map((r) => r.selector);
    expect(declared).toEqual([":root", ':root[data-theme="dark"]']);
    for (const theme of THEMES) expect(new Set(await Promise.all(ENTITY_KEYS.map((e) => inkHex([INK], e, theme)))).size, theme).toBe(1);
    expect(await inkHex([INK], "SEQ", "light")).toBe("#b91c1c");
    expect(await inkHex([INK], "SEQ", "dark")).toBe("#f87171");
  });
});

describe("error words, asterisks and the failure line meet 4.5:1 on every ground a form sits on", () => {
  for (const entity of ENTITY_KEYS) {
    for (const theme of THEMES) {
      for (const { name, classes } of ALL) {
        it(`${entity}, ${theme}: ${name}`, async () => {
          const ink = await inkHex(classes, entity, theme);
          const all = await grounds(entity, theme);
          expect(all.length).toBeGreaterThanOrEqual(theme === "light" ? 29 : 13);
          for (const [ground, hex] of all) {
            const ratio = contrast(ink, hex);
            expect(ratio, `${ink} on ${ground} ${hex}: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
          }
        });
      }
    }
  }
});

describe("known limits: grounds a field error is not for", () => {
  // Measured, under 4.5:1 with the old red and with the new one, and left as
  // they are (DESIGN-CONVENTIONS §3 "Required fields"). Written as cases so the
  // next reader sees they were looked at, and so a token change that lifts one
  // shows up here.
  for (const entity of ENTITY_KEYS) {
    for (const theme of THEMES) {
      it(`${entity}, ${theme}: every one is still under 4.5:1`, async () => {
        const ink = await inkHex([INK], entity, theme);
        for (const [ground, hex] of await knownLimits(entity, theme)) expect(contrast(ink, hex), `${ink} on ${ground} ${hex}`).toBeLessThan(4.5);
      });
    }
  }
  it("a 30% brand tint in the light theme: 4.07 (Sequel), 4.14 (Fox Valley), 4.22 (OrthoNebraska)", async () => {
    const at = async (entity: EntityKey) => contrast(await inkHex([INK], entity, "light"), (await knownLimits(entity, "light"))[0][1]).toFixed(2);
    expect(await Promise.all(ENTITY_KEYS.map(at))).toEqual(["4.07", "4.14", "4.22"]);
  });
});

describe("known limit: scripts off on a device set to dark", () => {
  // theme.css's no-script fallback darkens the page ground and nothing else:
  // with no data-theme on <html> no `dark:` utility applies, so cards, inputs
  // and the surface stay light, and so do the status tokens. Error words then
  // pass on every light ground and miss on the bare page. Giving the fallback
  // the dark red instead would turn that round: 7.16:1 on the page and under
  // 3:1 on white, zinc-50, zinc-100 and each surface, for these words and for
  // every status word that reads the same token. No red reaches 4.5:1 on both
  // #0a0a0a and white. Left as it is; measured here so a change to that block
  // shows.
  const MODE = "no-script dark" as const;
  it("the fallback block is read: it sets the page ground, in the dark media query, for a page with no data-theme", async () => {
    const flat = await sheet([INK]);
    const block = flat.filter((r) => r.within.some((w) => /prefers-color-scheme:\s*dark/.test(w)) && r.decls.some((d) => /^--background\s*:/.test(d)));
    expect(block.map((r) => r.selector)).toEqual([":root:not([data-theme])"]);
    for (const entity of ENTITY_KEYS) {
      expect(rootVar(flat, "--background", entity, MODE), entity).toBe("#0a0a0a");
      expect(rootVar(flat, "--background", entity, "light"), entity).toBe("#ffffff");
      // Not restated there: the surface and the red for words keep their light values.
      expect(rootVar(flat, "--brand-surface", entity, MODE), entity).toBe(rootVar(flat, "--brand-surface", entity, "light"));
      expect(rootVar(flat, "--ryg-red-text", entity, MODE), entity).toBe("#b91c1c");
    }
  });
  it("error words keep 4.5:1 on white, zinc-50, zinc-100 and each surface, and are 3.06:1 on the bare page", async () => {
    const flat = await sheet([INK]);
    for (const entity of ENTITY_KEYS) {
      const ink = rootVar(flat, "--ryg-red-text", entity, MODE);
      for (const ground of ["#ffffff", tailwindHex("zinc-50"), tailwindHex("zinc-100"), rootVar(flat, "--brand-surface", entity, MODE)]) {
        expect(contrast(ink, ground), `${entity}: ${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(ink, rootVar(flat, "--background", entity, MODE)).toFixed(2), entity).toBe("3.06");
    }
  });
  it("the dark theme's red in that block would be under 3:1 on every one of those light grounds: why it is not set there", async () => {
    const flat = await sheet([INK]);
    for (const entity of ENTITY_KEYS) {
      const darkRed = rootVar(flat, "--ryg-red-text", entity, "dark");
      expect(contrast(darkRed, rootVar(flat, "--background", entity, MODE)).toFixed(2), entity).toBe("7.16");
      for (const ground of ["#ffffff", tailwindHex("zinc-50"), tailwindHex("zinc-100"), rootVar(flat, "--brand-surface", entity, MODE)]) {
        expect(contrast(darkRed, ground), `${entity}: ${darkRed} on ${ground}`).toBeLessThan(3);
      }
      expect(contrast(darkRed, "#ffffff").toFixed(2), entity).toBe("2.77");
    }
  });
});

describe("what it was before v0.53.3", () => {
  const BEFORE = ["text-xs", "text-brand-danger", "mt-1", "block"];
  const was = async (entity: EntityKey, ground: string) => contrast(await inkHex(BEFORE, entity, "light"), ground).toFixed(2);
  it("the danger token as 12px words passed on white, and by a hair on amber-50 and yellow-50, and nowhere else a form sits", async () => {
    expect(await inkHex(BEFORE, "SEQ", "light")).toBe("#e51919");
    expect(await was("SEQ", "#ffffff")).toBe("4.68");
    expect(await was("SEQ", tailwindHex("zinc-50"))).toBe("4.49");
    expect(await was("SEQ", tailwindHex("zinc-100"))).toBe("4.26");
    expect(await was("SEQ", brandColors("light", "SEQ").surface)).toBe("4.41");
    expect(await was("FVO", brandColors("light", "FVO").surface)).toBe("4.24");
    expect(await was("ON", brandColors("light", "ON").surface)).toBe("4.41");
    expect(await was("SEQ", tailwindHex("amber-50"))).toBe("4.52");
    expect(await was("SEQ", tailwindHex("yellow-50"))).toBe("4.53");
    const danger = await inkHex(BEFORE, "SEQ", "light");
    for (const entity of ENTITY_KEYS) {
      const passed = (await grounds(entity, "light")).filter(([, hex]) => contrast(danger, hex) >= 4.5).map(([name]) => name);
      expect(passed, entity).toEqual(["the page (--background)", "white", "amber-50", "yellow-50"]);
    }
  });
  it("the Save row's refused-save line was a raw red pair, not the token: close in colour, outside the rule", async () => {
    const RAW = ["text-xs", "text-red-700", "dark:text-red-400"];
    const rules = await compileClasses(RAW);
    expect(winner(rules, RAW, "light").token).toBe("text-red-700");
    expect(winner(rules, RAW, "dark").token).toBe("dark:text-red-400");
    expect([tailwindHex("red-700"), tailwindHex("red-400")]).toEqual(["#c10007", "#ff6467"]);
  });
  it("the dark theme is unchanged: both tokens are the same red there", async () => {
    for (const entity of ENTITY_KEYS) expect(await inkHex(BEFORE, entity, "dark"), entity).toBe(await inkHex([INK], entity, "dark"));
  });
});

describe("the danger token is not text ink anywhere the foundation draws", () => {
  // `--brand-danger` is for fills, borders and icons (bg-brand-danger,
  // border-brand-danger stay). A text utility on it, under any variant, in the
  // spellings listed below (each one compiled here to show Tailwind paints text
  // with it), or an inline colour, with or without a fallback, fails here.
  const ROOT = resolve(__dirname, "..");
  // Every top-level source folder: ui/ and session/ are where it was, the rest are held to the same rule.
  const DIRS = readdirSync(ROOT, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !["node_modules", "tests", "docs"].includes(e.name))
    .map((e) => e.name);
  const AS_TEXT = [
    /(?<![\w-])text-brand-danger(?![\w-])/, // text-brand-danger, dark:text-brand-danger, text-brand-danger/80
    /(?<![\w-])text-\((color:)?--(color-)?brand-danger(?![\w-])/, // text-(--brand-danger), text-(color:--brand-danger)
    /(?<![\w-])text-\[(color:)?(var\()?--(color-)?brand-danger(?![\w-])/, // text-[var(--brand-danger)], text-[color:var(--brand-danger)], text-[--brand-danger]
    /(?<![\w-])color:\s*["'`]?var\(\s*--(color-)?brand-danger(?![\w-])/, // style={{ color: "var(--brand-danger)" }}, with or without a fallback
  ];
  // The spellings the guard is known to catch. It reads a class or an inline
  // colour written out in the source; a class name built from pieces at run
  // time, or the token reached through another custom property, is not seen.
  const BAD_CLASSES = ["text-brand-danger", "dark:text-brand-danger", "hover:text-brand-danger/80", "text-(--brand-danger)", "text-(color:--brand-danger)", "text-[var(--brand-danger)]", "text-[color:var(--brand-danger)]", "text-[var(--brand-danger,#e51919)]"];
  const BAD_INLINE = ['color: "var(--brand-danger)"', 'color: "var(--brand-danger, #e51919)"', "color: var(--color-brand-danger)"];
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : []));

  it("the patterns catch each spelling and leave fills and borders alone", () => {
    for (const bad of [...BAD_CLASSES.map((c) => `mt-2 ${c} block`), ...BAD_INLINE, "text-[--color-brand-danger]"]) {
      expect(AS_TEXT.some((re) => re.test(bad)), bad).toBe(true);
    }
    for (const fine of ["bg-brand-danger text-white", "aria-invalid:border-brand-danger", "text-brand-danger-ground", "text-(--brand-danger-ground)", "--brand-danger: #e51919", "backgroundColor: var(--brand-danger)", "color: var(--brand-danger-ground)"]) {
      expect(AS_TEXT.some((re) => re.test(fine)), fine).toBe(false);
    }
  });

  it("each class spelling in the list is one Tailwind compiles to the danger token as text colour", async () => {
    const rules = await compileClasses(BAD_CLASSES);
    for (const token of BAD_CLASSES) {
      const own = rules.filter((r) => r.token === token && setsColour(r));
      expect(own.length, token).toBeGreaterThan(0);
      expect(own.some((r) => r.decls.some((d) => /^color\s*:.*var\(--brand-danger\b/.test(d))), `${token}: ${own.flatMap((r) => r.decls).join("; ")}`).toBe(true);
    }
  });

  it("no source file outside tests/ and docs/ uses it as text", () => {
    expect(DIRS).toEqual(expect.arrayContaining(["ui", "session", "alerts", "assistant", "access"]));
    const all = DIRS.flatMap((d) => files(join(ROOT, d)));
    expect(all.length).toBeGreaterThan(50);
    expect(all.map((f) => relative(ROOT, f))).toEqual(expect.arrayContaining(["ui/Field.tsx", "session/SessionWatch.tsx", "ui/Button.tsx"]));
    const hits = all.flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, i) => (AS_TEXT.some((re) => re.test(line)) ? [`${relative(ROOT, file)}:${i + 1}`] : [])),
    );
    expect(hits).toEqual([]);
  });
});
