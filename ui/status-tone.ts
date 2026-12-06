// A status label reads in the colour of what it means (DESIGN-CONVENTIONS §2
// "A status reads in its colour"). Three owner rulings (Mike, 2026-12-06,
// Scheduler Hub):
//   - "when things are listed as succeeded, I love the box and check mark - but
//     ideally the font color would be green to stand out - similarly if there
//     was a failure, I would expect the font color to be red for the same reason"
//   - "yes please make warnings amber"
//   - "I want the box border to take the color too"
//
// Everything below is an engineering choice, not an owner ruling:
//   - The colours are the theme's RYG text tokens (`--ryg-green-text`,
//     `--ryg-red-text`, `--ryg-yellow-text`), the family's status colours for
//     coloured words. They hold 4.5:1 on white, zinc-50 / 100, the surface
//     and the dark grounds (tests/ryg-contrast.test.ts), and each carries its
//     own dark value, so a tone is ONE class, with no `dark:` twin. They are
//     NOT for a coloured tint: the green is 4.4:1 on emerald-100, so a pill on
//     a tinted ground of its colour keeps its own darker text. `brand-success` is not used
//     for words: #16a34a is 3.3:1 on white.
//   - The border takes the same token as the words, so it clears the 3:1 a
//     boundary needs wherever the words clear 4.5:1.
//   - The tone REPLACES the label's own text colour (and, with `border`, its
//     border colour). Tailwind v4 lets the stylesheet, not the order of the
//     class string, pick between two colour utilities, so a tone added after
//     `text-zinc-800 dark:text-zinc-100` would lose in one theme or both.
//   - Which statuses count as a success, a failure or a warning is each
//     screen's call. One that plainly means none of the three (waiting, draft,
//     published, information) is "neutral" and keeps the colours it had.
//
// The icon and the word stay: the tone is never the only signal (§2 "Icon +
// label, never color alone").
//
// Pure, with no React: rules files name a tone beside an icon and a word, and
// server code can import it (`@sequel/foundation/status-tone`).

import { brandColors, type ThemeName } from "../brand/palette";

export type StatusTone = "success" | "danger" | "warning" | "neutral";

export const STATUS_TONES = ["success", "danger", "warning", "neutral"] as const;

// Full class names, spelled out so a hub's stylesheet build finds them.
const TEXT: Record<StatusTone, string> = {
  success: "text-ryg-green-text",
  danger: "text-ryg-red-text",
  warning: "text-ryg-yellow-text",
  neutral: "",
};

const BORDER: Record<StatusTone, string> = {
  success: "border-ryg-green-text",
  danger: "border-ryg-red-text",
  warning: "border-ryg-yellow-text",
  neutral: "",
};

/** The text colour class of a tone (one class, both themes). Neutral is "": the site keeps its own. */
export const statusToneClass = (tone: StatusTone): string => TEXT[tone];

/** The border colour class of a tone, for a label in a box of its own. Neutral is "". */
export const statusToneBorderClass = (tone: StatusTone): string => BORDER[tone];

// Reading a class. Variants that are not a state (`dark:`, a breakpoint,
// `print:`) and the important flag are looked through, because a colour under
// one of them still beats the tone where it applies; a state variant
// (`hover:`, `focus:`, `group-hover:`, `aria-*:`) is left alone.
const LOOKED_THROUGH = /^(?:dark|not-dark|light|sm|md|lg|xl|[2-9]xl|max-.+|min-.+|@.+|print|portrait|landscape|forced-colors|contrast-more|contrast-less|motion-safe|motion-reduce|rtl|ltr|pointer-.+)$/;
const PALETTE =
  "(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|mauve|olive|mist|taupe|brand)-\\d{2,3}";
// A palette step, a keyword, one of the theme's own colours (named, so a hub's
// `text-brand-sm` size token is not taken for one), a bracketed colour or a v4
// variable (`(--x)`, `(color:--x)`). A bracketed length (`text-[10px]`) and a
// typed length (`text-(length:--x)`) are sizes, not colours.
const VALUE = new RegExp(
  `^(?:${PALETTE}|white|black|inherit|current|transparent|foreground|background|brand(?:-(?:accent|accent-dark|bright|danger|muted|navy|navy-muted|success|surface|warning))?|ryg-(?:green|yellow|red|none)(?:-text)?` +
    "|\\[(?:#|color:|var\\(|rgba?\\(|hsla?\\(|oklch\\(|oklab\\(|lab\\(|lch\\(|color-mix\\(|color\\()[^\\]]*\\]" +
    "|\\((?:color:)?--[^)]+\\))" +
    "(?:/(?:\\d{1,3}|\\[[^\\]]+\\]|\\([^)]+\\)))?$",
);

/** The utility of a class with looked-through variants and `!` removed; null when a state variant guards it. */
function utilityOf(cls: string): string | null {
  // Split on the colons outside brackets and parentheses.
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < cls.length; i++) {
    const ch = cls[i];
    if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;
    else if (ch === ":" && depth === 0) {
      parts.push(cls.slice(from, i));
      from = i + 1;
    }
  }
  const utility = cls.slice(from).replace(/^!|!$/g, "");
  return parts.every((v) => LOOKED_THROUGH.test(v)) ? utility : null;
}

/** Is this class a text colour, in any theme or breakpoint (not a size such as `text-xs`)? */
export const isTextColourClass = (cls: string): boolean => {
  const u = utilityOf(cls);
  return u !== null && u.startsWith("text-") && VALUE.test(u.slice(5));
};
/** Is this class a border colour, all sides or one (not a width, a side or a style)? */
export const isBorderColourClass = (cls: string): boolean => {
  const u = utilityOf(cls);
  if (u === null || !u.startsWith("border-")) return false;
  const rest = u.slice(7);
  return VALUE.test(rest) || (/^(?:[xytrblse]|bs|be)-/.test(rest) && VALUE.test(rest.replace(/^[a-z]+-/, "")));
};
/** Does this class draw a border (`border`, `border-2`, `border-x`, `border-l-4`, `border-[3px]`)? A width of 0 does not. */
const drawsBorder = (cls: string): boolean => {
  const u = utilityOf(cls);
  return u !== null && /^border(?:-[xytrblse])?(?:-[1-9]\d*|-\[[^\]]+\])?$/.test(u);
};

/**
 * A label's classes with the tone applied: the base's text colours (light and
 * `dark:`) are taken out and the tone's put in; with `border`, the same for
 * its border colours (use it when the label has a box of its own, never for
 * the card or table cell around it). Neutral returns the base untouched.
 * A colour under `dark:`, a breakpoint or `!` goes too; one under a state variant
 * (`hover:text-*`) is left alone.
 */
export function tonedClass(base: string, tone: StatusTone, opts: { border?: boolean } = {}): string {
  if (tone === "neutral") return base;
  const kept = base
    .split(/\s+/)
    .filter(Boolean)
    .filter((cls) => !isTextColourClass(cls) && !(opts.border && isBorderColourClass(cls)));
  return [...kept, TEXT[tone], ...(opts.border ? [BORDER[tone]] : [])].join(" ");
}

/**
 * For a test: what is wrong with a rendered label's classes for its tone, as
 * sentences ([] when nothing is). A toned label carries exactly its tone's
 * text colour and no other, and, when it has a border of its own (`border`,
 * `border-2`, `border-x` among its classes), exactly its tone's border colour. A neutral label
 * carries none of the three tones.
 *
 *   expect(statusToneProblems(el.className, "success")).toEqual([]);
 */
export function statusToneProblems(classes: string, tone: StatusTone): string[] {
  const all = classes.split(/\s+/).filter(Boolean);
  const text = all.filter(isTextColourClass);
  const border = all.filter(isBorderColourClass);
  if (tone === "neutral") {
    const toned = new Set<string>([...Object.values(TEXT), ...Object.values(BORDER)].filter(Boolean));
    const found = all.filter((c) => toned.has(c));
    return found.length ? [`a neutral label carries a status colour: ${found.join(" ")}`] : [];
  }
  const problems: string[] = [];
  if (text.length !== 1 || text[0] !== TEXT[tone]) problems.push(`text colour should be exactly ${TEXT[tone]}, found: ${text.join(" ") || "none"}`);
  if (all.some(drawsBorder) && (border.length !== 1 || border[0] !== BORDER[tone])) {
    problems.push(`a boxed label's border should be exactly ${BORDER[tone]}, found: ${border.join(" ") || "none"}`);
  }
  return problems;
}

const HEX_KEY = { success: "rygGreenText", danger: "rygRedText", warning: "rygYellowText" } as const;

/**
 * The tone's colour as a hex, for output with no theme stylesheet (a
 * stand-alone HTML report, an email): the same value the class paints. Null
 * for neutral. Status colours are family-wide, so there is no entity argument.
 */
export function statusToneHex(tone: StatusTone, theme: ThemeName = "light"): string | null {
  return tone === "neutral" ? null : brandColors(theme)[HEX_KEY[tone]];
}
