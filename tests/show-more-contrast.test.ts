import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ENTITY_KEYS } from "../brand/entities";
import { brandColors, type ThemeName } from "../brand/palette";
import { SHOW_FEWER_INK_CLASS } from "../ui/ShowMore";
import { ZINC, contrast } from "./_contrast";
import { compareSpecificity, compileClasses, specificity, type CompiledRule } from "./_tailwind";

// "Show fewer" meets 4.5:1 at rest and under the pointer, in both themes, on
// every ground a list can sit on. v0.49.2: the hover colour (red-800) had no
// dark twin, so in the dark theme the hovered link went to red-800 on a dark
// ground (owner's decision page, 2026-12-11: "the hover colour is too faint
// in dark mode (2.38 to 1)"; computed here, 2.37:1 on the dark page and
// 1.78:1 on a zinc-800 row).
//
// Which colour paints is read from the compiled stylesheet (the real Tailwind
// engine plus brand/theme.css, tests/_tailwind.ts), not from the order of the
// class string: Tailwind v4 has no class-order precedence, and here the
// plain hover rule beat the dark resting rule by specificity (`:hover` counts,
// the dark variant's `:where()` does not), wherever either was emitted.

const THEMES: ThemeName[] = ["light", "dark"];
type State = "rest" | "hover";
const STATES: State[] = ["rest", "hover"];

// ── Tailwind's reds, from the installed package's own theme ────────────────
const TW_THEME = readFileSync(resolve(dirname(createRequire(import.meta.url).resolve("tailwindcss/package.json")), "theme.css"), "utf8");

/** oklch() → sRGB hex, clipped to the gamut the way Chromium paints it. */
function oklchToHex(L: number, C: number, hueDeg: number): string {
  const h = (hueDeg * Math.PI) / 180;
  const [a, b] = [C * Math.cos(h), C * Math.sin(h)];
  // Oklab → linear sRGB (Björn Ottosson's matrices, the ones CSS Color 4 gives).
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  const gamma = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
  return `#${lin.map((c) => Math.round(Math.min(1, Math.max(0, gamma(c))) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** A Tailwind palette colour ("red-300") as the hex the browser paints. */
function tailwindHex(name: string): string {
  const hit = new RegExp(`--color-${name}:\\s*oklch\\(([\\d.]+)%\\s+([\\d.]+)\\s+([\\d.]+)\\)`).exec(TW_THEME);
  if (!hit) throw new Error(`show-more-contrast: no --color-${name} in tailwindcss/theme.css`);
  return oklchToHex(Number(hit[1]) / 100, Number(hit[2]), Number(hit[3]));
}

// ── Which rule wins, from the compiled stylesheet ─────────────────────────
/** The ink token that paints for a theme and pointer state: the last rule of the highest specificity among those that apply. */
function winner(rules: CompiledRule[], theme: ThemeName, state: State): string {
  const applies = (token: string) => {
    const variants = token.split(":").slice(0, -1);
    for (const v of variants) if (v !== "dark" && v !== "hover") throw new Error(`show-more-contrast: unknown variant in "${token}"`);
    return (theme === "dark" || !variants.includes("dark")) && (state === "hover" || !variants.includes("hover"));
  };
  let best: CompiledRule | undefined;
  for (const rule of rules) {
    if (!rule.props.includes("color") || !applies(rule.token)) continue;
    // Stylesheet order: a later rule of the same or higher specificity wins.
    if (!best || compareSpecificity(specificity(rule.selector), specificity(best.selector)) >= 0) best = rule;
  }
  if (!best) throw new Error(`show-more-contrast: nothing paints the ${theme} ${state} link`);
  return best.token;
}

const inkHex = (token: string): string => tailwindHex(token.slice(token.lastIndexOf(":") + 1).replace(/^text-/, ""));

/** Every ground a list is drawn on, per theme: the page, the tinted surface, a card, and a raised row or popover. */
function grounds(theme: ThemeName): [string, string][] {
  const out = new Map<string, string>();
  for (const entity of ENTITY_KEYS) {
    const c = brandColors(theme, entity);
    out.set(`${entity} page (--background)`, c.background);
    out.set(`${entity} surface (--brand-surface)`, c.surface);
  }
  if (theme === "light") {
    out.set("card (white)", "#ffffff");
    out.set("zinc-50", ZINC[50]);
    out.set("zinc-100", ZINC[100]);
  } else {
    out.set("card (zinc-900)", ZINC[900]);
    out.set("raised (zinc-800)", ZINC[800]);
  }
  return [...out];
}

const compiled = () => compileClasses(SHOW_FEWER_INK_CLASS.split(" "));

describe("the colour facts the checks below stand on", () => {
  it("Tailwind's oklch reds convert to the hexes a browser paints", () => {
    expect(tailwindHex("red-300")).toBe("#ffa2a2");
    expect(tailwindHex("red-400")).toBe("#ff6467");
    expect(tailwindHex("red-700")).toBe("#c10007");
    expect(tailwindHex("red-800")).toBe("#9f0712");
  });
  it("the zinc grounds in tests/_contrast.ts are this Tailwind's", () => {
    expect(tailwindHex("zinc-900")).toBe(ZINC[900]);
    expect(tailwindHex("zinc-800")).toBe(ZINC[800]);
  });
});

describe("the Show fewer link's class", () => {
  it("carries a dark twin for its colour at rest and for its hover colour", () => {
    const tokens = SHOW_FEWER_INK_CLASS.split(" ");
    const light = tokens.filter((t) => /^(hover:)?text-/.test(t));
    expect(light).toEqual(["text-red-700", "hover:text-red-800"]);
    for (const t of light) expect(tokens.some((d) => d.startsWith(`dark:${t.replace(/-\d+$/, "-")}`)), `dark twin of ${t}`).toBe(true);
    expect(tokens.filter((t) => t.startsWith("dark:hover:text-"))).toHaveLength(1);
  });

  it("compiles to one colour rule per token, and the dark hover rule is emitted last", async () => {
    const rules = (await compiled()).filter((r) => r.props.includes("color"));
    expect(rules.map((r) => r.token).sort()).toEqual(SHOW_FEWER_INK_CLASS.split(" ").sort());
    const last = rules[rules.length - 1];
    expect(last.token).toMatch(/^dark:hover:text-/);
    // Emitted last AND no rule outranks it, so nothing can undo it in the dark theme.
    for (const r of rules) expect(compareSpecificity(specificity(last.selector), specificity(r.selector)), r.selector).toBeGreaterThanOrEqual(0);
  });

  it("paints each theme and state from its own token", async () => {
    const rules = await compiled();
    expect(winner(rules, "light", "rest")).toBe("text-red-700");
    expect(winner(rules, "light", "hover")).toBe("hover:text-red-800");
    expect(winner(rules, "dark", "rest")).toBe("dark:text-red-400");
    expect(winner(rules, "dark", "hover")).toMatch(/^dark:hover:text-/);
  });
});

describe("Show fewer meets 4.5:1 on every ground", () => {
  for (const theme of THEMES) {
    for (const state of STATES) {
      for (const [name, ground] of grounds(theme)) {
        it(`${theme}, ${state}: ${name}`, async () => {
          const ratio = contrast(inkHex(winner(await compiled(), theme, state)), ground);
          expect(ratio, `${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
});

describe("what it was before v0.49.2", () => {
  const BEFORE = "text-red-700 dark:text-red-400 hover:text-red-800";
  it("the light theme's hover colour painted in the dark theme too, under 4.5:1 on every dark ground", async () => {
    const rules = await compileClasses(BEFORE.split(" "));
    expect(winner(rules, "dark", "rest")).toBe("dark:text-red-400");
    expect(winner(rules, "dark", "hover")).toBe("hover:text-red-800");
    for (const [name, ground] of grounds("dark")) expect(contrast(tailwindHex("red-800"), ground), name).toBeLessThan(4.5);
    const was = (ground: string) => contrast(tailwindHex("red-800"), ground).toFixed(2);
    expect(was(brandColors("dark", "SEQ").background)).toBe("2.37");
    expect(was(ZINC[900])).toBe("2.12");
    expect(was(ZINC[800])).toBe("1.78");
  });
});
