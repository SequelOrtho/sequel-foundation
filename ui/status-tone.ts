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
//     coloured words. They hold 4.5:1 on every ground a label sits on, in both
//     themes (tests/ryg-contrast.test.ts), and each carries its own dark value,
//     so a tone is ONE class, with no `dark:` twin. `brand-success` is not used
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

// What counts as a colour after `text-` / `border-`: a palette step
// (`zinc-800`), a keyword, a theme colour (`brand-navy`, `ryg-red-text`,
// `foreground`), or a bracketed colour (`[#b91c1c]`, `[color:var(--x)]`,
// `[var(--x)]`). A bracketed length (`text-[10px]`) is a size, not a colour.
const COLOUR =
  "(?:[a-z]+-\\d{2,3}|white|black|inherit|current|transparent|foreground|background|brand(?:-[a-z0-9-]+)?|ryg-[a-z-]+|\\[#[0-9a-fA-F]{3,8}\\]|\\[color:[^\\]]+\\]|\\[var\\([^\\]]+\\)\\])(?:/\\d{1,3})?";
const TEXT_COLOUR = new RegExp(`^(?:dark:)?text-${COLOUR}$`);
const BORDER_COLOUR = new RegExp(`^(?:dark:)?border-${COLOUR}$`);

/** Is this class a text colour, light or dark (not a size such as `text-xs`)? */
export const isTextColourClass = (cls: string): boolean => TEXT_COLOUR.test(cls);
/** Is this class a border colour, light or dark (not a width, a side or a style)? */
export const isBorderColourClass = (cls: string): boolean => BORDER_COLOUR.test(cls);

/**
 * A label's classes with the tone applied: the base's text colours (light and
 * `dark:`) are taken out and the tone's put in; with `border`, the same for
 * its border colours (use it when the label has a box of its own, never for
 * the card or table cell around it). Neutral returns the base untouched.
 * State variants (`hover:text-*`) are left alone.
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
 * text colour and no other, and, when it has a border of its own (`border`
 * among its classes), exactly its tone's border colour. A neutral label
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
  if (all.includes("border") && (border.length !== 1 || border[0] !== BORDER[tone])) {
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
