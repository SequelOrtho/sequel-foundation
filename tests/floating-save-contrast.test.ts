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
  if (name.startsWith("brand-") || name.startsWith("ryg-")) {
    const c = brandColors(theme, entity);
    const key = { "brand-muted": "muted", "brand-warning": "warning", "brand-danger": "danger", "ryg-red-text": "rygRedText" }[name] as keyof typeof c | undefined;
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
const inkClasses = [...new Set([...markup.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/)).filter((t) => /^(dark:)?text-(brand|ryg|red|emerald|amber|zinc)-/.test(t)))];

/** Each ink as a group of the class tokens that colour one run of words. */
const inkGroups = [
  ...new Map(
    [...markup.matchAll(/class="([^"]*)"/g)]
      .map((m) => m[1].split(/\s+/).filter((t) => /^(dark:)?text-(brand|ryg|red|emerald|amber|zinc)-/.test(t)))
      .filter((g) => g.length > 0)
      .map((g) => [g.join(" "), g] as const),
  ).values(),
];

describe("the inks the bar draws", () => {
  it("are the save-state chip's three states and the refused-save line", () => {
    // The refused-save line is the theme's red for words since v0.53.3: one token for both themes, no raw red.
    expect(inkClasses.sort()).toEqual(["dark:text-emerald-400", "text-brand-muted", "text-brand-warning", "text-emerald-700", "text-ryg-red-text"]);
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

  it("draws its top line and lift as one box-shadow per theme, only while held, and uses no border utility", async () => {
    const rules = await compileClasses(classes);
    expect(classes.some((t) => /(^|:)border/.test(t))).toBe(false);
    expect(winner(rules, "box-shadow", "light", false)).toBeUndefined();
    expect(winner(rules, "box-shadow", "dark", false)).toBeUndefined();
    const light = winner(rules, "--tw-shadow", "light", true)!;
    const dark = winner(rules, "--tw-shadow", "dark", true)!;
    expect(light.token.startsWith("data-floating:shadow-[inset_0_1px_0_0_")).toBe(true);
    expect(dark.token.startsWith("dark:data-floating:shadow-[inset_0_1px_0_0_")).toBe(true);
    for (const r of [light, dark]) expect(r.decls.join(";")).toMatch(/--tw-shadow:\s*inset 0 1px 0 0 var\(--tw-shadow-color, var\(--color-zinc-500\)\), 0 -6px 12px -6px/);
  });

  it("is sticky to the bottom, above a held column (z-10) and below popovers (z-20 and up)", async () => {
    const rules = await compileClasses(FLOATING_SAVE_ACTIVE_CLASS.split(" "));
    const decl = (t: string) => rules.find((r) => r.token === t)?.decls.join(";");
    expect(decl("sticky")).toMatch(/position:\s*sticky/);
    expect(decl("bottom-0")).toMatch(/bottom:\s*calc\(var\(--spacing\) \* 0\)|bottom:\s*0/);
    expect(decl("z-10")).toMatch(/z-index:\s*10/);
  });

  it("animates its line and shadow only for motion-safe users", () => {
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
    const tokens = ["bottom-[calc(1.5rem+var(--seq-floating-save-h,0px)+var(--seq-notice-room,0px)+var(--seq-floating-save-on-notice-h,0px))]", "bottom-[calc(1rem+var(--seq-floating-save-h,0px))]"];
    const rules = await compileClasses(tokens);
    const backToTop = rules.find((r) => r.token === tokens[0])!.decls.join(";");
    const toasts = rules.find((r) => r.token === tokens[1])!.decls.join(";");
    expect(backToTop).toMatch(/bottom:\s*calc\(1\.5rem \+ var\(--seq-floating-save-h,\s*0px\) \+ var\(--seq-notice-room,\s*0px\) \+ var\(--seq-floating-save-on-notice-h,\s*0px\)\)/);
    expect(toasts).toMatch(/bottom:\s*calc\(1rem \+ var\(--seq-floating-save-h,\s*0px\)\)/);
  });
});

describe("the held line is visible (non-text, 3:1) on the bar's ground and on every ground above it", () => {
  // The line's colour, read from each theme's own held-shadow token.
  const lineOf = (theme: ThemeName) => {
    const token = FLOATING_SAVE_STUCK_CLASS.split(" ").find((t) => (theme === "dark" ? t.startsWith("dark:data-floating:shadow-") : t.startsWith("data-floating:shadow-")))!;
    const m = /^(?:dark:)?data-floating:shadow-\[inset_0_1px_0_0_var\(--color-([a-z]+-\d+)\),/.exec(token);
    if (!m) throw new Error(`no inset line colour in ${token}`);
    return tailwindHex(m[1]);
  };
  for (const theme of THEMES) {
    for (const entity of ENTITY_KEYS) {
      it(`${entity}, ${theme}`, () => {
        const c = brandColors(theme, entity);
        const line = lineOf(theme);
        const grounds: [string, string][] =
          theme === "light"
            ? [["bar (white)", "#ffffff"], ["page", c.background], ["surface", c.surface], ["zinc-50", tailwindHex("zinc-50")], ["zinc-100", tailwindHex("zinc-100")]]
            : [["bar (zinc-900)", tailwindHex("zinc-900")], ["page", c.background], ["surface", c.surface], ["zinc-950", tailwindHex("zinc-950")], ["zinc-800", tailwindHex("zinc-800")]];
        for (const [name, g] of grounds) expect(contrast(line, g), `${name} ${g}: ${contrast(line, g).toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
      });
    }
  }
});

describe("a row's own padding survives the bar's, side by side (the compiled order)", () => {
  const PAD_TOP = ["padding", "padding-block", "padding-top", "padding-block-start"];
  const PAD_BOTTOM = ["padding", "padding-block", "padding-bottom", "padding-block-end"];
  /** The token whose rule paints a side in the light theme: highest specificity, then the later rule in the stylesheet. */
  const side = (rules: CompiledRule[], props: string[], floating: boolean) => {
    let best: CompiledRule | undefined;
    for (const r of rules) {
      if (!props.some((p) => r.props.includes(p))) continue;
      const vs = r.token.split(":").slice(0, -1);
      if (vs.includes("dark") || vs.includes("md") || (vs.includes("data-floating") && !floating)) continue;
      if (!best || compareSpecificity(specificity(r.selector), specificity(best.selector)) >= 0) best = r;
    }
    return best?.token;
  };
  const barTokens = (className: string) =>
    floatingSaveBarClasses({ base: FLOATING_SAVE_BASE_CLASS, stuck: FLOATING_SAVE_STUCK_CLASS, active: `${FLOATING_SAVE_ACTIVE_CLASS} ${FLOATING_SAVE_GROUND_CLASS}`, className }).split(" ");

  const CASES: [string, string, string][] = [
    // row, top painted by, bottom painted by
    ["", "pt-3", "pb-3"],
    ["flex flex-wrap items-center gap-3 border-t border-zinc-200 pt-4 dark:border-zinc-800", "pt-4", "pb-3"], // Project Hub, Edit Project's Save All row
    ["pt-1", "pt-1", "pb-3"],
    ["pb-6", "pt-3", "pb-6"],
    ["py-2", "py-2", "py-2"],
    ["p-1", "p-1", "p-1"],
    ["pt-2 pb-5", "pt-2", "pb-5"],
    ["py-[10px]", "py-[10px]", "py-[10px]"],
    ["px-4", "pt-3", "pb-3"],
    ["md:py-4", "pt-3", "pb-3"],
  ];
  for (const [row, top, bottom] of CASES) {
    it(`"${row || "(no classes)"}": top from ${top}, bottom from ${bottom}`, async () => {
      const rules = await compileClasses(barTokens(row));
      for (const floating of [false, true]) {
        expect(side(rules, PAD_TOP, floating), `top, ${floating ? "held" : "in place"}`).toBe(top);
        expect(side(rules, PAD_BOTTOM, floating), `bottom, ${floating ? "held" : "in place"}`).toBe(bottom);
      }
    });
  }

  it("appending the row's padding without the drop loses it (pt-3 / pb-3 come after py-* and p-*): the defect this guards", async () => {
    const rules = await compileClasses([...FLOATING_SAVE_BASE_CLASS.split(" "), "py-2"]);
    expect(side(rules, PAD_TOP, false)).toBe("pt-3");
    expect(side(rules, PAD_BOTTOM, false)).toBe("pb-3");
  });
});
