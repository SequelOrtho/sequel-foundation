// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { MouseEvent, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NavProgress } from "../ui/NavProgress";
import { getNavProgress, onRouterTransitionStart, resetNavProgress, startNavProgress } from "../ui/nav-progress";

// The bar and Next's <Link> (v0.58.2). What was wrong: the bar started from a
// click listener on the document, which runs after React's own. Next's <Link>
// has by then prevented the click's default, to navigate itself, and the
// listener took every such click for one a handler had cancelled: the bar never
// showed for a <Link>. Seen in Chromium on Next 14, 15 and 16 (CLAUDE.md,
// v0.58.2); this file holds the same order of events, with a stand-in for the
// <Link> that does what Next's does, in Next's order.

// The route as rendered: the address when the page was drawn (always "/" but in the back-and-forward cases).
vi.mock("next/navigation", () => ({ usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(window.location.search) }));

/**
 * Next's <Link> in miniature (next/dist/client/app-dir/link.js): the caller's
 * onClick first; if that prevented the default, nothing more; otherwise prevent
 * it and begin the navigation, which is when Next calls the router hook.
 * `wired` is whether the hub exports the hook from instrumentation-client.ts.
 */
function Link({ href, onClick, wired, children }: { href: string; onClick?: (e: MouseEvent) => void; wired: boolean; children: ReactNode }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // the browser opens a tab
        e.preventDefault();
        if (wired) onRouterTransitionStart(href, "push");
      }}
    >
      {children}
    </a>
  );
}

const phase = () => getNavProgress().phase;
/** What the bar's own listener saw of the last click: React's handlers have run by then. */
let seenByDocument: boolean | null = null;
const record = (e: Event) => void (seenByDocument = e.defaultPrevented);

beforeEach(() => {
  resetNavProgress();
  seenByDocument = null;
  // jsdom has no navigation: a plain link's click must not try one.
  document.addEventListener("click", record);
});
afterEach(() => {
  document.removeEventListener("click", record);
  cleanup();
  resetNavProgress();
});

function page(link: ReactNode) {
  const view = render(
    <>
      <NavProgress />
      {link}
    </>,
  );
  const anchor = view.container.querySelector("a")!;
  return { press: (init: MouseEventInit = {}) => act(() => void fireEvent.click(anchor, init)) };
}

describe("a press of Next's <Link>", () => {
  it("is already prevented when the bar's listener sees it, so the listener starts nothing: the hook does", () => {
    page(<Link href="/projects" wired>Projects</Link>).press();
    expect(seenByDocument).toBe(true);
    expect(phase()).toBe("active");
  });

  it("without the hook exported the bar never starts for a <Link>: what every hub had", () => {
    page(<Link href="/projects" wired={false}>Projects</Link>).press();
    expect(seenByDocument).toBe(true);
    expect(phase()).toBe("idle");
  });

  it("a <Link> whose own onClick cancels the press starts nothing", () => {
    page(<Link href="/projects" wired onClick={(e) => e.preventDefault()}>Projects</Link>).press();
    expect(seenByDocument).toBe(true);
    expect(phase()).toBe("idle");
  });

  it.each([
    [false, "idle"],
    [true, "active"],
  ] as const)("a guard that asks before leaving, answered %s: %s", (leave, expected) => {
    const ask = vi.fn(() => leave);
    page(<Link href="/projects" wired onClick={(e) => void (ask() || e.preventDefault())}>Projects</Link>).press();
    expect(ask).toHaveBeenCalledOnce();
    expect(phase()).toBe(expected);
  });

  it("a press with a modifier key opens a tab and starts nothing", () => {
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }]) {
      const { press } = page(<Link href="/projects" wired>Projects</Link>);
      // Not prevented by anyone: the browser's own new-tab gesture.
      press(init);
      expect(seenByDocument).toBe(false);
      expect(phase()).toBe("idle");
      cleanup();
    }
  });

  it("a hash-only <Link>, and one to the page already shown, call the hook and start nothing", () => {
    page(<Link href="#notes" wired>Notes</Link>).press();
    expect(phase()).toBe("idle");
    cleanup();
    page(<Link href={window.location.pathname + window.location.search} wired>Here</Link>).press();
    expect(phase()).toBe("idle");
  });
});

describe("what the bar's own listener still does", () => {
  it("a plain <a> nobody prevented starts the bar, and one a handler cancelled does not", () => {
    // Stopped at the window, after the bar's listener: jsdom must not try to navigate.
    const stop = (e: Event) => e.preventDefault();
    window.addEventListener("click", stop);
    page(<a href="/projects">Projects</a>).press();
    expect(seenByDocument).toBe(false);
    expect(phase()).toBe("active");
    cleanup();
    resetNavProgress();
    page(<a href="/projects" onClick={(e) => e.preventDefault()}>Projects</a>).press();
    expect(phase()).toBe("idle");
    window.removeEventListener("click", stop);
  });
});

describe("onRouterTransitionStart", () => {
  it("router.push to another page starts the bar; a bar already crawling is left to crawl", () => {
    onRouterTransitionStart("/projects/12", "push");
    expect(phase()).toBe("active");
    const { generation } = getNavProgress();
    // A fetch-then-push flow started the bar beside its fetch: the push does not restart it.
    onRouterTransitionStart("/projects/13", "push");
    expect(getNavProgress().generation).toBe(generation);
    resetNavProgress();
    startNavProgress();
    const started = getNavProgress().generation;
    onRouterTransitionStart("/projects/12", "replace");
    expect(getNavProgress()).toEqual({ phase: "active", generation: started });
  });

  it("back and forward, a hash and another site start nothing here", () => {
    for (const [url, type] of [["/projects", "traverse"], ["#notes", "push"], ["https://elsewhere.example/x", "push"]]) {
      onRouterTransitionStart(url, type);
      expect(phase()).toBe("idle");
    }
  });
});

// A pending navigation replaced by one that leaves nowhere: a slow tab and then
// the tab already shown; a filter ticked and unticked; a hash link while a page
// is loading. Next drops the pending navigation, the route never changes, and
// without this the bar crawled until the fail-safe, fifteen seconds on.
describe("a transition that leaves nowhere, while the bar crawls", () => {
  const here = () => window.location.pathname + window.location.search;

  it.each([
    ["the page already shown, pushed", () => [here(), "push"]],
    ["the page already shown, replaced (a filter put back)", () => [here(), "replace"]],
    ["a hash on the page shown", () => ["#notes", "push"]],
    ["the page already shown with its slash", () => [`${window.location.pathname.replace(/\/$/, "")}/${window.location.search}`, "replace"]],
  ] as const)("ends a bar the router's hook started: %s", (_what, transition) => {
    vi.useFakeTimers();
    onRouterTransitionStart("/projects/12", "push");
    expect(phase()).toBe("active");
    vi.advanceTimersByTime(500);
    const [url, type] = transition();
    onRouterTransitionStart(url, type);
    expect(phase()).toBe("done"); // it had shown, so it finishes; it does not vanish
    vi.advanceTimersByTime(400);
    expect(phase()).toBe("idle");
    vi.useRealTimers();
  });

  it("ended before it ever showed, it leaves no flash", () => {
    onRouterTransitionStart("/projects/12", "push");
    onRouterTransitionStart(here(), "replace");
    expect(phase()).toBe("idle");
  });

  // The hub's own bar waits on the hub's own fetch. A filter put back on the page
  // meanwhile says nothing about that fetch, so it must not end the bar.
  it("does not end a bar the hub started itself beside a fetch", () => {
    startNavProgress();
    const { generation } = getNavProgress();
    for (const [url, type] of [[here(), "replace"], ["#notes", "push"], [here(), "push"]]) onRouterTransitionStart(url, type);
    expect(getNavProgress()).toEqual({ phase: "active", generation });
  });

  it("a hub's start after the router's makes the bar the hub's: it is not ended either", () => {
    onRouterTransitionStart("/projects/12", "push");
    startNavProgress();
    onRouterTransitionStart(here(), "replace");
    expect(phase()).toBe("active");
  });

  it("back and forward, and a transition to another page, leave a crawling bar as it is", () => {
    onRouterTransitionStart("/projects/12", "push");
    const { generation } = getNavProgress();
    onRouterTransitionStart(here(), "traverse");
    onRouterTransitionStart("/projects/13", "replace");
    expect(getNavProgress()).toEqual({ phase: "active", generation });
  });

  // The hub's fetch has ended and its push is under way: the bar is that
  // navigation's now. Without this it crawled to the fail-safe when the person
  // then pressed the tab they were already on.
  it("ends a bar the hub started once a push to another page has followed it", () => {
    vi.useFakeTimers();
    startNavProgress();
    const { generation } = getNavProgress();
    onRouterTransitionStart("/projects/12", "push");
    expect(getNavProgress()).toEqual({ phase: "active", generation }); // marked, not restarted
    vi.advanceTimersByTime(500);
    onRouterTransitionStart(here(), "push");
    expect(phase()).toBe("done");
    vi.useRealTimers();
  });

  it("keeps a bar the hub started while its fetch still runs, whatever leaves nowhere meanwhile", () => {
    startNavProgress();
    onRouterTransitionStart(here(), "replace");
    onRouterTransitionStart("#notes", "push");
    expect(phase()).toBe("active");
    // …and a hub's start after its own push takes the bar back.
    onRouterTransitionStart("/projects/12", "push");
    startNavProgress();
    onRouterTransitionStart(here(), "replace");
    expect(phase()).toBe("active");
  });

  it("with no bar crawling, a transition that leaves nowhere does nothing at all", () => {
    onRouterTransitionStart(here(), "replace");
    onRouterTransitionStart("#notes", "push");
    expect(getNavProgress()).toEqual({ phase: "idle", generation: 0 });
  });
});

// Back and forward (the popstate listener). The address has already moved when
// it fires; the bar starts only when it differs from the page drawn, told the
// way the router tells pages apart.
describe("back and forward", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("starts the bar when the address is another page than the one drawn", () => {
    render(<NavProgress />);
    window.history.pushState(null, "", "/projects/12");
    // Read before React draws again: the stand-in route follows the address, which would end the bar.
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(phase()).toBe("active");
    act(() => {});
  });

  // A slow <Link> press, then Back to the page still drawn (after a hash link):
  // Next drops the pending page, so nothing else would end the bar (v0.58.3).
  it("landing on the page still drawn ends a bar the navigation owns, and leaves a hub's own", () => {
    vi.useFakeTimers();
    render(<NavProgress />);
    onRouterTransitionStart("/projects/12", "push");
    vi.advanceTimersByTime(500);
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    expect(phase()).toBe("done");
    vi.advanceTimersByTime(400);
    expect(phase()).toBe("idle");

    startNavProgress();
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    expect(phase()).toBe("active");
    vi.useRealTimers();
  });

  it.each(["/list?q=a%20b", "/list?q=a+b", "/list/?q=a%20b", "/list?q=a%20b#notes"])(
    "starts nothing coming back to the page drawn, however the address spells it: %s",
    (address) => {
      window.history.replaceState(null, "", "/list?q=a%20b");
      render(<NavProgress />);
      window.history.replaceState(null, "", address);
      act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
      expect(phase()).toBe("idle");
    },
  );
});
