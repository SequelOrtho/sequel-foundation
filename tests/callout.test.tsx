// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Callout, type CalloutTone } from "../ui/Callout";
import { CALLOUT_ANNOUNCE_DELAY_MS } from "../ui/CalloutAnnounce";

// `<Callout announce>` (v0.58.7; an engineering choice, not an owner ruling).
// Two things are held: without the prop the markup is exactly what it was
// before the prop existed, and with it the words of a Callout that appears on
// a running page are put in as new nodes a moment after the region. No test
// can show a screen reader speaking; none was used.

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

// The markup of v0.58.6, written out. Not built from the component's classes.
const BOX: Record<CalloutTone, { role: string; classes: string; icon: string }> = {
  info: { role: "status", classes: "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200", icon: "ℹ️" },
  success: { role: "status", classes: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200", icon: "✓" },
  warning: { role: "status", classes: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200", icon: "⚠️" },
  danger: { role: "alert", classes: "border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200", icon: "⚠️" },
};
const before = (tone: CalloutTone, extra: string, inner: string) =>
  `<div role="${BOX[tone].role}" class="flex items-start gap-2 rounded-lg border px-4 py-3 text-sm ${BOX[tone].classes}${extra}"><span aria-hidden="true" class="leading-5">${BOX[tone].icon}</span><div class="flex min-w-0 flex-col gap-0.5 break-words">${inner}</div></div>`;
const FULL = `<strong class="font-semibold">Saved</strong><div>Body &amp; &lt;b&gt;</div>`;
const TONES: CalloutTone[] = ["info", "success", "warning", "danger"];

describe("Callout without announce: the markup of before", () => {
  it.each(TONES)("%s, from the server", (tone) => {
    expect(renderToStaticMarkup(<Callout tone={tone} title="Saved" className="mt-2">{"Body & <b>"}</Callout>)).toBe(before(tone, " mt-2", FULL));
    expect(renderToStaticMarkup(<Callout tone={tone} announce={false} title="Saved" className="mt-2">{"Body & <b>"}</Callout>)).toBe(before(tone, " mt-2", FULL));
  });

  it.each(TONES)("%s, mounted on a running page, at once and after the delay", (tone) => {
    vi.useFakeTimers();
    const { container } = render(<Callout tone={tone} title="Saved" className="mt-2">{"Body & <b>"}</Callout>);
    expect(container.innerHTML).toBe(before(tone, " mt-2", FULL));
    const words = container.querySelector("strong");
    act(() => {
      vi.advanceTimersByTime(CALLOUT_ANNOUNCE_DELAY_MS * 10);
    });
    expect(container.innerHTML).toBe(before(tone, " mt-2", FULL));
    expect(container.querySelector("strong")).toBe(words); // the same nodes: nothing was put in again
  });

  it("with no tone, title or children, and with a title only", () => {
    expect(renderToStaticMarkup(<Callout />)).toBe(before("info", "", ""));
    expect(renderToStaticMarkup(<Callout title="Only" />)).toBe(before("info", "", `<strong class="font-semibold">Only</strong>`));
  });
});

describe("Callout announce", () => {
  it.each(TONES)("%s: from the server it is the same markup as without it", (tone) => {
    expect(renderToStaticMarkup(<Callout tone={tone} announce title="Saved" className="mt-2">{"Body & <b>"}</Callout>)).toBe(before(tone, " mt-2", FULL));
  });

  it.each(TONES)("%s: on a running page the region is there first, its words hidden from assistive technology, then put in as new nodes", (tone) => {
    vi.useFakeTimers();
    const { container } = render(<Callout tone={tone} announce title="Saved">Your changes were saved.</Callout>);
    const region = screen.getByRole(BOX[tone].role);
    // One region, with the role it always had and no live attribute of its own.
    expect(container.querySelectorAll('[role="status"], [role="alert"]').length).toBe(1);
    expect(region.hasAttribute("aria-live")).toBe(false);
    expect(container.querySelector("[aria-live]")).toBeNull();
    // The words are on screen at once, in a wrapper that draws no box and hides them from assistive technology.
    const held = screen.getByText("Your changes were saved.");
    const wrapper = held.closest('[aria-hidden="true"]') as HTMLElement;
    expect(wrapper).not.toBeNull();
    expect(wrapper.parentElement).toBe(region);
    expect(wrapper.className).toBe("contents");
    expect(wrapper.innerHTML).toBe(`<div class="flex min-w-0 flex-col gap-0.5 break-words"><strong class="font-semibold">Saved</strong><div>Your changes were saved.</div></div>`);

    act(() => {
      vi.advanceTimersByTime(CALLOUT_ANNOUNCE_DELAY_MS - 1);
    });
    expect(screen.getByText("Your changes were saved.")).toBe(held);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    // The same region; the words are new nodes, no longer hidden; the markup is now the plain one.
    expect(screen.getByRole(BOX[tone].role)).toBe(region);
    const spoken = screen.getByText("Your changes were saved.");
    expect(spoken).not.toBe(held);
    expect(held.isConnected).toBe(false);
    expect(spoken.closest('[aria-hidden="true"]')).toBeNull();
    expect(container.innerHTML).toBe(before(tone, "", `<strong class="font-semibold">Saved</strong><div>Your changes were saved.</div>`));

    // Once only.
    act(() => {
      vi.advanceTimersByTime(CALLOUT_ANNOUNCE_DELAY_MS * 10);
    });
    expect(screen.getByText("Your changes were saved.")).toBe(spoken);
  });

  it("a Callout that came with the page from the server is never hidden and never put in again", async () => {
    vi.useFakeTimers();
    const page: ReactElement = (
      <Callout tone="success" announce title="Saved">
        Your changes were saved.
      </Callout>
    );
    const host = document.createElement("div");
    document.body.appendChild(host);
    host.innerHTML = renderToString(page);
    const words = host.querySelector("strong")!;
    const hidden: boolean[] = [];
    const seen = new MutationObserver(() => hidden.push(host.querySelector('[aria-hidden="true"].contents') !== null));
    seen.observe(host, { subtree: true, childList: true, attributes: true });
    const errors: unknown[] = [];
    const root = await act(async () => hydrateRoot(host, page, { onRecoverableError: (e) => errors.push(e) }));
    expect(errors).toEqual([]);
    expect(host.querySelector('[aria-hidden="true"].contents')).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(CALLOUT_ANNOUNCE_DELAY_MS * 10);
    });
    expect(host.querySelector("strong")).toBe(words);
    expect(host.querySelector('[aria-hidden="true"].contents')).toBeNull();
    expect(hidden).not.toContain(true);
    seen.disconnect();
    await act(async () => root.unmount());
  });

  it("taken away before the delay ends, it leaves no timer behind", () => {
    vi.useFakeTimers();
    const { unmount } = render(<Callout announce>Saved.</Callout>);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
