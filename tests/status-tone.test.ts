import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { brandColors } from "../brand/palette";
import {
  STATUS_TONES,
  isBorderColourClass,
  isTextColourClass,
  statusToneBorderClass,
  statusToneClass,
  statusToneHex,
  statusToneProblems,
  tonedClass,
  type StatusTone,
} from "../ui/status-tone";
import { contrast } from "./_contrast";

// Owner, 2026-12-06 (Mike): success reads green and failure red ("ideally the
// font color would be green to stand out ... if there was a failure, I would
// expect the font color to be red"), "yes please make warnings amber", and
// "I want the box border to take the color too".

const COLOURED = ["success", "danger", "warning"] as const;

describe("status tones", () => {
  it("the tones are success, danger, warning and neutral", () => {
    expect([...STATUS_TONES]).toEqual(["success", "danger", "warning", "neutral"]);
  });

  it("each tone is one theme token for the words and the same token for the border; neutral adds nothing", () => {
    expect(statusToneClass("success")).toBe("text-ryg-green-text");
    expect(statusToneClass("danger")).toBe("text-ryg-red-text");
    expect(statusToneClass("warning")).toBe("text-ryg-yellow-text");
    expect(statusToneClass("neutral")).toBe("");
    expect(statusToneBorderClass("success")).toBe("border-ryg-green-text");
    expect(statusToneBorderClass("danger")).toBe("border-ryg-red-text");
    expect(statusToneBorderClass("warning")).toBe("border-ryg-yellow-text");
    expect(statusToneBorderClass("neutral")).toBe("");
  });

  it("the theme defines every colour the classes name, in light and in dark", () => {
    const css = readFileSync(new URL("../brand/theme.css", import.meta.url), "utf8");
    for (const tone of COLOURED) {
      const token = statusToneClass(tone).replace(/^text-/, "");
      expect(css, token).toContain(`--color-${token}: var(--${token});`);
      // Declared twice: the light block and the dark block.
      expect(css.match(new RegExp(`^\\s*--${token}:`, "gm"))?.length, token).toBeGreaterThanOrEqual(2);
    }
  });

  it("the three tones are three different colours in each theme", () => {
    for (const theme of ["light", "dark"] as const) {
      expect(new Set(COLOURED.map((t) => statusToneHex(t, theme)))).toHaveProperty("size", 3);
    }
  });

  it("the hex of a tone is the theme's own value; neutral has none", () => {
    expect(statusToneHex("success")).toBe(brandColors("light").rygGreenText);
    expect(statusToneHex("danger", "dark")).toBe(brandColors("dark").rygRedText);
    expect(statusToneHex("warning", "light")).toBe(brandColors("light").rygYellowText);
    expect(statusToneHex("neutral")).toBeNull();
  });

  it("the tokens are not for a coloured tint: green on emerald-100 is under 4.5:1 (why a tinted pill keeps its own text)", () => {
    expect(contrast(statusToneHex("success", "light")!, "#d1fae5")).toBeLessThan(4.5);
  });

  it("words reach 4.5:1 and a border 3:1 on white, zinc-50 / 100, the surface and the dark grounds", () => {
    const grounds = {
      light: ["#ffffff", "#fafafa", "#f4f4f5", brandColors("light").surface],
      dark: ["#09090b", "#18181b", "#27272a", brandColors("dark").surface],
    } as const;
    for (const theme of ["light", "dark"] as const) {
      for (const tone of COLOURED) {
        for (const ground of grounds[theme]) {
          // One colour for both, so the border clears 3:1 wherever the words clear 4.5:1.
          expect(contrast(statusToneHex(tone, theme)!, ground), `${tone} on ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("tells a colour from a size, a width or a side", () => {
    for (const c of [
      "text-zinc-800",
      "dark:text-zinc-100",
      "text-brand",
      "text-brand-navy",
      "text-brand-muted",
      "text-brand-600",
      "text-foreground",
      "text-white",
      "text-inherit",
      "text-red-700",
      "text-ryg-green-text",
      "text-zinc-800/80",
      "text-zinc-800/[.8]",
      "text-white/(--o)",
      "text-[#b91c1c]",
      "text-[color:var(--x)]",
      "text-[var(--brand-navy)]",
      "text-[rgb(0,0,0)]",
      "text-[oklch(0.5_0.1_20)]",
      "text-(--ryg-green-text)",
      "text-(color:--x)",
      // A colour under a breakpoint, print or `!` still beats the tone where it applies.
      "md:text-zinc-800",
      "sm:dark:text-zinc-100",
      "dark:md:text-white",
      "print:text-black",
      "!text-red-500",
      "text-red-500!",
      "@md:text-zinc-800",
      "motion-safe:text-zinc-800",
      "text-mauve-500",
    ]) {
      expect(isTextColourClass(c), c).toBe(true);
    }
    for (const c of [
      "text-xs",
      "text-sm",
      "text-base",
      "text-2xl",
      "text-lg/7",
      "text-[10px]",
      "text-[0.85em]",
      "text-(length:--x)",
      "text-left",
      "text-center",
      "text-balance",
      "text-opacity-50",
      "text-brand-sm",
      "[&>svg]:text-red-500",
      "data-[state=on]:text-white",
      "font-semibold",
      "sm:text-sm",
      "hover:text-zinc-900",
      "group-hover:text-brand",
      "dark:hover:text-white",
    ]) {
      expect(isTextColourClass(c), c).toBe(false);
    }
    for (const c of [
      "border-zinc-400",
      "dark:border-zinc-500",
      "border-brand-navy",
      "border-ryg-red-text",
      "border-transparent",
      "border-current",
      "border-[#e4e4e7]",
      "border-(--x)",
      "border-x-zinc-200",
      "border-t-zinc-200",
      "border-l-red-500",
      "border-y-zinc-100/50",
      "md:border-zinc-300",
      "border-bs-zinc-200",
    ]) {
      expect(isBorderColourClass(c), c).toBe(true);
    }
    for (const c of ["border", "border-t", "border-x", "border-2", "border-x-2", "border-[3px]", "border-dashed", "border-collapse", "border-spacing-10", "border-l-4", "rounded", "hover:border-zinc-400"]) {
      expect(isBorderColourClass(c), c).toBe(false);
    }
  });

  it("takes out every competing colour: variable, bracketed, per side, under a breakpoint", () => {
    const out = tonedClass("border border-l-4 border-l-zinc-300 text-(--foreground) md:text-zinc-800 text-[rgb(0,0,0)] hover:text-zinc-900", "danger", { border: true });
    expect(out).toBe("border border-l-4 hover:text-zinc-900 text-ryg-red-text border-ryg-red-text");
    expect(statusToneProblems(out, "danger")).toEqual([]);
  });

  it("neutral leaves a label's classes exactly as they were", () => {
    const base = "inline-flex rounded border border-zinc-400 text-xs text-zinc-800 dark:border-zinc-500 dark:text-zinc-100";
    expect(tonedClass(base, "neutral")).toBe(base);
    expect(tonedClass(base, "neutral", { border: true })).toBe(base);
  });

  it("a tone replaces the base text colour, light and dark, and keeps everything else", () => {
    expect(tonedClass("font-medium text-brand-navy", "success")).toBe("font-medium text-ryg-green-text");
    expect(tonedClass("text-xs font-semibold text-zinc-800 dark:text-zinc-100", "danger")).toBe("text-xs font-semibold text-ryg-red-text");
    expect(tonedClass("rounded bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300", "warning")).toBe("rounded bg-zinc-100 dark:bg-zinc-800 text-ryg-yellow-text");
    expect(tonedClass("", "success")).toBe("text-ryg-green-text");
  });

  it("the border colour is left alone unless the label's own box is toned", () => {
    expect(tonedClass("border border-zinc-400 text-zinc-800", "success")).toBe("border border-zinc-400 text-ryg-green-text");
    expect(tonedClass("border border-zinc-400 dark:border-zinc-500 text-zinc-800", "danger", { border: true })).toBe("border text-ryg-red-text border-ryg-red-text");
  });

  it("guard: a toned label never carries two text colours (the stylesheet, not the class order, would pick one)", () => {
    const bases = [
      "",
      "font-medium text-brand-navy",
      "inline-flex items-center gap-1 whitespace-nowrap rounded border border-zinc-400 px-1.5 py-0.5 text-xs font-semibold text-zinc-800 dark:border-zinc-500 dark:text-zinc-100",
      "text-sm text-zinc-600 dark:text-zinc-400",
      "text-zinc-800 text-zinc-600 dark:text-zinc-200 dark:text-white",
      "text-emerald-700 dark:text-emerald-400 border border-emerald-600 dark:border-emerald-500",
    ];
    for (const base of bases) {
      for (const tone of COLOURED) {
        for (const border of [false, true]) {
          const out = tonedClass(base, tone, { border }).split(/\s+/).filter(Boolean);
          expect(out.filter(isTextColourClass)).toEqual([statusToneClass(tone)]);
          if (border) expect(out.filter(isBorderColourClass)).toEqual([statusToneBorderClass(tone)]);
          else expect(out.filter(isBorderColourClass)).toEqual(base.split(/\s+/).filter(isBorderColourClass));
          for (const kept of base.split(/\s+/).filter((c) => c && !isTextColourClass(c) && !isBorderColourClass(c))) expect(out).toContain(kept);
        }
      }
    }
  });
});

describe("statusToneProblems (a hub's test helper)", () => {
  const boxed = "inline-flex rounded border border-zinc-400 px-1.5 text-xs text-zinc-800 dark:border-zinc-500 dark:text-zinc-100";

  it("passes what tonedClass makes, boxed or not, for every tone", () => {
    for (const tone of STATUS_TONES) {
      expect(statusToneProblems(tonedClass(boxed, tone, { border: true }), tone)).toEqual([]);
      expect(statusToneProblems(tonedClass("font-medium text-brand-navy", tone), tone)).toEqual([]);
    }
  });

  it("names a tone appended instead of replacing, a second colour, and a missing tone", () => {
    expect(statusToneProblems("text-zinc-800 text-ryg-green-text", "success")).toHaveLength(1);
    expect(statusToneProblems("text-ryg-green-text dark:text-zinc-100", "success")).toHaveLength(1);
    expect(statusToneProblems("text-xs font-medium", "danger")).toEqual(["text colour should be exactly text-ryg-red-text, found: none"]);
    expect(statusToneProblems("text-ryg-green-text", "danger")).toHaveLength(1);
  });

  it("a boxed label whose border kept its old colour is a problem; an unboxed one is not asked for a border", () => {
    expect(statusToneProblems(tonedClass(boxed, "warning"), "warning")).toEqual([
      "a boxed label's border should be exactly border-ryg-yellow-text, found: border-zinc-400 dark:border-zinc-500",
    ]);
    expect(statusToneProblems("text-ryg-yellow-text", "warning")).toEqual([]);
    // A box drawn another way is still a box.
    expect(statusToneProblems("border-2 text-ryg-green-text border-zinc-200", "success")).toHaveLength(1);
    expect(statusToneProblems("border-x text-ryg-green-text border-ryg-green-text", "success")).toEqual([]);
    // A border of width 0 is no box.
    expect(statusToneProblems("border-0 text-ryg-green-text", "success")).toEqual([]);
  });

  it("a neutral label carrying a status colour is a problem", () => {
    for (const tone of ["success", "danger", "warning"] as StatusTone[]) {
      expect(statusToneProblems(`text-xs ${statusToneClass(tone)}`, "neutral")).toHaveLength(1);
    }
    expect(statusToneProblems(boxed, "neutral")).toEqual([]);
  });
});
