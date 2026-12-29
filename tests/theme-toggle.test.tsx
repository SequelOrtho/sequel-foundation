// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { StrictMode, useLayoutEffect } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeToggle, themeToggleWidthClass } from "../theme/ThemeToggle";
import { THEME_STAMP_HOLD_ATTRIBUTE } from "../theme/theme";

/** The browser's appearance, which a test can change: the listeners ThemeToggle added are called. */
let system = { dark: false, listeners: new Set<() => void>() };
function mockSystemDark(dark: boolean) {
  system = { dark, listeners: new Set() };
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation((query: string) => ({
      get matches() {
        return system.dark && query.includes("dark");
      },
      media: query,
      addEventListener: vi.fn((_type: string, listener: () => void) => system.listeners.add(listener)),
      removeEventListener: vi.fn((_type: string, listener: () => void) => system.listeners.delete(listener)),
    })),
  );
}
function systemTurns(dark: boolean) {
  system.dark = dark;
  for (const listener of [...system.listeners]) listener();
}

/** Animation frames, one at a time: `frame()` runs the callbacks asked for so far. */
let frames: (() => void)[] = [];
const frame = () => {
  const due = frames;
  frames = [];
  for (const cb of due) cb();
};
const html = document.documentElement;
const held = () => html.hasAttribute(THEME_STAMP_HOLD_ATTRIBUTE);

beforeEach(() => {
  delete document.documentElement.dataset.theme;
  html.removeAttribute(THEME_STAMP_HOLD_ATTRIBUTE);
  window.localStorage.clear();
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => frames.push(cb));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ThemeToggle", () => {
  it("stamps the stored theme on mount when the pre-hydration script never ran (client-rendered 403/404)", () => {
    mockSystemDark(false);
    window.localStorage.setItem("hub.theme", "dark");
    render(<ThemeToggle storageKey="hub.theme" />);
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("resolves the Browser mode from the system appearance on mount", () => {
    mockSystemDark(true);
    render(<ThemeToggle storageKey="hub.theme" />);
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("leaves light alone when that is the stored mode", () => {
    mockSystemDark(true);
    window.localStorage.setItem("hub.theme", "light");
    render(<ThemeToggle storageKey="hub.theme" />);
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  // Owner report 2026-11-19: on Browser the button grew with its word and a
  // wrapping header re-flowed. The box may not depend on the mode.
  describe("one width in every mode", () => {
    it("is a fixed width wherever the word shows, and the icon box where it does not", () => {
      expect(themeToggleWidthClass("phone")).toBe("sm:w-24");
      expect(themeToggleWidthClass(false)).toBe("w-24");
      expect(themeToggleWidthClass(true)).toBe("");
    });

    it.each([["phone", "sm:w-24"], [false, "w-24"]] as const)(
      "keeps the same classes through the whole cycle (compact=%s)",
      (compact, width) => {
        mockSystemDark(false);
        const { getByRole } = render(<ThemeToggle storageKey="hub.theme" compact={compact} />);
        const button = getByRole("button");
        const seen = new Map<string, string>();
        for (let i = 0; i < 3; i++) {
          fireEvent.click(button);
          seen.set(button.getAttribute("aria-label") ?? "", button.className);
        }
        // Three clicks visit Light, Dark and Browser, each with its own name…
        expect([...seen.keys()].map((n) => n.split(".")[0]).sort()).toEqual([
          "Theme: Browser",
          "Theme: Dark",
          "Theme: Light",
        ]);
        // …and one class string, carrying the fixed width and no wrapping.
        expect(new Set(seen.values()).size).toBe(1);
        const classes = button.className.split(" ");
        expect(classes).toContain(width);
        expect(classes).toContain("whitespace-nowrap");
        expect(classes).toContain("justify-center");
      },
    );

    it("keeps the label, the phone-only hiding and the accessible name as they were", () => {
      mockSystemDark(false);
      window.localStorage.setItem("hub.theme", "system");
      const { getByRole } = render(<ThemeToggle storageKey="hub.theme" />);
      const button = getByRole("button");
      expect(button.getAttribute("aria-label")).toMatch(/^Theme: Browser\. .+\. Activate to switch\.$/);
      const word = button.querySelectorAll("span")[1];
      expect(word.textContent).toBe("Browser");
      expect(word.className).toBe("sr-only sm:not-sr-only");
    });
  });

  // v0.61.0. On a page Next draws in the browser the inline script does not
  // run. Stamped in a passive effect, the theme could land after the page was
  // painted, and in dark mode its buttons were drawn light and faded to dark.
  describe("the first stamp on a page the inline script did not stamp", () => {
    /** What <html> carried when a later sibling's layout effect ran: before the browser can paint. */
    function Probe({ seen }: { seen: (string | undefined)[] }) {
      useLayoutEffect(() => {
        seen.push(html.dataset.theme);
      }, [seen]);
      return null;
    }

    it("is made before the browser paints: a layout effect that runs after the toggle's already reads it", () => {
      mockSystemDark(false);
      window.localStorage.setItem("hub.theme", "dark");
      const seen: (string | undefined)[] = [];
      render(
        <>
          <ThemeToggle storageKey="hub.theme" />
          <Probe seen={seen} />
        </>,
      );
      expect(seen).toEqual(["dark"]);
    });

    it("holds transitions off for that stamp, through the first frame, and lets go at the second", () => {
      mockSystemDark(false);
      window.localStorage.setItem("hub.theme", "dark");
      render(<ThemeToggle storageKey="hub.theme" />);
      expect([html.dataset.theme, held()]).toEqual(["dark", true]);
      frame();
      expect(held()).toBe(true);
      frame();
      expect([html.dataset.theme, held()]).toEqual(["dark", false]);
      expect(frames).toEqual([]);
    });

    it("holds for the Browser mode in a dark browser, and for a wrong theme left on <html>", () => {
      mockSystemDark(true);
      render(<ThemeToggle storageKey="hub.theme" />);
      expect([html.dataset.theme, held()]).toEqual(["dark", true]);
      frame();
      frame();
      cleanup();

      html.dataset.theme = "dark";
      window.localStorage.setItem("hub.theme", "light");
      render(<ThemeToggle storageKey="hub.theme" />);
      expect([html.dataset.theme, held()]).toEqual(["light", true]);
      frame();
      frame();
      expect(held()).toBe(false);
    });

    it("holds nothing when the inline script already stamped the theme: no attribute, no frame asked for", () => {
      mockSystemDark(false);
      for (const theme of ["dark", "light"] as const) {
        window.localStorage.setItem("hub.theme", theme);
        html.dataset.theme = theme;
        const changes: string[] = [];
        const setAttribute = vi.spyOn(html, "setAttribute").mockImplementation((name) => void changes.push(name));
        render(<ThemeToggle storageKey="hub.theme" />);
        setAttribute.mockRestore();
        expect([theme, html.dataset.theme, held(), frames.length, changes]).toEqual([theme, theme, false, 0, []]);
        cleanup();
      }
    });

    it("holds nothing for light on a page with no theme: no dark style changes", () => {
      mockSystemDark(false);
      render(<ThemeToggle storageKey="hub.theme" />);
      expect([html.dataset.theme, held(), frames.length]).toEqual(["light", false, 0]);
    });

    it("a click on the toggle never holds: the person's switch keeps its fade", () => {
      mockSystemDark(false);
      window.localStorage.setItem("hub.theme", "dark");
      const { getByRole } = render(<ThemeToggle storageKey="hub.theme" />);
      frame();
      frame();
      const button = getByRole("button");
      // Dark to Browser (light here), to Light, to Dark.
      for (const theme of ["light", "light", "dark"]) {
        fireEvent.click(button);
        expect([html.dataset.theme, held(), frames.length]).toEqual([theme, false, 0]);
      }
    });

    it("the browser's appearance changing in Browser mode never holds", () => {
      mockSystemDark(false);
      render(<ThemeToggle storageKey="hub.theme" />);
      expect(html.dataset.theme).toBe("light");
      systemTurns(true);
      expect([html.dataset.theme, held(), frames.length]).toEqual(["dark", false, 0]);
      systemTurns(false);
      expect([html.dataset.theme, held(), frames.length]).toEqual(["light", false, 0]);
    });

    it("leaves nothing behind when the toggle unmounts inside the hold", () => {
      mockSystemDark(false);
      window.localStorage.setItem("hub.theme", "dark");
      const { unmount } = render(<ThemeToggle storageKey="hub.theme" />);
      expect(held()).toBe(true);
      unmount();
      frame();
      frame();
      expect([html.dataset.theme, held(), frames.length]).toEqual(["dark", false, 0]);
    });

    it("under React strict mode's second run of the effect: held once, through the first frame, then gone", () => {
      mockSystemDark(false);
      window.localStorage.setItem("hub.theme", "dark");
      render(
        <StrictMode>
          <ThemeToggle storageKey="hub.theme" />
        </StrictMode>,
      );
      expect([html.dataset.theme, held(), frames.length]).toEqual(["dark", true, 1]);
      frame();
      expect(held()).toBe(true);
      frame();
      expect([held(), frames.length]).toEqual([false, 0]);
    });

    it("when two holds overlap, the later one's release takes the attribute off", () => {
      mockSystemDark(false);
      window.localStorage.setItem("hub.theme", "dark");
      render(<ThemeToggle storageKey="hub.theme" />);
      frame();
      // A second toggle mounts on a page whose theme was put back to light meanwhile.
      html.dataset.theme = "light";
      render(<ThemeToggle storageKey="hub.theme" />);
      frame(); // the first hold's second frame, the second hold's first
      expect(held()).toBe(true);
      frame();
      expect(held()).toBe(false);
    });

    it("does nothing on the server: rendering to a string touches no document", () => {
      mockSystemDark(true);
      const markup = renderToString(<ThemeToggle storageKey="hub.theme" />);
      expect(markup).toContain("Theme: Browser");
      expect([html.dataset.theme, held(), frames.length]).toEqual([undefined, false, 0]);
    });
  });
});
