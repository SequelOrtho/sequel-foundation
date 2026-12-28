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
 * The CSS custom property set on `<html>` while a notice stays at the foot of
 * the window (a session's last-hour line, ./toast/dock-room): the height to stand
 * on to be clear of it. Any row that sticks to the window's foot takes it:
 * `bottom: var(--seq-notice-room, 0px)`.
 */
export const NOTICE_ROOM_VAR = "--seq-notice-room";

/**
 * The CSS custom property set on `<html>` while a bar floats ON a docked notice:
 * the tallest such bar's height. FLOATING_SAVE_HEIGHT_VAR is not set then (it
 * would lift the toast stack, notice and all, over the bar), so what is fixed
 * to the window's foot outside that stack, BackToTop, adds this as well to be
 * clear of the bar: `calc(… + var(--seq-floating-save-h, 0px) +
 * var(--seq-notice-room, 0px) + var(--seq-floating-save-on-notice-h, 0px))`.
 */
export const FLOATING_SAVE_ON_NOTICE_HEIGHT_VAR = "--seq-floating-save-on-notice-h";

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

// ── Nothing that has the focus stays under the row (v0.60.1) ───────────────
// The root's scroll-padding keeps a control clear when the browser scrolls it
// into view, and only then. It does nothing for the message under the
// control, for a control taller than the room above the row, or for a control
// the row comes to stand over (a first change, a refused save's messages, a
// row that grows). For those the bar measures and scrolls the page itself.
// Because this runs for every person on every long form, it moves the page at
// three moments only (FloatingSaveBar has them) and never during a press.

/** The top and bottom of a box, in px from the top of the window. */
export type FloatingSaveSpan = { top: number; bottom: number };

/**
 * How far down to scroll the page so that what has the focus is clear of a
 * held row, in whole px; 0 when nothing of it is under the row.
 *
 * What must be clear: the control and, with it, each message its
 * `aria-describedby` names that still fits in the room above the row beside
 * it (a message that does not fit is left out, so the control is never traded
 * for it). A control taller than that room cannot be shown whole: the line
 * its caret is on is kept clear instead, and with no caret the page moves
 * only until the control's top reaches the top of the room.
 *
 * "Under the row" is past the row's top edge, not inside the 8px kept above
 * it, so a control the browser itself left 8px clear is never moved again;
 * and it starts above the row's bottom edge: a box wholly below the window is
 * the browser's to bring into view (a script's `focus({ preventScroll: true })`
 * on a control down the page moves nothing).
 * The page never moves further than brings the top of what is measured to
 * `edgeTop` (the root's scroll-padding-top; 0 without one).
 */
export function floatingSaveCover(m: {
  barTop: number;
  /** The row's bottom edge. A box that starts lower than it is below the window, not under the row. */
  barBottom: number;
  edgeTop?: number;
  control: FloatingSaveSpan;
  described?: FloatingSaveSpan[];
  /** Asked only for a control taller than the room: where its caret's line is, or null when it has none. */
  caret?: () => FloatingSaveSpan | null;
  /**
   * For a focus that has just arrived. A browser that scrolls a control into view for its focus leaves it clear of
   * the row (the root's scroll-padding); only its messages can be left under. So a control that is itself under the
   * row took the focus without being scrolled, on purpose: a script's `focus({ preventScroll: true })`, or a press
   * on it. With this set the answer for it is 0.
   */
  messagesOnly?: boolean;
}): number {
  const edge = m.edgeTop ?? 0;
  const limit = m.barTop - FLOATING_SAVE_CLEARANCE_PX;
  const room = limit - edge;
  const under = (s: FloatingSaveSpan) => s.bottom > m.barTop + 0.5 && s.top < m.barBottom;
  let target = m.control;
  let covered = under(m.control);
  if (m.messagesOnly && covered) return 0;
  if (m.control.bottom - m.control.top > room) {
    const caret = covered ? (m.caret?.() ?? null) : null;
    if (caret) {
      target = caret;
      covered = under(caret);
    }
  } else {
    for (const d of m.described ?? []) {
      const joined = { top: Math.min(target.top, d.top), bottom: Math.max(target.bottom, d.bottom) };
      if (joined.bottom - joined.top > room) continue;
      target = joined;
      covered = covered || under(d);
    }
  }
  if (!covered) return 0;
  const by = Math.min(Math.ceil(target.bottom - limit), Math.floor(target.top - edge));
  return by > 0 ? by : 0;
}

const CARET_MIRROR_STYLES = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontVariant",
  "fontStretch",
  "lineHeight",
  "letterSpacing",
  "wordSpacing",
  "textTransform",
  "textIndent",
  "textAlign",
  "tabSize",
  "direction",
  "whiteSpace",
  "overflowWrap",
  "wordBreak",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
] as const;

/**
 * Where the caret is in a control that can be taller than the window: a
 * `<textarea>` (its text up to the caret laid out again in a hidden copy with
 * the same width, font and wrapping, since a browser does not say where a
 * textarea's caret is) or an editable region (the selection's own box). Null
 * for anything else, and when it cannot be measured.
 */
export function floatingSaveCaret(el: Element): FloatingSaveSpan | null {
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  if (!win) return null;
  if (el.tagName === "TEXTAREA") {
    const area = el as HTMLTextAreaElement;
    const cs = win.getComputedStyle(area);
    const mirror = doc.createElement("div");
    const style = mirror.style;
    for (const name of CARET_MIRROR_STYLES) style[name] = cs[name];
    style.position = "absolute";
    style.visibility = "hidden";
    style.top = "0";
    style.left = "-9999px";
    style.height = "auto";
    style.overflow = "hidden";
    style.borderStyle = "solid";
    style.boxSizing = "border-box";
    // The copy is as wide as the text's own box: a scrollbar inside the textarea is added to its right padding.
    const bar = area.offsetWidth - area.clientWidth - (parseFloat(cs.borderLeftWidth) || 0) - (parseFloat(cs.borderRightWidth) || 0);
    style.width = `${area.offsetWidth}px`;
    if (bar > 0) style.paddingRight = `${(parseFloat(cs.paddingRight) || 0) + bar}px`;
    const end = area.selectionDirection === "backward" ? area.selectionStart : area.selectionEnd;
    mirror.textContent = area.value.slice(0, end ?? area.value.length);
    const mark = doc.createElement("span");
    mark.textContent = "\u200b";
    mirror.appendChild(mark);
    doc.body.appendChild(mirror);
    const top = mark.offsetTop;
    const height = mark.offsetHeight;
    mirror.remove();
    if (!height) return null;
    const y = area.getBoundingClientRect().top + area.clientTop + top - area.scrollTop;
    return { top: y, bottom: y + height };
  }
  if ((el as HTMLElement).isContentEditable) {
    const selection = win.getSelection();
    const node = selection?.focusNode;
    if (!selection || !node || !el.contains(node)) return null;
    const range = doc.createRange();
    range.setStart(node, selection.focusOffset);
    range.collapse(true);
    const rect = typeof range.getClientRects === "function" ? range.getClientRects()[0] : undefined;
    if (rect && rect.height > 0) return { top: rect.top, bottom: rect.bottom };
    // An empty line has no box of its own: the line's element stands for it, unless that is the whole region.
    const line = node.nodeType === 1 ? (node as Element) : node.parentElement;
    if (!line || line === el) return null;
    const box = line.getBoundingClientRect();
    return box.height > 0 ? { top: box.top, bottom: box.bottom } : null;
  }
  return null;
}

/**
 * How far the row is held above its own place, in px: 0 when it is in its
 * place (or cannot be told). The page may be scrolled down by this much and
 * the row is still held; one px more and it would settle, and the next scroll
 * up would hold it again. Its place is read from what follows it in its box,
 * or, for a last child, from the box's own inner bottom edge.
 */
export function floatingSaveHeldBy(bar: HTMLElement): number {
  const win = bar.ownerDocument.defaultView;
  const parent = bar.parentElement;
  if (!win || !parent) return 0;
  const px = (v: string) => parseFloat(v) || 0;
  const cs = win.getComputedStyle(bar);
  let own: number | null = null;
  for (let next = bar.nextElementSibling; next; next = next.nextElementSibling) {
    const r = next.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) continue; // not drawn (a hidden input after the row)
    const position = win.getComputedStyle(next).position;
    if (position === "fixed" || position === "absolute") continue; // out of the flow: it says nothing of the row's place
    // The least it can be: both margins and the box's row gap taken off (margins that collapse leave it lower still).
    own = r.top - px(cs.marginBottom) - px(win.getComputedStyle(next).marginTop) - px(win.getComputedStyle(parent).rowGap);
    break;
  }
  if (own === null) {
    const pcs = win.getComputedStyle(parent);
    own = parent.getBoundingClientRect().bottom - px(pcs.borderBottomWidth) - px(pcs.paddingBottom) - px(cs.marginBottom);
  }
  const by = own - bar.getBoundingClientRect().bottom;
  return by > 0 ? by : 0;
}

/**
 * Scrolls the page so that what has the focus is clear of a held row, and
 * returns how far (0 when nothing moved). `FloatingSaveBar` decides WHEN (see
 * there): never because the page was scrolled, never during a press. With
 * `messagesOnly` (a focus that has just arrived) only the messages of a
 * control that is itself clear are counted (`floatingSaveCover`).
 *
 * It moves no focus. It scrolls at once (`behavior: "instant"`), so it adds
 * no motion of its own. It never scrolls further than leaves the row held
 * (`floatingSaveHeldBy`), and not at all when the row is in its own place.
 * It does nothing for a control inside the row, one that contains the row
 * (a focused `<main tabIndex={-1}>`, a focusable form), one that comes after
 * the row in the document, one beside the row rather than over or under it,
 * or one in a box fixed to the window (a dialog), which scrolling the page
 * does not move.
 */
export function clearFocusOfFloatingSave(bar: HTMLElement, options: { messagesOnly?: boolean } = {}): number {
  const doc = bar.ownerDocument;
  const win = doc.defaultView;
  const active = doc.activeElement;
  if (!win || !active || active === doc.body || active === doc.documentElement) return 0;
  // Wholly before the row in the document: PRECEDING (2) without CONTAINS (8). Not what is inside the row, not what
  // comes after it, and not an ancestor of it, which a browser also reports as preceding.
  const before = (el: Element) => (bar.compareDocumentPosition(el) & 10) === 2;
  if (!before(active)) return 0;
  const b = bar.getBoundingClientRect();
  const c = active.getBoundingClientRect();
  if (b.height <= 0 || c.right <= b.left || c.left >= b.right) return 0;
  const described = (active.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => doc.getElementById(id))
    .filter((el): el is HTMLElement => el !== null && before(el))
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.height > 0);
  const cover = floatingSaveCover({
    barTop: b.top,
    barBottom: b.bottom,
    edgeTop: parseFloat(win.getComputedStyle(doc.documentElement).scrollPaddingTop) || 0,
    control: c,
    described,
    caret: () => floatingSaveCaret(active),
    messagesOnly: options.messagesOnly,
  });
  if (cover <= 0) return 0;
  const by = Math.min(cover, Math.floor(floatingSaveHeldBy(bar)));
  if (by <= 0) return 0;
  for (let el: Element | null = active; el && el !== doc.documentElement; el = el.parentElement) {
    if (win.getComputedStyle(el).position === "fixed") return 0;
  }
  win.scrollBy({ top: by, behavior: "instant" });
  return by;
}

// ── A press is never moved from under (v0.60.1) ────────────────────────────
// A page that scrolls between the down of a press and its click sends the
// click somewhere else: the button under the finger does nothing. So the bar
// makes no move while a press is in flight, and a press is in flight from its
// first down until FLOATING_SAVE_PRESS_SETTLE_MS after its last event. Both
// the pointer events and the mouse events a browser sends for the same press
// are heard: on touch the order is pointerdown, pointerup, and only then
// mousedown, focus, mouseup, click, so "pointerup" is not the end of a press.
// The wait after the last event also covers the second press of a double
// click. One set of listeners serves every bar on the page.

/** How long after the last event of a press the bar waits before a move that came due during it: the usual Windows double-click limit, so a second press within 500ms is still the same press. */
export const FLOATING_SAVE_PRESS_SETTLE_MS = 500;

/**
 * A press whose end was never heard (a native select's list or a context
 * menu can swallow it) stops counting after this long, and at the next key
 * pressed that is not a modifier or a repeat, so it cannot stop the clearing
 * for good. The cost: a button really held for longer than this, or with such
 * a key pressed meanwhile, counts as ended too.
 */
export const FLOATING_SAVE_PRESS_LAPSE_MS = 10_000;

const FLOATING_SAVE_MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "OS", "CapsLock", "NumLock", "ScrollLock", "Fn", "FnLock", "Hyper", "Super", "Symbol", "SymbolLock"]);

const press = { down: false, downAt: 0, last: Number.NEGATIVE_INFINITY };
const pressWatchers = new Set<() => void>();
let unwatchPresses: (() => void) | null = null;

/**
 * 0 when no press is in flight; otherwise how long to wait, in ms, before
 * asking again (a press still down is asked about again after the settle time).
 */
export function floatingSavePressWait(now: number = Date.now()): number {
  if (press.down && now - press.downAt > FLOATING_SAVE_PRESS_LAPSE_MS) press.down = false;
  if (press.down) return FLOATING_SAVE_PRESS_SETTLE_MS;
  const left = press.last + FLOATING_SAVE_PRESS_SETTLE_MS - now;
  return left > 0 ? Math.ceil(left) : 0;
}

/**
 * Hear every press on the page for as long as a bar is mounted. `onCancel`
 * is called when a press turns into something else (pointercancel: a finger
 * that started to scroll the page, a drag): a move due during it is dropped.
 * Returns the function that stops.
 */
export function watchFloatingSavePresses(onCancel: () => void, doc: Document = document): () => void {
  pressWatchers.add(onCancel);
  if (!unwatchPresses) {
    const down = () => {
      const now = Date.now();
      press.down = true;
      press.downAt = now;
      press.last = now;
    };
    const up = () => {
      press.down = false;
      press.last = Date.now();
    };
    const cancel = () => {
      press.down = false;
      for (const watcher of pressWatchers) watcher();
    };
    // A press whose end was never heard lapses at a key; the settle time after its last event still runs. The one
    // thing read of the key is whether it is a modifier or a repeat: Shift or Ctrl held with a mouse button (and
    // repeating) is part of a real hold, and ends nothing.
    const key = (e: Event) => {
      const k = e as KeyboardEvent;
      if (k.repeat || FLOATING_SAVE_MODIFIER_KEYS.has(k.key)) return;
      press.down = false;
    };
    const heard: [string, (e: Event) => void][] = [
      ["pointerdown", down],
      ["mousedown", down],
      ["pointerup", up],
      ["mouseup", up],
      ["click", up],
      ["pointercancel", cancel],
      ["keydown", key],
    ];
    for (const [type, listener] of heard) doc.addEventListener(type, listener, true);
    unwatchPresses = () => {
      for (const [type, listener] of heard) doc.removeEventListener(type, listener, true);
    };
  }
  return () => {
    pressWatchers.delete(onCancel);
    if (pressWatchers.size === 0 && unwatchPresses) {
      unwatchPresses();
      unwatchPresses = null;
      press.down = false;
      press.last = Number.NEGATIVE_INFINITY;
    }
  };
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
// What a docked notice covers at the window's foot (./toast/dock-room); 0 without one. The bars stand on it.
let noticeRoom = 0;
const noticeListeners = new Set<() => void>();

function apply(root: HTMLElement) {
  const clearance = floatingSaveClearance(heights.values());
  if (clearance === null && noticeRoom === 0) {
    if (saved) {
      if (saved.padding) root.style.setProperty("scroll-padding-bottom", saved.padding, saved.paddingPriority);
      else root.style.removeProperty("scroll-padding-bottom");
      if (saved.height) root.style.setProperty(FLOATING_SAVE_HEIGHT_VAR, saved.height, saved.heightPriority);
      else root.style.removeProperty(FLOATING_SAVE_HEIGHT_VAR);
      root.style.removeProperty(FLOATING_SAVE_ON_NOTICE_HEIGHT_VAR);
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
  root.style.setProperty("scroll-padding-bottom", `${(clearance ?? 0) + noticeRoom}px`);
  // What lifts the toast stack over the bars. Not while they stand on a notice in that stack.
  if (clearance !== null && noticeRoom === 0) root.style.setProperty(FLOATING_SAVE_HEIGHT_VAR, `${clearance - FLOATING_SAVE_CLEARANCE_PX}px`);
  else if (saved.height) root.style.setProperty(FLOATING_SAVE_HEIGHT_VAR, saved.height, saved.heightPriority);
  else root.style.removeProperty(FLOATING_SAVE_HEIGHT_VAR);
  // What lifts BackToTop, outside that stack, over bars that stand on a notice.
  if (clearance !== null && noticeRoom > 0) root.style.setProperty(FLOATING_SAVE_ON_NOTICE_HEIGHT_VAR, `${clearance - FLOATING_SAVE_CLEARANCE_PX}px`);
  else root.style.removeProperty(FLOATING_SAVE_ON_NOTICE_HEIGHT_VAR);
}

/** Publishes the height of a notice docked at the window's foot: NOTICE_ROOM_VAR and the scroll-padding. 0 takes both back. */
export function reserveNoticeRoom(px: number, root: HTMLElement = document.documentElement): void {
  noticeRoom = Math.max(0, px);
  if (noticeRoom) root.style.setProperty(NOTICE_ROOM_VAR, `${noticeRoom}px`);
  else root.style.removeProperty(NOTICE_ROOM_VAR);
  apply(root);
  for (const listener of noticeListeners) listener();
}

export const currentNoticeRoom = (): number => noticeRoom;

export function onNoticeRoom(listener: () => void): () => void {
  noticeListeners.add(listener);
  return () => {
    noticeListeners.delete(listener);
  };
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
  press.down = false;
  press.last = Number.NEGATIVE_INFINITY;
  heights.clear();
  noticeRoom = 0;
  saved = null;
}

// ── The bar's own classes, without overriding the row's ────────────────────
// Tailwind v4 has no class-order precedence: the stylesheet decides. The bar
// keeps the same vertical padding floating or not (`pt-3 pb-3`), and `pt-3`
// is emitted after `py-*` and `p-*`, so a row that sets its own top or bottom
// padding would silently lose it. The bar drops ONLY the side the row sets
// (the way `inputClasses` drops `w-full`), never appends over it.
//
// The bar uses no `border-*` utility at all: its held line is an inset top
// shadow (FLOATING_SAVE_STUCK_CLASS), so a row's own border classes are simply
// its own, in every theme and state. (A first version inferred the row's
// border colour from its class names and grew two defects in one review round;
// the line was moved off `border-*` instead.)

/** A padding value that is a length: the spacing scale (`3`, `0.5`, `px`) or an arbitrary length (`[10px]`, `[calc(…)]`, `(length:--x)`). */
function isPaddingLength(value: string): boolean {
  if (/^(?:\d+(?:\.\d+)?|px)$/.test(value)) return true;
  const arbitrary = /^\[(.*)\]$/.exec(value) ?? /^\((.*)\)$/.exec(value);
  if (!arbitrary) return false;
  const v = arbitrary[1];
  return /^length:/.test(v) || /^-?[\d.]+(?:px|rem|em|%|vw|vh|vmin|vmax|ch|ex|pt|lh)?$/.test(v) || /^(?:calc|min|max|clamp)\(/.test(v);
}

/** Which vertical sides an unprefixed padding utility sets: `p-*` and `py-*` both, `pt-*` the top, `pb-*` the bottom. Variants, `px-*`, `ps-*`, `pe-*` and non-length values set neither. */
export function verticalPaddingSides(token: string): { top: boolean; bottom: boolean } {
  const none = { top: false, bottom: false };
  const t = token.startsWith("!") ? token.slice(1) : token;
  const m = /^(p|py|pt|pb)-(.+)$/.exec(t);
  if (!m || (t.includes(":") && !/^p[tby]?-[[(]/.test(t)) || !isPaddingLength(m[2])) return none;
  const k = m[1];
  return { top: k !== "pb", bottom: k !== "pt" };
}

/**
 * The bar's own classes (base, held, and while active the sticky and ground
 * ones) followed by the row's `className`, minus the bar's `pt-3` when the
 * row sets its top padding and its `pb-3` when the row sets its bottom.
 */
export function floatingSaveBarClasses(parts: { base: string; stuck: string; active: string | null; className?: string }): string {
  const own = (parts.className ?? "").trim().split(/\s+/).filter(Boolean);
  const sides = own.map(verticalPaddingSides);
  const rowTop = sides.some((x) => x.top);
  const rowBottom = sides.some((x) => x.bottom);
  const keep = (t: string) => !((rowTop && t === "pt-3") || (rowBottom && t === "pb-3"));
  const bar = [parts.base, parts.stuck, parts.active ?? ""].join(" ").split(/\s+/).filter(Boolean).filter(keep);
  return [...bar, ...own].join(" ");
}
