// The floating Save bar's rules (DESIGN-CONVENTIONS §3 "The Save row follows
// you while there is something to save", v0.50.0). Pure where it can be, so
// the decisions are tested without a browser; `FloatingSaveBar` measures and
// applies them.
//
// The bar is the form's OWN commit row made `position: sticky; bottom: 0`, not
// a second copy of Save: one button in the Tab order, and the browser does
// the following and the settling back at the end of the form.

/** Below this window height (px) the bar never floats: it would take more than a quarter of the screen (400% zoom on a laptop, a phone on its side). */
export const FLOATING_SAVE_MIN_VIEWPORT_PX = 400;

/** Room kept between a focused control and the top of a floating bar, in px (the root's scroll-padding is the bar's height plus this). */
export const FLOATING_SAVE_CLEARANCE_PX = 8;

/** A bar taller than this share of the window never floats (a row that wraps to several lines on a small screen stays in its place). */
export const FLOATING_SAVE_MAX_SHARE = 0.25;

/** The visual viewport is taken to be shrunk by an on-screen keyboard when it is shorter than this share of the layout viewport. */
export const FLOATING_SAVE_KEYBOARD_RATIO = 0.75;

/** The CSS custom property set on `<html>` while a bar floats: the tallest floating bar's height. BackToTop and the toast stack sit above it. */
export const FLOATING_SAVE_HEIGHT_VAR = "--seq-floating-save-h";

/**
 * Whether a save row has something to float for: unsaved edits, a save in
 * flight (the outcome then appears where the user is), or a refused save's
 * error still showing. A clean form's Save is disabled, so its row stays put.
 * A create flow whose button is always live passes `active` itself.
 */
export function floatingSaveActive(s: { dirty: boolean; saving?: boolean; error?: string | null | boolean }): boolean {
  return Boolean(s.dirty || s.saving || s.error);
}

/**
 * Whether the window has room for a floating bar right now. Not on a window
 * under `FLOATING_SAVE_MIN_VIEWPORT_PX` tall, not when the bar is taller than
 * a quarter of the window (`FLOATING_SAVE_MAX_SHARE`), and not while a text-entry
 * control has focus with the visual viewport (height times its pinch-zoom
 * scale) shrunk well below the layout viewport (a phone's on-screen keyboard is open: a bar fixed to the bottom
 * would hide behind it or jump as the page scrolls).
 */
export function floatingSaveRoom(w: { innerHeight: number; visualHeight?: number | null; visualScale?: number | null; textEntryFocused?: boolean; barHeight?: number }): boolean {
  if (w.innerHeight < FLOATING_SAVE_MIN_VIEWPORT_PX) return false;
  if ((w.barHeight ?? 0) > w.innerHeight * FLOATING_SAVE_MAX_SHARE) return false;
  // The visual viewport's height is in CSS px at the current pinch zoom: zoomed
  // in 2x, it reads half the window with no keyboard at all. Times its scale it
  // is the room on screen, which only a keyboard (or a toolbar) takes away.
  const visual = w.visualHeight == null ? w.innerHeight : w.visualHeight * (w.visualScale && w.visualScale > 0 ? w.visualScale : 1);
  if (w.textEntryFocused && visual < w.innerHeight * FLOATING_SAVE_KEYBOARD_RATIO) return false;
  return true;
}

const NO_KEYBOARD_INPUT_TYPES = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"]);

/** Whether an element brings up an on-screen keyboard when focused: a text-like `<input>`, a `<textarea>` or an editable region. */
export function isTextEntry(el: Element | null | undefined): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA") return !(el as HTMLTextAreaElement).readOnly;
  if (tag === "INPUT") {
    const input = el as HTMLInputElement;
    return !input.readOnly && !NO_KEYBOARD_INPUT_TYPES.has((input.type || "text").toLowerCase());
  }
  return (el as HTMLElement).isContentEditable === true;
}

/**
 * Whether a sticky-bottom bar is held at the bottom of the window rather than
 * sitting in its own place. Read from an IntersectionObserver entry on the bar
 * with the root's bottom pulled in by 1px: a stuck bar's last pixel is always
 * outside that root, and a bar in its place is wholly inside it. A bar that has
 * left by the top (the form scrolled past) is not stuck.
 */
export function isStuckAtBottom(e: { intersectionRatio: number; bottom: number; rootBottom: number }): boolean {
  return e.intersectionRatio < 1 && e.intersectionRatio > 0 && e.bottom >= e.rootBottom;
}

/** The root's scroll-padding for the floating bars' heights: the tallest plus the clearance, or null when none floats. */
export function floatingSaveClearance(heights: Iterable<number>): number | null {
  let max: number | null = null;
  for (const h of heights) if (max === null || h > max) max = h;
  return max === null ? null : Math.ceil(max) + FLOATING_SAVE_CLEARANCE_PX;
}

/**
 * Whether an ancestor's computed overflow stops `position: sticky` from
 * following the page (it becomes the bar's scroll container). `clip` and
 * `visible` do not; `hidden`, `auto` and `scroll` do.
 */
export function overflowTrapsSticky(overflowX: string, overflowY: string): boolean {
  const traps = (v: string) => v === "hidden" || v === "auto" || v === "scroll" || v === "overlay";
  return traps(overflowX) || traps(overflowY);
}

// ── The registry: one root, several bars ──────────────────────────────────
// Each floating bar registers its height. The root's `scroll-padding-bottom`
// and `--seq-floating-save-h` follow the tallest, so two forms on one page
// cannot overwrite each other, and the page's own earlier inline values are
// put back exactly when the last bar stops floating.

type Saved = { padding: string; paddingPriority: string; height: string; heightPriority: string };
const heights = new Map<symbol, number>();
let saved: Saved | null = null;

function apply(root: HTMLElement) {
  const clearance = floatingSaveClearance(heights.values());
  if (clearance === null) {
    if (saved) {
      if (saved.padding) root.style.setProperty("scroll-padding-bottom", saved.padding, saved.paddingPriority);
      else root.style.removeProperty("scroll-padding-bottom");
      if (saved.height) root.style.setProperty(FLOATING_SAVE_HEIGHT_VAR, saved.height, saved.heightPriority);
      else root.style.removeProperty(FLOATING_SAVE_HEIGHT_VAR);
      saved = null;
    }
    return;
  }
  if (!saved) {
    saved = {
      padding: root.style.getPropertyValue("scroll-padding-bottom"),
      paddingPriority: root.style.getPropertyPriority("scroll-padding-bottom"),
      height: root.style.getPropertyValue(FLOATING_SAVE_HEIGHT_VAR),
      heightPriority: root.style.getPropertyPriority(FLOATING_SAVE_HEIGHT_VAR),
    };
  }
  root.style.setProperty("scroll-padding-bottom", `${clearance}px`);
  root.style.setProperty(FLOATING_SAVE_HEIGHT_VAR, `${clearance - FLOATING_SAVE_CLEARANCE_PX}px`);
}

/** Record (or update) a floating bar's height. Returns the function that removes it. */
export function registerFloatingSave(key: symbol, height: number, root: HTMLElement = document.documentElement): () => void {
  heights.set(key, Math.max(0, height));
  apply(root);
  return () => {
    if (!heights.delete(key)) return;
    apply(root);
  };
}

/** Test seam: forget every registered bar without touching the root. */
export function resetFloatingSaveForTests(): void {
  heights.clear();
  saved = null;
}

// ── The bar's own classes, without overriding the row's ────────────────────
// Tailwind v4 has no class-order precedence: the stylesheet decides. The bar
// always carries `border-transparent` and `py-3` (so turning it on moves
// nothing), and `border-transparent` is emitted after `border-amber-*`,
// `border-gray-*` and `border-slate-*`, and `py-3` after `py-2`. So a hub row
// that brings its own border colour or padding would silently lose it to the
// bar's. When the row's classes bring one, the bar's conflicting tokens are
// DROPPED, not appended over (the way `inputClasses` drops `w-full`).

/** Border widths, styles and sides: what `border-<x>` names when it is not a colour. */
const BORDER_NOT_COLOUR = /^(?:\d+|solid|dashed|dotted|double|hidden|none|collapse|separate|spacing(?:-.*)?)$/;
const SIDES = new Set(["x", "y", "t", "r", "b", "l", "s", "e", "bs", "be"]);

function arbitraryIsLength(value: string): boolean {
  // `border-[2px]`, `border-[length:var(--w)]`, `border-(length:--w)`: widths.
  return /^length:/.test(value) || /^-?[\d.]+(px|rem|em|%|vw|vh|ch|ex|pt)?$/.test(value) || /^(calc|min|max|clamp)\(/.test(value);
}

/** Whether an unprefixed utility token sets a border colour (any side). `dark:` and other variants are not looked at. */
export function isBorderColourToken(token: string): boolean {
  if (token.includes(":") && !/^border-[[(]/.test(token)) return false;
  if (token.startsWith("!")) token = token.slice(1);
  const m = /^border-(.+)$/.exec(token);
  if (!m) return false;
  let rest = m[1];
  const side = /^([a-z]{1,2})-(.+)$/.exec(rest);
  if (side && SIDES.has(side[1])) rest = side[2];
  else if (SIDES.has(rest)) return false;
  const arbitrary = /^\[(.*)\]$/.exec(rest) ?? /^\((.*)\)$/.exec(rest);
  if (arbitrary) return !arbitraryIsLength(arbitrary[1]);
  return !BORDER_NOT_COLOUR.test(rest);
}

/** Whether an unprefixed utility token sets vertical padding (`p-*`, `py-*`, `pt-*`, `pb-*`, `pbs-*`, `pbe-*`). */
export function isVerticalPaddingToken(token: string): boolean {
  if (token.startsWith("!")) token = token.slice(1);
  if (token.includes(":") && !/^p[a-z]*-[[(]/.test(token)) return false;
  return /^-?(?:p|py|pt|pb|pbs|pbe)-/.test(token);
}

/**
 * The bar's own classes (base, held, and while active the sticky and ground
 * ones), minus any token the row's `className` sets itself: the row's border
 * colour replaces the bar's transparent and held border colours, and the row's
 * vertical padding replaces `py-3`.
 */
export function floatingSaveBarClasses(parts: { base: string; stuck: string; active: string | null; className?: string }): string {
  const own = (parts.className ?? "").trim().split(/\s+/).filter(Boolean);
  const rowBorder = own.some(isBorderColourToken);
  const rowPadding = own.some(isVerticalPaddingToken);
  const keep = (t: string) => {
    if (rowBorder && (t === "border-transparent" || /^(?:dark:)?data-floating:border-(?!t$|\d)/.test(t))) return false;
    if (rowPadding && t === "py-3") return false;
    return true;
  };
  const bar = [parts.base, parts.stuck, parts.active ?? ""].join(" ").split(/\s+/).filter(Boolean).filter(keep);
  return [...bar, ...own].join(" ");
}
