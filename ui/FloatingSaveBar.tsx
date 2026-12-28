"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { NOTICE_ROOM_VAR, clearFocusOfFloatingSave, currentNoticeRoom, floatingSaveBarClasses, floatingSavePressWait, floatingSaveRoom, isStuckAtBottom, isTextEntry, onNoticeRoom, overflowTrapsSticky, registerFloatingSave, watchFloatingSavePresses } from "./floating-save";

// The Save row follows you while there is something to save (DESIGN-CONVENTIONS
// §3, v0.50.0). Wrap a form's own commit row, as the LAST child of the box it
// should follow (the form, or one section of it):
//
//   <form …>
//     …fields…
//     <FloatingSaveBar active={dirty || saving || !!error}>
//       <Button …>Save All Changes</Button> <SaveStateIndicator … />
//     </FloatingSaveBar>
//   </form>
//
// While `active`, the row is `position: sticky; bottom: 0`: it rides at the
// bottom of the window while the form crosses it and sits back in its own
// place at the end of the form. It is the same element either way, so there
// is never a second Save in the Tab order, and floating or settling moves no
// focus and announces nothing. While it is held at the bottom (`data-floating`)
// it shows a top line and a shadow, sets the root's scroll-padding to its
// height + 8px (a focused control is never left under it, WCAG 2.4.11) and
// sets `--seq-floating-save-h`, which lifts BackToTop and the toast stack.
//
// The scroll-padding only works when the browser itself scrolls a control
// into view. Since v0.60.1 the bar also scrolls the page, while held, so that
// what has the focus is clear of it: the control it has just come to stand
// over (a first change, a refused save), the messages the control's
// aria-describedby names, and the caret's line in a control taller than the
// room (`clearFocusOfFloatingSave`; when, and when never, is beside the
// effects below). A hub writes no code for it.
//
// NOT fixed: focus arriving on a button INSIDE the held row. The row's
// buttons sit inside that scroll-padding, so a browser may scroll the page
// when one takes the focus (Tab to Save, a script's focus()), by its own
// rule. DESIGN-CONVENTIONS §3, item 8(h).
//
// While a notice stays at the foot of the window (a session's last-hour line) it
// rides on that notice's top edge instead: an inline
// `bottom: var(--seq-notice-room, 0px)`, there only while the notice is, so the
// classes hubs' tests read stay as they were.
//
// It does not float on a window under 400px tall, when it is taller than a
// quarter of the window (a row wrapped to several lines), or while a text box has
// focus with the on-screen keyboard open. Sticky needs no `overflow` other
// than visible/clip on any ancestor up to the page; in development a console
// warning names the ancestor that breaks it.
//
// The bar adds no border of its own (its held line is an inset shadow), so a
// row's border classes are the row's. A row that sets its own top or bottom
// padding keeps that side: the bar drops only its own `pt-3` or `pb-3`
// (`floatingSaveBarClasses`), because Tailwind v4 decides by the stylesheet's
// order, not the class string's.

/** The bar's ground: opaque, so nothing under it shows through. Override with `ground` to match a tinted card. */
export const FLOATING_SAVE_GROUND_CLASS = "bg-white dark:bg-zinc-900";

/** Always on the bar, floating or not, so turning it on moves nothing: room above and below. A row's own top or bottom padding replaces its side (`floatingSaveBarClasses`). */
export const FLOATING_SAVE_BASE_CLASS = "pt-3 pb-3";

/**
 * While held at the bottom of the window: a top line and a lift, both one
 * box-shadow per theme (the line is an inset 1px shadow in zinc-500, ≥ 3:1 on
 * the bar's ground and the grounds above it in both themes). No `border-*`
 * utility, so a row's own border classes never meet the bar's. The fade is
 * motion-safe only; in its place (no `data-floating`) there is no line.
 */
export const FLOATING_SAVE_STUCK_CLASS =
  "data-floating:shadow-[inset_0_1px_0_0_var(--color-zinc-500),0_-6px_12px_-6px_rgb(0_0_0/0.18)] dark:data-floating:shadow-[inset_0_1px_0_0_var(--color-zinc-500),0_-6px_12px_-6px_rgb(0_0_0/0.6)] motion-safe:transition-[box-shadow] motion-safe:duration-150";

/** While active: sticky to the bottom of the box it is in, above a held table column (z-10 is shared: popovers at z-20 and up draw over it). */
export const FLOATING_SAVE_ACTIVE_CLASS = "sticky bottom-0 z-10";

function useWindowRoom(enabled: boolean, bar: RefObject<HTMLElement | null>): boolean {
  const [room, setRoom] = useState(true);
  useEffect(() => {
    if (!enabled) return;
    const vv = window.visualViewport;
    // The bar's height is the same floating or not (its padding is
    // always there), so reading it here cannot make it flicker.
    const read = () =>
      setRoom(
        floatingSaveRoom({
          innerHeight: window.innerHeight,
          visualHeight: vv?.height ?? null,
          visualScale: vv?.scale ?? null,
          textEntryFocused: isTextEntry(document.activeElement),
          barHeight: bar.current?.getBoundingClientRect().height ?? 0,
        }),
      );
    read();
    const ro = typeof ResizeObserver === "undefined" || !bar.current ? null : new ResizeObserver(read);
    if (ro && bar.current) ro.observe(bar.current);
    window.addEventListener("resize", read);
    vv?.addEventListener("resize", read);
    document.addEventListener("focusin", read);
    document.addEventListener("focusout", read);
    return () => {
      window.removeEventListener("resize", read);
      vv?.removeEventListener("resize", read);
      document.removeEventListener("focusin", read);
      document.removeEventListener("focusout", read);
      ro?.disconnect();
    };
  }, [enabled, bar]);
  return room;
}

function warnOnTrappingAncestor(bar: HTMLElement) {
  if (typeof process !== "undefined" && process.env?.NODE_ENV === "production") return;
  for (let el = bar.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    const cs = getComputedStyle(el);
    if (overflowTrapsSticky(cs.overflowX, cs.overflowY)) {
      const name = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${el.className && typeof el.className === "string" ? `.${el.className.trim().split(/\s+/).slice(0, 3).join(".")}` : ""}`;
      console.warn(
        `[FloatingSaveBar] an ancestor (${name}) has overflow ${cs.overflowX}/${cs.overflowY}, so the Save row cannot follow the page: sticky is held inside that box. Move the overflow off the form's ancestors, or leave this row in place.`,
        el,
      );
      return;
    }
  }
}

export function FloatingSaveBar({
  active,
  ground = FLOATING_SAVE_GROUND_CLASS,
  className = "",
  children,
}: {
  /** Float while there is something to commit: `floatingSaveActive({ dirty, saving, error })`, or always for a create flow whose button is always live. */
  active: boolean;
  /** The opaque ground classes (both themes); defaults to the card ground, white / zinc-900. */
  ground?: string;
  /** The row's own layout (`flex flex-wrap items-center gap-3` and the like). */
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const room = useWindowRoom(active, ref);
  const floating = active && room;
  const [stuck, setStuck] = useState(false);
  const held = floating && stuck;
  const notice = useSyncExternalStore(onNoticeRoom, currentNoticeRoom, () => 0);

  // Held at the bottom or in its own place: an IntersectionObserver on the bar
  // itself, with the root's bottom pulled in by 1px (from the edge it is held
  // at: a docked notice's top when there is one). No scroll listener.
  useEffect(() => {
    const el = ref.current;
    if (!floating || !el || typeof IntersectionObserver === "undefined") {
      setStuck(false);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1];
        if (!e) return;
        const now = isStuckAtBottom({
          intersectionRatio: e.intersectionRatio,
          bottom: e.boundingClientRect.bottom,
          rootBottom: e.rootBounds?.bottom ?? window.innerHeight - notice - 1,
        });
        // Why it is held decides whether the page may be moved (below): only when this is the first word since the
        // row started to float, or its size has just changed. Anything else is the person's own scrolling.
        moveWhenHeld.current = now && !heldNow.current && (startedFloating.current || sizeChanged.current !== 0);
        startedFloating.current = false;
        setStuck(now);
      },
      { rootMargin: `0px 0px ${-1 - notice}px 0px`, threshold: [0, 1] },
    );
    io.observe(el);
    return () => io.disconnect(); // `stuck` stands until the next observer speaks: a notice that comes or grows is no gap in it
  }, [floating, notice]);

  // What has the focus is not left under the held row (v0.60.1). The
  // scroll-padding below covers a control the browser itself scrolls into
  // view; `clearFocusOfFloatingSave` covers the control the row has just come
  // to stand over, the messages its aria-describedby names, and the caret's
  // line in a control taller than the room. This runs for every person on
  // every long form, so the page is moved at three moments only:
  //   1. the row becomes held as the first thing after it starts to float (a
  //      first change, a refused save: the row has just appeared over the page);
  //   2. the row, or the box it follows, changes size while the row is held, or
  //      changes size and the row becomes held within two frames (the row grew;
  //      a message appeared);
  //   3. the focus moves, while the row is held, to a control the browser has
  //      left clear of the row whose message is under it. (A focusin sent
  //      again to the element that already has the focus, as when the window
  //      gets its focus back, is not a move. A control that is itself under
  //      the row took the focus without being scrolled, by a script's
  //      `focus({ preventScroll: true })` or a press on it: it is left where
  //      it is, unless the form or the row changes size during or after that
  //      press, which is moment 2.)
  // Never because the page was scrolled: a row that becomes held because the
  // person scrolled (it had been seen in its place) moves nothing, and there
  // is no scroll, wheel, selection or input listener. Not during a press: a
  // move that comes due while one is in flight waits until the press has
  // settled (`floatingSavePressWait`), is dropped if the press turned into a
  // scroll, and is dropped if the row is no longer held by then. A press
  // counts as ended, though the button may still be down, once it has been
  // held for over ten seconds or a key that is not a modifier or a repeat is
  // pressed (the one keydown listener; it is what lets a press whose end was
  // never heard lapse). (Declared before the
  // effect that follows the bar's height, so the ResizeObserver made last is
  // still that one.)
  const heldNow = useRef(false);
  const lastFocus = useRef<EventTarget | null>(null); // what last took the focus while the row was held; kept across a window blur
  const startedFloating = useRef(false); // set when the row starts to float; taken by the observer's first word
  const sizeChanged = useRef(0); // a count; non-zero for two frames after the row or its box changed size
  const moveWhenHeld = useRef(false);
  const due = useRef<false | "all" | "messages">(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sizes = useRef(new Map<Element, string>());
  const drop = useRef(() => {
    due.current = false;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  });
  const ask = useRef((what: "all" | "messages") => {
    // What is already due is not narrowed by a focus that arrives after it.
    const wanted = due.current === "all" ? "all" : what;
    const wait = floatingSavePressWait();
    if (wait === 0) {
      due.current = false;
      if (heldNow.current && ref.current) clearFocusOfFloatingSave(ref.current, { messagesOnly: wanted === "messages" });
      return;
    }
    due.current = wanted;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      if (due.current) ask.current(due.current); // asks again: a new press may be in flight
    }, wait);
  });

  // Presses are heard for as long as the bar is mounted, held or not: a press
  // that began before the row was held must still be known when it is.
  useEffect(() => watchFloatingSavePresses(drop.current), []);

  useLayoutEffect(() => {
    startedFloating.current = floating;
    if (!floating) moveWhenHeld.current = false;
  }, [floating]);

  // The row's size and its box's, while it floats. A new observer's first
  // word is its current size, not a change: only a size that differs from
  // the last one known counts.
  useEffect(() => {
    const el = ref.current;
    if (!floating || !el || typeof ResizeObserver === "undefined") return;
    const watched = el.parentElement ? [el, el.parentElement] : [el];
    const ro = new ResizeObserver(() => {
      let changed = false;
      for (const w of watched) {
        const r = w.getBoundingClientRect();
        const size = `${r.width}x${r.height}`;
        const known = sizes.current.get(w);
        if (known !== undefined && known !== size) changed = true;
        sizes.current.set(w, size);
      }
      if (!changed) return;
      if (heldNow.current) {
        ask.current("all");
        return;
      }
      const mine = (sizeChanged.current += 1);
      const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f: () => void) => setTimeout(f, 16);
      frame(() =>
        frame(() => {
          if (sizeChanged.current === mine) sizeChanged.current = 0;
        }),
      );
    });
    for (const w of watched) ro.observe(w);
    return () => {
      ro.disconnect();
      sizeChanged.current = 0;
    };
  }, [floating]);

  useLayoutEffect(() => {
    heldNow.current = held;
    if (!held) return;
    if (moveWhenHeld.current) {
      moveWhenHeld.current = false;
      ask.current("all");
    }
    // What has the focus as the row becomes held is known, so a focusin sent again to the same element (the window
    // or the tab getting its focus back) is not a focus that moved: the page may have been scrolled since.
    lastFocus.current = document.activeElement;
    const moved = (e: Event) => {
      if (e.target === lastFocus.current) return;
      lastFocus.current = e.target;
      ask.current("messages");
    };
    const dropDue = drop.current;
    document.addEventListener("focusin", moved);
    return () => {
      document.removeEventListener("focusin", moved);
      heldNow.current = false;
      dropDue(); // a move still due when the row stops being held is not made
    };
  }, [held]);

  // While held: the root's scroll-padding and --seq-floating-save-h follow the
  // bar's height (the registry keeps the tallest bar on the page).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!held || !el) return;
    const key = Symbol("floating-save");
    let unregister = registerFloatingSave(key, el.getBoundingClientRect().height);
    const ro =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            unregister = registerFloatingSave(key, el.getBoundingClientRect().height);
          });
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      unregister();
    };
  }, [held]);

  useEffect(() => {
    if (active && ref.current) warnOnTrappingAncestor(ref.current);
  }, [active]);

  const classes = floatingSaveBarClasses({
    base: FLOATING_SAVE_BASE_CLASS,
    stuck: FLOATING_SAVE_STUCK_CLASS,
    active: floating ? `${FLOATING_SAVE_ACTIVE_CLASS} ${ground}` : null,
    className,
  });
  return (
    <div ref={ref} className={classes} data-no-print data-floating={held ? "true" : undefined} style={floating && notice ? { bottom: `var(${NOTICE_ROOM_VAR}, 0px)` } : undefined}>
      {children}
    </div>
  );
}
