// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportBar, NAV_PROGRESS_OFF, NavProgress } from "../ui";
import { getNavProgress, resetNavProgress } from "../ui/nav-progress";

// The mark for a link that answers with a file (v0.60.2). What was wrong: no
// page change follows a download, so the bar ran to its 15-second fail-safe.
// Every case here is a real click on a real anchor, heard by the mounted bar's
// own listener on the document.

vi.mock("next/navigation", () => ({ usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(window.location.search) }));

/** Whether anyone had prevented the click when it reached the window, after the bar's listener. */
let prevented: boolean | null = null;
// jsdom has no navigation: the click is stopped at the window, after the bar's listener.
const stop = (e: Event) => {
  prevented = e.defaultPrevented;
  e.preventDefault();
};

beforeEach(() => {
  resetNavProgress();
  prevented = null;
  window.addEventListener("click", stop);
});
afterEach(() => {
  window.removeEventListener("click", stop);
  cleanup();
  resetNavProgress();
});

/** Draws the bar beside `link`, clicks what `selector` finds, and says what the bar did. */
function click(link: ReactNode, { selector = "a", ...init }: MouseEventInit & { selector?: string } = {}) {
  const { container } = render(
    <>
      <NavProgress />
      {link}
    </>,
  );
  const target = container.querySelector(selector)!;
  act(() => void target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })));
  // The click got past the bar's listener with nobody having cancelled it, so "idle" is the bar's own answer.
  expect(prevented).toBe(false);
  return getNavProgress().phase;
}

describe("a link marked as answering with a file", () => {
  it("the same link starts the bar without the mark and starts nothing with it", () => {
    expect(click(<a href="/api/export/list">Download Excel</a>)).toBe("active");
    cleanup();
    resetNavProgress();
    expect(click(<a href="/api/export/list" {...NAV_PROGRESS_OFF}>Download Excel</a>)).toBe("idle");
  });

  it("the attribute written by hand is the same mark", () => {
    expect(click(<a href="/api/export/list" data-nav-progress="off">Download Excel</a>)).toBe("idle");
  });

  it("a click on something inside the marked link starts nothing", () => {
    const inside = (mark: object) => (
      <a href="/api/export/list" {...mark}>
        <span>
          <b>Download</b> Excel
        </span>
      </a>
    );
    expect(click(inside({}), { selector: "b" })).toBe("active");
    cleanup();
    resetNavProgress();
    expect(click(inside(NAV_PROGRESS_OFF), { selector: "b" })).toBe("idle");
  });

  it.each(["on", "", "OFF", "off ", "true"])("another value (%j) is not the mark: the bar starts", (value) => {
    expect(click(<a href="/api/export/list" data-nav-progress={value}>Download Excel</a>)).toBe("active");
  });

  it("the mark is read on the link itself, not on a box around it", () => {
    expect(click(<div {...NAV_PROGRESS_OFF}><a href="/projects">Projects</a></div>)).toBe("active");
  });
});

describe("a link without the mark is as it was", () => {
  it.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }])("%j opens elsewhere and starts nothing", (init) => {
    expect(click(<a href="/projects">Projects</a>, init)).toBe("idle");
  });

  it("target=_blank and download start nothing; target=_self starts the bar", () => {
    for (const [attrs, expected] of [[{ target: "_blank" }, "idle"], [{ download: true }, "idle"], [{ target: "_self" }, "active"]] as const) {
      expect(click(<a href="/projects" {...attrs}>Projects</a>), JSON.stringify(attrs)).toBe(expected);
      cleanup();
      resetNavProgress();
    }
  });
});

describe("where the mark is", () => {
  it("ExportBar's Excel link carries it, and no download attribute", () => {
    const { container } = render(<ExportBar xlsxHref="/api/export/list" />);
    const link = container.querySelector("a")!;
    expect(link.getAttribute("data-nav-progress")).toBe("off");
    // Changed on purpose in v0.60.3 (v0.60.2 kept it): with it, a refused export saved the sign-in page as the file.
    expect(link.hasAttribute("download")).toBe(false);
    // The rest of the link is as it was.
    expect(link.getAttribute("href")).toBe("/api/export/list");
    expect(link.textContent).toBe("⬇ Download .xlsx");
  });

  it("the constant's file is not a client module, so a server component can spread it", () => {
    expect(readFileSync("ui/nav-progress-off.ts", "utf8")).not.toMatch(/^\s*["']use client["']/m);
  });
});
