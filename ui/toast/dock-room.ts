import { FLOATING_SAVE_HEIGHT_VAR, SAVE_ROW_ATTR, reserveNoticeScrollRoom } from "../floating-save";

// Room at the end of the page for a notice that stays in the dock (./dock).
// A page scrolled to its end can go no further, so what stands there, a Save row
// back in its own place above all, would sit under the notice with no way to
// bring it out. While the notice shows, an empty block as tall as what covers
// the window's foot stands at the end of the page, and the root's
// scroll-padding keeps a control that takes the focus clear of it.
//
// What comes into the dock or the stack also never hides a Save button, or the
// control with the focus, that was in view. The page moves for that only, and
// only as far as it takes (`liftClear`).
// Package-internal.

/** The stack's distance from the window's foot (`bottom-…1rem` in TOAST_STACK_CLASS) and a gap above it. */
const GAP_PX = 8;
const AROUND_PX = 16 + GAP_PX;
export const DOCK_ROOM_ATTR = "data-dock-room";

/** Starts keeping room for `stack`, toasts in it included. Returns the function that takes it back. */
export function keepDockRoom(stack: HTMLElement): () => void {
  const block = document.createElement("div");
  block.setAttribute(DOCK_ROOM_ATTR, "");
  block.setAttribute("data-no-print", "");
  block.setAttribute("aria-hidden", "true");
  block.style.flexShrink = "0"; // a hub's <body> may be a flex column
  document.body.append(block);
  let room = 0;
  let before: Box[] = [];
  // On a very short window this would leave no room to scroll a control into.
  const pad = () => reserveNoticeScrollRoom(room <= window.innerHeight / 2 ? room : 0);
  // It grows and does not shrink: a page that sank back each time a toast left
  // would move under the pointer.
  const measure = () => {
    room = Math.max(room, Math.ceil(stack.getBoundingClientRect().height) + AROUND_PX);
    block.style.height = `${room}px`;
    pad();
    const now = boxesOf(stack);
    liftClear(stack, before, now);
    before = now;
  };
  measure();
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
  observer?.observe(stack);
  window.addEventListener("resize", pad);
  return () => {
    observer?.disconnect();
    window.removeEventListener("resize", pad);
    block.remove();
    reserveNoticeScrollRoom(0);
  };
}

// ---------------------------------------------------------------------------

/** One thing in the stack, by its distance from the stack's foot: the stack itself rides on a floating Save bar. */
type Box = { left: number; right: number; top: number; bottom: number };

/** The toasts, the Undo strip and the line, each for itself: between and beside them the page is seen and pressed. */
function boxesOf(stack: HTMLElement): Box[] {
  const foot = stack.getBoundingClientRect().bottom;
  const things = [...stack.querySelectorAll(".pointer-events-auto")];
  return (things.length ? things : [stack])
    .map((thing) => thing.getBoundingClientRect())
    .filter(({ width, height }) => width > 0 && height > 0)
    .map(({ left, right, top, bottom }) => ({ left, right, top: top - foot, bottom: bottom - foot }));
}

/**
 * Where the stack's foot will be at this scroll position. The bars tell the
 * stack how high they are a moment after they start or stop floating, and a
 * move of the page can do either, so it is worked out from the bars themselves.
 */
function footOf(stack: HTMLElement): number {
  const told = parseFloat(document.documentElement.style.getPropertyValue(FLOATING_SAVE_HEIGHT_VAR)) || 0;
  const floating = [...document.querySelectorAll(`[${SAVE_ROW_ATTR}]`)]
    .filter((row) => getComputedStyle(row).position === "sticky")
    .map((row) => row.getBoundingClientRect())
    .filter(({ top, bottom }) => top < window.innerHeight && bottom >= window.innerHeight - 1);
  return stack.getBoundingClientRect().bottom + told - Math.max(0, ...floating.map(({ height }) => height));
}

/** The page's Save buttons: in a Save row, sending a form, or named so. Not the header's: Sign Out sends a form too. */
function saveButtons(stack: HTMLElement): Element[] {
  return [...document.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input[type=submit]")].filter(
    (button) =>
      !stack.contains(button) &&
      !button.closest("header, nav") &&
      (button.closest(`[${SAVE_ROW_ATTR}]`) || (button.type === "submit" && button.form) || /^\s*save\b/i.test(button.textContent || button.value)),
  );
}

/** How much of it is in the window and under none of the boxes, in square pixels. */
function seen(el: Element, boxes: Box[], foot: number): number {
  const r = el.getBoundingClientRect();
  const area = (box: Box) =>
    Math.max(0, Math.min(r.right, box.right, window.innerWidth) - Math.max(r.left, box.left, 0)) *
    Math.max(0, Math.min(r.bottom, box.bottom, window.innerHeight) - Math.max(r.top, box.top, 0));
  return boxes.reduce((left, box) => left - area({ ...box, top: box.top + foot, bottom: box.bottom + foot }), area({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }));
}

/**
 * Moves the page up until nothing kept in view is less seen than it was under
 * the boxes before. More than one step may be needed: bringing a field out can
 * set a floating Save row down in its own place, under the line. If moving does
 * not help, the page stays where it was. All before the browser paints.
 */
function liftClear(stack: HTMLElement, before: Box[], now: Box[]): void {
  const saves = saveButtons(stack);
  const focused = document.activeElement;
  // Not the page's main part, or a box as tall as half the window.
  const typing = focused && focused !== document.body && !stack.contains(focused) && focused.getBoundingClientRect().height < window.innerHeight / 2;
  const kept = [...new Set(typing ? [...saves, focused] : saves)];
  const foot = footOf(stack);
  const was = new Map(kept.map((el) => [el, seen(el, before, foot)]));
  const hidden = () => {
    const here = footOf(stack);
    return kept.filter((el) => seen(el, now, here) < was.get(el)! - 1);
  };
  // A Save button counts for more than the control with the focus.
  const cost = (els: Element[]) => els.reduce((sum, el) => sum + (saves.includes(el) ? 2 : 1), 0);

  const start = window.scrollY;
  const atStart = hidden();
  let still = atStart;
  for (let step = 0; still.length && step < 10; step++) {
    const here = footOf(stack);
    const by = Math.max(
      ...still.flatMap((el) => {
        const r = el.getBoundingClientRect();
        return now.filter((box) => r.left < box.right && box.left < r.right && r.top < box.bottom + here && box.top + here < r.bottom).map((box) => r.bottom - box.top - here + GAP_PX);
      }),
    );
    if (!(by > 0)) break;
    const from = window.scrollY;
    window.scrollBy({ top: Math.ceil(by), behavior: "instant" });
    if (window.scrollY === from) break;
    still = hidden();
  }
  if (cost(still) >= cost(atStart) && window.scrollY !== start) window.scrollTo({ top: start, behavior: "instant" });
}
