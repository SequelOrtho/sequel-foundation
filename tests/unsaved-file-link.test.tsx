// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportBar } from "../ui/ExportBar";
import { NAV_PROGRESS_OFF } from "../ui/nav-progress-off";
import { resetUnsavedGuard, useUnsavedGuard } from "../ui/unsaved-guard";

// A file link pressed while something is unsaved opens its answer in a new tab,
// for that press only (v0.60.3). What was wrong: in the same tab the browser
// asks "Leave site?" at every such press, a good file included. jsdom follows no
// link, so what is read here is the target the browser would go by; what
// Chromium then does was seen by hand.

function Editor({ dirty }: { dirty: boolean }) {
  useUnsavedGuard("editor", dirty);
  return null;
}

/** The target the browser reads once the click has been heard, and the one the link has a moment later. */
function press(link: ReactNode, { dirty = true, selector = "a", taken = false, ...init }: MouseEventInit & { dirty?: boolean; selector?: string; taken?: boolean } = {}) {
  const { container } = render(
    <div onClick={taken ? (e) => e.preventDefault() : undefined}>
      <Editor dirty={dirty} />
      {link}
    </div>,
  );
  const a = container.querySelector("a")!;
  let during: string | null = null;
  // Added after the guard's own listener, so called after it; jsdom has no navigation, so the click ends here.
  const last = (e: Event) => {
    during = a.getAttribute("target");
    e.preventDefault();
  };
  window.addEventListener("click", last);
  container.querySelector(selector)!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
  window.removeEventListener("click", last);
  vi.runAllTimers();
  return { during, after: a.getAttribute("target") };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  resetUnsavedGuard();
  vi.useRealTimers();
});

describe("a file link pressed while something is unsaved", () => {
  it.each([
    ["a marked link", <a key="l" href="/api/export" {...NAV_PROGRESS_OFF}><b>File</b></a>, "a"],
    ["something inside a marked link", <a key="l" href="/api/export" {...NAV_PROGRESS_OFF}><b>File</b></a>, "b"],
    ["ExportBar's Excel link", <ExportBar key="l" xlsxHref="/api/export" />, "a"],
  ])("%s opens in a new tab, for that press only", (_name, link, selector) => {
    expect(press(link, { selector })).toEqual({ during: "_blank", after: null });
  });

  it("a link that names its own tab gets its own word back", () => {
    expect(press(<a href="/api/export" target="_self" {...NAV_PROGRESS_OFF}>File</a>)).toEqual({ during: "_blank", after: "_self" });
  });

  it("the browser still asks before any other leave", () => {
    press(<a href="/api/export" {...NAV_PROGRESS_OFF}>File</a>);
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);
  });
});

describe("every other press is as it was", () => {
  const marked = <a href="/api/export" {...NAV_PROGRESS_OFF}>File</a>;
  const untouched = { during: null, after: null };

  it("nothing unsaved", () => expect(press(marked, { dirty: false })).toEqual(untouched));
  it("a press some handler took", () => expect(press(marked, { taken: true })).toEqual(untouched));
  it.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }])("%j", (init) => expect(press(marked, init)).toEqual(untouched));
  it.each([
    ["no mark", <a key="l" href="/projects">Projects</a>],
    ["another value", <a key="l" href="/projects" data-nav-progress="on">Projects</a>],
    ["a marked box round the link", <div key="l" {...NAV_PROGRESS_OFF}><a href="/projects">Projects</a></div>],
    ["a download link", <a key="l" href="/api/export" download {...NAV_PROGRESS_OFF}>File</a>],
  ])("%s", (_name, link) => expect(press(link)).toEqual(untouched));
  it("a link that opens a named tab keeps it", () => {
    expect(press(<a href="/api/export" target="report" {...NAV_PROGRESS_OFF}>File</a>)).toEqual({ during: "report", after: "report" });
  });
});
