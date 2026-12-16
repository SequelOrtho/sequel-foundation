import { describe, expect, it } from "vitest";
import {
  floatingSaveBarClasses,
  isBorderColourToken,
  isVerticalPaddingToken,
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

describe("the bar's own classes never override the row's (Tailwind v4 decides by the stylesheet's order)", () => {
  const parts = { base: "border-t border-transparent py-3", stuck: "data-floating:border-zinc-200 dark:data-floating:border-zinc-700 data-floating:shadow-x", active: "sticky bottom-0" };
  const tokens = (className: string) => floatingSaveBarClasses({ ...parts, className }).split(" ");

  it("border colours on any side, any palette, brand tokens and arbitrary colours count", () => {
    for (const t of ["border-amber-200", "border-slate-300", "border-gray-200", "border-zinc-300", "border-brand", "border-brand-navy", "border-t-amber-200", "border-x-red-500", "border-[#f59e0b]", "border-[var(--line)]", "border-(--line)", "border-black/10", "border-current", "border-inherit", "!border-amber-200"]) {
      expect(isBorderColourToken(t), t).toBe(true);
    }
  });
  it("widths, styles, sides and variants do not", () => {
    for (const t of ["border", "border-t", "border-b", "border-x", "border-0", "border-2", "border-t-4", "border-solid", "border-dashed", "border-none", "border-[2px]", "border-[length:var(--w)]", "border-(length:--w)", "dark:border-amber-800", "hover:border-zinc-400", "data-floating:border-zinc-200", "md:border-slate-200"]) {
      expect(isBorderColourToken(t), t).toBe(false);
    }
  });
  it("vertical padding counts; horizontal padding and variants do not", () => {
    for (const t of ["p-4", "py-2", "pt-1", "pb-6", "py-[10px]", "p-0"]) expect(isVerticalPaddingToken(t), t).toBe(true);
    for (const t of ["px-4", "ps-2", "pe-2", "pl-2", "pr-2", "md:py-4", "dark:py-2", "place-items-center", "pointer-events-none"]) expect(isVerticalPaddingToken(t), t).toBe(false);
  });

  it("a row with its own border colour drops the bar's transparent and held border colours, and keeps everything else", () => {
    const t = tokens("flex border-t border-amber-200");
    expect(t).not.toContain("border-transparent");
    expect(t).not.toContain("data-floating:border-zinc-200");
    expect(t).not.toContain("dark:data-floating:border-zinc-700");
    expect(t).toEqual(expect.arrayContaining(["border-t", "py-3", "data-floating:shadow-x", "sticky", "bottom-0", "border-amber-200", "flex"]));
  });
  it("a row with its own vertical padding drops py-3 only", () => {
    const t = tokens("flex py-2");
    expect(t).not.toContain("py-3");
    expect(t).toEqual(expect.arrayContaining(["border-transparent", "data-floating:border-zinc-200", "py-2"]));
  });
  it("a dark-only colour or a horizontal padding changes nothing", () => {
    const own = floatingSaveBarClasses({ ...parts, className: "" }).split(" ");
    expect(tokens("dark:border-amber-800 px-4")).toEqual([...own, "dark:border-amber-800", "px-4"]);
  });
  it("no row classes: the bar's own, in order", () => {
    expect(floatingSaveBarClasses({ ...parts, active: null })).toBe("border-t border-transparent py-3 data-floating:border-zinc-200 dark:data-floating:border-zinc-700 data-floating:shadow-x");
  });
});
