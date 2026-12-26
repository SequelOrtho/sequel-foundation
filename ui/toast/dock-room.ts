import { reserveNoticeScrollRoom } from "../floating-save";

// Room at the end of the page for a notice that stays in the dock (./dock).
// A page scrolled to its end can go no further, so what stands there, a Save row
// back in its own place above all, would sit under the notice with no way to
// bring it out. While the notice shows, an empty block as tall as what covers
// the window's foot stands at the end of the page, and the root's
// scroll-padding keeps a control that takes the focus clear of it.
// Package-internal.

/** The stack's distance from the window's foot (`bottom-…1rem` in TOAST_STACK_CLASS) and a gap above it. */
const AROUND_PX = 16 + 8;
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
  // It grows and does not shrink: a page that sank back each time a toast left
  // would move under the pointer.
  const measure = () => {
    const next = Math.ceil(stack.getBoundingClientRect().height) + AROUND_PX;
    if (next <= room) return;
    const page = document.documentElement;
    const toEnd = page.scrollHeight - window.innerHeight - window.scrollY;
    const added = next - room;
    room = next;
    block.style.height = `${room}px`;
    // On a very short window this would leave no room to scroll a control into.
    reserveNoticeScrollRoom(room <= window.innerHeight / 2 ? room : 0);
    // Someone at the end of the page keeps what they were looking at.
    if (window.scrollY > 0 && toEnd < room) window.scrollBy({ top: added, behavior: "instant" });
    const focused = document.activeElement;
    if (!focused || focused === document.body || stack.contains(focused)) return;
    const [a, b] = [focused.getBoundingClientRect(), stack.getBoundingClientRect()];
    const under = a.bottom > b.top && a.top < b.bottom && a.right > b.left && a.left < b.right;
    if (under && a.height < window.innerHeight / 2) focused.scrollIntoView({ block: "nearest", behavior: "instant" });
  };
  measure();
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
  observer?.observe(stack);
  return () => {
    observer?.disconnect();
    block.remove();
    reserveNoticeScrollRoom(0);
  };
}
