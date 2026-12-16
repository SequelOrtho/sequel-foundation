import { describe, expect, it } from "vitest";
import {
  floatingSaveBarClasses,
  verticalPaddingSides,
  FLOATING_SAVE_CLEARANCE_PX,
  FLOATING_SAVE_MIN_VIEWPORT_PX,
  floatingSaveActive,
  floatingSaveClearance,
  floatingSaveRoom,
  isStuckAtBottom,
  overflowTrapsSticky,
} from "../ui/floating-save";

// The floating Save bar's pure rules (v0.50.0). The component tests are in
// tests/floating-save-bar.test.tsx; the colours in floating-save-contrast.

describe("floatingSaveActive: there is something to commit", () => {
  it("floats while dirty, while saving and while a refused save's error shows", () => {
    expect(floatingSaveActive({ dirty: true })).toBe(true);
    expect(floatingSaveActive({ dirty: false, saving: true })).toBe(true);
    expect(floatingSaveActive({ dirty: false, error: "Save failed." })).toBe(true);
  });
  it("stays in place when the form is clean", () => {
    expect(floatingSaveActive({ dirty: false })).toBe(false);
    expect(floatingSaveActive({ dirty: false, saving: false, error: null })).toBe(false);
    expect(floatingSaveActive({ dirty: false, error: "" })).toBe(false);
  });
});

describe("floatingSaveRoom: the window has room for it", () => {
  it(`not on a window under ${FLOATING_SAVE_MIN_VIEWPORT_PX}px tall`, () => {
    expect(floatingSaveRoom({ innerHeight: 399 })).toBe(false);
    expect(floatingSaveRoom({ innerHeight: 400 })).toBe(true);
    expect(floatingSaveRoom({ innerHeight: 800 })).toBe(true);
  });
  it("not when the bar is taller than a quarter of the window (a row wrapped to several lines)", () => {
    expect(floatingSaveRoom({ innerHeight: 800, barHeight: 145 })).toBe(true);
    expect(floatingSaveRoom({ innerHeight: 800, barHeight: 200 })).toBe(true);
    expect(floatingSaveRoom({ innerHeight: 800, barHeight: 201 })).toBe(false);
    expect(floatingSaveRoom({ innerHeight: 500, barHeight: 145 })).toBe(false);
  });
  it("not while a text box has focus and the on-screen keyboard has shrunk the visual viewport", () => {
    expect(floatingSaveRoom({ innerHeight: 844, visualHeight: 470, textEntryFocused: true })).toBe(false);
  });
  it("floats again when the keyboard closes or focus leaves the text box", () => {
    expect(floatingSaveRoom({ innerHeight: 844, visualHeight: 844, textEntryFocused: true })).toBe(true);
    expect(floatingSaveRoom({ innerHeight: 844, visualHeight: 470, textEntryFocused: false })).toBe(true);
  });
  it("pinch zoom is not a keyboard: the visual viewport is read times its scale", () => {
    // A trackpad pinch to 1.5x or 2x shrinks visualViewport.height by the same factor, with no keyboard.
    expect(floatingSaveRoom({ innerHeight: 800, visualHeight: 533, visualScale: 1.5, textEntryFocused: true })).toBe(true);
    expect(floatingSaveRoom({ innerHeight: 800, visualHeight: 400, visualScale: 2, textEntryFocused: true })).toBe(true);
    // Zoomed AND a keyboard open: the room on screen is still short.
    expect(floatingSaveRoom({ innerHeight: 844, visualHeight: 235, visualScale: 2, textEntryFocused: true })).toBe(false);
    // A keyboard at no zoom.
    expect(floatingSaveRoom({ innerHeight: 844, visualHeight: 470, visualScale: 1, textEntryFocused: true })).toBe(false);
    // Without the scale (before the fix) a 1.5x pinch read as a keyboard.
    expect(floatingSaveRoom({ innerHeight: 800, visualHeight: 533, textEntryFocused: true })).toBe(false);
  });
  it("a small shrink (a browser's own toolbar) is not a keyboard", () => {
    expect(floatingSaveRoom({ innerHeight: 844, visualHeight: 780, textEntryFocused: true })).toBe(true);
    expect(floatingSaveRoom({ innerHeight: 844, visualHeight: null, textEntryFocused: true })).toBe(true);
  });
});

describe("isStuckAtBottom: held at the bottom of the window, or in its own place", () => {
  // Root bottom pulled in by 1px: an 800px window gives a root bottom of 799.
  it("held: part of the bar is past the pulled-in root, and its bottom is at the window's", () => {
    expect(isStuckAtBottom({ intersectionRatio: 0.98, bottom: 800, rootBottom: 799 })).toBe(true);
  });
  it("in its place: wholly inside the root", () => {
    expect(isStuckAtBottom({ intersectionRatio: 1, bottom: 640, rootBottom: 799 })).toBe(false);
  });
  it("gone by the top (the form scrolled past): not held", () => {
    expect(isStuckAtBottom({ intersectionRatio: 0.4, bottom: 20, rootBottom: 799 })).toBe(false);
  });
  it("not on screen at all (the form is below the window): not held", () => {
    expect(isStuckAtBottom({ intersectionRatio: 0, bottom: 1400, rootBottom: 799 })).toBe(false);
  });
});

describe("floatingSaveClearance: the root's scroll-padding", () => {
  it("is the tallest floating bar plus the clearance", () => {
    expect(floatingSaveClearance([56])).toBe(56 + FLOATING_SAVE_CLEARANCE_PX);
    expect(floatingSaveClearance([56, 80, 61])).toBe(80 + FLOATING_SAVE_CLEARANCE_PX);
    expect(floatingSaveClearance([56.2])).toBe(57 + FLOATING_SAVE_CLEARANCE_PX);
  });
  it("is nothing when no bar floats", () => {
    expect(floatingSaveClearance([])).toBeNull();
  });
});

describe("overflowTrapsSticky: an ancestor that holds sticky inside itself", () => {
  it("hidden, auto and scroll do, on either axis", () => {
    expect(overflowTrapsSticky("hidden", "visible")).toBe(true);
    expect(overflowTrapsSticky("auto", "auto")).toBe(true);
    expect(overflowTrapsSticky("visible", "scroll")).toBe(true);
  });
  it("visible and clip do not", () => {
    expect(overflowTrapsSticky("visible", "visible")).toBe(false);
    expect(overflowTrapsSticky("clip", "clip")).toBe(false);
  });
});

describe("the bar's own classes never override the row's padding, and it has no border tokens", () => {
  const parts = { base: "pt-3 pb-3", stuck: "data-floating:shadow-x", active: "sticky bottom-0" };
  const tokens = (className: string) => floatingSaveBarClasses({ ...parts, className }).split(" ");
  const sides = (t: string) => verticalPaddingSides(t);

  it("p-* and py-* set both sides, pt-* the top, pb-* the bottom", () => {
    for (const t of ["p-4", "p-0", "py-2", "py-0.5", "py-px", "py-[10px]", "p-[calc(1rem+2px)]", "!py-2"]) expect(sides(t), t).toEqual({ top: true, bottom: true });
    for (const t of ["pt-1", "pt-4", "pt-[6px]", "pt-(length:--gap)"]) expect(sides(t), t).toEqual({ top: true, bottom: false });
    for (const t of ["pb-6", "pb-0", "pb-[2rem]"]) expect(sides(t), t).toEqual({ top: false, bottom: true });
  });
  it("horizontal and logical-inline padding, variants and non-length arbitrary values set neither", () => {
    for (const t of ["px-4", "ps-2", "pe-2", "pl-2", "pr-2", "md:py-4", "dark:pt-2", "hover:pb-1", "py-[var(--gap)]", "pt-(--gap)", "pb-[auto]", "place-items-center", "pointer-events-none", "p-auto"]) {
      expect(sides(t), t).toEqual({ top: false, bottom: false });
    }
  });

  it("a row with pt-* keeps the bar's pb-3 (Project Hub's Edit Project row: bottom padding stays 12px)", () => {
    const t = tokens("flex flex-wrap items-center gap-3 border-t border-zinc-200 pt-4 dark:border-zinc-800");
    expect(t).not.toContain("pt-3");
    expect(t).toContain("pb-3");
    expect(t).toContain("pt-4");
  });
  it("a row with pb-* keeps the bar's pt-3", () => {
    const t = tokens("pb-6");
    expect(t).toContain("pt-3");
    expect(t).not.toContain("pb-3");
  });
  it("a row with py-* or p-* drops both", () => {
    for (const row of ["py-2", "p-1"]) {
      const t = tokens(row);
      expect(t, row).not.toContain("pt-3");
      expect(t, row).not.toContain("pb-3");
    }
  });
  it("a row's border classes are passed through untouched and the bar adds none", () => {
    for (const row of ["border-t border-amber-200 py-2", "border-b border-slate-300", "border-l-4 border-l-brand", "border-[3px_solid]", "border-t border-zinc-200 dark:border-zinc-800"]) {
      const own = floatingSaveBarClasses({ ...parts, className: "" }).split(" ");
      const t = tokens(row);
      expect(t.slice(t.length - row.split(" ").length), row).toEqual(row.split(" "));
      expect(own.some((c) => /(^|:)border/.test(c)), row).toBe(false);
    }
  });
  it("no row classes: the bar's own, in order", () => {
    expect(floatingSaveBarClasses({ ...parts, active: null })).toBe("pt-3 pb-3 data-floating:shadow-x");
  });
});
