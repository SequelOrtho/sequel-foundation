// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIGNED_OUT_SCREEN_TEXT, SIGNED_OUT_UNSAVED_TEXT, SIGN_OUT_LEAVE_MS, SessionWatch, SignOutForm, announceSignOut, isSigningOutHere, onSessionMessage } from "../session";
import { resetSigningOutForTests } from "../session/channel";
import { SIGN_OUT_FORM_ATTR, SIGN_OUT_RESUME_GRACE_MS, UnreadBadge, resetUnreadBadgeForTests } from "../ui/UnreadBadge";
import { REMEMBERED_VIEW_PREFIX } from "../ui/remembered-view";
import { UnsavedLeaveGuard } from "../ui/UnsavedLeaveGuard";
import { hasUnsavedChanges, losesUnsavedChanges, resetUnsavedGuard, useUnsavedGuard } from "../ui/unsaved-guard";

// A Sign Out the person takes back (v0.53.4). The wrong version: the browser's
// "Leave site?" prompt came after the submit, so staying left the other tabs
// behind the signed-out screen, this tab's list filters gone, and this tab
// unable to show the signed-out screen for the rest of its life.

class FakeChannel {
  static all = new Set<FakeChannel>();
  onmessage: ((e: MessageEvent) => void) | null = null;
  constructor(public name: string) {
    FakeChannel.all.add(this);
  }
  postMessage(data: unknown) {
    for (const c of FakeChannel.all) if (c !== this && c.name === this.name) c.onmessage?.({ data } as MessageEvent);
  }
  close() {
    FakeChannel.all.delete(this);
  }
}

const VIEW = `${REMEMBERED_VIEW_PREFIX}list`;
const submitted = vi.fn();
const otherTab = vi.fn();
let stopOtherTab: () => void;

function onSubmit(e: Event) {
  submitted((e.target as HTMLFormElement).getAttribute("action"));
  // Not cancelled: a cancelled post is no sign-out, and the form says so (v0.58.3).
  // jsdom cannot navigate; it notes that and goes on.
}

beforeEach(() => {
  FakeChannel.all.clear();
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  resetUnsavedGuard();
  resetSigningOutForTests();
  resetUnreadBadgeForTests();
  document.title = "Events";
  submitted.mockClear();
  otherTab.mockClear();
  stopOtherTab = onSessionMessage(otherTab);
  window.sessionStorage.setItem(VIEW, '"open"');
  document.addEventListener("submit", onSubmit);
});
afterEach(() => {
  cleanup();
  stopOtherTab();
  document.removeEventListener("submit", onSubmit);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Page({ dirty = true }: { dirty?: boolean }) {
  const [edited, setEdited] = useState(dirty);
  useUnsavedGuard("test:editor", edited);
  return (
    <>
      <button type="button" onClick={() => setEdited(false)}>
        Save
      </button>
      <UnreadBadge count={3} />
      <SignOutForm />
      <SessionWatch sessionUrl={null} />
    </>
  );
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

/** Would the browser ask "Leave site?" if the page were unloaded now? */
function browserAsks(): boolean {
  const e = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

const untouched = () => {
  expect(submitted).not.toHaveBeenCalled();
  expect(otherTab).not.toHaveBeenCalled();
  expect(isSigningOutHere()).toBe(false);
  expect(window.sessionStorage.getItem(VIEW)).toBe('"open"');
  expect(document.title).toBe("(3) Events");
};

describe("Sign Out with unsaved edits", () => {
  it("asks first: nothing is sent, announced or cleared while the question is open", () => {
    render(<Page />);
    click("Sign Out");
    expect(screen.getByRole("dialog", { name: "Sign out without saving?" })).toBeTruthy();
    untouched();
  });

  it("Keep Editing changes nothing, and the tab still shows the signed-out screen when another tab signs out", async () => {
    render(<Page />);
    click("Sign Out");
    click("Keep Editing");
    expect(screen.queryByRole("dialog")).toBeNull();
    untouched();
    expect(browserAsks()).toBe(true); // closing the tab still warns
    act(() => new FakeChannel("sequel-session").postMessage({ type: "signed-out" }));
    expect(await screen.findByRole("alertdialog", { name: "You’ve been signed out" })).toBeTruthy();
  });

  it("the dialog's close button keeps editing too", () => {
    render(<Page />);
    click("Sign Out");
    click("Close");
    expect(screen.queryByRole("dialog")).toBeNull();
    untouched();
  });

  it("Sign Out Without Saving submits the form once, tells the other tabs, and the browser does not ask again", () => {
    render(<Page />);
    click("Sign Out");
    click("Sign Out Without Saving");
    expect(submitted.mock.calls).toEqual([["/auth/sign-out"]]);
    expect(otherTab).toHaveBeenCalledTimes(1);
    expect(isSigningOutHere()).toBe(true);
    expect(window.sessionStorage.getItem(VIEW)).toBeNull();
    expect(document.title).toBe("Events");
    expect(screen.queryByRole("alertdialog")).toBeNull(); // no signed-out flash in the tab that signs out
    expect(browserAsks()).toBe(false);
    // One leave only: a page that is still here is guarded again.
    expect(browserAsks()).toBe(true);
  });

  it("a second click while the sign-out is on its way neither asks nor submits again; later, on a page that stayed, it asks", () => {
    vi.useFakeTimers();
    render(<Page />);
    click("Sign Out");
    click("Sign Out Without Saving");
    vi.advanceTimersByTime(SIGN_OUT_RESUME_GRACE_MS - 1);
    click("Sign Out");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(submitted).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    click("Sign Out");
    expect(screen.getByRole("dialog", { name: "Sign out without saving?" })).toBeTruthy();
    expect(submitted).toHaveBeenCalledTimes(1);
  });

  it("marks the confirming button as the sign-out, so it does not wake a hub's paused poll, and Keep Editing is not marked", () => {
    render(<Page />);
    click("Sign Out");
    expect(screen.getByRole("button", { name: "Sign Out Without Saving" }).closest(`[${SIGN_OUT_FORM_ATTR}]`)).not.toBeNull();
    expect(screen.getByRole("button", { name: "Keep Editing" }).closest(`[${SIGN_OUT_FORM_ATTR}]`)).toBeNull();
  });
});

describe("Sign Out with nothing unsaved", () => {
  it.each([
    ["never edited", false],
    ["saved since", true],
  ])("submits at once (%s)", (_name, dirty) => {
    render(<Page dirty={dirty} />);
    if (dirty) click("Save");
    click("Sign Out");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(submitted).toHaveBeenCalledTimes(1);
    expect(otherTab).toHaveBeenCalledTimes(1);
  });
});

describe("the mark on the tab that signs out", () => {
  it("lapses when the page is still here a minute later, so the tab can show the signed-out screen again", () => {
    vi.useFakeTimers();
    render(<SessionWatch sessionUrl={null} />);
    const fromOther = () => act(() => new FakeChannel("sequel-session").postMessage({ type: "signed-out" }));
    announceSignOut();
    vi.advanceTimersByTime(SIGN_OUT_LEAVE_MS - 1);
    expect(isSigningOutHere()).toBe(true);
    fromOther();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    act(() => void vi.advanceTimersByTime(1));
    expect(isSigningOutHere()).toBe(false);
    fromOther();
    expect(screen.getByRole("alertdialog", { name: "You’ve been signed out" })).toBeTruthy();
  });

  // The wrong version drops it: another tab signs out once, and says so once.
  it("a signed-out message that came while this tab was leaving is acted on if it stayed (v0.53.5)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T15:00:00Z"));
    render(<SessionWatch sessionUrl={null} />);
    announceSignOut();
    act(() => new FakeChannel("sequel-session").postMessage({ type: "signed-out" }));
    act(() => void vi.advanceTimersByTime(SIGN_OUT_LEAVE_MS - 1));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    act(() => void vi.advanceTimersByTime(1));
    expect(screen.getByRole("alertdialog", { name: "You’ve been signed out" })).toBeTruthy();
  });
});

// Owner 2026-12-22, asked "After an idle timeout, should Sign In Again drop
// unsaved edits without asking?": "Drop without asking" (v0.53.5). The wrong
// version tells the other tabs, and then the browser asks whether to leave.
describe("Sign In Again with unsaved edits", () => {
  const Editor = ({ idle }: { idle?: number }) => {
    useUnsavedGuard("test:editor", true);
    return <SessionWatch sessionUrl={idle ? "/api/auth/session" : null} idleTimeoutSeconds={idle} />;
  };

  it("after an idle timeout signs out at once, and the browser does not ask", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T15:00:00Z"));
    window.localStorage.clear();
    render(<Editor idle={600} />);
    act(() => void vi.advanceTimersByTime(10 * 60_000 + 100));
    expect(browserAsks()).toBe(true); // closing the tab by hand still asks
    fireEvent.submit(screen.getByRole("button", { name: "Sign In Again" }).closest("form")!);
    expect(submitted).toHaveBeenCalledTimes(1);
    expect(otherTab).toHaveBeenCalledTimes(1);
    expect(browserAsks()).toBe(false);
  });

  it("the same when it goes straight to sign-in, because a tab signed in again since", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T15:00:00Z"));
    window.localStorage.clear();
    render(<Editor idle={600} />);
    act(() => void vi.advanceTimersByTime(10 * 60_000 + 100));
    window.localStorage.setItem("sequel.session.lastActive", String(Date.now()));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, pathname: "/", search: "", assign });
    fireEvent.submit(screen.getByRole("button", { name: "Sign In Again" }).closest("form")!);
    expect(assign).toHaveBeenCalledTimes(1);
    expect(otherTab).not.toHaveBeenCalled();
    expect(browserAsks()).toBe(false);
  });

  it("the same on the link shown when another tab or the server ended it, unless it opens a new tab", () => {
    render(<Editor />);
    act(() => new FakeChannel("sequel-session").postMessage({ type: "signed-out" }));
    const link = screen.getByRole("link", { name: "Sign In Again" });
    link.addEventListener("click", (e) => e.preventDefault()); // jsdom can't navigate
    fireEvent.click(link, { ctrlKey: true });
    expect(browserAsks()).toBe(true);
    fireEvent.click(link);
    expect(browserAsks()).toBe(false);
  });

  // Review of the first version: the in-app guard held the link, and asked
  // over the signed-out screen, listing the edits and offering a save.
  it("nor does the in-app guard hold that link", () => {
    const navigate = vi.fn();
    render(
      <>
        <Editor />
        <a href="/elsewhere">Elsewhere</a>
        <UnsavedLeaveGuard dirty busy={false} what="this record" changes={["Changed the value"]} saveLabel="Save and Leave" saving={false} onSave={async () => {}} navigate={navigate} />
      </>,
    );
    act(() => new FakeChannel("sequel-session").postMessage({ type: "signed-out" }));
    const link = screen.getByRole("link", { name: "Sign In Again" });
    const followed = vi.fn((e: Event) => e.preventDefault());
    link.addEventListener("click", followed);
    fireEvent.click(link);
    expect(followed).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Leave without saving?")).toBeNull();
    expect(browserAsks()).toBe(false);
    // Nor does the browser's Back button bring the question up over that screen.
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    expect(screen.queryByText("Leave without saving?")).toBeNull();
    // Any other link is still held.
    fireEvent.click(screen.getByText("Elsewhere"));
    expect(screen.getByText("Leave without saving?")).toBeTruthy();
  });
});

// v0.58.0, words only: Sign In Again leaves the page without a question, so the
// screen says what that costs when the page had unsaved edits, and only then.
describe("the signed-out screen says unsaved changes are lost, where that is true", () => {
  const WORDS = "Your session ended, here or in another tab. Sign in again to pick up on this page.";
  const LOST = "Changes you had not saved on this page are lost.";
  const otherTabSignsOut = () => act(() => new FakeChannel("sequel-session").postMessage({ type: "signed-out" }));
  const body = async () => {
    const dialog = await screen.findByRole("alertdialog", { name: "You’ve been signed out" });
    return document.getElementById(dialog.getAttribute("aria-describedby")!)!.textContent;
  };

  it("the constants are the words", () => {
    expect([SIGNED_OUT_SCREEN_TEXT, SIGNED_OUT_UNSAVED_TEXT]).toEqual([WORDS, LOST]);
  });
  it("with unsaved edits on the page: both sentences, and they are the dialog's description", async () => {
    render(<Page />);
    otherTabSignsOut();
    expect(await body()).toBe(`${WORDS} ${LOST}`);
  });
  it("with nothing unsaved, or after Save: the screen reads as it did", async () => {
    render(<Page dirty={false} />);
    otherTabSignsOut();
    expect(await body()).toBe(WORDS);
    cleanup();
    FakeChannel.all.clear();
    stopOtherTab = onSessionMessage(otherTab);
    render(<Page />);
    click("Save");
    otherTabSignsOut();
    expect(await body()).toBe(WORDS);
  });
  // An editor that keeps what was typed and puts it back after the sign-in: "lost" would be false.
  it("an editor that keeps its draft is not counted, and still asks before the page is left", async () => {
    function Kept({ other = false }: { other?: boolean }) {
      useUnsavedGuard("test:kept", true, { keepsDraft: true });
      useUnsavedGuard("test:other", other);
      return <SessionWatch sessionUrl={null} />;
    }
    render(<Kept />);
    expect(hasUnsavedChanges()).toBe(true);
    expect(losesUnsavedChanges()).toBe(false);
    expect(browserAsks()).toBe(true);
    otherTabSignsOut();
    expect(await body()).toBe(WORDS);
    // Another editor on the same page that keeps nothing: the sentence is true again.
    cleanup();
    FakeChannel.all.clear();
    stopOtherTab = onSessionMessage(otherTab);
    render(<Kept other />);
    expect(losesUnsavedChanges()).toBe(true);
    otherTabSignsOut();
    expect(await body()).toBe(`${WORDS} ${LOST}`);
  });
  it("an editor that stops keeping its draft, or goes away, is counted as it should be", () => {
    function Editor({ keepsDraft, dirty = true }: { keepsDraft: boolean; dirty?: boolean }) {
      useUnsavedGuard("test:editor", dirty, { keepsDraft });
      return null;
    }
    const { rerender, unmount } = render(<Editor keepsDraft />);
    expect(losesUnsavedChanges()).toBe(false);
    rerender(<Editor keepsDraft={false} />);
    expect(losesUnsavedChanges()).toBe(true);
    rerender(<Editor keepsDraft dirty={false} />);
    expect([hasUnsavedChanges(), losesUnsavedChanges()]).toEqual([false, false]);
    rerender(<Editor keepsDraft={false} />);
    unmount();
    expect([hasUnsavedChanges(), losesUnsavedChanges()]).toEqual([false, false]);
  });
  it("the idle countdown's screen says the same", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T15:00:00Z"));
    function Idle() {
      useUnsavedGuard("test:editor", true);
      return <SessionWatch sessionUrl="/api/auth/session" idleTimeoutSeconds={600} />;
    }
    render(<Idle />);
    act(() => void vi.advanceTimersByTime(601_000));
    const dialog = screen.getByRole("alertdialog", { name: "You’ve been signed out" });
    expect(dialog.querySelector("form")).not.toBeNull(); // the countdown's own screen
    expect(document.getElementById(dialog.getAttribute("aria-describedby")!)!.textContent).toBe(`${WORDS} ${LOST}`);
  });
  it("DESIGN-CONVENTIONS §4 quotes the same two sentences", () => {
    const conventions = readFileSync("docs/DESIGN-CONVENTIONS.md", "utf8");
    expect(conventions).toContain(`"${WORDS}"`);
    expect(conventions).toContain(`"${LOST}"`);
  });
});
