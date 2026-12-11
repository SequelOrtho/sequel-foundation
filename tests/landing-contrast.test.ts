import { describe, expect, it } from "vitest";
import { ENTITY_KEYS } from "../brand/entities";
import { brandColors, type ThemeName } from "../brand/palette";
import { LANDING_BAND_GROUND_CLASS, LANDING_BAND_INK_CLASS, LANDING_WAITING_UNKNOWN_BADGE_CLASS } from "../ui/LandingPage";
import { ZINC, contrast } from "./_contrast";
import { compileClasses } from "./_tailwind";

// The words on the landing band meet 4.5:1 for every entity in both themes,
// along the whole run of the gradient and not only at its two ends: the
// colours in between are worked out the way the browser mixes them (Tailwind
// v4 runs a gradient through oklab; an older browser falls back to sRGB), and
// each is checked plain and under the decorative ring's 10% wash.

const WHITE = "#ffffff";
const THEMES: ThemeName[] = ["light", "dark"];
// LANDING_BAND_INK_CLASS: white in light, zinc-900 in dark.
const INK: Record<ThemeName, string> = { light: WHITE, dark: ZINC[900] };
// What each theme's card sits on: bg-white / dark:bg-zinc-900.
const CARD: Record<ThemeName, string> = { light: WHITE, dark: ZINC[900] };

type Rgb = [number, number, number];
const toRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const toHex = (rgb: Rgb): string =>
  `#${rgb.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, "0")).join("")}`;
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

// sRGB ↔ Oklab (Björn Ottosson's matrices, the ones CSS Color 4 gives).
function toOklab(hex: string): Rgb {
  const [r, g, b] = toRgb(hex).map(linear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, a, b]: Rgb): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return toHex([4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(gamma) as Rgb);
}
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as Rgb;
/** `over` at `alpha` on `under`, as the browser composites it (in sRGB). */
const wash = (under: string, over: string, alpha: number) => toHex(mix(toRgb(under), toRgb(over), alpha));

const STEPS = 50;
function run(from: string, to: string): string[] {
  const out: string[] = [];
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    out.push(fromOklab(mix(toOklab(from), toOklab(to), t)), toHex(mix(toRgb(from), toRgb(to), t)));
  }
  return out;
}

describe("the colour maths the checks below stand on", () => {
  it("oklab goes there and back, and a run starts and ends on its colours", () => {
    for (const hex of ["#0f1263", "#006a9c", "#c3c8f5", "#35b5e8", "#ffffff", "#18181b"]) expect(fromOklab(toOklab(hex))).toBe(hex);
    const colours = run("#0f1263", "#006a9c");
    expect(colours.slice(0, 2)).toEqual(["#0f1263", "#0f1263"]);
    expect(colours.slice(-2)).toEqual(["#006a9c", "#006a9c"]);
    expect(colours).toHaveLength((STEPS + 1) * 2);
  });
});

describe("the band's words meet 4.5:1 along the whole gradient", () => {
  for (const entity of ENTITY_KEYS) {
    for (const theme of THEMES) {
      it(`${entity} ${theme}`, () => {
        const c = brandColors(theme, entity);
        const ink = INK[theme];
        // The ring is border-white/10 in light and dark:border-zinc-900/10 in dark.
        const ring = theme === "light" ? WHITE : ZINC[900];
        let worst = Infinity;
        for (const ground of run(c.navy, c.brand600)) {
          worst = Math.min(worst, contrast(ground, ink), contrast(wash(ground, ring, 0.1), ink));
        }
        expect(worst, `${entity} ${theme}: worst ${worst.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
        // The solid navy painted under the gradient (a browser with no gradient).
        expect(contrast(c.navy, ink)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it("these are the classes the band ships, and the gradient runs between the two tokens checked", async () => {
    expect(LANDING_BAND_GROUND_CLASS.split(" ")).toEqual(["bg-brand-navy", "bg-linear-to-br", "from-brand-navy", "to-brand-600"]);
    expect(LANDING_BAND_INK_CLASS.split(" ")).toEqual(["text-white", "dark:text-zinc-900"]);
    const rules = await compileClasses([...LANDING_BAND_GROUND_CLASS.split(" "), ...LANDING_BAND_INK_CLASS.split(" ")]);
    const compiled = new Set(rules.map((r) => r.token));
    for (const t of [...LANDING_BAND_GROUND_CLASS.split(" "), ...LANDING_BAND_INK_CLASS.split(" ")]) expect(compiled, t).toContain(t);
    // The dark ink is a rule of its own under the dark theme, after the light one.
    const order = rules.map((r) => r.token);
    expect(order.indexOf("dark:text-zinc-900")).toBeGreaterThan(order.indexOf("text-white"));
    expect(rules.find((r) => r.token === "dark:text-zinc-900")!.selector).toContain('[data-theme="dark"]');
  });
});

describe("a card's coloured words meet 4.5:1 on the card", () => {
  for (const entity of ENTITY_KEYS) {
    for (const theme of THEMES) {
      it(`${entity} ${theme}`, () => {
        const c = brandColors(theme, entity);
        const card = CARD[theme];
        // The title and the waiting line: text-brand-navy on the card.
        expect(contrast(c.navy, card)).toBeGreaterThanOrEqual(4.5);
        // A number: text-brand-navy on bg-brand-surface.
        expect(contrast(c.navy, c.surface)).toBeGreaterThanOrEqual(4.5);
        // A shortcut: text-brand on the card.
        expect(contrast(c.brand, card)).toBeGreaterThanOrEqual(4.5);
        // The waiting badge: white (dark: zinc-900) on bg-brand-danger. Bold 12px
        // is not large text, so it is held to 4.5:1 although readers skip it.
        expect(contrast(c.danger, INK[theme])).toBeGreaterThanOrEqual(4.5);
        // The Open button: the primary Button's label on its fill, which is the
        // entity's primary, or its navy where the app sets data-main-button="navy".
        expect(contrast(c.brand, INK[theme])).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.navy, INK[theme])).toBeGreaterThanOrEqual(4.5);
        // The icon on its disc (bg-brand/10 over the card): a graphic, 3:1.
        expect(contrast(c.navy, wash(card, c.brand, 0.1))).toBeGreaterThanOrEqual(3);
      });
    }
  }

  it("the grey words: zinc-600 on white and on the surface, zinc-400 on zinc-900 and the dark surface", () => {
    const ZINC_600 = "#52525c";
    const ZINC_400 = "#9f9fa9";
    for (const entity of ENTITY_KEYS) {
      expect(contrast(ZINC_600, WHITE)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ZINC_600, brandColors("light", entity).surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ZINC_400, ZINC[900])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ZINC_400, brandColors("dark", entity).surface)).toBeGreaterThanOrEqual(4.5);
      // The mark: zinc-700 (dark: zinc-300) on the surface.
      expect(contrast(ZINC[700], brandColors("light", entity).surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ZINC[300], brandColors("dark", entity).surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  // The "?" badge of a waiting line whose count cannot be shown (v0.47.0):
  // its text at 4.5:1 and its outline, the badge's only boundary, at 3:1,
  // against the card and against the lightest page ground a card could sit on.
  it("the ? badge: its text meets 4.5:1 and its outline 3:1, in both themes", async () => {
    expect(LANDING_WAITING_UNKNOWN_BADGE_CLASS.split(" ")).toEqual(["border", "border-zinc-500", "text-zinc-700", "dark:text-zinc-200"]);
    const TEXT: Record<ThemeName, string> = { light: ZINC[700], dark: ZINC[200] };
    const OUTLINE: Record<ThemeName, string> = { light: ZINC[500], dark: ZINC[500] };
    for (const theme of THEMES) {
      const grounds = theme === "light" ? [WHITE, ZINC[50]] : [ZINC[900]];
      for (const ground of grounds) {
        expect(contrast(TEXT[theme], ground), `${theme} text on ${ground}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(OUTLINE[theme], ground), `${theme} outline on ${ground}`).toBeGreaterThanOrEqual(3);
      }
    }
    // zinc-400, the Scheduler's local card's light outline, is why this one is a step darker.
    expect(contrast("#9f9fa9", WHITE)).toBeLessThan(3);
    // These are rules the stylesheet has, and the dark text is one under the dark theme.
    const rules = await compileClasses(LANDING_WAITING_UNKNOWN_BADGE_CLASS.split(" "));
    const compiled = new Set(rules.map((r) => r.token));
    for (const t of LANDING_WAITING_UNKNOWN_BADGE_CLASS.split(" ")) expect(compiled, t).toContain(t);
    expect(rules.find((r) => r.token === "dark:text-zinc-200")!.selector).toContain('[data-theme="dark"]');
  });
});
