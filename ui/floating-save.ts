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
 * control has focus with the visual viewport shrunk well below the layout
 * viewport (a phone's on-screen keyboard is open: a bar fixed to the bottom
 * would hide behind it or jump as the page scrolls).
 */
export function floatingSaveRoom(w: { innerHeight: number; visualHeight?: number | null; textEntryFocused?: boolean; barHeight?: number }): boolean {
  if (w.innerHeight < FLOATING_SAVE_MIN_VIEWPORT_PX) return false;
  if ((w.barHeight ?? 0) > w.innerHeight * FLOATING_SAVE_MAX_SHARE) return false;
  const visual = w.visualHeight ?? w.innerHeight;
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
