import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

// WCAG 2.x contrast ratio between two #rrggbb colors — shared by the contrast
// tests (button-contrast, file-input-class).
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Tailwind v4.3 zinc steps as sRGB hex (its oklch values, as Chromium paints
// them), for the neutral grounds and labels the buttons and file picker use.
export const ZINC = {
  50: "#fafafa",
  100: "#f4f4f5",
  200: "#e4e4e7",
  300: "#d4d4d8",
  500: "#71717b",
  600: "#52525c",
  700: "#3f3f47",
  800: "#27272a",
  900: "#18181b",
} as const;

// ── Tailwind's palette, from the installed package's own theme ─────────────
// (moved here from show-more-contrast in v0.50.0, so the floating Save bar's
// contrast test reads the same colours)
const TW_THEME = readFileSync(resolve(dirname(createRequire(import.meta.url).resolve("tailwindcss/package.json")), "theme.css"), "utf8");

/** oklch() → sRGB hex, clipped to the gamut the way Chromium paints it. */
export function oklchToHex(L: number, C: number, hueDeg: number): string {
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
export function tailwindHex(name: string): string {
  if (name === "white") return "#ffffff";
  if (name === "black") return "#000000";
  const hit = new RegExp(`--color-${name}:\\s*oklch\\(([\\d.]+)%\\s+([\\d.]+)\\s+([\\d.]+)\\)`).exec(TW_THEME);
  if (!hit) throw new Error(`tailwindHex: no --color-${name} in tailwindcss/theme.css`);
  return oklchToHex(Number(hit[1]) / 100, Number(hit[2]), Number(hit[3]));
}
