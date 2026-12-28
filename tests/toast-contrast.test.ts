import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ENTITY_KEYS, type EntityKey } from "../brand/entities";
import type { ThemeName } from "../brand/palette";
import { Toast, type ToastTone } from "../ui/Toast";
import { contrast, tailwindHex } from "./_contrast";
import { compareSpecificity, compileClasses, compileThemeCss, flattenCss, specificity, type CompiledRule } from "./_tailwind";

// The toast's close mark and its action label meet 4.5:1 on every toast fill,
// at rest and under the pointer, for every entity in both themes (v0.58.7).
// Until then the ✕ was white at 85% (4.34:1 on the success toast's
// emerald-700) and the action label dimmed to the same 85% on hover. 4.5:1 is
// the house bar the chip's own comment states for its fills; for the ✕, a
// glyph that stands for a control, WCAG 1.4.11 asks 3:1, and the label is
// real text (1.4.3, 4.5:1).
//
// Nothing is read from a class string's order: the classes come from the
// chip's rendered markup, the rule that paints from the compiled stylesheet
// (the real Tailwind engine plus brand/theme.css, by specificity and then
// order), and the info fill from the same stylesheet's root blocks.

vi.mock("next/link", () => ({
  default: (p: Record<string, unknown>) => createElement("a", { href: p.href as string, className: p.className as string }, p.children as never),
}));

const THEMES: ThemeName[] = ["light", "dark"];
const TONES: ToastTone[] = ["success", "info", "danger"];

// ── The chip's parts, from the rendered markup ─────────────────────────────
type Part = { name: string; classes: string[] };
const classesIn = (tag: string): string[] => (/\sclass="([^"]*)"/.exec(tag)?.[1] ?? "").split(/\s+/).filter(Boolean);
function parts(tone: ToastTone): { box: string[]; drawn: Part[] } {
  const link = renderToStaticMarkup(createElement(Toast, { tone, message: "Saved", action: { label: "Open It", href: "/there" }, onDismiss: () => {} }));
  const button = renderToStaticMarkup(createElement(Toast, { tone, message: "Deleted", action: { label: "Undo", onClick: () => {} }, onDismiss: () => {} }));
  const first = (html: string, re: RegExp, what: string) => {
    const hit = re.exec(html);
    if (!hit) throw new Error(`toast-contrast: no ${what} in the ${tone} toast`);
    return hit[0];
  };
  const box = classesIn(first(link, /^<div[^>]*>/, "box"));
  return {
    box,
    drawn: [
      { name: "the action label, a link", classes: classesIn(first(link, /<a\s[^>]*>/, "action link")) },
      { name: "the action label, a button", classes: classesIn(first(button, /<button(?![^>]*aria-label)[^>]*>/, "action button")) },
      { name: "the close mark", classes: classesIn(first(link, /<button[^>]*aria-label="Dismiss"[^>]*>/, "Dismiss button")) },
    ],
  };
}

// ── Which rule paints, from the compiled stylesheet ────────────────────────
type State = "rest" | "hover";
/** The rule that paints `prop` on an element with these classes, or none. Keyboard focus and forced colours are not the states read here. */
function winner(rules: CompiledRule[], classes: string[], prop: string, state: State, theme: ThemeName): CompiledRule | undefined {
  let best: CompiledRule | undefined;
  for (const rule of rules) {
    if (!rule.props.includes(prop) || !classes.includes(rule.token)) continue;
    const variants = rule.token.split(":").slice(0, -1);
    const applies = variants.every((v) => {
      if (v === "hover") return state === "hover";
      if (v === "dark") return theme === "dark";
      if (v === "focus-visible" || v === "forced-colors") return false;
      throw new Error(`toast-contrast: unknown variant in "${rule.token}"`);
    });
    if (!applies) continue;
    if (!best || compareSpecificity(specificity(rule.selector), specificity(best.selector)) >= 0) best = rule;
  }
  return best;
}

// ── What a declaration paints ──────────────────────────────────────────────
const sheet = compileThemeCss(["bg-blue-800"]).then(flattenCss);
/** The entity's `--brand-ramp-800`, and that no dark block changes it. */
async function ramp800(entity: EntityKey): Promise<string> {
  const declared = (await sheet).flatMap((r) => r.decls.filter((d) => /^--brand-ramp-800\s*:/.test(d)).map((d) => [r.selector.trim(), d.split(":")[1].trim()] as const));
  const want = entity === "SEQ" ? ":root" : `:root[data-entity="${entity}"]`;
  // One declaration per entity and none under a theme: the fill is the same in light and dark.
  expect(declared.map(([selector]) => selector).sort()).toEqual([":root", ...ENTITY_KEYS.filter((e) => e !== "SEQ").map((e) => `:root[data-entity="${e}"]`)].sort());
  return declared.find(([selector]) => selector === want)![1];
}

type Paint = { hex: string; alpha: number };
async function paint(decl: string, entity: EntityKey): Promise<Paint> {
  const value = decl.slice(decl.indexOf(":") + 1).trim();
  const solid = async (v: string): Promise<string> => {
    if (/^#[0-9a-f]{3}$/i.test(v)) return `#${[...v.slice(1)].map((c) => c + c).join("")}`.toLowerCase();
    if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
    if (v === "var(--brand-ramp-800)") return ramp800(entity);
    const named = /^var\(--color-([\w-]+)\)$/.exec(v);
    if (named) return tailwindHex(named[1]);
    throw new Error(`toast-contrast: cannot read the colour "${v}"`);
  };
  const mix = /^color-mix\(in \w+, (.+?) (\d+(?:\.\d+)?)%, transparent\)$/.exec(value);
  if (mix) return { hex: await solid(mix[1]), alpha: Number(mix[2]) / 100 };
  return { hex: await solid(value), alpha: 1 };
}

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** `top` over `under`, composited in sRGB as a browser does a translucent colour. */
const over = (top: Paint, under: string): string => {
  const [t, u] = [channels(top.hex), channels(under)];
  return `#${t.map((c, i) => Math.round(c * top.alpha + u[i] * (1 - top.alpha)).toString(16).padStart(2, "0")).join("")}`;
};

/** The ratio of a part's ink to the ground it sits on, in one state. */
async function ratio(tone: ToastTone, part: Part, state: State, theme: ThemeName, entity: EntityKey): Promise<{ ratio: number; ink: string; ground: string }> {
  const { box } = parts(tone);
  const rules = await compileClasses([...box, ...part.classes]);
  const fillRule = winner(rules, box, "background-color", "rest", theme);
  if (!fillRule) throw new Error(`toast-contrast: the ${tone} toast has no fill`);
  const fill = await paint(fillRule.decls.find((d) => d.startsWith("background-color"))!, entity);
  expect(fill.alpha, "the fill is solid").toBe(1);
  // The part's own ground, if the state gives it one, lies over the fill.
  const ownGround = winner(rules, part.classes, "background-color", state, theme);
  const ground = ownGround ? over(await paint(ownGround.decls.find((d) => d.startsWith("background-color"))!, entity), fill.hex) : fill.hex;
  // Its ink is its own colour rule, else the box's (inherited).
  const inkRule = winner(rules, part.classes, "color", state, theme) ?? winner(rules, box, "color", "rest", theme);
  if (!inkRule) throw new Error(`toast-contrast: nothing colours ${part.name}`);
  // A translucent ink has two declarations (a fallback, then the same in oklab): the alpha is the same in both.
  const ink = over(await paint(inkRule.decls.filter((d) => d.startsWith("color")).at(-1)!, entity), ground);
  return { ratio: contrast(ink, ground), ink, ground };
}

describe("the facts the checks below stand on", () => {
  it("the fills are the ones the chip's comment names, the same in both themes", async () => {
    for (const theme of THEMES) {
      const fills = await Promise.all(
        TONES.map(async (tone) => {
          const { box } = parts(tone);
          return winner(await compileClasses(box), box, "background-color", "rest", theme)!.decls[0];
        }),
      );
      expect(fills, theme).toEqual(["background-color: var(--color-emerald-700)", "background-color: var(--brand-ramp-800)", "background-color: var(--color-red-700)"]);
    }
    expect(await ramp800("SEQ")).toBe("#232a7a");
    expect(await ramp800("FVO")).toBe("#15493b");
    expect(await ramp800("ON")).toBe("#3f3e70");
  });

  it("white at 85% on the success fill is under 4.5:1, which is what the close mark was", () => {
    const fill = tailwindHex("emerald-700");
    expect(contrast(over({ hex: "#ffffff", alpha: 0.85 }, fill), fill)).toBeLessThan(4.5);
    expect(contrast("#ffffff", fill)).toBeGreaterThanOrEqual(4.5);
  });

  it("each part has a hover rule of its own, so the hover check reads something", async () => {
    for (const part of parts("success").drawn) {
      const rules = await compileClasses(part.classes);
      const hover = rules.filter((r) => part.classes.includes(r.token) && r.token.startsWith("hover:"));
      expect(hover.length, part.name).toBeGreaterThan(0);
    }
  });
});

describe("the toast's close mark and action label meet 4.5:1 on every fill", () => {
  for (const entity of ENTITY_KEYS) {
    for (const theme of THEMES) {
      for (const tone of TONES) {
        for (const state of ["rest", "hover"] as const) {
          it(`${entity}, ${theme}, ${tone} toast, ${state === "rest" ? "at rest" : "under the pointer"}`, async () => {
            for (const part of parts(tone).drawn) {
              const got = await ratio(tone, part, state, theme, entity);
              expect(got.ratio, `${part.name}: ${got.ink} on ${got.ground}: ${got.ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
            }
          });
        }
      }
    }
  }
});
