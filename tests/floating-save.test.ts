import { describe, expect, it } from "vitest";
import {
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
