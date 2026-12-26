// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionWatch, withSecondsLeft } from "../session";
import { announceSignOut, resetSigningOutForTests } from "../session/channel";
import { LAST_ACTIVE_KEY, REFUSED_CHECK_PARAM } from "../session/expiry";
import { NOT_NOW_KEY, SESSION_END_KEY, currentEnd, endStage, noteAnswer, notePageSeconds, resetSessionEndForTests, untilNextStage } from "../session/session-end";
import { registerFloatingSave, resetFloatingSaveForTests } from "../ui/floating-save";
import { DOCK_ROOM_ATTR } from "../ui/toast/dock-room";
import { ToastViewport } from "../ui/toast/ToastViewport";
import { resetUnsavedGuard, useUnsavedGuard } from "../ui/unsaved-guard";
import { contrast, tailwindHex } from "./_contrast";
import { compileClasses, compileThemeCss, flattenCss } from "./_tailwind";

// The line in the last hour before a sign-in's seven days are up (v0.57.0). The
// wrong versions: a timer that sleeps with the computer; the latest end winning
// over the newest answer; a line announced again at every reading; a check at
// the end that counts as activity, repeats for ever, or covers a page whose
// person signed in again; Sign In Again that signs out, or goes to the page this
// tab was loaded on.

const MINUTE = 60_000;
const DAY = 86_400;
const START = new Date("2026-12-25T14:42:00").getTime(); // local, as the line's clock time is
const HOUR_TEXT = "Your sign-in ends at 3:42 PM. Save your work, then sign in again to keep going.";
const LAST_TEXT = "Your sign-in ends at 3:42 PM. Anything not saved by then is lost.";
const line = () => screen.queryByRole("region", { name: "Sign-in ending" });
const spoken = () => document.querySelector("span[role=status]")!.textContent;
const over = () => screen.queryByRole("alertdialog", { name: "You’ve been signed out" }) !== null;
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const signedIn = (secondsLeft?: number) => new Response(JSON.stringify({ user: { email: "a@b" }, secondsLeft }));
let seen: DocumentVisibilityState = "visible";
const see = (state: DocumentVisibilityState) => act(async () => { seen = state; document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(0); });
/** The hub, drawn by the server with this many minutes left. */
const open = async (minutes: number, props: Partial<Parameters<typeof SessionWatch>[0]> = {}) => {
  // The page load is now: the faked performance clock runs on from the test's start.
  vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ requestStart: performance.now(), responseStart: performance.now() } as never]);
  const page = render(<><main>Page</main><SessionWatch secondsLeft={minutes * 60} {...props} /><ToastViewport /></>);
  await pass(0);
  return page;
};
/** Another tab of this hub took a reading: storage changes there and the event comes here. */
const otherTab = (arrived: number, endsAt: number) =>
  act(async () => {
    localStorage.setItem(SESSION_END_KEY, `${arrived}:${endsAt}`);
    window.dispatchEvent(new StorageEvent("storage", { key: SESSION_END_KEY }));
  });
let fetchMock: ReturnType<typeof vi.fn>;
let submitted: FormData[] = [];
const onSubmit = (e: Event) => {
  submitted.push(new FormData(e.target as HTMLFormElement));
  e.preventDefault(); // jsdom does not navigate
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  vi.setSystemTime(START);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => seen);
  seen = "visible";
  localStorage.clear();
  sessionStorage.clear();
  fetchMock = vi.fn(async () => signedIn());
  vi.stubGlobal("fetch", fetchMock);
  submitted = [];
  window.addEventListener("submit", onSubmit);
  window.history.pushState({}, "", "/");
});
afterEach(() => {
  cleanup();
  window.removeEventListener("submit", onSubmit);
  resetSessionEndForTests();
  resetSigningOutForTests();
  resetUnsavedGuard();
  resetFloatingSaveForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("when the line shows", () => {
  it("not at 61 minutes, at 59 with no reload, and nothing is sent to the server for it", async () => {
    await open(61);
    expect(line()).toBeNull();
    expect(spoken()).toBe("");
    const loaded = localStorage.getItem(LAST_ACTIVE_KEY);
    await pass(2 * MINUTE);
    expect(line()!.textContent).toContain("Your sign-in ends at 3:43 PM. Save your work");
    await pass(40 * MINUTE);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(LAST_ACTIVE_KEY)).toBe(loaded);
  });
  it("at once on a page opened during the last hour, and its words change at 10 minutes", async () => {
    await open(60);
    expect(line()!.textContent).toBe(`${HOUR_TEXT}Sign In AgainNot Now`);
    await pass(49.9 * MINUTE);
    expect(spoken()).toBe(HOUR_TEXT);
    await pass(0.1 * MINUTE);
    expect(line()!.textContent).toContain(LAST_TEXT);
    expect(spoken()).toBe(LAST_TEXT);
  });
  it("after the computer has slept, when the timers stood still: within half a minute, or at once when the tab is seen", async () => {
    await open(10 * 60);
    vi.setSystemTime(START + 9.5 * 60 * MINUTE);
    expect(line()).toBeNull();
    await pass(30_000);
    expect(line()).toBeTruthy();
    cleanup();
    resetSessionEndForTests();
    localStorage.clear();
    vi.setSystemTime(START);
    await open(10 * 60);
    await see("hidden");
    vi.setSystemTime(START + 9.5 * 60 * MINUTE);
    await see("visible");
    expect(line()).toBeTruthy();
  });
  it("never in a hub that does not pass the seconds, whatever the session says", async () => {
    fetchMock.mockImplementation(async () => signedIn(60));
    for (const secondsLeft of [undefined, null]) {
      const { container } = render(<SessionWatch secondsLeft={secondsLeft} recheckOnRefusal />);
      await see("visible");
      expect(container.innerHTML).toBe("");
      expect(line()).toBeNull();
      cleanup();
    }
    expect(localStorage.getItem(SESSION_END_KEY)).toBeNull();
  });
  it("the server draws the empty announcement area and no line", () => {
    expect(renderToString(<SessionWatch secondsLeft={60} />)).toBe('<span role="status" data-no-print="true" class="sr-only"></span>');
  });
});

describe("what is announced", () => {
  it("each sentence once: a later reading of the same sign-in changes no words, and nothing ticks", async () => {
    await open(59.99);
    const words: string[] = [];
    const area = document.querySelector("span[role=status]")!;
    const observer = new MutationObserver(() => words.push(area.textContent!));
    observer.observe(area, { childList: true, characterData: true, subtree: true });
    for (let i = 0; i < 20; i++) {
      const left = Math.ceil((START + 59.99 * MINUTE - Date.now()) / 1000);
      fetchMock.mockImplementation(async () => { vi.setSystemTime(Date.now() + 1500); return signedIn(left); }); // a slow answer
      await see("visible");
      await pass(2 * MINUTE);
    }
    expect(fetchMock.mock.calls.length).toBeGreaterThan(15);
    await pass(10 * MINUTE);
    observer.disconnect();
    expect(words).toEqual(["Your sign-in ends at 3:41 PM. Anything not saved by then is lost."]);
  });
  it("the line is a named region outside the toasts' own announcement areas, takes no focus and is not printed", async () => {
    await open(61);
    screen.getByRole("main").tabIndex = -1;
    screen.getByRole("main").focus();
    await pass(2 * MINUTE);
    expect(document.activeElement).toBe(screen.getByRole("main"));
    expect(line()!.closest("[aria-live]")).toBeNull();
    expect(line()!.hasAttribute("data-no-print")).toBe(true);
    expect(line()!.closest(".fixed")!.querySelector("[aria-live=polite]")).toBeTruthy(); // in the toast stack
  });
  it("without a ToastViewport it has the same place in the window", async () => {
    render(<SessionWatch secondsLeft={60} />);
    await pass(0);
    expect(line()!.closest(".fixed")!.className).toContain("--seq-floating-save-h");
  });
});

describe("Not Now", () => {
  it("puts the line away until 10 minutes are left, then once more", async () => {
    await open(50);
    await press("Not Now");
    expect(line()).toBeNull();
    expect(spoken()).toBe("");
    await pass(39 * MINUTE);
    expect(line()).toBeNull();
    await pass(1 * MINUTE);
    expect(line()!.textContent).toContain("Anything not saved by then is lost.");
    await press("Not Now");
    await pass(9 * MINUTE);
    expect(line()).toBeNull();
  });
  it("holds through a page load in this tab, and not in another tab", async () => {
    await open(50);
    await press("Not Now");
    const reload = async (left: number) => {
      cleanup();
      resetSessionEndForTests();
      await pass(MINUTE);
      await open(left);
    };
    await reload(49);
    expect(line()).toBeNull();
    sessionStorage.clear(); // a tab of its own
    await reload(48);
    expect(line()).toBeTruthy();
  });
  it("hands the focus back to where the person came from, or to the page's main part", async () => {
    render(<input aria-label="Notes" />);
    await open(50);
    screen.getByLabelText("Notes").focus();
    screen.getByRole("button", { name: "Not Now" }).focus();
    await press("Not Now");
    expect(document.activeElement).toBe(screen.getByLabelText("Notes"));
    (document.activeElement as HTMLElement).blur();
    await pass(40 * MINUTE);
    screen.getByRole("button", { name: "Not Now" }).focus();
    await press("Not Now");
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });
});

describe("Sign In Again", () => {
  function Editor() {
    useUnsavedGuard("editor", true);
    return null;
  }
  const leaving = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

  it("posts the page and query showing at the press to the sign-in start; no other tab is told of a sign-out", async () => {
    const told = vi.fn();
    vi.stubGlobal("BroadcastChannel", class { postMessage = told; close() {} });
    await open(50);
    window.history.pushState({}, "", "/projects/7?tab=plan&_rsc=1");
    await press("Sign In Again");
    const form = screen.getByRole("button", { name: "Sign In Again" }).closest("form")!;
    expect([form.method, form.getAttribute("action")]).toEqual(["post", "/auth/signin/start"]);
    expect(submitted.map((data) => [...data])).toEqual([[["callbackUrl", "/projects/7?tab=plan"]]]);
    expect(told).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(line()).toBeTruthy(); // refused, or given up: the old sign-in goes on, and so does the line
  });
  it("asks first when there are unsaved edits: Keep Editing sends nothing; the other goes, and the browser does not ask again", async () => {
    render(<Editor />);
    await open(50);
    await press("Sign In Again");
    expect(submitted).toHaveLength(0);
    expect(screen.getByRole("dialog", { name: "Sign in again without saving?" }).textContent).toContain(
      "Your changes on this page have not been saved. If you sign in again now they are lost.",
    );
    await press("Keep Editing");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(submitted).toHaveLength(0);
    expect(leaving()).toBe(true); // still guarded
    await press("Sign In Again");
    await press("Sign In Without Saving");
    expect(submitted).toHaveLength(1);
    expect(leaving()).toBe(false);
    await press("Sign In Again"); // while the page is still on its way out
    expect(screen.queryByRole("dialog")).toBeNull();
    await pass(11_000);
    await press("Sign In Again"); // it stayed
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("the question open when the line goes", () => {
  function Editor() {
    const [value, setValue] = useState("");
    useUnsavedGuard("editor", value !== "");
    return <input aria-label="Notes" value={value} onChange={(e) => setValue(e.target.value)} />;
  }
  it.each([["the field the person came from", true], ["the page's main part", false]])("the focus goes to %s, and typed words stay", async (_, viaField) => {
    render(<Editor />);
    await open(50);
    const notes = screen.getByLabelText<HTMLInputElement>("Notes");
    fireEvent.change(notes, { target: { value: "typed" } });
    if (viaField) notes.focus();
    screen.getByRole("button", { name: "Sign In Again" }).focus();
    await press("Sign In Again");
    screen.getByRole("button", { name: "Keep Editing" }).focus();
    // In a browser nothing behind an open modal can take the focus: the question is closed first.
    const question = screen.getByRole<HTMLDialogElement>("dialog");
    const closedOver: (Element | null)[] = [];
    question.close = () => { closedOver.push(document.activeElement); question.removeAttribute("open"); };
    await pass(MINUTE);
    await otherTab(Date.now(), Date.now() + 7 * DAY * 1000);
    expect(closedOver.map((el) => el?.textContent)).toEqual(["Keep Editing"]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(viaField ? notes : screen.getByRole("main"));
    expect(notes.value).toBe("typed");
  });
});

describe("several tabs", () => {
  it("a new sign-in in another tab takes the line away here and covers nothing", async () => {
    await open(50);
    await pass(MINUTE);
    await otherTab(Date.now(), Date.now() + 7 * DAY * 1000);
    expect(line()).toBeNull();
    await pass(55 * MINUTE);
    expect(over()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("this tab hands its reading to the others: the page's own, and each later answer", async () => {
    await open(50);
    expect(localStorage.getItem(SESSION_END_KEY)).toBe(`${START}:${START + 50 * MINUTE}`);
    await pass(MINUTE);
    fetchMock.mockImplementation(async () => signedIn(7 * DAY));
    await see("visible");
    const handed = localStorage.getItem(SESSION_END_KEY);
    expect(handed).toBe(`${START + MINUTE}:${START + MINUTE + 7 * DAY * 1000}`);
    // A second tab, still on the old sign-in's page, takes it over.
    cleanup();
    resetSessionEndForTests();
    localStorage.clear();
    await open(49);
    expect(line()).toBeTruthy();
    await otherTab(...(handed!.split(":").map(Number) as [number, number]));
    expect(line()).toBeNull();
  });
  it("with blocked storage, once the server is next asked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    await open(50);
    expect(line()).toBeTruthy();
    fetchMock.mockImplementation(async () => signedIn(7 * DAY));
    await see("visible");
    expect(line()).toBeNull();
    fetchMock.mockImplementation(async () => signedIn(40 * 60));
    await pass(2 * MINUTE);
    await see("visible");
    await press("Not Now");
    await pass(MINUTE);
    expect(line()).toBeNull(); // Not Now holds without storage too
  });
  it("the newest answer wins, not the latest end: an answer that lands after the new sign-in brings the line back", async () => {
    await open(50);
    await pass(MINUTE);
    await otherTab(Date.now(), Date.now() + 7 * DAY * 1000);
    expect(line()).toBeNull();
    await pass(2 * MINUTE);
    fetchMock.mockImplementation(async () => signedIn(47 * 60)); // the older cookie is back
    await see("visible");
    expect(line()).toBeTruthy();
  });
  it("also when it lands in another tab than the one that signed in again", async () => {
    await open(7 * 24 * 60);
    await pass(MINUTE);
    await otherTab(Date.now(), Date.now() + 47 * MINUTE);
    expect(line()).toBeTruthy();
  });
  it("and one that landed before the new page did is out of date, though it is read later", async () => {
    await pass(10_000);
    const now = Date.now();
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ requestStart: performance.now() - 2000, responseStart: performance.now() - 1000 } as never]);
    localStorage.setItem(SESSION_END_KEY, `${now - 1500}:${now + 47 * MINUTE}`);
    notePageSeconds(7 * DAY);
    expect(currentEnd(now)).toBe(now - 2000 + 7 * DAY * 1000);
    // The other way round: the older answer landed after this page's did.
    resetSessionEndForTests();
    localStorage.setItem(SESSION_END_KEY, `${now - 500}:${now + 47 * MINUTE}`);
    notePageSeconds(7 * DAY);
    expect(currentEnd(now)).toBe(now + 47 * MINUTE);
  });
  it("a number the page was drawn with before is old when it is drawn again", async () => {
    await open(50);
    await pass(20 * MINUTE);
    cleanup();
    await open(50);
    expect(currentEnd(Date.now())).toBe(START + 50 * MINUTE);
    cleanup();
    await open(5); // a fresh one is not
    expect(currentEnd(Date.now())).toBe(START + 25 * MINUTE);
  });
  it("a layout drawn again with a new number is dated when it is drawn, not at the page load", async () => {
    const page = await open(50);
    await pass(20 * MINUTE);
    page.rerender(<><main>Page</main><SessionWatch secondsLeft={300} /><ToastViewport /></>);
    await pass(0);
    expect(currentEnd(Date.now())).toBe(START + 25 * MINUTE);
  });
  it("a reading that can't be used is passed over: nonsense, or dated ahead of this computer's clock", async () => {
    for (const bad of ["", "x:y", "5", `${START + 1}:${START + MINUTE}`, "0:9"]) {
      localStorage.setItem(SESSION_END_KEY, bad);
      expect(currentEnd(START), bad).toBeNull();
    }
    for (const body of ["null", "<p>", '{"user":{},"secondsLeft":"60"}', '{"secondsLeft":-1}', '{"user":{}}']) await noteAnswer(new Response(body), START);
    await noteAnswer(new Response('{"secondsLeft":60}', { status: 503 }), START);
    expect(currentEnd(START)).toBeNull();
  });
});

describe("when the time is up", () => {
  const marked = `/api/auth/session?${REFUSED_CHECK_PARAM}=1`;
  const asked = () => fetchMock.mock.calls.map(([url]) => url);

  it("the tab asks once, marked as no activity, and the signed-out screen covers the page when the session is over", async () => {
    fetchMock.mockImplementation(async () => new Response("null"));
    await open(9);
    await pass(9 * MINUTE);
    expect(asked()).toEqual([marked]);
    expect(over()).toBe(true);
    expect(line()).toBeNull();
    expect(spoken()).toBe("");
  });
  it("someone who signed in again elsewhere is not covered", async () => {
    fetchMock.mockImplementation(async () => signedIn(7 * DAY - 60));
    await open(9);
    await pass(20 * MINUTE);
    expect(asked()).toEqual([marked]);
    expect(over()).toBe(false);
    expect(line()).toBeNull();
  });
  it("no answer, a server error, or a server that ends nothing: asked once, and nothing happens", async () => {
    for (const answer of [() => Promise.reject(new Error("offline")), async () => new Response("", { status: 503 }), async () => signedIn(0), async () => signedIn()]) {
      fetchMock.mockReset().mockImplementation(answer);
      await open(9);
      await pass(30 * MINUTE);
      expect(asked()).toEqual([marked]);
      expect(over()).toBe(false);
      expect(line()).toBeNull();
      cleanup();
      resetSessionEndForTests();
      localStorage.clear();
    }
  });
  it("asked a moment early, it asks again when the seconds left have passed, also when the answer took longer than they last", async () => {
    let calls = 0;
    fetchMock.mockImplementation(async () => {
      if (calls++) return new Response("null");
      vi.setSystemTime(Date.now() + 4000);
      return signedIn(2);
    });
    await open(9);
    await pass(9 * MINUTE + 5000);
    expect(calls).toBe(2);
    expect(over()).toBe(true);
  });
  it("a hidden tab asks when it is seen, once, though the end came minutes after its last check", async () => {
    fetchMock.mockImplementation(async () => signedIn(30));
    await open(9);
    await pass(8.5 * MINUTE);
    await see("visible");
    await see("hidden");
    fetchMock.mockReset().mockImplementation(async () => new Response("null"));
    await pass(35_000);
    expect(fetchMock).not.toHaveBeenCalled();
    await see("visible");
    expect(asked()).toEqual([marked]);
    expect(over()).toBe(true);
  });
  it("the line is gone when the signed-out screen shows for another reason, and nothing more is asked", async () => {
    let tell = (_: unknown) => {};
    vi.stubGlobal("BroadcastChannel", class {
      set onmessage(f: (e: unknown) => void) { tell = f; }
      postMessage() {}
      close() {}
    });
    await open(9);
    await act(async () => tell({ data: { type: "signed-out" } }));
    expect(over()).toBe(true);
    expect(line()).toBeNull();
    await pass(20 * MINUTE);
    expect(fetchMock).not.toHaveBeenCalled();
    announceSignOut();
  });
});

describe("with the idle warning", () => {
  it("the box opens over the line, and Stay Signed In does not move the seven-day end", async () => {
    await open(50, { idleTimeoutSeconds: 600 });
    const before = line();
    await pass(8 * MINUTE);
    expect(screen.getByRole("alertdialog", { name: "Your session is about to end" })).toBeTruthy();
    expect(document.querySelector('[aria-label="Sign-in ending"]')).toBe(before);
    fetchMock.mockImplementation(async () => signedIn(42 * 60));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stay Signed In", hidden: true })); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(line()!.textContent).toContain("3:32 PM");
    expect(currentEnd(Date.now())).toBe(START + 50 * MINUTE);
  });
  it("the answer to Stay Signed In is a reading like any other", async () => {
    await open(50, { idleTimeoutSeconds: 600 });
    await pass(8 * MINUTE);
    fetchMock.mockImplementation(async () => signedIn(30 * 60)); // an older sign-in's cookie came back
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stay Signed In", hidden: true })); await vi.advanceTimersByTimeAsync(0); });
    expect(currentEnd(Date.now())).toBe(START + 38 * MINUTE);
  });
});

describe("the page's end while the line shows", () => {
  const block = () => document.querySelector<HTMLElement>(`[${DOCK_ROOM_ATTR}]`);
  const padding = () => document.documentElement.style.getPropertyValue("scroll-padding-bottom");
  const TALL = 5000; // the page, without the room
  let stack = 100; // the line, at the foot of the stack
  let toastTall = 0; // a toast over it
  let watched = new Map<Element, () => void>();
  const moves = vi.fn();
  /** What the browser would say of the stack's size: only to an observer, and only of what it was given. */
  const stackChanged = () => act(async () => void watched.get(document.querySelector(".fixed")!)?.());
  const roomNow = () => parseFloat(block()?.style.height || "0");
  const scrollTo = (top: number) => vi.stubGlobal("scrollY", Math.max(0, Math.min(top, TALL + roomNow() - innerHeight)));

  beforeEach(() => {
    [stack, toastTall, watched] = [100, 0, new Map()];
    moves.mockReset();
    vi.stubGlobal("innerHeight", 800);
    vi.stubGlobal("innerWidth", 1280);
    scrollTo(0);
    vi.stubGlobal("scrollBy", (to: { top: number; behavior: string }) => (moves(to.top, to.behavior), scrollTo(window.scrollY + to.top)));
    vi.stubGlobal("scrollTo", (to: { top: number }) => scrollTo(to.top));
    vi.stubGlobal("ResizeObserver", class {
      cb: () => void;
      constructor(cb: () => void) { this.cb = cb; }
      observe(el: Element) { watched.set(el, this.cb); }
      disconnect() { for (const [el, cb] of watched) if (cb === this.cb) watched.delete(el); }
    });
    // A page laid out by `data-y` (from its top) and `data-x`. A Save row that
    // floats is held at the window's foot until the page comes down to its place.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const told = parseFloat(document.documentElement.style.getPropertyValue("--seq-floating-save-h")) || 0;
      const foot = innerHeight - 16 - told;
      if (this.className.includes?.("fixed")) return new DOMRect(816, foot - stack - toastTall, 448, stack + toastTall);
      if (this.matches(".fixed > :last-child")) return new DOMRect(816, foot - stack, 448, stack);
      if (this.matches(".pointer-events-auto")) return new DOMRect(1100, foot - stack - toastTall, 164, toastTall);
      const place = this.closest<HTMLElement>("[data-y]");
      if (!place) return new DOMRect();
      const top = Number(place.dataset.y) - window.scrollY;
      return new DOMRect(Number(place.dataset.x ?? 900), place.style.position === "sticky" ? Math.min(top, innerHeight - 40) : top, 100, 40);
    });
  });
  const hiddenSave = (el: Element = screen.getByRole("button", { name: "Save" })) => {
    const r = el.getBoundingClientRect();
    return r.bottom > innerHeight || (r.right > 816 && r.bottom > innerHeight - 16 - stack - (r.right > 1100 ? toastTall : 0) && r.top < innerHeight - 16);
  };

  it("room is kept for the whole stack, at the end of <body> and in the scroll-padding, and goes with the line", async () => {
    await open(50);
    expect(document.body.lastElementChild).toBe(block());
    expect([block()!.style.height, block()!.style.flexShrink, padding()]).toEqual(["124px", "0", "124px"]);
    expect([block()!.getAttribute("aria-hidden"), block()!.hasAttribute("data-no-print")]).toEqual(["true", true]);
    toastTall = 50;
    await stackChanged();
    expect([block()!.style.height, padding()]).toEqual(["174px", "174px"]);
    toastTall = 0; // it went: the page does not sink back
    await stackChanged();
    expect(block()!.style.height).toBe("174px");
    expect(moves).not.toHaveBeenCalled();
    await press("Not Now");
    expect(block()).toBeNull();
    expect(watched.size).toBe(0);
    expect(document.documentElement.getAttribute("style") ?? "").toBe("");
  });
  it("on a page with no ToastViewport as well", async () => {
    render(<SessionWatch secondsLeft={3000} />);
    await pass(0);
    expect(block()!.style.height).toBe("124px");
    expect(watched.has(line()!.parentElement!)).toBe(true);
  });
  it("nothing is kept in a hub that does not pass the seconds, nor before the last hour", async () => {
    render(<><SessionWatch /><ToastViewport /></>);
    await pass(0);
    expect([block(), padding()]).toEqual([null, ""]);
    cleanup();
    await open(61);
    expect([block(), padding()]).toEqual([null, ""]);
  });
  it("on a window too short for it the scroll-padding is left alone, also when the window becomes so and grows again", async () => {
    await open(50);
    const resize = (height: number) => {
      vi.stubGlobal("innerHeight", height);
      window.dispatchEvent(new Event("resize"));
      return padding();
    };
    expect([resize(150), resize(248), resize(247), resize(800)]).toEqual(["", "124px", "", "124px"]);
    expect(block()!.style.height).toBe("124px");
    await press("Not Now");
    expect(resize(700)).toBe("");
  });

  // Every distance from the page's end, in steps of 20px.
  const DISTANCES = Array.from({ length: 16 }, (_, i) => i * 20);
  const SAVES = {
    "a settled Save row": <div data-save-row="" data-y={TALL - 60}><button type="button">Save</button></div>,
    "a floating Save row": <div data-save-row="" data-y={TALL - 60} style={{ position: "sticky" }}><button type="button">Save</button></div>,
    "a form's own submit button": <form data-y={TALL - 60}><button>Save</button></form>,
    "a button that says Save": <div data-y={TALL - 60}><button type="button">Save</button></div>,
  };
  for (const [name, save] of Object.entries(SAVES)) {
    it(`${name} that was in view is never hidden by the line, nor by a toast over it, at any distance from the page's end`, async () => {
      for (const typing of [false, true]) {
        for (const distance of DISTANCES) {
          localStorage.clear();
          sessionStorage.clear();
          resetSessionEndForTests();
          [toastTall] = [0];
          render(<>{typing && <input aria-label="Notes" data-y={TALL - 110} />}{save}</>);
          if (typing) screen.getByLabelText("Notes").focus();
          vi.stubGlobal("scrollY", TALL - innerHeight - distance);
          const at = `${distance}px, ${typing ? "typing" : "not typing"}`;
          const inView = screen.getByRole("button", { name: "Save" }).getBoundingClientRect().bottom <= innerHeight;
          // A bar that floats has already told the stack how high it is.
          const floats = name.includes("floating") && TALL - 60 - window.scrollY >= innerHeight - 40;
          if (floats) document.documentElement.style.setProperty("--seq-floating-save-h", "40px");
          await open(50);
          document.documentElement.style.removeProperty("--seq-floating-save-h");
          const stillFloats = name.includes("floating") && TALL - 60 - window.scrollY >= innerHeight - 40;
          if (inView && !stillFloats) expect(hiddenSave(), at).toBe(false);
          // The field as well: bringing it out sets a floating row down under the line, so that takes a second move.
          if (typing && distance <= 20) expect(hiddenSave(screen.getByLabelText("Notes")), at).toBe(false);
          if (floats && !typing) expect(window.scrollY, at).toBe(TALL - innerHeight - distance); // the line stands on it: nothing to move for
          toastTall = 50;
          if (stillFloats) document.documentElement.style.setProperty("--seq-floating-save-h", "40px");
          await stackChanged();
          document.documentElement.style.removeProperty("--seq-floating-save-h");
          if (inView && TALL - 60 - window.scrollY < innerHeight - 40) expect(hiddenSave(), `${at}, with a toast`).toBe(false);
          cleanup();
          document.documentElement.removeAttribute("style");
        }
      }
    });
  }
  it("the page does not move when nothing it would hide is in view: at its end, beside the line, or for a header's button", async () => {
    vi.stubGlobal("scrollY", TALL - innerHeight);
    render(
      <>
        <header><form data-y={TALL - 60}><button>Sign Out</button></form></header>
        <div data-y={TALL - 60}><button type="button">Details</button></div>
        <div data-save-row="" data-y={TALL - 60} data-x="100"><button type="button">Save</button></div>
        <div data-y={TALL + 900}><button type="button">Save Below</button></div>
      </>,
    );
    await open(50);
    toastTall = 50;
    await stackChanged();
    expect(moves).not.toHaveBeenCalled();
  });
  it("it moves no further than it takes, at once; and a Save button the person had left under the line is not brought out by a toast", async () => {
    vi.stubGlobal("scrollY", TALL - innerHeight - 60);
    render(<div data-y={TALL - 100}><button type="button">Save</button></div>);
    await open(50);
    expect(moves.mock.calls).toEqual([[124, "instant"]]); // 8px clear of the line
    expect(hiddenSave()).toBe(false);
    moves.mockReset();
    vi.stubGlobal("scrollY", window.scrollY - 100); // scrolled back under it
    toastTall = 50;
    await stackChanged();
    expect(moves).not.toHaveBeenCalled();
  });
  it("a control with the focus is brought out; if that would hide Save, or can't be done, the page stays", async () => {
    render(<input aria-label="Notes" data-y={740} />);
    screen.getByLabelText("Notes").focus();
    await open(50);
    expect(window.scrollY).toBe(104);
    cleanup();
    resetSessionEndForTests();
    scrollTo(0);
    render(<><input aria-label="Notes" data-y={740} /><div data-y={20}><button type="button">Save</button></div></>);
    screen.getByLabelText("Notes").focus();
    await open(50);
    expect(window.scrollY).toBe(0);
  });
  it("a bar's height is taken off the stack when the bar settles while the line shows", async () => {
    await open(50);
    const settle = registerFloatingSave(Symbol(), 60);
    const height = () => document.documentElement.style.getPropertyValue("--seq-floating-save-h");
    expect(height()).toBe("60px");
    settle();
    expect([height(), padding()]).toEqual(["", "124px"]);
  });
  it("the dock takes the pointer back from the stack, and no room while it is empty", async () => {
    await open(61);
    const dock = document.querySelector(".fixed")!.lastElementChild!;
    expect(dock.parentElement!.classList).toContain("pointer-events-none");
    expect([...dock.classList]).toEqual(["pointer-events-auto", "empty:hidden"]);
    expect(dock.childNodes).toHaveLength(0);
    await pass(2 * MINUTE);
    expect(dock.contains(line())).toBe(true);
    const rules = await compileClasses(["pointer-events-auto", "empty:hidden"]);
    expect(rules.map(({ decls }) => decls)).toEqual(expect.arrayContaining([["pointer-events: auto"], ["display: none"]]));
  });
});

describe("the parts", () => {
  it("the stages and the wait for the next one", () => {
    const at = (minutes: number) => [endStage(minutes * MINUTE, 0), untilNextStage(minutes * MINUTE, 0) / MINUTE];
    expect([61, 60, 59, 10, 9, 0, -1].map(at)).toEqual([[null, 1], ["hour", 50], ["hour", 49], ["minutes", 10], ["minutes", 9], ["over", Infinity], ["over", Infinity]]);
  });
  it("withSecondsLeft adds one number and nothing else of the token", () => {
    const token = { signedInAt: START, sid: "s", email: "a@b" };
    expect(withSecondsLeft({ user: 1 }, token)).toEqual({ user: 1, secondsLeft: 7 * DAY });
    vi.setSystemTime(START + 7 * DAY * 1000 - 1);
    expect(withSecondsLeft({}, token)).toEqual({ secondsLeft: 1 }); // 0 only once it is over
    vi.setSystemTime(START + 8 * DAY * 1000);
    expect(withSecondsLeft({}, token)).toEqual({ secondsLeft: 0 });
    for (const signedInAt of [undefined, "1", NaN, null]) expect(withSecondsLeft({}, { signedInAt })).toEqual({ secondsLeft: null });
  });
  it("its words pass 4.5:1 in both themes, in inks no entity changes (its buttons are button-contrast.test.ts's)", async () => {
    await open(50);
    const names = [...line()!.classList];
    const of = (kind: "bg" | "text", theme: "" | "dark:") => {
      const found = names.flatMap((name) => new RegExp(`^${theme}${kind}-(white|zinc-\\d+)$`).exec(name)?.[1] ?? []);
      expect(found).toHaveLength(1);
      return tailwindHex(found[0]);
    };
    for (const theme of ["", "dark:"] as const) expect(contrast(of("text", theme), of("bg", theme))).toBeGreaterThanOrEqual(4.5);
  });
  it("the fade has no movement in it, and reduced motion turns it off", async () => {
    await open(50);
    const fade = [...line()!.classList].filter((name) => name.startsWith("animate-"));
    expect(fade).toEqual(["animate-seq-fade-in-delayed"]);
    const [rule] = await compileClasses(fade);
    expect(rule.decls.join()).toContain("seq-fade-in-delayed");
    const css = await compileThemeCss(fade);
    const frames = /@keyframes seq-fade-in-delayed\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/.exec(css)![1];
    expect([...frames.matchAll(/([\w-]+)\s*:/g)].map((m) => m[1])).toEqual(["opacity", "opacity"]);
    const reduced = flattenCss(css).filter(({ within, selector }) => within.some((at) => /prefers-reduced-motion:\s*reduce/.test(at)) && selector.split(/,\s*/).includes(".animate-seq-fade-in-delayed"));
    expect(reduced.map(({ decls }) => decls)).toEqual([["animation: none"]]);
  });
  it("Not Now is kept for the tab only", async () => {
    await open(50);
    await press("Not Now");
    expect(sessionStorage.getItem(NOT_NOW_KEY)).toBe(`hour:${START + 50 * MINUTE}`);
    expect(localStorage.getItem(NOT_NOW_KEY)).toBeNull();
  });
});
