import { reserveNoticeRoom } from "../floating-save";

// Room at the foot of the page for a notice that stays in the dock (./dock).
// While it shows (an engineering choice, kept small on purpose):
//
// 1. An empty block as tall as what covers the window's foot stands at the end
//    of the page. A page scrolled to its end can go no further, so what stands
//    there, a settled Save row above all, would sit under the notice with no way
//    to bring it out.
// 2. The same height is on the root as `--seq-notice-room`: a row that sticks to
//    the window's foot stands on it, above the notice, as FloatingSaveBar does.
//    The root's scroll-padding grows by it, so a control that takes the focus is
//    clear of the notice.
// 3. The page is moved in one case only: it stood at its very end. Then it moves
//    by the room added, once, so what was at the foot stays in view. Anywhere
//    else it does not move at all.
//
// An earlier version looked for Save buttons and moved the page until they were
// clear. It carried a page 1,113px when a hub's own sticky row held the button.
// Package-internal.

/** The stack's distance from the window's foot (`bottom-…1rem` in TOAST_STACK_CLASS) and a gap above it. */
const AROUND_PX = 16 + 8;
/** A browser can stop a pixel or so short of the end. */
const AT_END_PX = 2;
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
  // On a window less than twice as tall it would leave no room to work in, so
  // it is not published there. Tab can then leave a field under the notice, and
  // scrolling clears it. A Save bar does not float on a window under 400px, so
  // only with two or more toasts up can this meet one that does: the bar then
  // stays at the foot and the notice stands on it, as a toast does.
  const publish = () => reserveNoticeRoom(room <= window.innerHeight / 2 ? room : 0);
  // It grows and does not shrink: a page that sank back each time a toast left
  // would move under the pointer.
  const measure = () => {
    const added = Math.ceil(stack.getBoundingClientRect().height) + AROUND_PX - room;
    if (added <= 0) return;
    // A page too short to scroll has no end to stand at.
    const atEnd = window.scrollY > 0 && document.documentElement.scrollHeight - window.innerHeight - window.scrollY <= AT_END_PX;
    room += added;
    block.style.height = `${room}px`;
    publish();
    if (atEnd) window.scrollBy({ top: added, behavior: "instant" });
  };
  measure();
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
  observer?.observe(stack);
  window.addEventListener("resize", publish);
  return () => {
    observer?.disconnect();
    window.removeEventListener("resize", publish);
    block.remove();
    reserveNoticeRoom(0);
  };
}
