// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BackToTop } from "../ui/BackToTop";
import { FloatingSaveBar } from "../ui/FloatingSaveBar";
import { FLOATING_SAVE_HEIGHT_VAR, isTextEntry, registerFloatingSave, reserveNoticeRoom, resetFloatingSaveForTests } from "../ui/floating-save";
import { SectionSaveBar, type SaveRunner } from "../ui/SectionSave";
import { ToastViewport } from "../ui/toast/ToastViewport";

// The floating Save bar (v0.50.0), acceptance criteria 1-7 and 10. jsdom lays
// nothing out, so the observers are stubbed and fed the entries a browser
// would send; the layout itself was checked in Chromium (the pull request).

// ── Stubs: IntersectionObserver, ResizeObserver, heights, the window ───────
type IOEntry = { intersectionRatio: number; boundingClientRect: { bottom: number }; rootBounds: { bottom: number } | null };
class FakeIO {
  static all: FakeIO[] = [];
  el: Element | null = null;
  disconnected = false;
  constructor(public cb: (e: IOEntry[]) => void, public options?: IntersectionObserverInit) {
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
  constructor(public cb: () => void) {
    FakeRO.all.push(this);
  }
  observe() {}
  disconnect() {}
  unobserve() {}
}

const heights = new WeakMap<Element, number>();
function setHeight(el: Element, h: number) {
  heights.set(el, h);
}

/** Tell the bar's observer it is held at the bottom of an 800px window (or in its place). */
function hold(bar: Element, stuck = true) {
  const io = FakeIO.all.filter((o) => o.el === bar && !o.disconnected).pop();
  if (!io) throw new Error("no live IntersectionObserver on the bar");
  act(() =>
    io.cb([
      stuck
        ? { intersectionRatio: 0.98, boundingClientRect: { bottom: 800 }, rootBounds: { bottom: 799 } }
        : { intersectionRatio: 1, boundingClientRect: { bottom: 600 }, rootBounds: { bottom: 799 } },
    ]),
  );
}

const root = () => document.documentElement;

beforeEach(() => {
  FakeIO.all = [];
  FakeRO.all = [];
  vi.stubGlobal("IntersectionObserver", FakeIO);
  vi.stubGlobal("ResizeObserver", FakeRO);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const h = heights.get(this) ?? 0;
    return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: h, width: 0, height: h, toJSON: () => ({}) } as DOMRect;
  });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
  Object.defineProperty(window, "visualViewport", { configurable: true, value: undefined });
  root().removeAttribute("style");
  resetFloatingSaveForTests();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  root().removeAttribute("style");
  resetFloatingSaveForTests();
});

const runner = (over: Partial<SaveRunner> = {}): SaveRunner => ({ saving: false, savedAt: null, error: null, run: async () => true, ...over });
const isSticky = (el: Element) => el.classList.contains("sticky") && el.classList.contains("bottom-0");

function Bar({ active, h = 56, children = <button type="button">Save</button> }: { active: boolean; h?: number; children?: React.ReactNode }) {
  return (
    <FloatingSaveBar active={active} className="flex gap-3">
      <span ref={(el) => void (el?.parentElement && setHeight(el.parentElement, h))} />
      {children}
    </FloatingSaveBar>
  );
}

describe("1. inactive: in flow, and the root untouched", () => {
  it("has no sticky class, no ground, no data-floating, and observes nothing", () => {
    root().style.setProperty("scroll-padding-bottom", "12px");
    const { container } = render(<Bar active={false} />);
    const bar = container.firstElementChild!;
    expect(isSticky(bar)).toBe(false);
    expect(bar.classList.contains("bg-white")).toBe(false);
    expect(bar.hasAttribute("data-floating")).toBe(false);
    expect(FakeIO.all).toHaveLength(0);
    expect(root().style.getPropertyValue("scroll-padding-bottom")).toBe("12px");
    expect(root().style.getPropertyValue(FLOATING_SAVE_HEIGHT_VAR)).toBe("");
  });

  it("keeps the room above and below it whether active or not, so turning it on moves nothing", () => {
    const { container, rerender } = render(<Bar active={false} />);
    const before = [...container.firstElementChild!.classList].filter((c) => /^(py|pt|pb|border)/.test(c));
    rerender(<Bar active />);
    const after = [...container.firstElementChild!.classList].filter((c) => /^(py|pt|pb|border)/.test(c));
    expect(after).toEqual(before);
    expect(before).toEqual(["pt-3", "pb-3"]);
  });
});

describe("2. active: sticky on the same node, opaque, not printed, one Save", () => {
  it("carries sticky bottom-0, an opaque ground and data-no-print", () => {
    const { container } = render(<Bar active />);
    const bar = container.firstElementChild!;
    expect(isSticky(bar)).toBe(true);
    expect(bar.classList.contains("bg-white")).toBe(true);
    expect(bar.classList.contains("dark:bg-zinc-900")).toBe(true);
    expect(bar.hasAttribute("data-no-print")).toBe(true);
  });

  it("is the same element before and after it floats, and there is one Save button", () => {
    const { container, rerender } = render(<Bar active={false} />);
    const before = container.firstElementChild;
    const button = screen.getByRole("button", { name: "Save" });
    rerender(<Bar active />);
    expect(container.firstElementChild).toBe(before);
    expect(screen.getByRole("button", { name: "Save" })).toBe(button);
    expect(screen.getAllByRole("button", { name: "Save" })).toHaveLength(1);
  });

  it("SectionSaveBar float draws one Save too", () => {
    render(<SectionSaveBar dirty runner={runner()} float />);
    expect(screen.getAllByRole("button", { name: "Save" })).toHaveLength(1);
  });

  it("takes a ground of the hub's own to match a tinted card", () => {
    const { container } = render(
      <FloatingSaveBar active ground="bg-brand-surface dark:bg-zinc-950">
        <button type="button">Save</button>
      </FloatingSaveBar>,
    );
    const bar = container.firstElementChild!;
    expect(bar.classList.contains("bg-brand-surface")).toBe(true);
    expect(bar.classList.contains("bg-white")).toBe(false);
  });
});

describe("3 and 4. held: the root's scroll-padding and --seq-floating-save-h", () => {
  it("are the bar's height + 8px and its height while held, and only while held", () => {
    const { container } = render(<Bar active h={56} />);
    const bar = container.firstElementChild!;
    expect(root().style.getPropertyValue("scroll-padding-bottom")).toBe("");
    hold(bar);
    expect(bar.getAttribute("data-floating")).toBe("true");
    expect(root().style.getPropertyValue("scroll-padding-bottom")).toBe("64px");
    expect(root().style.getPropertyValue(FLOATING_SAVE_HEIGHT_VAR)).toBe("56px");
    hold(bar, false);
    expect(bar.hasAttribute("data-floating")).toBe(false);
    expect(root().style.getPropertyValue("scroll-padding-bottom")).toBe("");
    expect(root().style.getPropertyValue(FLOATING_SAVE_HEIGHT_VAR)).toBe("");
  });

  it("follow the bar's height as it changes (a wrapped row on a phone)", () => {
    const { container } = render(<Bar active h={56} />);
    const bar = container.firstElementChild!;
    hold(bar);
    setHeight(bar, 104);
    act(() => FakeRO.all[FakeRO.all.length - 1].cb());
    expect(root().style.getPropertyValue("scroll-padding-bottom")).toBe("112px");
    expect(root().style.getPropertyValue(FLOATING_SAVE_HEIGHT_VAR)).toBe("104px");
  });

  it("with two bars held, follow the taller; when the last goes, the page's own values come back exactly", () => {
    root().style.setProperty("scroll-padding-bottom", "12px");
    root().style.setProperty(FLOATING_SAVE_HEIGHT_VAR, "3px");
    const a = render(<Bar active h={56} />);
    const b = render(<Bar active h={80} />);
    hold(a.container.firstElementChild!);
    hold(b.container.firstElementChild!);
    expect(root().style.getPropertyValue("scroll-padding-bottom")).toBe("88px");
    expect(root().style.getPropertyValue(FLOATING_SAVE_HEIGHT_VAR)).toBe("80px");
    b.rerender(<Bar active={false} h={80} />);
    expect(root().style.getPropertyValue("scroll-padding-bottom")).toBe("64px");
    expect(root().style.getPropertyValue(FLOATING_SAVE_HEIGHT_VAR)).toBe("56px");
    a.unmount();
    expect(root().style.getPropertyValue("scroll-padding-bottom")).toBe("12px");
    expect(root().style.getPropertyValue(FLOATING_SAVE_HEIGHT_VAR)).toBe("3px");
  });

  it("puts back the page's own value with its !important priority, under StrictMode too", () => {
    root().style.setProperty("scroll-padding-bottom", "12px", "important");
    root().style.setProperty(FLOATING_SAVE_HEIGHT_VAR, "3px", "important");
    const { container, unmount } = render(
      <StrictMode>
        <Bar active h={56} />
      </StrictMode>,
    );
    hold(container.firstElementChild!);
    expect(root().style.getPropertyValue("scroll-padding-bottom")).toBe("64px");
    expect(root().style.getPropertyPriority("scroll-padding-bottom")).toBe("");
    unmount();
    expect(root().style.getPropertyValue("scroll-padding-bottom")).toBe("12px");
    expect(root().style.getPropertyPriority("scroll-padding-bottom")).toBe("important");
    expect(root().style.getPropertyValue(FLOATING_SAVE_HEIGHT_VAR)).toBe("3px");
    expect(root().style.getPropertyPriority(FLOATING_SAVE_HEIGHT_VAR)).toBe("important");
    expect(root().getAttribute("style")).toBe("scroll-padding-bottom: 12px !important; --seq-floating-save-h: 3px !important;");
  });

  it("BackToTop and the toast stack add the variable to their bottom", () => {
    render(<ToastViewport />);
    const stack = document.querySelector('[role="status"]')!.parentElement!;
    expect(stack.className).toContain("bottom-[calc(1rem+var(--seq-floating-save-h,0px))]");
    expect(stack.className).not.toMatch(/(^|\s)bottom-4(\s|$)/);

    Object.defineProperty(window, "scrollY", { configurable: true, writable: true, value: 3000 });
    render(<BackToTop minScreens={1} />);
    act(() => {
      (window as unknown as { scrollY: number }).scrollY = 2900;
      window.dispatchEvent(new Event("scroll"));
    });
    const pill = screen.getByRole("button", { name: "Back to top" });
    expect(pill.className).toContain("bottom-[calc(1.5rem+var(--seq-floating-save-h,0px)+var(--seq-notice-room,0px)+var(--seq-floating-save-on-notice-h,0px))]");
    expect(pill.className).not.toMatch(/(^|\s)bottom-6(\s|$)/);
  });
});

describe("5. SectionSaveBar float", () => {
  const bar = () => screen.getByRole("button").parentElement!;

  it("does not float when clean, and Save keeps its 'No changes to save' title", () => {
    render(<SectionSaveBar dirty={false} runner={runner()} float />);
    expect(isSticky(bar())).toBe(false);
    expect(screen.getByRole("button", { name: "Save" }).getAttribute("title")).toBe("No changes to save");
  });

  it("floats when dirty", () => {
    render(<SectionSaveBar dirty runner={runner()} float />);
    expect(isSticky(bar())).toBe(true);
  });

  it("floats while saving, with busy, aria-busy and the busy label as before", () => {
    render(<SectionSaveBar dirty={false} runner={runner({ saving: true })} float busyLabel="Saving…" />);
    expect(isSticky(bar())).toBe(true);
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.textContent).toContain("Saving…");
  });

  it("floats while a refused save's error shows", () => {
    render(<SectionSaveBar dirty={false} runner={runner({ error: "Save failed." })} float />);
    expect(isSticky(bar())).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe("Save failed.");
  });

  // The whole markup of SectionSaveBar without `float`, byte for byte, as v0.49.3
  // (origin/main c26ecd5) rendered it in this same jsdom: any added attribute,
  // class or element fails. Captured once from that commit; never regenerate it
  // from this branch.
  //
  // One difference since, made on purpose and named here so the fixture stays
  // v0.49.3's own bytes: v0.53.3 moved the refused-save line's colour from the
  // raw `text-red-700 dark:text-red-400` to the theme's red for words
  // (tests/field-error-contrast.test.ts). Nothing else may differ.
  const RAW_ERROR_INK = 'role="alert" class="text-xs text-red-700 dark:text-red-400"';
  const ERROR_INK = 'role="alert" class="text-xs text-ryg-red-text"';
  const V0493 = JSON.parse(readFileSync("tests/fixtures/section-save-bar-markup-v0.49.3.json", "utf8")) as Record<string, string>;
  const BEFORE = Object.fromEntries(Object.entries(V0493).map(([name, html]) => [name, html.replace(RAW_ERROR_INK, ERROR_INK)]));
  it("the one difference from v0.49.3 is the refused-save line's colour class, once, in the refused set only", () => {
    for (const [name, html] of Object.entries(V0493)) expect(html.split(RAW_ERROR_INK).length - 1, name).toBe(name === "refused" ? 1 : 0);
    expect(BEFORE.refused).toContain(ERROR_INK);
    expect(BEFORE.refused).not.toContain("text-red-700");
  });
  const SETS: [string, Parameters<typeof SectionSaveBar>[0]][] = [
    ["clean", { dirty: false, runner: runner() }],
    ["dirty", { dirty: true, runner: runner() }],
    ["saving", { dirty: true, runner: runner({ saving: true }) }],
    ["refused", { dirty: true, runner: runner({ error: "Save failed." }) }],
    ["md, own label and class, disabled", { dirty: true, runner: runner(), size: "md", label: "Save All Changes", busyLabel: "Saving changes…", className: "mt-2 justify-end", disabled: true }],
  ];
  it("the fixture covers every prop set below", () => {
    expect(Object.keys(BEFORE).sort()).toEqual(SETS.map(([n]) => n).sort());
  });
  for (const [name, props] of SETS) {
    it(`without float, the markup is exactly v0.49.3's: ${name}`, () => {
      const { container } = render(<SectionSaveBar {...props} />);
      expect(container.innerHTML).toBe(BEFORE[name]);
      expect(FakeIO.all).toHaveLength(0);
    });
  }
});

describe("6. no room: a short window, or the phone keyboard open", () => {
  it("does not float on a window under 400px tall", () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 390 });
    const { container } = render(<Bar active />);
    expect(isSticky(container.firstElementChild!)).toBe(false);
  });

  it("does not float when the bar is taller than a quarter of the window", () => {
    const { container } = render(<Bar active h={240} />);
    expect(isSticky(container.firstElementChild!)).toBe(false);
  });

  it("stops floating while a text box has focus with the keyboard open, and comes back when it closes", () => {
    const vv = Object.assign(new EventTarget(), { height: 844 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    Object.defineProperty(window, "visualViewport", { configurable: true, value: vv });
    const { container } = render(
      <form>
        <input aria-label="Name" />
        <Bar active />
      </form>,
    );
    const bar = container.querySelector("form > div")!;
    expect(isSticky(bar)).toBe(true);
    const input = screen.getByLabelText("Name");
    act(() => input.focus());
    expect(isSticky(bar)).toBe(true); // focus alone is not a keyboard
    act(() => {
      vv.height = 470;
      vv.dispatchEvent(new Event("resize"));
    });
    expect(isSticky(bar)).toBe(false);
    act(() => {
      vv.height = 844;
      vv.dispatchEvent(new Event("resize"));
    });
    expect(isSticky(bar)).toBe(true);
  });

  it("pinch zoom is not a keyboard: a focused text box on a page zoomed 2x keeps the bar floating", () => {
    const vv = Object.assign(new EventTarget(), { height: 422, scale: 2 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    Object.defineProperty(window, "visualViewport", { configurable: true, value: vv });
    const { container } = render(
      <form>
        <input aria-label="Name" />
        <Bar active />
      </form>,
    );
    act(() => screen.getByLabelText("Name").focus());
    expect(isSticky(container.querySelector("form > div")!)).toBe(true);
  });

  it("isTextEntry: text boxes yes; buttons, checkboxes, lists and read-only boxes no", () => {
    const make = (html: string) => {
      const d = document.createElement("div");
      d.innerHTML = html;
      return d.firstElementChild;
    };
    expect(isTextEntry(make("<input>"))).toBe(true);
    expect(isTextEntry(make('<input type="email">'))).toBe(true);
    expect(isTextEntry(make('<input type="number">'))).toBe(true);
    expect(isTextEntry(make("<textarea></textarea>"))).toBe(true);
    expect(isTextEntry(make('<input type="checkbox">'))).toBe(false);
    expect(isTextEntry(make('<input type="submit">'))).toBe(false);
    expect(isTextEntry(make("<input readonly>"))).toBe(false);
    expect(isTextEntry(make("<select><option>a</option></select>"))).toBe(false);
    expect(isTextEntry(make("<button>Save</button>"))).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
});

describe("7. floating and settling announce nothing and move no focus", () => {
  it("leaves every live region and the focused control as they were", () => {
    const live = () => [...document.querySelectorAll("[aria-live], [role=alert], [role=status]")].map((n) => n.outerHTML).join("\n");
    const { container, rerender } = render(
      <form>
        <input aria-label="Name" />
        <Bar active={false}>
          <button type="button">Save</button>
          <span aria-live="polite">Unsaved changes</span>
        </Bar>
      </form>,
    );
    const input = screen.getByLabelText("Name");
    act(() => input.focus());
    const before = live();
    rerender(
      <form>
        <input aria-label="Name" />
        <Bar active>
          <button type="button">Save</button>
          <span aria-live="polite">Unsaved changes</span>
        </Bar>
      </form>,
    );
    const bar = container.querySelector("form > div")!;
    hold(bar);
    hold(bar, false);
    hold(bar);
    expect(document.activeElement).toBe(input);
    expect(live()).toBe(before);
    expect(bar.getAttribute("role")).toBeNull();
    expect(bar.getAttribute("aria-live")).toBeNull();
  });
});

describe("10. a development warning when an ancestor's overflow holds sticky inside it", () => {
  it("warns once, naming the ancestor", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(
      <div id="scroller" style={{ overflowX: "auto" }}>
        <form>
          <Bar active />
        </form>
      </div>,
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/\[FloatingSaveBar\].*div#scroller.*overflow auto/);
  });

  it("says nothing when every ancestor is visible or clip, or while inactive", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(
      <div style={{ overflow: "clip" }}>
        <form>
          <Bar active />
        </form>
      </div>,
    );
    // overflowX, not the `overflow` shorthand: jsdom does not turn the
    // shorthand into overflowX / overflowY (both read "visible"), so a
    // shorthand here would pass with the check under test deleted.
    render(
      <div style={{ overflowX: "hidden" }}>
        <Bar active={false} />
      </div>,
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it("says nothing in a production build", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "production");
    try {
      render(
        <div style={{ overflowX: "hidden" }}>
          <Bar active />
        </div>,
      );
    } finally {
      vi.unstubAllEnvs();
    }
    expect(warn).not.toHaveBeenCalled();
  });

  it("the same page in development does warn (so the two cases above are tested, not vacuous)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(
      <div style={{ overflowX: "hidden" }}>
        <Bar active />
      </div>,
    );
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("with two trapping ancestors, warns once and names the nearest", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(
      <div id="outer" style={{ overflowY: "auto" }}>
        <div id="inner" style={{ overflowX: "hidden" }}>
          <form>
            <Bar active />
          </form>
        </div>
      </div>,
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/div#inner/);
  });
});

describe("the observer", () => {
  it("watches the bar itself with the root's bottom pulled in by 1px, and stops when it is no longer active", () => {
    const { container, rerender } = render(<Bar active />);
    const io = FakeIO.all[0];
    expect(io.el).toBe(container.firstElementChild);
    expect(io.options?.rootMargin).toBe("0px 0px -1px 0px");
    rerender(<Bar active={false} />);
    expect(io.disconnected).toBe(true);
  });

  it("fireEvent on a field does not disturb a held bar", () => {
    const { container } = render(
      <form>
        <input aria-label="Name" />
        <Bar active />
      </form>,
    );
    const bar = container.querySelector("form > div")!;
    hold(bar);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "x" } });
    expect(bar.getAttribute("data-floating")).toBe("true");
  });
});

describe("a notice docked at the window's foot (v0.57.0)", () => {
  // A class a hub's test finds the bar by is markup: these are v0.56.1's, to the letter.
  const V0561 =
    "pt-3 pb-3 data-floating:shadow-[inset_0_1px_0_0_var(--color-zinc-500),0_-6px_12px_-6px_rgb(0_0_0/0.18)] dark:data-floating:shadow-[inset_0_1px_0_0_var(--color-zinc-500),0_-6px_12px_-6px_rgb(0_0_0/0.6)] motion-safe:transition-[box-shadow] motion-safe:duration-150";
  it("the bar is raised onto it by an inline bottom, only while it floats and the notice is there; its classes never change", () => {
    const { container, rerender } = render(<Bar active />);
    const bar = container.firstElementChild as HTMLElement;
    const floating = `${V0561} sticky bottom-0 z-10 bg-white dark:bg-zinc-900 flex gap-3`;
    const now = () => [bar.className, bar.getAttribute("style")];
    expect(now()).toEqual([floating, null]);
    act(() => reserveNoticeRoom(100));
    expect(now()).toEqual([floating, "bottom: var(--seq-notice-room, 0px);"]);
    rerender(<Bar active={false} />);
    expect([bar.className, bar.style.bottom]).toEqual([`${V0561} flex gap-3`, ""]);
    rerender(<Bar active />);
    expect(bar.style.bottom).toBe("var(--seq-notice-room, 0px)");
    act(() => reserveNoticeRoom(0));
    expect([bar.className, bar.style.bottom]).toEqual([floating, ""]);
  });

  it("where the browser gives no root bounds (inside another site's frame), held is still told from the notice's top edge", () => {
    const { container } = render(<Bar active />);
    const bar = container.firstElementChild!;
    const say = (bottom: number) => {
      const io = FakeIO.all.filter((o) => o.el === bar && !o.disconnected).pop()!;
      act(() => io.cb([{ intersectionRatio: 0.98, boundingClientRect: { bottom }, rootBounds: null }]));
      return bar.hasAttribute("data-floating");
    };
    expect([say(800), say(798)]).toEqual([true, false]);
    act(() => reserveNoticeRoom(100));
    expect([say(700), say(698)]).toEqual([true, false]);
  });

  it("publishes its height, adds it to the scroll-padding with a bar and without one, and takes the stack's lift away; the page's own values come back", () => {
    const root = document.createElement("div");
    root.style.cssText = "scroll-padding-bottom: 12px; --seq-floating-save-h: 3px;";
    const own = root.getAttribute("style");
    const now = () => ["--seq-notice-room", "scroll-padding-bottom", FLOATING_SAVE_HEIGHT_VAR].map((name) => root.style.getPropertyValue(name));
    reserveNoticeRoom(100, root);
    expect(now()).toEqual(["100px", "100px", "3px"]);
    const settle = registerFloatingSave(Symbol(), 60, root);
    expect(now()).toEqual(["100px", "168px", "3px"]); // the bar stands on the notice: the stack is not lifted over it
    settle();
    expect(now()).toEqual(["100px", "100px", "3px"]);
    const again = registerFloatingSave(Symbol(), 60, root);
    reserveNoticeRoom(0, root);
    expect(now()).toEqual(["", "68px", "60px"]);
    again();
    expect(root.getAttribute("style")).toBe(own);
  });

  it("a bar that floats goes on being held when the notice comes, grows and goes, watched from the notice's top edge", () => {
    const { container } = render(<Bar active />);
    const bar = container.firstElementChild!;
    hold(bar);
    const lift = () => root().style.getPropertyValue(FLOATING_SAVE_HEIGHT_VAR);
    expect([bar.getAttribute("data-floating"), lift(), FakeIO.all.at(-1)!.options!.rootMargin]).toEqual(["true", "56px", "0px 0px -1px 0px"]);
    act(() => reserveNoticeRoom(100));
    expect([bar.getAttribute("data-floating"), lift(), FakeIO.all.at(-1)!.options!.rootMargin]).toEqual(["true", "", "0px 0px -101px 0px"]);
    act(() => reserveNoticeRoom(150));
    expect([bar.getAttribute("data-floating"), FakeIO.all.at(-1)!.options!.rootMargin]).toEqual(["true", "0px 0px -151px 0px"]);
    act(() => reserveNoticeRoom(0));
    expect([bar.getAttribute("data-floating"), lift(), FakeIO.all.at(-1)!.options!.rootMargin]).toEqual(["true", "56px", "0px 0px -1px 0px"]);
  });
});
