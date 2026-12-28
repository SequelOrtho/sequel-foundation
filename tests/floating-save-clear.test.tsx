// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FloatingSaveBar } from "../ui/FloatingSaveBar";
import { clearFocusOfFloatingSave, floatingSaveCaret, floatingSaveCover, resetFloatingSaveForTests } from "../ui/floating-save";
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
function Form({ active = true, fixed = false }: { active?: boolean; fixed?: boolean }) {
  return (
    <div>
      <form style={fixed ? { position: "fixed" } : undefined}>
        <input id="name" aria-describedby="name-hint name-error missing" />
        <span id="name-hint">Hint.</span>
        <span id="name-error">Error.</span>
        <textarea id="notes" defaultValue={"one\ntwo\nthree\nfour"} />
        <FloatingSaveBar active={active}>
          <button id="save" type="button">
            Save
          </button>
        </FloatingSaveBar>
      </form>
      <button id="after" type="button" aria-describedby="name-hint">
        After
      </button>
    </div>
  );
}
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const bar = () => $("save").parentElement as HTMLElement;

/** The row at the window's foot, the field clear, its hint and error 8px above the row. */
function layOut() {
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

describe("FloatingSaveBar: when the page is scrolled", () => {
  const cover = () => {
    place($("name"), { top: 720, bottom: 760 });
    place($("name-hint"), { top: 764, bottom: 776 });
    place($("name-error"), { top: 0, bottom: 0 });
  };
  const BY = 776 - LIMIT;

  it("when the row becomes held over the control that has the focus, and not before it is held", () => {
    render(<Form />);
    layOut();
    cover();
    act(() => $("name").focus());
    expect(scrollBy).not.toHaveBeenCalled();
    hold();
    expect(moved()).toEqual([{ top: BY, behavior: "instant" }]);
    expect(document.activeElement).toBe($("name"));
  });
  it("when a form turns unsaved: nothing while the row is in its place, once when it is held", () => {
    const view = render(<Form active={false} />);
    layOut();
    cover();
    act(() => $("name").focus());
    view.rerender(<Form active />);
    expect(scrollBy).not.toHaveBeenCalled();
    hold();
    expect(scrollBy).toHaveBeenCalledTimes(1);
  });
  it("when the held row, or the box it follows, changes size", () => {
    render(<Form />);
    layOut();
    act(() => $("name").focus());
    hold();
    expect(scrollBy).not.toHaveBeenCalled();
    const ro = FakeRO.all.filter((o) => !o.disconnected && o.observed.includes(bar()) && o.observed.includes(bar().parentElement as Element));
    expect(ro).toHaveLength(1);
    place(bar(), { top: 690, bottom: 800 }); // the row grew over the field
    act(() => ro[0].cb());
    expect(moved()).toEqual([{ top: 732 - (690 - 8), behavior: "instant" }]);
  });
  it.each(["focusin", "selectionchange", "input"])("when %s is heard while it is held", (type) => {
    render(<Form />);
    layOut();
    act(() => $("name").focus());
    hold();
    cover();
    act(() => void document.dispatchEvent(new Event(type, { bubbles: true })));
    expect(moved()).toEqual([{ top: BY, behavior: "instant" }]);
  });
  it("never because the page was scrolled, resized or a key went down", () => {
    render(<Form />);
    layOut();
    act(() => $("name").focus());
    hold();
    cover(); // the person scrolled the field under the row
    act(() => {
      window.dispatchEvent(new Event("scroll"));
      document.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("resize"));
      document.dispatchEvent(new Event("wheel", { bubbles: true }));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }));
    });
    expect(scrollBy).not.toHaveBeenCalled();
  });
  it("not once the row is back in its place, or the form is saved: it has stopped listening", () => {
    const view = render(<Form />);
    layOut();
    act(() => $("name").focus());
    hold();
    hold(false);
    cover();
    act(() => void document.dispatchEvent(new Event("focusin", { bubbles: true })));
    act(() => FakeRO.all.forEach((o) => o.disconnected || o.cb()));
    expect(scrollBy).not.toHaveBeenCalled();
    hold();
    expect(scrollBy).toHaveBeenCalledTimes(1);
    view.rerender(<Form active={false} />);
    act(() => void document.dispatchEvent(new Event("focusin", { bubbles: true })));
    expect(scrollBy).toHaveBeenCalledTimes(1);
  });
  it("not on a window under 400px tall, where the row stays in its place", () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 380 });
    render(<Form />);
    layOut();
    cover();
    act(() => $("name").focus());
    expect(FakeIO.all.filter((o) => !o.disconnected)).toHaveLength(0);
    act(() => void document.dispatchEvent(new Event("input", { bubbles: true })));
    expect(scrollBy).not.toHaveBeenCalled();
  });

  describe("while a pointer is pressed", () => {
    const hear = (type: string) => act(() => void document.dispatchEvent(new Event(type, { bubbles: true })));
    beforeEach(() => {
      vi.useFakeTimers();
      render(<Form />);
      layOut();
      act(() => $("name").focus());
      act(() => void vi.advanceTimersByTime(50)); // jsdom's own selectionchange after a focus
      hold();
      cover();
      expect(scrollBy).not.toHaveBeenCalled();
    });
    it("nothing moves (the click would land somewhere else); the move is made once the press ends, after its click", () => {
      hear("pointerdown");
      hear("focusin");
      hear("selectionchange");
      expect(scrollBy).not.toHaveBeenCalled();
      hear("pointerup");
      expect(scrollBy).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(0));
      expect(moved()).toEqual([{ top: BY, behavior: "instant" }]);
    });
    it("a press during which nothing was due moves nothing when it ends", () => {
      hear("pointerdown");
      hear("pointerup");
      act(() => void vi.advanceTimersByTime(50));
      expect(scrollBy).not.toHaveBeenCalled();
    });
    it("a press that became a scroll (pointercancel) drops the move: the page is the person's", () => {
      hear("pointerdown");
      hear("input");
      hear("pointercancel");
      act(() => void vi.advanceTimersByTime(50));
      expect(scrollBy).not.toHaveBeenCalled();
      // and what is heard next, with no press, is acted on as usual
      hear("focusin");
      expect(scrollBy).toHaveBeenCalledTimes(1);
    });
    it("a move still due when the row stops being held is dropped", () => {
      hear("pointerdown");
      hear("focusin");
      hear("pointerup");
      hold(false);
      act(() => void vi.advanceTimersByTime(50));
      expect(scrollBy).not.toHaveBeenCalled();
    });
  });
});

describe("focus arriving inside the held row (brand/theme.css)", () => {
  it("what is in a held row takes the root's scroll-padding back off, by a quarter of the window + 8px, with no specificity", async () => {
    const rules = flattenCss(await compileThemeCss([])).filter((r) => r.decls.some((d) => d.startsWith("scroll-margin")));
    expect(rules.map((r) => [r.selector, r.decls])).toEqual([[':where([data-floating="true"] *)', ["scroll-margin-bottom: calc(-25vh - 8px)"]]]);
  });
  it("a quarter of the window is the tallest a floating row can be, and 8px the room kept above it", () => {
    const src = readFileSync("ui/floating-save.ts", "utf8");
    expect(src).toContain("export const FLOATING_SAVE_MAX_SHARE = 0.25;");
    expect(src).toContain("export const FLOATING_SAVE_CLEARANCE_PX = 8;");
  });
});
