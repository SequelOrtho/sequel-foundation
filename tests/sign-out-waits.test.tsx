// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIGN_OUT_SAVE_WAIT_MS, SessionWatch, SignOutForm, onBeforeSignOut, onSessionMessage, savesInFlight, trackSave } from "../session";
import { resetSigningOutForTests } from "../session/channel";
import { resetSavesForTests } from "../session/saves";
import { SIGN_OUT_RESUME_GRACE_MS, resetUnreadBadgeForTests } from "../ui/UnreadBadge";
import { resetUnsavedGuard, useUnsavedGuard } from "../ui/unsaved-guard";

// Sign Out waits for a save under way (v0.58.3). The wrong version posted the
// form at the press: a box that saves as it is left had sent its save a moment
// before (the blur comes before the click), the server handled the sign-out
// first, refused the save, and the edit went with the page.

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

type Answer = { resolve: (res: Response) => void; reject: (reason: unknown) => void };
const log: string[] = [];
const answers: Answer[] = [];
const otherTab = vi.fn();
let stopOtherTab: () => void;
const server = vi.fn((_input: unknown, _init?: unknown) => {
  log.push("save sent");
  return new Promise<Response>((resolve, reject) => answers.push({ resolve, reject }));
});

function onSubmit(e: Event) {
  log.push(`sign-out posted to ${(e.target as HTMLFormElement).getAttribute("action")}`);
  e.preventDefault(); // jsdom can't navigate
}

beforeEach(() => {
  FakeChannel.all.clear();
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  vi.stubGlobal("fetch", server);
  resetSavesForTests();
  resetUnsavedGuard();
  resetSigningOutForTests();
  resetUnreadBadgeForTests();
  log.length = 0;
  answers.length = 0;
  server.mockClear();
  otherTab.mockClear();
  stopOtherTab = onSessionMessage(otherTab);
  document.addEventListener("submit", onSubmit);
});
afterEach(async () => {
  // A press still being held would outlive its test: let it finish here.
  vi.useRealTimers();
  for (const answer of answers) answer.resolve(new Response("ok"));
  await act(async () => new Promise((r) => setTimeout(r, 5)));
  cleanup();
  stopOtherTab();
  document.removeEventListener("submit", onSubmit);
  resetSavesForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A notes box that saves as it is left, the way a hub's does: no Save button, no unsaved guard. */
function NotesBox() {
  return (
    <textarea
      aria-label="Notes"
      defaultValue="before"
      onBlur={(e) => {
        void fetch("/api/notes/7", { method: "PATCH", body: JSON.stringify({ text: e.currentTarget.value }) }).then(
          (res) => log.push(`save answered ${res.status}`),
          () => log.push("save failed"),
        );
      }}
    />
  );
}

function Page({ watch = true }: { watch?: boolean }) {
  return (
    <>
      {watch && <SessionWatch sessionUrl={null} />}
      <SignOutForm>someone@example.org</SignOutForm>
      <NotesBox />
    </>
  );
}

const signOut = () => screen.getByRole("button", { name: /^sign(ing)? out…?$/i });
const posted = () => log.filter((line) => line.startsWith("sign-out posted"));

/** The browser's own order when Sign Out is pressed from inside the box: the box is left, then the button is clicked. */
function pressSignOutFromTheBox() {
  const box = screen.getByLabelText("Notes");
  box.focus();
  fireEvent.change(box, { target: { value: "after" } });
  signOut().focus(); // the press moves the focus, which is what leaves the box
  fireEvent.click(signOut());
}

describe("a save under way when Sign Out is pressed", () => {
  it("is waited for: the box is left, the save goes, the press is held, the answer comes, then the sign-out", async () => {
    render(<Page />);
    pressSignOutFromTheBox();
    expect(log).toEqual(["save sent"]);
    expect(otherTab).not.toHaveBeenCalled(); // the other tabs are not told while this one is still signed in
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    expect(log).toEqual(["save sent", "save answered 200", "sign-out posted to /auth/sign-out"]);
    expect(otherTab).toHaveBeenCalledTimes(1);
  });

  it("reads busy while it waits, keeps its focus, and says so to a screen reader", async () => {
    render(<Page />);
    const button = signOut();
    expect(button.getAttribute("aria-busy")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("");
    pressSignOutFromTheBox();
    expect(button.textContent).toBe("Signing Out…");
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(button);
    expect(screen.getByRole("status").textContent).toBe("Finishing a save, then signing out.");
  });

  it("stays busy while the page goes, and is itself again if the page is still here later", async () => {
    vi.useFakeTimers();
    render(<Page />);
    pressSignOutFromTheBox();
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(posted()).toHaveLength(1);
    expect(signOut().textContent).toBe("Signing Out…");
    await act(async () => vi.advanceTimersByTimeAsync(SIGN_OUT_RESUME_GRACE_MS));
    expect(signOut().textContent).toBe("Sign Out");
    expect(signOut().getAttribute("aria-busy")).toBeNull();
    expect(signOut().getAttribute("aria-disabled")).toBeNull();
    // Pressed again with nothing under way: the plain submit.
    fireEvent.click(signOut());
    expect(posted()).toHaveLength(2);
  });

  it("takes the hub's own words for the wait", () => {
    render(
      <>
        <SessionWatch sessionUrl={null} />
        <SignOutForm label="Log Out" busyLabel="Logging Out…" />
        <NotesBox />
      </>,
    );
    fireEvent.blur(screen.getByLabelText("Notes"));
    fireEvent.click(screen.getByRole("button", { name: "Log Out" }));
    expect(screen.getByRole("button", { name: "Logging Out…" })).toBeTruthy();
  });

  it("does nothing on a second press, and signs out once", async () => {
    render(<Page />);
    pressSignOutFromTheBox();
    fireEvent.click(signOut());
    fireEvent.click(signOut());
    expect(posted()).toEqual([]);
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    expect(server).toHaveBeenCalledTimes(1);
    expect(posted()).toHaveLength(1);
  });

  it.each([
    ["refused for its own reason", () => answers[0].resolve(new Response("no", { status: 403 })), "save answered 403"],
    ["refused as signed out", () => answers[0].resolve(new Response("no", { status: 401 })), "save answered 401"],
    ["failed on the server", () => answers[0].resolve(new Response("no", { status: 500 })), "save answered 500"],
    ["lost on the way", () => answers[0].reject(new TypeError("Failed to fetch")), "save failed"],
  ])("signs out all the same when the save is %s", async (_name, answer, line) => {
    render(<Page />);
    pressSignOutFromTheBox();
    await act(async () => answer());
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    expect(log).toEqual(["save sent", line, "sign-out posted to /auth/sign-out"]);
  });

  it("signs out when the limit is reached and the save was never answered, and not before", async () => {
    vi.useFakeTimers();
    render(<Page />);
    pressSignOutFromTheBox();
    await act(async () => vi.advanceTimersByTimeAsync(SIGN_OUT_SAVE_WAIT_MS - 1));
    expect(posted()).toEqual([]);
    expect(signOut().getAttribute("aria-busy")).toBe("true");
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(posted()).toHaveLength(1);
  });

  it("counts the limit from the press, however many saves follow each other", async () => {
    vi.useFakeTimers();
    const Chain = () => {
      useEffect(() => {
        const next = (): void => {
          void trackSave(new Promise<void>((r) => setTimeout(r, 300))).then(next);
        };
        next();
      }, []);
      return null;
    };
    render(
      <>
        <SignOutForm />
        <Chain />
      </>,
    );
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    fireEvent.click(signOut());
    await act(async () => vi.advanceTimersByTimeAsync(SIGN_OUT_SAVE_WAIT_MS - 1));
    expect(posted()).toEqual([]);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(posted()).toHaveLength(1);
  });

  it("waits for a save a hub tracked itself, with no SessionWatch on the page", async () => {
    render(<Page watch={false} />);
    let done!: () => void;
    trackSave(new Promise<void>((r) => (done = r)));
    fireEvent.click(signOut());
    expect(posted()).toEqual([]);
    await act(async () => done());
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    expect(posted()).toHaveLength(1);
  });
});

describe("nothing under way", () => {
  it("is the plain submit it always was: sent in the press, never held", () => {
    render(<Page />);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    signOut().dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false); // the browser's own submit, as before this release
    expect(posted()).toHaveLength(1);
    expect(signOut().getAttribute("aria-busy")).toBeNull();
  });

  it("is the plain submit again once an earlier save has been answered", async () => {
    render(<Page />);
    fireEvent.blur(screen.getByLabelText("Notes"));
    await act(async () => answers[0].resolve(new Response("ok")));
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    signOut().dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(posted()).toHaveLength(1);
  });

  it("does not hold the press for a read, or for a call to another site", () => {
    render(<Page />);
    void fetch("/api/things");
    void fetch("https://elsewhere.example/api/things", { method: "POST" });
    fireEvent.click(signOut());
    expect(posted()).toHaveLength(1);
  });
});

describe("a page that holds an edit it has not sent", () => {
  function Workbench({ fails = false }: { fails?: boolean }) {
    useEffect(
      () =>
        onBeforeSignOut(() => {
          log.push("flush called");
          if (fails) throw new Error("the page's own fault");
          return fetch("/api/workbench", { method: "PUT" });
        }),
      [fails],
    );
    return null;
  }

  it("is asked to send it at the press, and the sign-out waits for that", async () => {
    render(
      <>
        <Page />
        <Workbench />
      </>,
    );
    fireEvent.click(signOut());
    expect(log).toEqual(["flush called", "save sent"]);
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    expect(log).toEqual(["flush called", "save sent", "sign-out posted to /auth/sign-out"]);
  });

  it("signs out when the flush throws", async () => {
    render(
      <>
        <Page />
        <Workbench fails />
      </>,
    );
    fireEvent.click(signOut());
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    expect(log).toEqual(["flush called", "sign-out posted to /auth/sign-out"]);
  });

  it("is not asked once the page is gone", async () => {
    const { rerender } = render(
      <>
        <Page />
        <Workbench />
      </>,
    );
    rerender(<Page />);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    signOut().dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(log).toEqual(["sign-out posted to /auth/sign-out"]);
  });
});

describe("with unsaved changes on the page", () => {
  function Editor() {
    const [dirty, setDirty] = useState(true);
    useUnsavedGuard("editor", dirty);
    useEffect(() => onBeforeSignOut(() => void log.push("flush called")), []);
    return (
      <button type="button" onClick={() => setDirty(false)}>
        Save
      </button>
    );
  }

  it("asks at the press, before anything is sent or waited for", () => {
    render(
      <>
        <Page />
        <Editor />
      </>,
    );
    fireEvent.blur(screen.getByLabelText("Notes"));
    fireEvent.click(signOut());
    expect(screen.getByRole("dialog", { name: "Sign out without saving?" })).toBeTruthy();
    expect(log).toEqual(["save sent"]);
    expect(signOut().getAttribute("aria-busy")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Keep Editing" }));
    expect(posted()).toEqual([]);
  });

  it("Sign Out Without Saving drops the edit on the page (no flush) and still waits for a save already sent", async () => {
    render(
      <>
        <Page />
        <Editor />
      </>,
    );
    fireEvent.blur(screen.getByLabelText("Notes"));
    fireEvent.click(signOut());
    fireEvent.click(screen.getByRole("button", { name: "Sign Out Without Saving" }));
    expect(log).toEqual(["save sent"]);
    expect(signOut().getAttribute("aria-busy")).toBe("true");
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    expect(log).toEqual(["save sent", "save answered 200", "sign-out posted to /auth/sign-out"]);
  });

  it("Sign Out Without Saving with nothing sent goes at once, as before", () => {
    render(
      <>
        <SignOutForm />
        <Editor />
      </>,
    );
    fireEvent.click(signOut());
    fireEvent.click(screen.getByRole("button", { name: "Sign Out Without Saving" }));
    expect(log).toEqual(["sign-out posted to /auth/sign-out"]);
  });
});

describe("the wait cannot keep a person signed in", () => {
  it("sends the sign-out as the page goes, when the page is closed or left during the wait", async () => {
    const beacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { ...navigator, sendBeacon: beacon });
    render(<Page />);
    pressSignOutFromTheBox();
    window.dispatchEvent(new Event("pagehide"));
    expect(beacon).toHaveBeenCalledWith("/auth/sign-out");
    expect(otherTab).toHaveBeenCalledTimes(1);
  });

  it("sends it when the page is put out of sight during the wait, and once however the page then goes", async () => {
    const beacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { ...navigator, sendBeacon: beacon });
    const visibility = vi.spyOn(document, "visibilityState", "get");
    render(<Page />);
    pressSignOutFromTheBox();
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(beacon).not.toHaveBeenCalled(); // back in sight is not a going
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(beacon).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pagehide"));
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(otherTab).toHaveBeenCalledTimes(1);
    // The page was only out of sight: when the wait ends the form is posted as well.
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    expect(posted()).toHaveLength(1);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(beacon).toHaveBeenCalledTimes(1);
  });

  it("falls back to a request that outlives the page where there is no beacon, or it is refused", () => {
    vi.stubGlobal("navigator", { ...navigator, sendBeacon: () => false });
    render(<Page />);
    pressSignOutFromTheBox();
    server.mockClear();
    window.dispatchEvent(new Event("pagehide"));
    expect(server).toHaveBeenCalledWith("/auth/sign-out", { method: "POST", keepalive: true, credentials: "same-origin" });
  });

  it("sends nothing as the page goes when no press is being held", async () => {
    const beacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { ...navigator, sendBeacon: beacon });
    render(<Page />);
    window.dispatchEvent(new Event("pagehide"));
    pressSignOutFromTheBox();
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    expect(posted()).toHaveLength(1);
    window.dispatchEvent(new Event("pagehide")); // the sign-out's own leaving
    expect(beacon).not.toHaveBeenCalled();
  });

  it("signs out from a form of its own when the header is taken off the page during the wait", async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (this: HTMLFormElement) {
      log.push(`own form posted to ${this.getAttribute("action")} by ${this.method}`);
    });
    const { rerender } = render(<Page />);
    pressSignOutFromTheBox();
    rerender(<NotesBox />);
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(log).toEqual(["save sent", "save answered 200", "own form posted to /auth/sign-out by post"]);
    expect(otherTab).toHaveBeenCalledTimes(1);
  });
});

describe("SessionWatch counts the page's writes", () => {
  it("while it is mounted, and puts the page's fetch back when it goes", () => {
    const { unmount } = render(<SessionWatch sessionUrl={null} />);
    expect(window.fetch).not.toBe(server);
    void window.fetch("/api/things", { method: "POST" });
    expect(savesInFlight()).toBe(1);
    unmount();
    expect(window.fetch).toBe(server);
  });

  it("wraps once under two mounts and a re-render", () => {
    const { rerender } = render(
      <>
        <SessionWatch sessionUrl={null} />
        <SessionWatch sessionUrl={null} />
      </>,
    );
    const wrapped = window.fetch;
    rerender(
      <>
        <SessionWatch sessionUrl={null} ignoreSavePaths={["/api/ai/"]} />
        <SessionWatch sessionUrl={null} />
      </>,
    );
    expect(window.fetch).toBe(wrapped);
    void window.fetch("/api/things", { method: "POST" });
    expect(server).toHaveBeenCalledTimes(1);
  });

  it("leaves the page's fetch alone with trackSaves off", () => {
    render(<SessionWatch sessionUrl={null} trackSaves={false} />);
    expect(window.fetch).toBe(server);
  });

  it("leaves out the paths the hub names", () => {
    render(<SessionWatch sessionUrl={null} ignoreSavePaths={["/api/ai/"]} />);
    void window.fetch("/api/ai/draft", { method: "POST" });
    expect(savesInFlight()).toBe(0);
    void window.fetch("/api/things", { method: "POST" });
    expect(savesInFlight()).toBe(1);
  });
});
