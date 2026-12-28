// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIGN_OUT_LEAVE_MS, announceSignOut, isSigningOutHere, onSessionMessage, resetSigningOutForTests } from "../session/channel";
import { SessionEndWarning } from "../session/SessionEndWarning";
import { SessionWatch, authjsSessionCheck } from "../session/SessionWatch";
import { ExportBar } from "../ui/ExportBar";
import { NAV_PROGRESS_OFF } from "../ui/nav-progress-off";
import { resetUnsavedGuard, useUnsavedGuard } from "../ui/unsaved-guard";
import { LAST_ACTIVE_KEY } from "../session/expiry";
import { LAST_HOUR_MS, SESSION_END_KEY, currentEnd, endStage, noteAnswer, notePageSeconds, onEndReading, resetSessionEndForTests, sessionEndText, untilNextStage } from "../session/session-end";

// Rules of session/ that need a page, and that the other tests run through
// without holding: each test here fails when its rule is taken out of the source
// (a guard removed, a limit moved by one). The rest are in session-rules-held.test.ts.

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 26, 15);
const answer = (secondsLeft: unknown) => new Response(`{"secondsLeft":${secondsLeft}}`);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  vi.setSystemTime(START);
  localStorage.clear();
  sessionStorage.clear();
  resetSessionEndForTests();
  resetSigningOutForTests();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("when a sign-in ends, as the page knows it", () => {
  it("it is over when no time is left, and not a moment before", () => {
    expect(endStage(START + 1, START)).toBe("minutes");
    expect(endStage(START, START)).toBe("over");
  });

  it("the next stage is looked for when it comes, also when that is the next moment", () => {
    expect(untilNextStage(START + LAST_HOUR_MS + 1, START)).toBe(1);
    expect(untilNextStage(START + LAST_HOUR_MS, START)).toBe(50 * MINUTE);
  });

  it("a stored reading whose end can't be read is passed over", () => {
    localStorage.setItem(SESSION_END_KEY, `${START - 1000}:soon`);
    expect(currentEnd(START)).toBeNull();
    localStorage.setItem(SESSION_END_KEY, `${START - 1000}:${START + MINUTE}`);
    expect(currentEnd(START)).toBe(START + MINUTE);
  });

  it("one second left in a slow answer: the session was alive, so its end is a second ahead of now", async () => {
    await noteAnswer(answer(1), START - 5000);
    expect(currentEnd(START)).toBe(START + 1000);
  });

  it("a reading of no seconds left counts: the sign-in is over", async () => {
    await noteAnswer(answer(0), START);
    expect(currentEnd(START)).toBe(START);
    expect(endStage(currentEnd(START)!, START)).toBe("over");
  });

  it("the same end read again keeps its first value within a minute; a minute apart it is another end", async () => {
    await noteAnswer(answer(3600), START);
    await noteAnswer(answer(3659), START);
    expect(currentEnd(START)).toBe(START + 3600_000);
    await noteAnswer(answer(3660), START);
    expect(currentEnd(START)).toBe(START + 3660_000);
  });

  it("an end that has come is not kept in place of the next reading", async () => {
    await noteAnswer(answer(0), START);
    await noteAnswer(answer(1), START);
    expect(currentEnd(START)).toBe(START + 1000);
  });

  it("a number that is no count of seconds is passed over, in an answer and on the page: the reading before it stands", async () => {
    await noteAnswer(answer(1800), START);
    await noteAnswer(answer("1e999"), START); // read as a number with no end
    for (const none of [Infinity, NaN, -5, undefined, "1800"]) notePageSeconds(none as number);
    expect(currentEnd(START)).toBe(START + 1800_000);
    expect(localStorage.getItem(SESSION_END_KEY)).toBe(`${START}:${START + 1800_000}`);
  });

  it("with no reading before it, a number that is no count of seconds leaves none", () => {
    for (const none of [-5, NaN]) notePageSeconds(none);
    expect(currentEnd(START)).toBeNull();
    expect(localStorage.getItem(SESSION_END_KEY)).toBeNull();
  });

  it("another tab's reading is heard; a change to anything else in storage is not", () => {
    const heard = vi.fn();
    const stop = onEndReading(heard);
    window.dispatchEvent(new StorageEvent("storage", { key: "something.else" }));
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(heard).not.toHaveBeenCalled();
    window.dispatchEvent(new StorageEvent("storage", { key: SESSION_END_KEY }));
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe("the line's check at the end", () => {
  const draw = async (secondsLeft: number, over: boolean) => {
    const onTimeUp = vi.fn();
    render(<SessionEndWarning secondsLeft={secondsLeft} over={over} onTimeUp={onTimeUp} />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(2 * MINUTE)));
    return onTimeUp;
  };

  it("the time is up: the page is told once", async () => {
    expect(await draw(0, false)).toHaveBeenCalledTimes(1);
  });

  it("the signed-out screen already shows: nothing more is worked out, and the page is not told again", async () => {
    expect(await draw(0, true)).not.toHaveBeenCalled();
  });

  it("no reading at all is not the end: the page is told nothing", async () => {
    expect(await draw(NaN, false)).not.toHaveBeenCalled();
  });
});

describe("the line in the last hour", () => {
  const line = () => screen.queryByRole("region", { name: "Sign-in ending" });
  const button = (name: string) => screen.getByRole("button", { name });
  /** A page with 50 minutes left, so the line shows. */
  const open = async (main = <main>Page</main>) => {
    render(
      <>
        {main}
        <input aria-label="Notes" />
        <SessionEndWarning secondsLeft={50 * 60} over={false} onTimeUp={() => undefined} />
      </>,
    );
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(line()).not.toBeNull();
  };
  /** A session check's answer arrives with this many minutes left. */
  const reading = (minutes: number) => act(async () => void (await noteAnswer(answer(minutes * 60), Date.now())));

  it("a later end in the same stage changes the line's words to the new time", async () => {
    await open();
    expect(line()!.textContent).toContain(sessionEndText("hour", START + 50 * MINUTE));
    await reading(55);
    expect(line()!.textContent).toContain(sessionEndText("hour", START + 55 * MINUTE));
    expect(sessionEndText("hour", START + 55 * MINUTE)).not.toBe(sessionEndText("hour", START + 50 * MINUTE));
  });

  it("goes while the focus is somewhere else: the focus stays where it is", async () => {
    await open();
    screen.getByLabelText("Notes").focus();
    await reading(7 * 24 * 60); // signed in again
    expect(line()).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("Notes"));
    expect(screen.getByRole("main").hasAttribute("tabindex")).toBe(false); // and the page is left as it was
  });

  it("goes while the focus is in it: the page's main part takes it, and a tabindex the page gave it is left as it is", async () => {
    await open(<main tabIndex={0}>Page</main>);
    button("Not Now").focus();
    await reading(7 * 24 * 60);
    expect(document.activeElement).toBe(screen.getByRole("main"));
    expect(screen.getByRole("main").getAttribute("tabindex")).toBe("0");
  });

  it("moving inside the line does not forget where the person came from", async () => {
    await open();
    screen.getByLabelText("Notes").focus();
    button("Sign In Again").focus();
    button("Not Now").focus();
    await reading(7 * 24 * 60);
    expect(document.activeElement).toBe(screen.getByLabelText("Notes"));
  });

  it("nor does coming back to the line from another window", async () => {
    await open();
    screen.getByLabelText("Notes").focus();
    button("Not Now").focus();
    button("Not Now").blur();
    button("Not Now").focus(); // the focus comes from nowhere on this page
    await reading(7 * 24 * 60);
    expect(document.activeElement).toBe(screen.getByLabelText("Notes"));
  });
});

describe("Sign In Again on the line, with unsaved edits", () => {
  function Editor() {
    useUnsavedGuard("editor", true);
    return null;
  }
  const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
  const stay = (e: Event) => e.preventDefault(); // jsdom does not navigate
  beforeEach(() => window.addEventListener("submit", stay));
  afterEach(() => {
    window.removeEventListener("submit", stay);
    resetUnsavedGuard();
  });

  it("sent and still on its way for ten seconds: no question in that time, and the question again from then on", async () => {
    render(
      <>
        <Editor />
        <SessionEndWarning secondsLeft={50 * 60} over={false} onTimeUp={() => undefined} />
      </>,
    );
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    await press("Sign In Again");
    await press("Sign In Without Saving");
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(10_000 - 1)));
    await press("Sign In Again");
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    await press("Sign In Again");
    expect(screen.getByRole("dialog", { name: "Sign in again without saving?" })).toBeTruthy();
  });
});

describe("the tab that signs out", () => {
  it("is on its way out for a minute, and no longer", () => {
    expect(SIGN_OUT_LEAVE_MS).toBe(60_000);
    expect(isSigningOutHere()).toBe(false);
    announceSignOut();
    vi.advanceTimersByTime(60_000 - 1);
    expect(isSigningOutHere()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isSigningOutHere()).toBe(false);
  });

  it("only a signed-out message from another tab is passed on", () => {
    const channels: { onmessage: ((event: { data: unknown }) => void) | null }[] = [];
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage: ((event: { data: unknown }) => void) | null = null;
        constructor() {
          channels.push(this);
        }
        close() {}
      },
    );
    const heard = vi.fn();
    const stop = onSessionMessage(heard);
    for (const data of [null, undefined, "signed-out", {}, { type: "signed-in" }, { kind: "signed-out" }]) channels[0].onmessage!({ data });
    expect(heard).not.toHaveBeenCalled();
    channels[0].onmessage!({ data: { type: "signed-out", more: 1 } });
    expect(heard.mock.calls).toEqual([[{ type: "signed-out" }]]);
    stop();
  });
});

describe("who is signed in, by the library's answer", () => {
  const signedIn = (body: string, status = 200) => authjsSessionCheck(new Response(body, { status }));

  it("a server that failed says nothing about the session, whatever its answer holds", async () => {
    for (const body of ["null", "{}", '"signed out"']) {
      expect(await signedIn(body, 500), body).toBe(true);
      expect(await signedIn(body, 503), body).toBe(true);
    }
  });

  it("an answer that can't be read is not taken for a sign-out", async () => {
    expect(await signedIn("<html>the proxy's own page</html>")).toBe(true);
    expect(await signedIn("")).toBe(true);
  });

  it("an answer with no user in it is signed out: an empty object, a word, a number, a list", async () => {
    for (const body of ["{}", '{"expires":"2026-12-26"}', '"user"', "1", "true", "[]"]) expect(await signedIn(body), body).toBe(false);
    expect(await signedIn('{"user":{}}')).toBe(true);
  });
});

describe("the watch on the session", () => {
  type Entry = { name: string; initiatorType: string; startTime: number; responseStatus?: number };
  let observers: ((entries: Entry[]) => void)[] = [];
  let seen: DocumentVisibilityState = "visible";
  const see = (state: DocumentVisibilityState) =>
    act(async () => {
      seen = state;
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const alive = () => new Response(JSON.stringify({ user: { email: "person@example.test" } }));
  const box = (name: string) => screen.queryByRole("alertdialog", { name });

  beforeEach(() => {
    observers = [];
    seen = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => seen);
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        notify: (entries: Entry[]) => void;
        constructor(cb: (list: { getEntries: () => Entry[] }) => void) {
          this.notify = (entries) => cb({ getEntries: () => entries });
        }
        observe() {
          observers.push(this.notify);
        }
        disconnect() {
          observers = observers.filter((o) => o !== this.notify);
        }
      },
    );
  });

  it("a tab that is not in view asks the server nothing; it asks when it is seen again", async () => {
    const fetchMock = vi.fn(async () => alive());
    vi.stubGlobal("fetch", fetchMock);
    render(<SessionWatch />);
    await see("hidden");
    expect(fetchMock).not.toHaveBeenCalled();
    await see("visible");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a hub with no session address is asked nothing, in view or not", async () => {
    const fetchMock = vi.fn(async () => alive());
    vi.stubGlobal("fetch", fetchMock);
    render(<SessionWatch sessionUrl={null} recheckOnRefusal secondsLeft={1} />);
    await see("visible");
    await pass(5000); // the sign-in's time is up, too
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("the check at the end is marked on a session address that already has a query", async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response("null"));
    vi.stubGlobal("fetch", fetchMock);
    render(<SessionWatch sessionUrl="/api/me?full=1" secondsLeft={1} />);
    await pass(1500);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/me?full=1&after-refusal=1"]);
  });

  it("only a refused call of the page's own starts the check after a refusal", async () => {
    const fetchMock = vi.fn(async () => alive());
    vi.stubGlobal("fetch", fetchMock);
    render(<SessionWatch recheckOnRefusal />);
    const call = (responseStatus: number) => act(async () => observers.forEach((notify) => notify([{ name: `${window.location.origin}/api/projects`, initiatorType: "fetch", startTime: 0, responseStatus }])));
    await call(200);
    await call(500);
    expect(fetchMock).not.toHaveBeenCalled();
    await call(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("an idle limit below zero is no limit: no countdown, and nobody is signed out by it", async () => {
    render(<SessionWatch idleTimeoutSeconds={-1} />);
    await pass(10 * MINUTE);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("an idle limit of one second is a limit", async () => {
    render(<SessionWatch idleTimeoutSeconds={1} />);
    await pass(0);
    expect(box("Your session is about to end")).not.toBeNull();
    await pass(1100);
    expect(box("You’ve been signed out")).not.toBeNull();
  });

  it("an idle limit longer than a timer can wait is waited for in parts, never as a wait of no length", async () => {
    const waits = vi.spyOn(globalThis, "setTimeout");
    render(<SessionWatch idleTimeoutSeconds={60 * 24 * 3600} />);
    await pass(0);
    const longest = Math.max(...waits.mock.calls.map(([, ms]) => ms ?? 0));
    expect(longest).toBe(2 ** 31 - 1);
    await pass(MINUTE);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("Stay Signed In waits ten seconds for an answer, then offers Try Again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))))),
    );
    render(<SessionWatch idleTimeoutSeconds={600} />);
    await pass(9 * MINUTE);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stay Signed In" })));
    await pass(10_000 - 1);
    expect(screen.getByRole("button", { name: "Staying Signed In…" })).toBeTruthy();
    await pass(1);
    expect(screen.getByRole("button", { name: "Try Again" })).toBeTruthy();
  });

  it("the warning opens two minutes before the end, and not before that", async () => {
    render(<SessionWatch idleTimeoutSeconds={600} />);
    await pass(8 * MINUTE - 1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await pass(1);
    expect(box("Your session is about to end")).not.toBeNull();
  });

  it("the idle limit ends the session when it is reached, not a part of a second later", async () => {
    render(<SessionWatch idleTimeoutSeconds={600} />);
    await pass(10 * MINUTE - 1);
    expect(box("Your session is about to end")).not.toBeNull();
    await pass(1 + 100); // the timer's own small margin
    expect(box("You’ve been signed out")).not.toBeNull();
  });

  it("looked at in the very moment the limit is reached, the session is over", async () => {
    render(<SessionWatch idleTimeoutSeconds={600} />);
    await pass(10 * MINUTE);
    expect(box("You’ve been signed out")).toBeNull(); // its own timer has a moment to go
    await act(async () => void window.dispatchEvent(new StorageEvent("storage", { key: LAST_ACTIVE_KEY })));
    expect(box("You’ve been signed out")).not.toBeNull();
  });

  it("activity in another tab closes this tab's warning", async () => {
    render(<SessionWatch idleTimeoutSeconds={600} />);
    await pass(9 * MINUTE);
    expect(box("Your session is about to end")).not.toBeNull();
    await act(async () => {
      localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()));
      window.dispatchEvent(new StorageEvent("storage", { key: LAST_ACTIVE_KEY }));
    });
    expect(box("Your session is about to end")).toBeNull();
    await pass(7 * MINUTE);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("a download from this hub is activity; one from another site is not", async () => {
    render(
      <>
        <a download href="https://elsewhere.example/file.csv">Theirs</a>
        <a download href="/export.csv">Ours</a>
        <SessionWatch idleTimeoutSeconds={600} />
      </>,
    );
    await pass(9 * MINUTE);
    const stay = (e: Event) => e.preventDefault(); // jsdom does not navigate
    document.addEventListener("click", stay);
    await act(async () => void fireEvent.click(screen.getByText("Theirs")));
    expect(box("Your session is about to end")).not.toBeNull();
    await act(async () => void fireEvent.click(screen.getByText("Ours")));
    expect(box("Your session is about to end")).toBeNull();
    document.removeEventListener("click", stay);
  });

  // Each case is a real click nine minutes in, with the warning up: activity closes it and starts the ten minutes
  // again; anything else leaves it, and the session is over a minute later.
  it.each([
    ["an <a download>", <a key="l" download href="/export.csv">File</a>, true],
    ["a link marked as answering with an attachment (v0.60.3)", <a key="l" {...NAV_PROGRESS_OFF} href="/export.csv">File</a>, true],
    ["something inside a marked link", <a key="l" {...NAV_PROGRESS_OFF} href="/export.csv"><b>File</b></a>, true],
    ["ExportBar's Excel link", <ExportBar key="l" xlsxHref="/export.csv" xlsxLabel="File" />, true],
    ["a marked link to another site", <a key="l" {...NAV_PROGRESS_OFF} href="https://elsewhere.example/export.csv">File</a>, false],
    ["a link with no mark", <a key="l" href="/export.csv">File</a>, false],
    ["a link marked with another value", <a key="l" data-nav-progress="on" href="/export.csv">File</a>, false],
    ["a link marked OFF", <a key="l" data-nav-progress="OFF" href="/export.csv">File</a>, false],
    ["a link with an empty mark", <a key="l" data-nav-progress="" href="/export.csv">File</a>, false],
    ["an unmarked link inside a marked box", <div key="l" {...NAV_PROGRESS_OFF}><a href="/export.csv">File</a></div>, false],
  ])("a click on %s: activity is as listed", async (_name, link, counts) => {
    const asked = vi.fn();
    vi.stubGlobal("fetch", asked);
    render(
      <>
        {link}
        <SessionWatch idleTimeoutSeconds={600} />
      </>,
    );
    await pass(9 * MINUTE);
    const loaded = localStorage.getItem(LAST_ACTIVE_KEY);
    const stay = (e: Event) => e.preventDefault(); // jsdom does not navigate
    document.addEventListener("click", stay);
    await act(async () => void fireEvent.click(screen.getByText(/File/)));
    document.removeEventListener("click", stay);
    expect(box("Your session is about to end") === null).toBe(counts);
    expect(localStorage.getItem(LAST_ACTIVE_KEY)).toBe(counts ? String(Date.now()) : loaded);
    expect(asked).not.toHaveBeenCalled(); // the click's own request is the only one: nothing is sent for it
    await pass(MINUTE + 100);
    expect(box("You’ve been signed out") === null).toBe(counts);
  });

  it("a request reported late, older than one already counted, does not move the countdown back", async () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new Error("blocked");
    });
    render(<SessionWatch idleTimeoutSeconds={600} />);
    const request = (startTime: number) => act(async () => observers.forEach((notify) => notify([{ name: `${window.location.origin}/api/projects`, initiatorType: "fetch", startTime, responseStatus: 200 }])));
    await pass(5 * MINUTE);
    await request(performance.now());
    await request(performance.now() - 4 * MINUTE);
    await pass(4 * MINUTE + 30_000); // nine and a half minutes after the older one
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await pass(4 * MINUTE); // thirteen and a half after the page loaded: two minutes before the end
    expect(box("Your session is about to end")).not.toBeNull();
  });

  it("Stay Signed In answered 401: the session is over, and the signed-out screen shows", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    render(<SessionWatch idleTimeoutSeconds={600} />);
    await pass(9 * MINUTE);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stay Signed In" })));
    await pass(0);
    expect(box("You’ve been signed out")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
  });

  it("a sign-out another tab confirmed stays a plain link to the sign-in page when the idle limit passes afterwards", async () => {
    const channels: { onmessage: ((event: { data: unknown }) => void) | null }[] = [];
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage: ((event: { data: unknown }) => void) | null = null;
        constructor() {
          channels.push(this);
        }
        postMessage() {}
        close() {}
      },
    );
    render(<SessionWatch idleTimeoutSeconds={600} />);
    await act(async () => channels.forEach((channel) => channel.onmessage?.({ data: { type: "signed-out" } })));
    expect(screen.getByRole("link", { name: "Sign In Again" })).toBeTruthy();
    await pass(11 * MINUTE);
    expect(screen.getByRole("link", { name: "Sign In Again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign In Again" })).toBeNull();
  });

  it("Sign In Again as a link: a press that opens it elsewhere leaves this page guarded, by any of the keys or the middle button", async () => {
    function Editor() {
      useUnsavedGuard("editor", true);
      return null;
    }
    const channels: { onmessage: ((event: { data: unknown }) => void) | null }[] = [];
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage: ((event: { data: unknown }) => void) | null = null;
        constructor() {
          channels.push(this);
        }
        postMessage() {}
        close() {}
      },
    );
    const browserAsks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    render(
      <>
        <Editor />
        <SessionWatch sessionUrl={null} />
      </>,
    );
    await act(async () => channels.forEach((channel) => channel.onmessage?.({ data: { type: "signed-out" } })));
    const link = screen.getByRole("link", { name: "Sign In Again" });
    link.addEventListener("click", (e) => e.preventDefault()); // jsdom does not navigate
    for (const how of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      fireEvent.click(link, how);
      expect(browserAsks(), JSON.stringify(how)).toBe(true);
    }
    fireEvent.click(link);
    expect(browserAsks()).toBe(false);
    resetUnsavedGuard();
  });

  it("Stay Signed In closes the warning and puts the focus back where the person was", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => alive()));
    render(
      <>
        <button type="button">Save Changes</button>
        <SessionWatch idleTimeoutSeconds={600} />
      </>,
    );
    screen.getByRole("button", { name: "Save Changes" }).focus();
    await pass(9 * MINUTE);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Stay Signed In" }));
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stay Signed In" })));
    await pass(0);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save Changes" }));
  });

  it("in a browser that opens it as a modal: one the browser closed is opened again, and a close heard late, when it is open, opens nothing", async () => {
    // jsdom has no showModal: the browser's own, as far as this needs it.
    let opened = 0;
    const proto = HTMLDialogElement.prototype as unknown as { showModal?: () => void; close?: () => void };
    const had = { showModal: proto.showModal, close: proto.close };
    proto.showModal = function (this: HTMLDialogElement) {
      opened++;
      this.setAttribute("open", "");
    };
    proto.close = function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
    try {
      render(<SessionWatch idleTimeoutSeconds={600} />);
      await pass(9 * MINUTE);
      const dialog = box("Your session is about to end") as HTMLDialogElement;
      expect([opened, dialog.open]).toEqual([1, true]);
      await act(async () => void dialog.dispatchEvent(new Event("close"))); // queued by an earlier close
      expect([opened, dialog.open]).toEqual([1, true]);
      dialog.close();
      await act(async () => void dialog.dispatchEvent(new Event("close")));
      expect([opened, dialog.open]).toEqual([2, true]);
      cleanup();
    } finally {
      proto.showModal = had.showModal;
      proto.close = had.close;
    }
  });

  it("the warning says nothing of a failure until a Stay Signed In has failed, and only then in the words' red", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 503 })));
    render(<SessionWatch idleTimeoutSeconds={600} />);
    await pass(9 * MINUTE);
    const failure = () => box("Your session is about to end")!.querySelector("p[role=status]")!;
    expect([failure().textContent, failure().className]).toEqual(["", ""]);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stay Signed In" })));
    await pass(0);
    expect([failure().textContent, failure().className]).toEqual(["We couldn’t reach the server to keep you signed in. Try again.", "mt-2 text-ryg-red-text"]);
  });

  it("the signed-out screen covers the page with a ground nothing shows through; the warning only dims it", async () => {
    render(<SessionWatch idleTimeoutSeconds={600} />);
    await pass(9 * MINUTE);
    const grounds = (dialog: HTMLElement) => ["bg-black/40", "bg-zinc-100", "dark:bg-zinc-950"].filter((name) => dialog.classList.contains(name));
    expect(grounds(box("Your session is about to end")!)).toEqual(["bg-black/40"]);
    await pass(2 * MINUTE);
    expect(grounds(box("You’ve been signed out")!)).toEqual(["bg-zinc-100", "dark:bg-zinc-950"]);
  });
});
