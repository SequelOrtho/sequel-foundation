// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FloatingSaveBar } from "../ui/FloatingSaveBar";
import {
  FLOATING_SAVE_PRESS_LAPSE_MS,
  FLOATING_SAVE_PRESS_SETTLE_MS,
  clearFocusOfFloatingSave,
  floatingSaveCaret,
  floatingSaveCover,
  floatingSaveHeldBy,
  floatingSavePressWait,
  resetFloatingSaveForTests,
  watchFloatingSavePresses,
} from "../ui/floating-save";
import { compileThemeCss, flattenCss } from "./_tailwind";

// Nothing that has the focus stays under a held Save row (v0.60.1). jsdom lays
// nothing out, so the boxes are given and what is asserted is the rule: what
// is measured, when the page is scrolled and by how much, and when it must
// not be. What a browser does with it is `npm run check:browser`
// (scripts/floating-save-browser-check.mjs), which is not part of `npm test`.

// The row in these tests: 60px tall, held at the foot of an 800px window.
const BAR = { top: 740, bottom: 800 };
const LIMIT = BAR.top - 8;

describe("floatingSaveCover: how far the page moves", () => {
  const cover = (m: Partial<Parameters<typeof floatingSaveCover>[0]> & { control: { top: number; bottom: number } }) => floatingSaveCover({ barTop: BAR.top, barBottom: BAR.bottom, ...m });

  it("is 0 for a control above the row, also one inside the 8px kept above it", () => {
    expect(cover({ control: { top: 300, bottom: 340 } })).toBe(0);
    expect(cover({ control: { top: 696, bottom: 736 } })).toBe(0);
    expect(cover({ control: { top: 700, bottom: 740 } })).toBe(0);
  });
  it("brings a control under the row to 8px above it", () => {
    expect(cover({ control: { top: 720, bottom: 760 } })).toBe(760 - LIMIT);
    expect(cover({ control: { top: 701, bottom: 741 } })).toBe(741 - LIMIT);
  });
  it("counts the messages the control names: a clear control whose message is under the row moves by the message", () => {
    expect(cover({ control: { top: 690, bottom: 730 }, described: [{ top: 734, bottom: 750 }] })).toBe(750 - LIMIT);
    expect(cover({ control: { top: 690, bottom: 730 }, described: [{ top: 734, bottom: 750 }, { top: 754, bottom: 770 }] })).toBe(770 - LIMIT);
  });
  it("a message above the control that fits with it is kept with it: after the move its top is still in the window", () => {
    const by = cover({ control: { top: 720, bottom: 760 }, described: [{ top: 40, bottom: 56 }] });
    expect(by).toBe(760 - LIMIT);
    expect(40 - by).toBeGreaterThanOrEqual(0);
  });
  it("leaves out a message that does not fit beside the control, and never trades the control for it", () => {
    // 2,000px away: the pair cannot fit in the 732px above the row.
    expect(cover({ control: { top: 690, bottom: 730 }, described: [{ top: -1400, bottom: -1380 }] })).toBe(0);
    expect(cover({ control: { top: 720, bottom: 760 }, described: [{ top: -1400, bottom: -1380 }] })).toBe(760 - LIMIT);
    // The far one is left out; the near one still counts.
    expect(cover({ control: { top: 690, bottom: 730 }, described: [{ top: -1400, bottom: -1380 }, { top: 734, bottom: 750 }] })).toBe(750 - LIMIT);
  });
  it("is 0 for what is wholly below the row's bottom edge: that is below the window, the browser's to bring up", () => {
    expect(cover({ control: { top: 800, bottom: 840 } })).toBe(0);
    expect(cover({ control: { top: 1900, bottom: 1940 } })).toBe(0);
    expect(cover({ control: { top: 690, bottom: 730 }, described: [{ top: 820, bottom: 836 }] })).toBe(0);
    expect(cover({ control: { top: 799, bottom: 839 } })).toBe(839 - LIMIT);
  });
  it("never moves the top of what it measures past the top edge, and takes the root's scroll-padding-top as that edge", () => {
    expect(cover({ control: { top: 12, bottom: 760 }, described: [] })).toBe(12);
    expect(cover({ edgeTop: 50, control: { top: 720, bottom: 760 } })).toBe(760 - LIMIT);
    expect(cover({ edgeTop: 50, control: { top: 60, bottom: 760 } })).toBe(10);
    expect(cover({ edgeTop: 50, control: { top: 40, bottom: 760 } })).toBe(0);
  });
  it("whole px: rounds the move up, and the cap down", () => {
    expect(cover({ control: { top: 700.4, bottom: 740.6 } })).toBe(9);
    expect(cover({ control: { top: 3.7, bottom: 760 } })).toBe(3);
  });

  describe("messagesOnly: a focus that has just arrived", () => {
    it("moves for a message under the row when the control is clear (the browser scrolled the control, not its message)", () => {
      expect(cover({ messagesOnly: true, control: { top: 690, bottom: 730 }, described: [{ top: 734, bottom: 750 }] })).toBe(750 - LIMIT);
    });
    it("is 0 for a control that is itself under the row: it took the focus without being scrolled (preventScroll, a press)", () => {
      expect(cover({ messagesOnly: true, control: { top: 720, bottom: 760 } })).toBe(0);
      expect(cover({ messagesOnly: true, control: { top: 720, bottom: 760 }, described: [{ top: 764, bottom: 776 }] })).toBe(0);
      expect(cover({ control: { top: 720, bottom: 760 }, described: [{ top: 764, bottom: 776 }] })).toBe(776 - LIMIT);
    });
    it("is 0 for a control taller than the room, caret or not", () => {
      expect(cover({ messagesOnly: true, control: { top: -400, bottom: 1400 }, caret: () => ({ top: 750, bottom: 770 }) })).toBe(0);
      expect(cover({ messagesOnly: true, control: { top: 300, bottom: 2000 } })).toBe(0);
    });
  });

  describe("a control taller than the room above the row", () => {
    const tall = { top: -400, bottom: 1400 };
    it("keeps the caret's line clear, not the control", () => {
      expect(cover({ control: tall, caret: () => ({ top: 750, bottom: 770 }) })).toBe(770 - LIMIT);
      expect(cover({ control: tall, caret: () => ({ top: 730, bottom: 750 }) })).toBe(750 - LIMIT);
    });
    it("is 0 when the caret's line is above the row, or below the window", () => {
      expect(cover({ control: tall, caret: () => ({ top: 400, bottom: 420 }) })).toBe(0);
      expect(cover({ control: tall, caret: () => ({ top: 716, bottom: 736 }) })).toBe(0);
      expect(cover({ control: tall, caret: () => ({ top: 1200, bottom: 1220 }) })).toBe(0);
    });
    it("does not count its messages", () => {
      expect(cover({ control: tall, described: [{ top: 760, bottom: 776 }], caret: () => ({ top: 400, bottom: 420 }) })).toBe(0);
    });
    it("with no caret, moves only until the control's top reaches the top, and not at all when it already has", () => {
      expect(cover({ control: tall, caret: () => null })).toBe(0);
      expect(cover({ control: tall })).toBe(0);
      expect(cover({ control: { top: 300, bottom: 2000 }, caret: () => null })).toBe(300);
      expect(cover({ control: { top: 300, bottom: 2000 } })).toBe(300);
    });
    it("asks where the caret is only then: never for a control that fits, never for a tall one that is clear", () => {
      const caret = vi.fn(() => ({ top: 750, bottom: 770 }));
      expect(cover({ control: { top: 720, bottom: 760 }, caret })).toBe(760 - LIMIT);
      expect(cover({ control: { top: -1500, bottom: 700 }, caret })).toBe(0);
      expect(caret).not.toHaveBeenCalled();
      cover({ control: tall, caret });
      expect(caret).toHaveBeenCalledTimes(1);
    });
  });
});

// ── jsdom: boxes by hand ───────────────────────────────────────────────────
type Box = { top: number; bottom: number; left?: number; right?: number };
const boxes = new Map<Element, Box>();
const place = (el: Element, box: Box) => void boxes.set(el, box);
/** The page's scrollBy: everything placed moves up by that much, but the held row, which stays at the window's foot. */
let scrollBy: ReturnType<typeof vi.fn<(o: { top: number }) => void>>;

type IOEntry = { intersectionRatio: number; boundingClientRect: { bottom: number }; rootBounds: { bottom: number } | null };
class FakeIO {
  static all: FakeIO[] = [];
  el: Element | null = null;
  disconnected = false;
  constructor(public cb: (e: IOEntry[]) => void) {
    FakeIO.all.push(this);
  }
  observe(el: Element) {
    this.el = el;
  }
  disconnect() {
    this.disconnected = true;
  }
  unobserve() {}
  takeRecords() {
    return [];
  }
}
class FakeRO {
  static all: FakeRO[] = [];
  observed: Element[] = [];
  disconnected = false;
  constructor(public cb: () => void) {
    FakeRO.all.push(this);
  }
  observe(el: Element) {
    this.observed.push(el);
  }
  disconnect() {
    this.disconnected = true;
  }
  unobserve() {}
}

beforeEach(() => {
  FakeIO.all = [];
  FakeRO.all = [];
  vi.stubGlobal("IntersectionObserver", FakeIO);
  vi.stubGlobal("ResizeObserver", FakeRO);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const b = boxes.get(this) ?? { top: 0, bottom: 0 };
    const left = b.left ?? 0;
    const right = b.right ?? 400;
    return { x: left, y: b.top, top: b.top, left, right, bottom: b.bottom, width: right - left, height: b.bottom - b.top, toJSON: () => ({}) } as DOMRect;
  });
  boxes.clear();
  scrollBy = vi.fn((o: { top: number }) => {
    for (const [el, b] of boxes) if (!el.hasAttribute("data-no-print")) boxes.set(el, { ...b, top: b.top - o.top, bottom: b.bottom - o.top });
  });
  vi.stubGlobal("scrollBy", scrollBy);
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
  Object.defineProperty(window, "visualViewport", { configurable: true, value: undefined });
  document.documentElement.removeAttribute("style");
  resetFloatingSaveForTests();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("style");
  resetFloatingSaveForTests();
});

/** A form: a field with a hint and an error it names, a button after the row, and the row last in the form. */
function Form({ active = true, fixed = false, last = true }: { active?: boolean; fixed?: boolean; last?: boolean }) {
  return (
    <main id="main" tabIndex={-1}>
      <form id="form" tabIndex={-1} style={fixed ? { position: "fixed" } : undefined}>
        <input id="name" aria-describedby="name-hint name-error missing" />
        <span id="name-hint">Hint.</span>
        <span id="name-error">Error.</span>
        <textarea id="notes" defaultValue={"one\ntwo\nthree\nfour"} />
        <FloatingSaveBar active={active}>
          <button id="save" type="button">
            Save
          </button>
        </FloatingSaveBar>
        {!last && <input type="hidden" id="hidden" />}
        {!last && <p id="follows">Follows the row.</p>}
      </form>
      <button id="after" type="button" aria-describedby="name-hint">
        After
      </button>
    </main>
  );
}
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const bar = () => $("save").parentElement as HTMLElement;

/** The row held at the window's foot, 1,200px above its own place; the field clear, its hint and error 8px above the row. */
function layOut() {
  // The form runs from above the window to 1,200px below its foot, where the row's own place is.
  place($("main"), { top: -600, bottom: 2100 });
  place($("form"), { top: -500, bottom: 2000 });
  place(bar(), BAR);
  place($("name"), { top: 660, bottom: 700 });
  place($("name-hint"), { top: 704, bottom: 716 });
  place($("name-error"), { top: 720, bottom: 732 });
  place($("notes"), { top: 300, bottom: 380 });
  place($("after"), { top: 760, bottom: 790 });
}
/** The row's IntersectionObserver says it is held at the foot (or back in its place). */
function hold(stuck = true) {
  const io = FakeIO.all.filter((o) => o.el === bar() && !o.disconnected).pop();
  if (!io) throw new Error("no live IntersectionObserver on the bar");
  act(() => io.cb([stuck ? { intersectionRatio: 0.98, boundingClientRect: { bottom: 800 }, rootBounds: { bottom: 799 } } : { intersectionRatio: 1, boundingClientRect: { bottom: 600 }, rootBounds: { bottom: 799 } }]));
}
const moved = () => scrollBy.mock.calls.map((c) => c[0]);

describe("clearFocusOfFloatingSave: what is measured", () => {
  beforeEach(() => {
    render(<Form />);
    layOut();
  });

  it("scrolls the page by the cover, at once, and moves no focus", () => {
    place($("name"), { top: 720, bottom: 760 });
    place($("name-hint"), { top: 764, bottom: 776 });
    place($("name-error"), { top: 780, bottom: 792 });
    $("name").focus();
    expect(clearFocusOfFloatingSave(bar())).toBe(792 - LIMIT);
    expect(moved()).toEqual([{ top: 792 - LIMIT, behavior: "instant" }]);
    expect(document.activeElement).toBe($("name"));
  });
  it("counts each message aria-describedby names (an id that names nothing is passed over)", () => {
    place($("name-error"), { top: 736, bottom: 748 });
    $("name").focus();
    expect(clearFocusOfFloatingSave(bar())).toBe(748 - LIMIT);
  });
  it("passes over a message that is not drawn", () => {
    place($("name-error"), { top: 0, bottom: 0 });
    place($("name-hint"), { top: 736, bottom: 748 });
    $("name").focus();
    expect(clearFocusOfFloatingSave(bar())).toBe(748 - LIMIT);
  });
  it("takes the root's scroll-padding-top as the top edge", () => {
    document.documentElement.style.scrollPaddingTop = "50px";
    place($("name"), { top: 60, bottom: 760 });
    $("name").focus();
    expect(clearFocusOfFloatingSave(bar())).toBe(10);
  });

  it("never moves further than leaves the row held: by what the row is above its own place, and not at all in its place", () => {
    place($("name"), { top: 720, bottom: 760 });
    place($("name-hint"), { top: 764, bottom: 776 });
    place($("name-error"), { top: 780, bottom: 792 });
    $("name").focus();
    place($("form"), { top: -500, bottom: 810.6 }); // the row is 10.6px above its own place
    expect(floatingSaveHeldBy(bar())).toBeCloseTo(10.6);
    expect(clearFocusOfFloatingSave(bar())).toBe(10);
    expect(moved()).toEqual([{ top: 10, behavior: "instant" }]);
    scrollBy.mockClear();
    place($("form"), { top: -500, bottom: 800 }); // in its place
    place($("name"), { top: 720, bottom: 760 });
    expect(floatingSaveHeldBy(bar())).toBe(0);
    expect(clearFocusOfFloatingSave(bar())).toBe(0);
    expect(scrollBy).not.toHaveBeenCalled();
  });
  it("the row's own place: the box's inner bottom edge for a last child, less its border, padding and the row's margin", () => {
    $("form").style.paddingBottom = "20px";
    $("form").style.borderBottom = "3px solid";
    bar().style.marginBottom = "7px";
    expect(floatingSaveHeldBy(bar())).toBe(1200 - 30);
  });
  it("the row's own place when something drawn follows it in the box: that thing's top, less both margins (a hidden input is passed over)", () => {
    cleanup();
    render(<Form last={false} />);
    layOut();
    place($("hidden"), { top: 0, bottom: 0, left: 0, right: 0 });
    place($("follows"), { top: 900, bottom: 940 });
    $("follows").style.marginTop = "12px";
    bar().style.marginBottom = "8px";
    expect(floatingSaveHeldBy(bar())).toBe(900 - 20 - 800);
  });

  it("a sibling after the row that is out of the flow (fixed or absolute) says nothing of the row's place: the clearing goes on", () => {
    cleanup();
    render(<Form last={false} />);
    layOut();
    place($("hidden"), { top: 0, bottom: 0, left: 0, right: 0 });
    place($("follows"), { top: 0, bottom: 50 }); // an overlay at the window's top
    for (const position of ["fixed", "absolute"]) {
      $("follows").style.position = position;
      expect(floatingSaveHeldBy(bar()), position).toBe(1200);
    }
    place($("name"), { top: 720, bottom: 760 });
    $("name").focus();
    expect(clearFocusOfFloatingSave(bar())).toBe(760 - LIMIT);
    $("follows").style.position = "static";
    expect(floatingSaveHeldBy(bar())).toBe(0); // in the flow, it is where the row's place is read from
  });

  describe("does nothing", () => {
    const nothing = () => {
      expect(clearFocusOfFloatingSave(bar())).toBe(0);
      expect(scrollBy).not.toHaveBeenCalled();
    };
    it("when nothing has the focus", nothing);
    it("when what has the focus and its messages are clear of the row", () => {
      $("name").focus();
      nothing();
    });
    it("for a control inside the row, though its box is the row's", () => {
      place($("save"), { top: 752, bottom: 788 });
      $("save").focus();
      nothing();
    });
    it("for a control after the row in the document, though its box and the message it names are lower than the row's top", () => {
      place($("name-hint"), { top: 764, bottom: 776 });
      $("after").focus();
      nothing();
    });
    it("for an element that CONTAINS the row, though a browser reports it as preceding: a focused main or form", () => {
      for (const id of ["main", "form"]) {
        place($(id), { top: 100, bottom: 2600 }); // taller than the room, its top 100px down, no caret
        $(id).focus();
        expect(document.activeElement, id).toBe($(id));
        expect(bar().compareDocumentPosition($(id)) & 2, id).toBe(2);
        nothing();
      }
    });
    it("for a message that contains the row", () => {
      $("name").setAttribute("aria-describedby", "form");
      place($("form"), { top: 650, bottom: 2000 });
      $("name").focus();
      nothing();
    });
    it("for a control beside the row, not over or under it", () => {
      place(bar(), { ...BAR, left: 0, right: 400 });
      place($("name"), { top: 720, bottom: 760, left: 420, right: 800 });
      $("name").focus();
      nothing();
    });
    it("for a control in a box fixed to the window, which scrolling the page does not move", () => {
      cleanup();
      render(<Form fixed />);
      layOut();
      place($("name"), { top: 720, bottom: 760 });
      $("name").focus();
      nothing();
    });
    it("for a row that is not drawn", () => {
      place(bar(), { top: 0, bottom: 0 });
      place($("name"), { top: 720, bottom: 760 });
      $("name").focus();
      nothing();
    });
  });

  it("the cases above are not vacuous: the same field, not fixed and over the row, is moved", () => {
    place($("name"), { top: 720, bottom: 760 });
    place($("name-hint"), { top: 0, bottom: 0 });
    place($("name-error"), { top: 0, bottom: 0 });
    $("name").focus();
    expect(clearFocusOfFloatingSave(bar())).toBe(760 - LIMIT);
  });
});

describe("floatingSaveCaret: the caret's line in a textarea", () => {
  // jsdom gives every offset as 0. The copy's marker is given a top of 20px a line, as a 20px line-height would.
  let copies: { text: string; width: string; inBody: boolean }[] = [];
  beforeEach(() => {
    copies = [];
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      const copy = this.parentElement as HTMLElement;
      const text = copy.textContent ?? "";
      copies.push({ text, width: copy.style.width, inBody: copy.parentElement === document.body });
      return 4 + 20 * (text.split("\n").length - 1);
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(17);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
    render(<Form />);
    layOut();
  });

  it("lays the text up to the caret out in a hidden copy as wide as the textarea, and takes the copy away again", () => {
    const notes = $("notes") as HTMLTextAreaElement;
    place(notes, { top: 100, bottom: 2000 });
    notes.setSelectionRange(8, 8); // after "one\ntwo\n": the third line
    expect(floatingSaveCaret(notes)).toEqual({ top: 100 + 4 + 40, bottom: 100 + 4 + 40 + 17 });
    expect(copies).toEqual([{ text: "one\ntwo\n\u200b", width: "300px", inBody: true }]);
    expect(document.body.querySelectorAll("div[style*='-9999px']")).toHaveLength(0);
  });
  it("follows the end of a selection that is being stretched, backward or forward", () => {
    const notes = $("notes") as HTMLTextAreaElement;
    place(notes, { top: 100, bottom: 2000 });
    notes.setSelectionRange(2, 14, "backward");
    expect(floatingSaveCaret(notes)?.top).toBe(104);
    notes.setSelectionRange(2, 14, "forward");
    expect(floatingSaveCaret(notes)?.top).toBe(104 + 60);
  });
  it("takes the textarea's own scroll off", () => {
    const notes = $("notes") as HTMLTextAreaElement;
    place(notes, { top: 100, bottom: 2000 });
    notes.setSelectionRange(8, 8);
    notes.scrollTop = 30;
    expect(floatingSaveCaret(notes)?.top).toBe(100 + 4 + 40 - 30);
  });
  it("is null for a control with no caret to find", () => {
    expect(floatingSaveCaret($("name"))).toBeNull();
    expect(floatingSaveCaret($("after"))).toBeNull();
  });
  it("a textarea taller than the room is cleared by its caret's line, not by its box", () => {
    const notes = $("notes") as HTMLTextAreaElement;
    place(notes, { top: 700, bottom: 2600 }); // line 3 at 744..761: under the row
    notes.focus();
    notes.setSelectionRange(8, 8);
    expect(clearFocusOfFloatingSave(bar())).toBe(761 - LIMIT);
    notes.setSelectionRange(0, 0); // line 1 at 704..721: clear
    scrollBy.mockClear();
    expect(clearFocusOfFloatingSave(bar())).toBe(0);
    expect(scrollBy).not.toHaveBeenCalled();
  });
});

describe("a press in flight (floatingSavePressWait)", () => {
  const hear = (type: string) => void document.dispatchEvent(new Event(type, { bubbles: true }));
  let stop = () => {};
  let cancelled = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    cancelled = 0;
    stop = watchFloatingSavePresses(() => void (cancelled += 1));
  });
  afterEach(() => stop());

  it("none before any press", () => {
    expect(floatingSavePressWait()).toBe(0);
  });
  it("a mouse press: in flight from the down until the settle time after its click", () => {
    hear("pointerdown");
    hear("mousedown");
    expect(floatingSavePressWait()).toBe(FLOATING_SAVE_PRESS_SETTLE_MS);
    vi.advanceTimersByTime(5000); // held down
    expect(floatingSavePressWait()).toBe(FLOATING_SAVE_PRESS_SETTLE_MS);
    hear("pointerup");
    hear("mouseup");
    hear("click");
    expect(floatingSavePressWait()).toBe(FLOATING_SAVE_PRESS_SETTLE_MS);
    vi.advanceTimersByTime(FLOATING_SAVE_PRESS_SETTLE_MS - 1);
    expect(floatingSavePressWait()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(floatingSavePressWait()).toBe(0);
  });
  it("a touch tap: pointerup is not its end; the mouse events that follow it are the same press", () => {
    hear("pointerdown");
    hear("pointerup");
    vi.advanceTimersByTime(40);
    expect(floatingSavePressWait()).toBe(FLOATING_SAVE_PRESS_SETTLE_MS - 40);
    hear("mousedown");
    expect(floatingSavePressWait()).toBe(FLOATING_SAVE_PRESS_SETTLE_MS);
    hear("mouseup");
    hear("click");
    vi.advanceTimersByTime(FLOATING_SAVE_PRESS_SETTLE_MS - 1);
    expect(floatingSavePressWait()).toBeGreaterThan(0);
    vi.advanceTimersByTime(1);
    expect(floatingSavePressWait()).toBe(0);
  });
  it("the second press of a double click falls inside the first one's settle time", () => {
    for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) hear(t);
    vi.advanceTimersByTime(200);
    expect(floatingSavePressWait()).toBeGreaterThan(0);
    for (const t of ["pointerdown", "mousedown"]) hear(t);
    expect(floatingSavePressWait()).toBe(FLOATING_SAVE_PRESS_SETTLE_MS);
  });
  it("pointercancel ends the press at once and tells every bar to drop what was due", () => {
    hear("pointerdown");
    vi.advanceTimersByTime(1000);
    hear("pointercancel");
    expect(cancelled).toBe(1);
    expect(floatingSavePressWait()).toBe(0);
  });
  it("a press whose end is never heard lapses at the next key, or after ten seconds", () => {
    hear("pointerdown");
    vi.advanceTimersByTime(2000);
    hear("keydown");
    expect(floatingSavePressWait()).toBe(0);
    hear("pointerdown");
    vi.advanceTimersByTime(FLOATING_SAVE_PRESS_LAPSE_MS);
    expect(floatingSavePressWait()).toBe(FLOATING_SAVE_PRESS_SETTLE_MS);
    vi.advanceTimersByTime(1);
    expect(floatingSavePressWait()).toBe(0);
  });
  it("a modifier key, or a key that repeats, does not end a press that is down", () => {
    hear("pointerdown");
    for (const key of ["Shift", "Control", "Alt", "Meta", "CapsLock", "AltGraph"]) document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", repeat: true, bubbles: true }));
    expect(floatingSavePressWait()).toBe(FLOATING_SAVE_PRESS_SETTLE_MS);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    vi.advanceTimersByTime(FLOATING_SAVE_PRESS_SETTLE_MS);
    expect(floatingSavePressWait()).toBe(0);
  });
  it("is heard from the capture phase, so a page that stops an event still counts", () => {
    const stopIt = (e: Event) => e.stopPropagation();
    document.body.addEventListener("pointerdown", stopIt);
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    document.body.removeEventListener("pointerdown", stopIt);
    expect(floatingSavePressWait()).toBe(FLOATING_SAVE_PRESS_SETTLE_MS);
  });
  it("stops listening when the last bar is gone", () => {
    stop();
    hear("pointerdown");
    expect(floatingSavePressWait()).toBe(0);
  });
});

describe("FloatingSaveBar: when the page is moved, and when never", () => {
  /** The field and its hint under the row: 44px to move. */
  const cover = () => {
    place($("name"), { top: 720, bottom: 760 });
    place($("name-hint"), { top: 764, bottom: 776 });
    place($("name-error"), { top: 0, bottom: 0 });
  };
  const BY = 776 - LIMIT;
  /** The field clear of the row, as a browser leaves it, and its hint under the row: 18px to move. */
  const coverMessage = () => {
    place($("name"), { top: 690, bottom: 730 });
    place($("name-hint"), { top: 734, bottom: 750 });
    place($("name-error"), { top: 0, bottom: 0 });
  };
  const BY_MESSAGE = 750 - LIMIT;
  const hear = (type: string, on: EventTarget = document) => act(() => void on.dispatchEvent(new Event(type, { bubbles: true })));
  /** The observer that watches the row's size and its box's (not the one that follows the row's height). */
  const sizeWatch = () => {
    const ro = FakeRO.all.filter((o) => !o.disconnected && o.observed.includes(bar()) && o.observed.includes($("form")));
    expect(ro).toHaveLength(1);
    return ro[0];
  };
  const resized = () => act(() => sizeWatch().cb());
  /**
   * The focus moved for real: away to the notes and back to the name field. (Until the second review these tests
   * sent a bare focusin with the focus where it was. That stood in for a move, and a focusin on the element that
   * already has the focus is now, rightly, not one: the stand-in is corrected, nothing is weakened.)
   */
  const moveFocus = () =>
    act(() => {
      $("notes").focus();
      $("name").focus();
    });
  const frames = (n: number) => act(() => void vi.advanceTimersByTime(16 * n));
  const settle = () => act(() => void vi.advanceTimersByTime(FLOATING_SAVE_PRESS_SETTLE_MS));
  beforeEach(() => {
    vi.useFakeTimers();
  });
  /** A form on screen, the name field focused, jsdom's own late selectionchange let through. */
  function open(props: { active?: boolean } = {}) {
    const view = render(<Form {...props} />);
    layOut();
    act(() => $("name").focus());
    act(() => void vi.advanceTimersByTime(50));
    return view;
  }

  describe("1. the row becomes held as the first thing after it starts to float", () => {
    it("moves the page once it is held, not before, and moves no focus", () => {
      open();
      cover();
      expect(scrollBy).not.toHaveBeenCalled();
      hold();
      expect(moved()).toEqual([{ top: BY, behavior: "instant" }]);
      expect(document.activeElement).toBe($("name"));
    });
    it("a form that turns unsaved: the same", () => {
      const view = open({ active: false });
      cover();
      view.rerender(<Form active />);
      expect(scrollBy).not.toHaveBeenCalled();
      hold();
      expect(scrollBy).toHaveBeenCalledTimes(1);
    });
    it("a row that started to float in its own place, and is then held because the page was scrolled: nothing", () => {
      open();
      hold(false); // the observer's first word: in its place
      cover(); // the person scrolls up: the field goes under the row
      hold();
      expect(scrollBy).not.toHaveBeenCalled();
    });
  });

  describe("never because the page was scrolled", () => {
    it("held, back in its place, held again: the second time is the person's scrolling, and moves nothing", () => {
      // Until the review of the first head this test expected a move here. That expectation was the defect: a
      // person scrolling up from the form's end was scrolled back down.
      open();
      hold();
      hold(false);
      cover();
      hold();
      expect(scrollBy).not.toHaveBeenCalled();
    });
    it("a size observer's first word is not a change: with it, held by a scroll still moves nothing", () => {
      open();
      hold(false);
      cover();
      resized(); // first word: the sizes as they are
      hold();
      resized();
      expect(scrollBy).not.toHaveBeenCalled();
    });
    it("no scroll, wheel, resize, key, selection or input is listened to for a move", () => {
      open();
      hold();
      cover(); // the person scrolled the field under the row
      act(() => {
        window.dispatchEvent(new Event("scroll"));
        document.dispatchEvent(new Event("scroll"));
        window.dispatchEvent(new Event("resize"));
        for (const t of ["wheel", "selectionchange", "input", "keyup", "compositionupdate"]) document.dispatchEvent(new Event(t, { bubbles: true }));
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }));
      });
      settle();
      expect(scrollBy).not.toHaveBeenCalled();
    });
    it("a move never un-holds the row: with the row 10px above its own place, the page moves 10px, not 18", () => {
      open();
      hold();
      coverMessage();
      place($("form"), { top: -500, bottom: 810 });
      moveFocus();
      expect(moved()).toEqual([{ top: 10, behavior: "instant" }]);
    });
  });

  describe("2. the row, or the box it follows, changes size", () => {
    it("while held: moves, for the row growing and for the box growing (a message appeared)", () => {
      open();
      hold();
      resized(); // first word
      expect(scrollBy).not.toHaveBeenCalled();
      place(bar(), { top: 690, bottom: 800 }); // the row grew over the field
      resized();
      expect(moved()).toEqual([{ top: 732 - (690 - 8), behavior: "instant" }]);
      scrollBy.mockClear();
      place($("name-error"), { top: 700, bottom: 712 }); // a message appeared under the field, under the row
      place($("form"), { top: -500, bottom: 2016 });
      resized();
      expect(moved()).toEqual([{ top: 712 - (690 - 8), behavior: "instant" }]);
    });
    it("a word from the observer with the sizes unchanged moves nothing", () => {
      open();
      hold();
      resized();
      cover();
      resized();
      resized();
      expect(scrollBy).not.toHaveBeenCalled();
    });
    it("a size change that makes the row held (the box grew past the window's foot): moves, within two frames", () => {
      open();
      hold(false);
      resized(); // first word
      cover();
      place($("form"), { top: -500, bottom: 2040 });
      resized();
      hold();
      expect(moved()).toEqual([{ top: BY, behavior: "instant" }]);
    });
    it("a size change, and the row held by a scroll three frames later: nothing", () => {
      open();
      hold(false);
      resized();
      place($("form"), { top: -500, bottom: 2040 });
      resized();
      frames(3);
      cover();
      hold();
      expect(scrollBy).not.toHaveBeenCalled();
    });
  });

  describe("3. the focus moves while the row is held", () => {
    it("moves for the message of a control that is itself clear", () => {
      open();
      hold();
      coverMessage();
      moveFocus();
      expect(moved()).toEqual([{ top: BY_MESSAGE, behavior: "instant" }]);
    });
    it("a focusin sent again to the element that already has the focus (the window getting its focus back) is not a move: nothing", () => {
      open();
      hold();
      coverMessage(); // the person scrolled the field's hint under the row
      act(() => void window.dispatchEvent(new Event("blur")));
      act(() => void $("name").dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
      act(() => void $("name").dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
      act(() => void $("name").dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
      settle();
      expect(scrollBy).not.toHaveBeenCalled();
      expect(document.activeElement).toBe($("name"));
      moveFocus(); // the focus really moves: one move
      expect(moved()).toEqual([{ top: BY_MESSAGE, behavior: "instant" }]);
    });
    it("what has the focus when the row becomes held is known from the start: the first repeat is ignored too", () => {
      open();
      hold(false);
      hold(); // held by a scroll, the name field focused all along
      coverMessage();
      act(() => void $("name").dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
      expect(scrollBy).not.toHaveBeenCalled();
    });
    it("moves nothing for a control that is itself under the row: it was focused without being scrolled (preventScroll, a press)", () => {
      open();
      hold();
      cover();
      moveFocus();
      settle();
      expect(scrollBy).not.toHaveBeenCalled();
    });
    it("not once the row is back in its place, or the form is saved: it has stopped listening", () => {
      const view = open();
      hold();
      hold(false);
      cover();
      moveFocus();
      expect(scrollBy).not.toHaveBeenCalled();
      view.rerender(<Form active={false} />);
      moveFocus();
      expect(FakeRO.all.filter((o) => !o.disconnected)).toHaveLength(0);
      expect(scrollBy).not.toHaveBeenCalled();
    });
  });

  it("not on a window under 400px tall, where the row stays in its place", () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 380 });
    open();
    cover();
    expect(FakeIO.all.filter((o) => !o.disconnected)).toHaveLength(0);
    moveFocus();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  describe("never during a press", () => {
    const MOUSE = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"];

    it("a mouse press that moves the focus: nothing until the press has settled after its click, then one move", () => {
      open();
      hold();
      coverMessage();
      hear("pointerdown");
      hear("mousedown");
      moveFocus();
      hear("pointerup");
      hear("mouseup");
      hear("click");
      act(() => void vi.advanceTimersByTime(FLOATING_SAVE_PRESS_SETTLE_MS - 1));
      expect(scrollBy).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(1));
      expect(moved()).toEqual([{ top: BY_MESSAGE, behavior: "instant" }]);
    });
    it("touch order (pointerdown, pointerup, then mousedown, focus, mouseup, click): nothing between the down and the click", () => {
      open();
      hold();
      coverMessage();
      hear("pointerdown");
      hear("pointerup");
      hear("mousedown");
      moveFocus();
      expect(scrollBy).not.toHaveBeenCalled();
      hear("mouseup");
      expect(scrollBy).not.toHaveBeenCalled();
      hear("click");
      expect(scrollBy).not.toHaveBeenCalled();
      settle();
      expect(scrollBy).toHaveBeenCalledTimes(1);
    });
    it("touch order with the tap's mouse events late: a move due is still not made between pointerup and the click", () => {
      open();
      hold();
      cover();
      hear("pointerdown");
      resized(); // first word
      place(bar(), { top: 730, bottom: 800 });
      resized(); // a move comes due during the press
      hear("pointerup");
      act(() => void vi.advanceTimersByTime(FLOATING_SAVE_PRESS_SETTLE_MS - 50));
      hear("mousedown"); // the tap's own mouse events, 300ms late
      act(() => void vi.advanceTimersByTime(200)); // the first timer fires here: a press is in flight again
      expect(scrollBy).not.toHaveBeenCalled();
      hear("mouseup");
      hear("click");
      expect(scrollBy).not.toHaveBeenCalled();
      settle();
      expect(scrollBy).toHaveBeenCalledTimes(1);
    });
    it("a press begun BEFORE the row is held (a field that turns the form unsaved as it loses the focus): the row held mid-press only marks the move due", () => {
      const view = open({ active: false });
      cover();
      hear("pointerdown");
      hear("mousedown");
      view.rerender(<Form active />);
      hold();
      resized();
      expect(scrollBy).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(5000)); // still down
      expect(scrollBy).not.toHaveBeenCalled();
      hear("pointerup");
      hear("mouseup");
      hear("click");
      expect(scrollBy).not.toHaveBeenCalled();
      settle();
      expect(moved()).toEqual([{ top: BY, behavior: "instant" }]);
    });
    it("a press that became a scroll (pointercancel) drops the move: the page is the person's", () => {
      const view = open({ active: false });
      cover();
      hear("pointerdown");
      view.rerender(<Form active />);
      hold();
      hear("pointercancel");
      act(() => void vi.advanceTimersByTime(5000));
      expect(scrollBy).not.toHaveBeenCalled();
      coverMessage();
      moveFocus(); // what is heard next, with no press, is acted on as usual
      expect(scrollBy).toHaveBeenCalledTimes(1);
    });
    it("a press during which nothing came due moves nothing when it ends", () => {
      open();
      hold();
      cover();
      for (const t of MOUSE) hear(t);
      act(() => void vi.advanceTimersByTime(5000));
      expect(scrollBy).not.toHaveBeenCalled();
    });
    it("a second press begun before the first has settled keeps the move waiting", () => {
      open();
      hold();
      coverMessage();
      hear("pointerdown");
      moveFocus();
      for (const t of MOUSE.slice(2)) hear(t);
      act(() => void vi.advanceTimersByTime(200));
      for (const t of MOUSE) hear(t); // the second press of a double click
      act(() => void vi.advanceTimersByTime(FLOATING_SAVE_PRESS_SETTLE_MS - 1));
      expect(scrollBy).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(1));
      expect(scrollBy).toHaveBeenCalledTimes(1);
    });
    it("a move still due when the row stops being held is dropped", () => {
      open();
      hold();
      coverMessage();
      hear("pointerdown");
      moveFocus();
      for (const t of MOUSE.slice(2)) hear(t);
      hold(false);
      act(() => void vi.advanceTimersByTime(5000));
      expect(scrollBy).not.toHaveBeenCalled();
    });
    it("a press whose end is never heard (a native list, a context menu) does not stop the clearing for good: it lapses at the next key", () => {
      open();
      hold();
      cover();
      coverMessage();
      hear("pointerdown");
      act(() => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
      moveFocus();
      settle();
      expect(scrollBy).toHaveBeenCalledTimes(1);
    });
    it("a move of everything that is due is not narrowed by a focus that arrives during the same press", () => {
      const view = open({ active: false });
      cover();
      hear("pointerdown");
      view.rerender(<Form active />);
      hold(); // due: the control and its messages
      moveFocus(); // the press moved the focus too
      for (const t of MOUSE.slice(2)) hear(t);
      settle();
      expect(moved()).toEqual([{ top: BY, behavior: "instant" }]);
    });
    it("a modifier key held, and repeating, during a real hold does not end the press; a real key does", () => {
      open();
      hold();
      resized(); // first word
      hear("pointerdown");
      place(bar(), { top: 690, bottom: 800 });
      resized(); // a move comes due during the press
      for (let i = 0; i < 20; i += 1) {
        act(() => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", repeat: i > 0, bubbles: true })));
        act(() => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", bubbles: true })));
        act(() => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", repeat: true, bubbles: true })));
        act(() => void vi.advanceTimersByTime(50));
      }
      act(() => void vi.advanceTimersByTime(2000)); // no pointerup yet
      expect(scrollBy).not.toHaveBeenCalled();
      act(() => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
      settle();
      expect(scrollBy).toHaveBeenCalledTimes(1);
    });
    it("two presses 450ms apart with a move due: nothing between them (the usual double-click limit is 500ms)", () => {
      expect(FLOATING_SAVE_PRESS_SETTLE_MS).toBe(500);
      open();
      hold();
      resized();
      hear("pointerdown");
      place(bar(), { top: 690, bottom: 800 });
      resized();
      for (const t of MOUSE.slice(1)) hear(t);
      act(() => void vi.advanceTimersByTime(450));
      expect(scrollBy).not.toHaveBeenCalled();
      for (const t of MOUSE) hear(t);
      act(() => void vi.advanceTimersByTime(499));
      expect(scrollBy).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(1));
      expect(scrollBy).toHaveBeenCalledTimes(1);
    });
    it("a control focused by a press is left under the row, UNLESS the form or the row changes size during that press: then it is cleared (moment 2)", () => {
      open();
      hold();
      resized();
      cover(); // the pressed control is partly under the row
      hear("pointerdown");
      moveFocus();
      for (const t of MOUSE.slice(1)) hear(t);
      settle();
      expect(scrollBy).not.toHaveBeenCalled(); // left where it is
      hear("pointerdown");
      place($("form"), { top: -500, bottom: 2016 }); // leaving another field drew an error: the form grew
      resized();
      moveFocus();
      for (const t of MOUSE.slice(1)) hear(t);
      settle();
      expect(moved()).toEqual([{ top: BY, behavior: "instant" }]);
    });
    it("a bar that is not held, or not active, hears presses all the same, and stops when it is taken off the page", () => {
      const add = vi.spyOn(document, "addEventListener");
      const remove = vi.spyOn(document, "removeEventListener");
      const view = render(<Form active={false} />);
      const types = (calls: unknown[][]) => calls.map((c) => c[0]).filter((t) => ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "pointercancel", "keydown"].includes(t as string));
      expect(types(add.mock.calls).sort()).toEqual(["click", "keydown", "mousedown", "mouseup", "pointercancel", "pointerdown", "pointerup"]);
      view.unmount();
      expect(types(remove.mock.calls).sort()).toEqual(["click", "keydown", "mousedown", "mouseup", "pointercancel", "pointerdown", "pointerup"]);
    });
  });
});

describe("focus arriving on a button inside the held row: not in this release", () => {
  it("the theme has no scroll-margin rule (one tried for it did not hold on every browser build)", async () => {
    const rules = flattenCss(await compileThemeCss([])).filter((r) => r.decls.some((d) => d.startsWith("scroll-margin")));
    expect(rules).toEqual([]);
    expect(readFileSync("brand/theme.css", "utf8")).not.toContain("data-floating");
  });
  it("a control inside the row is never what is cleared", () => {
    render(<Form />);
    layOut();
    place($("save"), { top: 752, bottom: 788 });
    $("save").focus();
    expect(clearFocusOfFloatingSave(bar())).toBe(0);
  });
});
