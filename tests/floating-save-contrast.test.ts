import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { ENTITY_KEYS } from "../brand/entities";
import { brandColors, type ThemeName } from "../brand/palette";
import { FLOATING_SAVE_ACTIVE_CLASS, FLOATING_SAVE_BASE_CLASS, FLOATING_SAVE_GROUND_CLASS, FLOATING_SAVE_STUCK_CLASS } from "../ui/FloatingSaveBar";
import { floatingSaveBarClasses } from "../ui/floating-save";
import { SaveStateIndicator } from "../ui/SaveState";
import { SectionSaveBar, type SaveRunner } from "../ui/SectionSave";
import { contrast, tailwindHex } from "./_contrast";
import { compareSpecificity, compileClasses, specificity, type CompiledRule } from "./_tailwind";

// Criterion 8 of the floating Save bar (v0.50.0): every ink drawn on the bar's
// ground meets 4.5:1 for Sequel, Fox Valley and OrthoNebraska in both themes.
// The inks are read from the real markup (the save-state chip in each state
// and SectionSaveBar's refused-save line), and which rule paints is read from
// the compiled stylesheet by specificity and then order (tests/_tailwind.ts),
// never from the order of a class string. The bar's own classes are compiled
// the same way, so the ground that paints in dark mode is the dark one.
//
// BackToTop and the toast stack lift by --seq-floating-save-h: their compiled
// `bottom` declarations are checked here too (criterion 4).

const THEMES: ThemeName[] = ["light", "dark"];

/** The winning rule for a property, for a theme, with the bar held (data-floating on) or in place. */
function winner(rules: CompiledRule[], prop: string, theme: ThemeName, floating = true, hover = false): CompiledRule | undefined {
  const applies = (token: string) => {
    const variants = token.split(":").slice(0, -1);
    return variants.every((v) => {
      if (v === "dark") return theme === "dark";
      if (v === "data-floating") return floating;
      if (v === "hover") return hover;
      if (v === "motion-safe") return true;
      throw new Error(`floating-save-contrast: unknown variant in "${token}"`);
    });
  };
  let best: CompiledRule | undefined;
  for (const rule of rules) {
    if (!rule.props.includes(prop) || !applies(rule.token)) continue;
    if (!best || compareSpecificity(specificity(rule.selector), specificity(best.selector)) >= 0) best = rule;
  }
  return best;
}

const utility = (token: string) => token.slice(token.lastIndexOf(":") + 1);

/** The hex a colour utility paints, per theme and entity (brand tokens follow the palette; palette steps come from Tailwind). */
function hexOf(token: string, prefix: "text-" | "bg-", theme: ThemeName, entity: (typeof ENTITY_KEYS)[number]): string {
  const name = utility(token).slice(prefix.length);
  if (name.startsWith("brand-")) {
    const c = brandColors(theme, entity);
    const key = { "brand-muted": "muted", "brand-warning": "warning", "brand-danger": "danger" }[name] as keyof typeof c | undefined;
    if (!key) throw new Error(`floating-save-contrast: no palette key for ${name}`);
    return c[key];
  }
  return tailwindHex(name);
}

// ── The inks, from the real markup ─────────────────────────────────────────
const runner = (over: Partial<SaveRunner> = {}): SaveRunner => ({ saving: false, savedAt: null, error: null, run: async () => true, ...over });
const markup = [
  renderToStaticMarkup(createElement(SaveStateIndicator, { saving: true, savedAt: null })),
  renderToStaticMarkup(createElement(SaveStateIndicator, { saving: false, dirty: true, savedAt: null })),
  renderToStaticMarkup(createElement(SaveStateIndicator, { saving: false, savedAt: Date.UTC(2026, 11, 14, 15, 0) })),
  // The bar's own refused-save line; the Button is left out (its label sits on its own fill: tests/button-contrast.test.ts).
  renderToStaticMarkup(createElement(SectionSaveBar, { dirty: true, runner: runner({ error: "Save failed." }), float: true })).replace(/<button[\s\S]*?<\/button>/, ""),
].join("");
const inkClasses = [...new Set([...markup.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/)).filter((t) => /^(dark:)?text-(brand|red|emerald|amber|zinc)-/.test(t)))];

/** Each ink as a group of the class tokens that colour one run of words. */
const inkGroups = [
  ...new Map(
    [...markup.matchAll(/class="([^"]*)"/g)]
      .map((m) => m[1].split(/\s+/).filter((t) => /^(dark:)?text-(brand|red|emerald|amber|zinc)-/.test(t)))
      .filter((g) => g.length > 0)
      .map((g) => [g.join(" "), g] as const),
  ).values(),
];

describe("the inks the bar draws", () => {
  it("are the save-state chip's three states and the refused-save line", () => {
    expect(inkClasses.sort()).toEqual(["dark:text-emerald-400", "dark:text-red-400", "text-brand-muted", "text-brand-warning", "text-emerald-700", "text-red-700"]);
    expect(inkGroups).toHaveLength(4);
  });
});

describe("the bar's ground", () => {
  const classes = [FLOATING_SAVE_BASE_CLASS, FLOATING_SAVE_STUCK_CLASS, FLOATING_SAVE_ACTIVE_CLASS, FLOATING_SAVE_GROUND_CLASS].join(" ").split(/\s+/);

  it("is opaque: white in light, zinc-900 in dark, with nothing outranking the dark ground", async () => {
    const rules = await compileClasses(classes);
    expect(winner(rules, "background-color", "light")?.token).toBe("bg-white");
    expect(winner(rules, "background-color", "dark")?.token).toBe("dark:bg-zinc-900");
    for (const r of rules.filter((r) => r.props.includes("background-color"))) expect(r.decls.join(";")).not.toMatch(/\/\s*\d|color-mix|transparent/);
  });

  it("shows a neutral top border only while held, in each theme's own colour", async () => {
    const rules = await compileClasses(classes);
    expect(winner(rules, "border-color", "light", false)?.token).toBe("border-transparent");
    expect(winner(rules, "border-color", "dark", false)?.token).toBe("border-transparent");
    expect(winner(rules, "border-color", "light", true)?.token).toBe("data-floating:border-zinc-200");
    expect(winner(rules, "border-color", "dark", true)?.token).toBe("dark:data-floating:border-zinc-700");
  });

  it("is sticky to the bottom, above a held column (z-10) and below popovers (z-20 and up)", async () => {
    const rules = await compileClasses(FLOATING_SAVE_ACTIVE_CLASS.split(" "));
    const decl = (t: string) => rules.find((r) => r.token === t)?.decls.join(";");
    expect(decl("sticky")).toMatch(/position:\s*sticky/);
    expect(decl("bottom-0")).toMatch(/bottom:\s*calc\(var\(--spacing\) \* 0\)|bottom:\s*0/);
    expect(decl("z-10")).toMatch(/z-index:\s*10/);
  });

  it("animates its shadow and border only for motion-safe users", () => {
    const motion = FLOATING_SAVE_STUCK_CLASS.split(" ").filter((t) => /transition|duration|animate/.test(t));
    expect(motion.length).toBeGreaterThan(0);
    for (const t of motion) expect(t.startsWith("motion-safe:"), t).toBe(true);
  });
});

describe("every ink meets 4.5:1 on the bar's ground", () => {
  const classes = [...FLOATING_SAVE_GROUND_CLASS.split(" "), ...inkClasses];
  for (const theme of THEMES) {
    for (const entity of ENTITY_KEYS) {
      it(`${entity}, ${theme}`, async () => {
        const rules = await compileClasses(classes);
        const ground = hexOf(winner(rules, "background-color", theme)!.token, "bg-", theme, entity);
        for (const group of inkGroups) {
          const own = rules.filter((r) => group.includes(r.token));
          const ink = winner(own, "color", theme);
          expect(ink, group.join(" ")).toBeDefined();
          const ratio = contrast(hexOf(ink!.token, "text-", theme, entity), ground);
          expect(ratio, `${ink!.token} on ${ground}: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
  }
});

describe("the main button stands out from the bar's ground (non-text, 3:1)", () => {
  for (const theme of THEMES) {
    for (const entity of ENTITY_KEYS) {
      it(`${entity}, ${theme}: the entity's primary and its navy (data-main-button)`, () => {
        const c = brandColors(theme, entity);
        const ground = theme === "light" ? "#ffffff" : tailwindHex("zinc-900");
        for (const fill of [c.brand, c.navy]) expect(contrast(fill, ground), fill).toBeGreaterThanOrEqual(3);
      });
    }
  }
});

describe("BackToTop and the toast stack sit above a held bar (criterion 4)", () => {
  it("their compiled bottom adds --seq-floating-save-h, 0 when no bar floats", async () => {
    const tokens = ["bottom-[calc(1.5rem+var(--seq-floating-save-h,0px))]", "bottom-[calc(1rem+var(--seq-floating-save-h,0px))]"];
    const rules = await compileClasses(tokens);
    const backToTop = rules.find((r) => r.token === tokens[0])!.decls.join(";");
    const toasts = rules.find((r) => r.token === tokens[1])!.decls.join(";");
    expect(backToTop).toMatch(/bottom:\s*calc\(1\.5rem \+ var\(--seq-floating-save-h,\s*0px\)\)/);
    expect(toasts).toMatch(/bottom:\s*calc\(1rem \+ var\(--seq-floating-save-h,\s*0px\)\)/);
  });
});

describe("a row's own border colour and padding survive the bar's classes (F4, the compiled order)", () => {
  /** The winning rule for any of the properties, within these tokens only. */
  const winnerOf = (rules: CompiledRule[], tokens: string[], props: string[], theme: ThemeName, floating: boolean) => {
    const own = rules.filter((r) => tokens.includes(r.token) && props.some((p) => r.props.includes(p)));
    let best: CompiledRule | undefined;
    for (const p of props) {
      const w = winner(own, p, theme, floating);
      // Between rules setting different longhand/shorthand names the later one in the stylesheet wins at equal specificity.
      if (w && (!best || compareSpecificity(specificity(w.selector), specificity(best.selector)) > 0 || (compareSpecificity(specificity(w.selector), specificity(best.selector)) === 0 && rules.indexOf(w) > rules.indexOf(best)))) best = w;
    }
    return best?.token;
  };
  const TOP = ["border-color", "border-top-color", "border-block-color", "border-block-start-color"];
  const PAD = ["padding", "padding-block", "padding-top", "padding-block-start"];
  const barTokens = (className: string, active: boolean) =>
    floatingSaveBarClasses({ base: FLOATING_SAVE_BASE_CLASS, stuck: FLOATING_SAVE_STUCK_CLASS, active: active ? `${FLOATING_SAVE_ACTIVE_CLASS} ${FLOATING_SAVE_GROUND_CLASS}` : null, className }).split(" ");
  const naive = (className: string) => [FLOATING_SAVE_BASE_CLASS, FLOATING_SAVE_STUCK_CLASS, FLOATING_SAVE_ACTIVE_CLASS, FLOATING_SAVE_GROUND_CLASS, className].join(" ").split(" ");

  const ROWS: [string, string][] = [
    ["border-t border-amber-200 py-2", "border-amber-200"],
    ["border-t border-slate-300", "border-slate-300"],
    ["border-t border-gray-200", "border-gray-200"],
    ["border-t border-zinc-300", "border-zinc-300"],
    ["border-t border-brand", "border-brand"],
    ["border-t border-[#f59e0b]", "border-[#f59e0b]"],
    ["border-t border-t-amber-200", "border-t-amber-200"],
  ];
  for (const [row, colour] of ROWS) {
    it(`"${row}" keeps ${colour} in light and dark, floating and in place`, async () => {
      for (const active of [false, true]) {
        const tokens = barTokens(row, active);
        const rules = await compileClasses(tokens);
        for (const theme of THEMES) for (const floating of active ? [false, true] : [false]) {
          expect(winnerOf(rules, tokens, TOP, theme, floating), `${theme} ${active ? (floating ? "held" : "active, in place") : "inactive"}`).toBe(colour);
        }
      }
    });
  }

  it("a row's dark-mode twin paints in dark, its light colour in light", async () => {
    const tokens = barTokens("border-t border-amber-200 dark:border-amber-800", true);
    const rules = await compileClasses(tokens);
    for (const floating of [false, true]) {
      expect(winnerOf(rules, tokens, TOP, "light", floating)).toBe("border-amber-200");
      expect(winnerOf(rules, tokens, TOP, "dark", floating)).toBe("dark:border-amber-800");
    }
  });

  it("a row's own vertical padding wins over the bar's py-3", async () => {
    for (const row of ["py-2", "pt-1 pb-4", "p-1", "py-[10px]"]) {
      const tokens = barTokens(row, true);
      const rules = await compileClasses(tokens);
      const w = winnerOf(rules, tokens, PAD, "light", true);
      expect(row.split(" "), `${row}: ${w}`).toContain(w);
      expect(tokens).not.toContain("py-3");
    }
  });

  it("without the drop (appending the row's classes) the row's line was lost in light mode: the defect this guards", async () => {
    const tokens = naive("border-t border-amber-200 py-2");
    const rules = await compileClasses(tokens);
    expect(winnerOf(rules, tokens, TOP, "light", false)).toBe("border-transparent");
    expect(winnerOf(rules, tokens, TOP, "light", true)).toBe("data-floating:border-zinc-200");
    expect(winnerOf(rules, tokens, PAD, "light", true)).toBe("py-3");
  });
});
