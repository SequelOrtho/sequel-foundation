// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIGN_OUT_SAVE_WAIT_MS, SessionWatch, SignOutForm, onBeforeSignOut, onSessionMessage, savesInFlight, trackSave } from "../session";
import { resetSigningOutForTests } from "../session/channel";
import { endSignOutWaitsForTests } from "../session/SignOutForm";
import { SAVE_SETTLE_MS, SIGNED_OUT_AS_PAGE_WENT_KEY, resetSavesForTests } from "../session/saves";

/** Long enough for the wait to see the page stay quiet after its last answer. */
const SETTLE = SAVE_SETTLE_MS + 40;
import { SIGN_OUT_RESUME_GRACE_MS, resetUnreadBadgeForTests } from "../ui/UnreadBadge";
import { holdLeaveAgreed, resetUnsavedGuard, useUnsavedGuard } from "../ui/unsaved-guard";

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
  // Not cancelled: a cancelled post is no sign-out, and the form says so (v0.58.3).
  // jsdom cannot navigate; it notes that and goes on.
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
  await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
  endSignOutWaitsForTests();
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
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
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
    await act(async () => vi.advanceTimersByTimeAsync(SETTLE));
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
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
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
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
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
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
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
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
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
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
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
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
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
    expect(beacon).toHaveBeenCalledWith("/auth/sign-out?page-went=1"); // marked, so the route can tell it from a press
    expect(otherTab).toHaveBeenCalledTimes(1);
  });

  describe("put out of sight during the wait", () => {
    const assign = vi.fn();
    const beacon = vi.fn(() => true);
    const hide = (state: "hidden" | "visible") => {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
      document.dispatchEvent(new Event("visibilitychange"));
    };
    /** The route's answer as the page sees it with the redirect not followed. */
    const routeAnswered = { ok: false, type: "opaqueredirect", status: 0 } as unknown as Response;
    const marked = ["/auth/sign-out?page-went=1", { method: "POST", keepalive: true, credentials: "same-origin", redirect: "manual" }];
    const finishWait = async () => {
      await act(async () => answers[0].resolve(new Response("ok"))); // the save
      await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
    };
    beforeEach(() => {
      assign.mockClear();
      beacon.mockClear();
      vi.stubGlobal("location", { ...window.location, origin: window.location.origin, href: window.location.href, assign });
      vi.stubGlobal("navigator", { ...navigator, sendBeacon: beacon });
    });

    it("sends the sign-out at once, in a request whose answer can be read, and once", () => {
      render(<Page />);
      pressSignOutFromTheBox();
      hide("visible");
      expect(server).toHaveBeenCalledTimes(1); // the save only: back in sight is not a going
      hide("hidden");
      expect(server.mock.calls[1]).toEqual(marked);
      hide("hidden");
      expect(server).toHaveBeenCalledTimes(2);
      expect(beacon).not.toHaveBeenCalled(); // a beacon's answer cannot be read
      expect(otherTab).toHaveBeenCalledTimes(1);
    });

    // The person is signed out and may have signed in again in another tab
    // since: the form's post would carry that new session and end it.
    it("answered by the route: no form is posted when the wait ends, and the page goes to the signed-out page", async () => {
      render(<Page />);
      pressSignOutFromTheBox();
      hide("hidden");
      await act(async () => answers[1].resolve(routeAnswered));
      hide("visible"); // shown again before the wait ends
      await finishWait();
      expect(posted()).toEqual([]);
      expect(assign.mock.calls).toEqual([["/auth/signin?signedOut=1"]]);
    });

    it("answered ok counts too, and so at the wait's limit", async () => {
      vi.useFakeTimers();
      render(<Page />);
      pressSignOutFromTheBox();
      hide("hidden");
      await act(async () => answers[1].resolve(new Response(null, { status: 200 })));
      await act(async () => vi.advanceTimersByTimeAsync(SIGN_OUT_SAVE_WAIT_MS));
      expect(posted()).toEqual([]);
      expect(assign).toHaveBeenCalledTimes(1);
    });

    it("answered, and the header then taken off the page: no form of its own is posted", async () => {
      const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {});
      const { rerender } = render(<Page />);
      pressSignOutFromTheBox();
      hide("hidden");
      await act(async () => answers[1].resolve(routeAnswered));
      rerender(<NotesBox />);
      await finishWait();
      expect(submit).not.toHaveBeenCalled();
      expect(assign).toHaveBeenCalledTimes(1);
    });

    it("answered, and the tab then closed: nothing more is sent", async () => {
      render(<Page />);
      pressSignOutFromTheBox();
      hide("hidden");
      await act(async () => answers[1].resolve(routeAnswered));
      window.dispatchEvent(new Event("pagehide"));
      expect(beacon).not.toHaveBeenCalled();
    });

    // A request that was only queued is not a sign-out. The person pressed Sign
    // Out: when no answer has come by the end of the wait, the form is posted.
    it.each([
      ["no answer by the end of the wait", () => {}],
      ["an error answer", () => answers[1].resolve(new Response("no", { status: 503 }))],
      ["a request that fails", () => answers[1].reject(new TypeError("Failed to fetch"))],
      ["an answer that is neither ok nor the route's redirect", () => answers[1].resolve(new Response(null, { status: 404 }))],
    ])("%s: the form's post goes, and the page is not sent anywhere by script", async (_name, outcome) => {
      render(<Page />);
      pressSignOutFromTheBox();
      hide("hidden");
      await act(async () => outcome());
      await finishWait();
      expect(posted()).toHaveLength(1);
      expect(assign).not.toHaveBeenCalled();
    });

    it("a fetch that throws: the form's post goes", async () => {
      render(<Page />);
      pressSignOutFromTheBox();
      server.mockImplementationOnce(() => {
        throw new TypeError("no network");
      });
      hide("hidden");
      await finishWait();
      expect(posted()).toHaveLength(1);
      expect(assign).not.toHaveBeenCalled();
    });

    it("not yet answered, and the tab then closed: the beacon goes as well", async () => {
      render(<Page />);
      pressSignOutFromTheBox();
      hide("hidden");
      window.dispatchEvent(new Event("pagehide"));
      window.dispatchEvent(new Event("pagehide"));
      expect(beacon.mock.calls).toEqual([["/auth/sign-out?page-went=1"]]);
      expect(otherTab).toHaveBeenCalledTimes(1); // the other tabs were told once, when it was hidden
    });

    it("an answer that comes after the wait has ended changes nothing more", async () => {
      render(<Page />);
      pressSignOutFromTheBox();
      hide("hidden");
      await finishWait();
      expect(posted()).toHaveLength(1);
      await act(async () => answers[1].resolve(routeAnswered));
      expect(assign).not.toHaveBeenCalled();
      expect(posted()).toHaveLength(1);
    });

    it("never put out of sight: the form is posted as ever", async () => {
      render(<Page />);
      pressSignOutFromTheBox();
      await finishWait();
      expect(posted()).toHaveLength(1);
      expect(assign).not.toHaveBeenCalled();
      expect(server).toHaveBeenCalledTimes(1);
    });
  });

  it("falls back to a request that outlives the page where there is no beacon, or it is refused", () => {
    vi.stubGlobal("navigator", { ...navigator, sendBeacon: () => false });
    render(<Page />);
    pressSignOutFromTheBox();
    server.mockClear();
    window.dispatchEvent(new Event("pagehide"));
    expect(server).toHaveBeenCalledWith("/auth/sign-out?page-went=1", { method: "POST", keepalive: true, credentials: "same-origin" });
  });

  it("sends nothing as the page goes when no press was held, or once a page that stayed is itself again", async () => {
    vi.useFakeTimers();
    const beacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { ...navigator, sendBeacon: beacon });
    render(<Page />);
    window.dispatchEvent(new Event("pagehide"));
    expect(beacon).not.toHaveBeenCalled();
    pressSignOutFromTheBox();
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => vi.advanceTimersByTimeAsync(SETTLE));
    expect(posted()).toHaveLength(1);
    await act(async () => vi.advanceTimersByTimeAsync(SIGN_OUT_RESUME_GRACE_MS)); // the page stayed
    window.dispatchEvent(new Event("pagehide"));
    expect(beacon).not.toHaveBeenCalled();
  });

  // The post may not have left the browser when a tab is closed in the instant
  // after it: the listeners stay up for that instant, and send it again.
  it("sends it as the page goes in the moments after the post too, once", async () => {
    const beacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { ...navigator, sendBeacon: beacon });
    render(<Page />);
    pressSignOutFromTheBox();
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
    expect(posted()).toHaveLength(1);
    expect(beacon).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("pagehide"));
    expect(beacon).toHaveBeenCalledTimes(1);
  });

  it("an ordinary held Sign Out posts the form once, and sends the marked one once as its own page goes", async () => {
    const beacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { ...navigator, sendBeacon: beacon });
    render(
      <>
        <SessionWatch sessionUrl={null} />
        <SignOutForm action="/auth/sign-out?from=menu" />
        <NotesBox />
      </>,
    );
    pressSignOutFromTheBox();
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
    window.dispatchEvent(new Event("pagehide")); // the signed-out page replaces this one
    expect(log.filter((line) => line.startsWith("sign-out posted"))).toEqual(["sign-out posted to /auth/sign-out?from=menu"]);
    expect(beacon.mock.calls).toEqual([["/auth/sign-out?from=menu&page-went=1"]]);
  });

  it("signs out from a form of its own when the header is taken off the page during the wait", async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (this: HTMLFormElement) {
      log.push(`own form posted to ${this.getAttribute("action")} by ${this.method}`);
    });
    const { rerender } = render(<Page />);
    pressSignOutFromTheBox();
    rerender(<NotesBox />);
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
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

// The press was taken with nothing unsaved. If the page becomes unsaved while
// the press is held, the browser's own "Leave site?" would stop the post, and
// the person who pressed Sign Out would stay signed in while the hub's other
// tabs already say they are signed out.
describe("a page that becomes unsaved during the wait", () => {
  /** What the browser would do with the post: ask "Leave site?" (true) or let it go. */
  const browserAsks = () => {
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    return leave.defaultPrevented;
  };
  const asked: boolean[] = [];
  const atThePost = () => asked.push(browserAsks());
  beforeEach(() => {
    asked.length = 0;
    document.addEventListener("submit", atThePost);
  });
  afterEach(() => document.removeEventListener("submit", atThePost));

  function Editor({ busyHidesIt = false }: { busyHidesIt?: boolean }) {
    const [dirty, setDirty] = useState(false);
    const [busy, setBusy] = useState(false);
    useUnsavedGuard("editor", busyHidesIt ? dirty && !busy : dirty);
    return (
      <>
        <input aria-label="Title" onInput={() => setDirty(true)} />
        <button
          type="button"
          onClick={() => {
            setDirty(true);
            setBusy(true);
            void fetch("/api/title", { method: "PUT" }).then(
              (res) => (setBusy(false), setDirty(!res.ok)),
              () => setBusy(false),
            );
          }}
        >
          Save
        </button>
      </>
    );
  }
  const page = (editor = <Editor />) =>
    render(
      <>
        <Page />
        {editor}
      </>,
    );
  const finish = async (answer: () => void) => {
    await act(async () => answer());
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
  };

  it("the person types on while the press is held: the post goes, and the browser does not ask", async () => {
    page();
    pressSignOutFromTheBox();
    fireEvent.input(screen.getByLabelText("Title"), { target: { value: "more" } });
    await finish(() => answers[0].resolve(new Response("ok")));
    expect(posted()).toHaveLength(1);
    expect(asked).toEqual([false]);
  });

  it("a save is answered with an error and its form takes the edit back", async () => {
    page(<Editor busyHidesIt />);
    fireEvent.click(screen.getByRole("button", { name: "Save" })); // unsaved, but hidden while its save runs
    fireEvent.click(signOut());
    expect(screen.queryByRole("dialog")).toBeNull(); // nothing unsaved at the press
    await finish(() => answers[0].resolve(new Response("no", { status: 500 })));
    expect(posted()).toHaveLength(1);
    expect(asked).toEqual([false]);
  });

  it("a save fails while another write is still waited for", async () => {
    page(<Editor busyHidesIt />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    pressSignOutFromTheBox(); // a second write, from the notes box
    await act(async () => answers[0].resolve(new Response("no", { status: 500 }))); // the form is unsaved again
    await finish(() => answers[1].resolve(new Response("ok")));
    expect(posted()).toHaveLength(1);
    expect(asked).toEqual([false]);
  });

  it("the header is taken off an unsaved page during the wait: the form of its own goes unasked too", async () => {
    const leftUnasked: boolean[] = [];
    vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => void leftUnasked.push(!browserAsks()));
    const { rerender } = page();
    pressSignOutFromTheBox();
    fireEvent.input(screen.getByLabelText("Title"), { target: { value: "more" } });
    rerender(
      <>
        <NotesBox />
        <Editor />
      </>,
    );
    fireEvent.input(screen.getByLabelText("Title"), { target: { value: "more" } });
    await finish(() => answers[0].resolve(new Response("ok")));
    expect(leftUnasked).toEqual([true]);
  });

  it("after Sign Out Without Saving, another leave during the wait does not use up the agreement", async () => {
    function Dirty() {
      useUnsavedGuard("dirty", true);
      return null;
    }
    page(<Dirty />);
    signOut().focus(); // leaves nothing: the box was never entered
    void fetch("/api/notes/7", { method: "PATCH" });
    fireEvent.click(signOut());
    fireEvent.click(screen.getByRole("button", { name: "Sign Out Without Saving" }));
    browserAsks(); // a download link, say: the one-time agreement is spent on it
    await finish(() => answers[0].resolve(new Response("ok")));
    expect(posted()).toHaveLength(1);
    expect(asked).toEqual([false]);
  });

  it("a second press on the now-unsaved page opens no question: the first press stands", async () => {
    page();
    pressSignOutFromTheBox();
    fireEvent.input(screen.getByLabelText("Title"), { target: { value: "more" } });
    fireEvent.click(signOut());
    expect(screen.queryByRole("dialog")).toBeNull();
    await finish(() => answers[0].resolve(new Response("ok")));
    expect(posted()).toHaveLength(1);
  });
});

describe("the rules a press goes by", () => {
  it("two presses of Sign Out Without Saving before the page draws again are one sign-out", async () => {
    function Dirty() {
      useUnsavedGuard("dirty", true);
      return null;
    }
    render(
      <>
        <Page />
        <Dirty />
      </>,
    );
    void fetch("/api/notes/7", { method: "PATCH" });
    fireEvent.click(signOut());
    const confirm = screen.getByRole("button", { name: "Sign Out Without Saving" });
    act(() => {
      confirm.click();
      confirm.click();
    });
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
    expect(posted()).toHaveLength(1);
  });

  it("a page with a flush and nothing to send is held for a moment, and the words say only that it is signing out", async () => {
    vi.useFakeTimers();
    const flush = vi.fn();
    const Holder = () => (useEffect(() => onBeforeSignOut(flush), []), null);
    render(
      <>
        <Page />
        <Holder />
      </>,
    );
    fireEvent.click(signOut());
    await act(async () => vi.advanceTimersByTimeAsync(SAVE_SETTLE_MS - 1));
    expect(flush).toHaveBeenCalledTimes(1);
    expect(posted()).toEqual([]);
    expect(signOut().textContent).toBe("Signing Out…");
    expect(screen.getByRole("status").textContent).toBe("Signing out.");
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(posted()).toHaveLength(1);
  });

  it("a flush that returns nothing and sends its save a step later is still waited for", async () => {
    const Holder = () => (
      useEffect(
        () =>
          onBeforeSignOut(() => {
            void Promise.resolve().then(() => new Promise((r) => setTimeout(r, 30))).then(() => fetch("/api/workbench", { method: "PUT" }));
          }),
        [],
      ),
      null
    );
    render(
      <>
        <Page />
        <Holder />
      </>,
    );
    fireEvent.click(signOut());
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
    expect(log).toEqual(["save sent"]);
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
    expect(log).toEqual(["save sent", "sign-out posted to /auth/sign-out"]);
  });

  it("a second wait begun before the first one's busy time is up is not cut short by it", async () => {
    vi.useFakeTimers();
    render(<Page />);
    pressSignOutFromTheBox();
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => vi.advanceTimersByTimeAsync(SETTLE));
    expect(posted()).toHaveLength(1);
    // The page stayed (the browser's Stop). Eight seconds on, another save and another press.
    await act(async () => vi.advanceTimersByTimeAsync(8000));
    void fetch("/api/notes/7", { method: "PATCH" });
    fireEvent.click(signOut());
    await act(async () => vi.advanceTimersByTimeAsync(SIGN_OUT_RESUME_GRACE_MS - 8000 + 100)); // the first timer fires in here
    expect(signOut().getAttribute("aria-busy")).toBe("true");
    expect(posted()).toHaveLength(1);
  });

  it("the busy time's end after the header has gone changes nothing and complains of nothing", async () => {
    vi.useFakeTimers();
    const complained = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = render(<Page />);
    pressSignOutFromTheBox();
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => vi.advanceTimersByTimeAsync(SETTLE));
    unmount();
    await act(async () => vi.advanceTimersByTimeAsync(SIGN_OUT_RESUME_GRACE_MS));
    expect(complained).not.toHaveBeenCalled();
  });

  it("puts the count back on at the press when something replaced the page's fetch", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(<Page />);
    window.fetch = server as unknown as typeof fetch;
    fireEvent.click(signOut());
    expect(window.fetch).not.toBe(server);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

// A reload during the wait can be answered before the sign-out sent as the
// page went is handled: the page comes back signed in, to the eye.
describe("a page that comes straight back after the sign-out was sent as it went", () => {
  beforeEach(() => window.sessionStorage.clear());

  it("the going page leaves a mark, and the page that comes back asks at once and forgets it", async () => {
    vi.stubGlobal("navigator", { ...navigator, sendBeacon: () => true });
    const first = render(<Page />);
    pressSignOutFromTheBox();
    window.dispatchEvent(new Event("pagehide"));
    expect(Number(window.sessionStorage.getItem(SIGNED_OUT_AS_PAGE_WENT_KEY))).toBeGreaterThan(0);
    for (const answer of answers) answer.resolve(new Response("ok"));
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
    first.unmount();

    resetSigningOutForTests(); // a page that came back is a new page: it never sent a sign-out
    server.mockClear();
    answers.length = 0;
    render(<SessionWatch sessionUrl="/api/auth/session" />);
    expect(server).toHaveBeenCalledTimes(1);
    expect(String(server.mock.calls[0][0])).toMatch(/^\/api\/auth\/session\?/); // marked: it is not the person's activity
    expect(window.sessionStorage.getItem(SIGNED_OUT_AS_PAGE_WENT_KEY)).toBeNull();
    await act(async () => answers[0].resolve(new Response("null")));
    expect(screen.getByRole("alertdialog", { name: "You’ve been signed out" })).toBeTruthy();
  });

  it("an old mark is forgotten without a question, and no mark means no question", () => {
    window.sessionStorage.setItem(SIGNED_OUT_AS_PAGE_WENT_KEY, String(Date.now() - 61_000));
    render(<SessionWatch sessionUrl="/api/auth/session" />);
    expect(server).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(SIGNED_OUT_AS_PAGE_WENT_KEY)).toBeNull();
    cleanup();
    render(<SessionWatch sessionUrl="/api/auth/session" />);
    expect(server).not.toHaveBeenCalled();
  });
});

// Closing the tab during the wait. The browser's "Leave site?" stops the page
// while it is up, and the sign-out with it: left unanswered the person stays
// signed in; answered late, the overdue wait and the closing tab can lose the
// post between them. So the leave is agreed for the whole wait.
describe("the browser's leave prompt during the wait", () => {
  const browserAsks = () => {
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    return leave.defaultPrevented;
  };
  function Dirty({ on = true }: { on?: boolean }) {
    useUnsavedGuard("dirty", on);
    return null;
  }
  function Later() {
    const [dirty, setDirty] = useState(false);
    useUnsavedGuard("later", dirty);
    return <input aria-label="Title" onInput={() => setDirty(true)} />;
  }
  const withEditor = () =>
    render(
      <>
        <Page />
        <Later />
      </>,
    );
  const typeOn = () => fireEvent.input(screen.getByLabelText("Title"), { target: { value: "more" } });

  it("is not shown from the press to the post, however often the browser would ask", async () => {
    withEditor();
    expect(browserAsks()).toBe(false); // nothing unsaved yet
    pressSignOutFromTheBox();
    typeOn();
    expect(browserAsks()).toBe(false);
    expect(browserAsks()).toBe(false); // not a one-time agreement: every leave during the wait
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
    expect(posted()).toHaveLength(1);
    expect(browserAsks()).toBe(false); // nor in the moments after the post
  });

  it("is shown again on a page that stayed, once it is itself again", async () => {
    vi.useFakeTimers();
    withEditor();
    pressSignOutFromTheBox();
    typeOn();
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => vi.advanceTimersByTimeAsync(SETTLE));
    await act(async () => vi.advanceTimersByTimeAsync(SIGN_OUT_RESUME_GRACE_MS));
    expect(browserAsks()).toBe(true);
    expect(browserAsks()).toBe(true);
  });

  it("is shown as ever while the question about unsaved changes is up, and after Keep Editing", () => {
    render(
      <>
        <Page />
        <Dirty />
      </>,
    );
    void fetch("/api/notes/7", { method: "PATCH" });
    fireEvent.click(signOut());
    expect(browserAsks()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Keep Editing" }));
    expect(browserAsks()).toBe(true);
  });

  it("is shown as ever on a page where Sign Out was never pressed", () => {
    render(
      <>
        <Page />
        <Dirty />
      </>,
    );
    void fetch("/api/notes/7", { method: "PATCH" });
    expect(browserAsks()).toBe(true);
  });

  it("ends when the header is taken off the page during the wait and the form of its own has gone", async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {});
    const { rerender } = withEditor();
    pressSignOutFromTheBox();
    rerender(
      <>
        <NotesBox />
        <Later />
      </>,
    );
    typeOn();
    expect(browserAsks()).toBe(false);
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => vi.advanceTimersByTimeAsync(SETTLE + SIGN_OUT_RESUME_GRACE_MS));
    expect(browserAsks()).toBe(true);
  });

  it("ends when a page's flush throws", async () => {
    vi.useFakeTimers();
    const Thrower = () => (
      useEffect(
        () =>
          onBeforeSignOut(() => {
            throw new Error("the page's own fault");
          }),
        [],
      ),
      null
    );
    render(
      <>
        <Page />
        <Later />
        <Thrower />
      </>,
    );
    fireEvent.click(signOut());
    typeOn();
    expect(browserAsks()).toBe(false);
    await act(async () => vi.advanceTimersByTimeAsync(SETTLE + SIGN_OUT_RESUME_GRACE_MS));
    expect(posted()).toHaveLength(1);
    expect(browserAsks()).toBe(true);
  });

  it("a second wait keeps it agreed when the first one's time is up", async () => {
    vi.useFakeTimers();
    withEditor();
    pressSignOutFromTheBox();
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => vi.advanceTimersByTimeAsync(SETTLE));
    await act(async () => vi.advanceTimersByTimeAsync(8000));
    void fetch("/api/notes/7", { method: "PATCH" });
    fireEvent.click(signOut());
    typeOn();
    await act(async () => vi.advanceTimersByTimeAsync(SIGN_OUT_RESUME_GRACE_MS - 8000 + 100)); // the first wait's end is in here
    expect(browserAsks()).toBe(false);
  });
});

// The agreement is for the leave that follows at once. One that did not
// happen must not let a later edit go without a question.
describe("a sign-out that did not go", () => {
  const browserAsks = () => {
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    return leave.defaultPrevented;
  };
  function Dirty() {
    useUnsavedGuard("dirty", true);
    return null;
  }
  const cancel = (e: Event) => e.preventDefault(); // a hub's own listener
  afterEach(() => document.removeEventListener("submit", cancel));

  it("cancelled by a hub's listener after a wait: the button is itself again and the next leave is asked about", async () => {
    document.addEventListener("submit", cancel);
    const { rerender } = render(<Page />);
    pressSignOutFromTheBox();
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
    expect(signOut().getAttribute("aria-busy")).toBeNull();
    rerender(
      <>
        <Page />
        <Dirty />
      </>,
    );
    expect(browserAsks()).toBe(true);
    const beacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { ...navigator, sendBeacon: beacon });
    window.dispatchEvent(new Event("pagehide"));
    expect(beacon).not.toHaveBeenCalled(); // nor is a sign-out sent as that page goes later
  });

  it("cancelled by a hub's listener: the next press on an unsaved page asks its question at once", async () => {
    document.addEventListener("submit", cancel);
    const { rerender } = render(<Page />);
    pressSignOutFromTheBox();
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => new Promise((r) => setTimeout(r, SETTLE)));
    rerender(
      <>
        <Page />
        <Dirty />
      </>,
    );
    fireEvent.click(signOut()); // well inside the ten seconds a sign-out is taken to be on its way
    expect(screen.getByRole("dialog", { name: "Sign out without saving?" })).toBeTruthy();
  });

  it("Sign Out Without Saving, then a wait, on a page that stayed: the agreement nothing used is taken back", async () => {
    vi.useFakeTimers();
    render(
      <>
        <Page />
        <Dirty />
      </>,
    );
    void fetch("/api/notes/7", { method: "PATCH" });
    fireEvent.click(signOut());
    fireEvent.click(screen.getByRole("button", { name: "Sign Out Without Saving" }));
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => vi.advanceTimersByTimeAsync(SETTLE));
    expect(posted()).toHaveLength(1);
    await act(async () => vi.advanceTimersByTimeAsync(SIGN_OUT_RESUME_GRACE_MS)); // the page stayed
    expect(browserAsks()).toBe(true);
  });

  it("cancelled by a hub's listener after Sign Out Without Saving: the next leave is asked about", () => {
    document.addEventListener("submit", cancel);
    render(
      <>
        <Page />
        <Dirty />
      </>,
    );
    fireEvent.click(signOut());
    fireEvent.click(screen.getByRole("button", { name: "Sign Out Without Saving" }));
    expect(browserAsks()).toBe(true);
  });

  it("a page with nothing guarded when the post went, still here later: an editor opened then is guarded", async () => {
    vi.useFakeTimers();
    const { rerender } = render(<Page />);
    pressSignOutFromTheBox();
    await act(async () => answers[0].resolve(new Response("ok")));
    await act(async () => vi.advanceTimersByTimeAsync(SETTLE));
    expect(posted()).toHaveLength(1);
    await act(async () => vi.advanceTimersByTimeAsync(SIGN_OUT_RESUME_GRACE_MS)); // the page stayed
    rerender(
      <>
        <Page />
        <Dirty />
      </>,
    );
    expect(browserAsks()).toBe(true);
  });

  it("Sign Out Without Saving with nothing to wait for, on a page that stayed: the agreement lapses", async () => {
    vi.useFakeTimers();
    function Editor() {
      const [on, setOn] = useState(true);
      useUnsavedGuard("editor", on);
      return (
        <button type="button" onClick={() => setOn((was) => !was)}>
          Toggle
        </button>
      );
    }
    resetUnsavedGuard();
    render(
      <>
        <SignOutForm />
        <Editor />
      </>,
    );
    fireEvent.click(signOut());
    fireEvent.click(screen.getByRole("button", { name: "Sign Out Without Saving" }));
    await act(async () => vi.advanceTimersByTimeAsync(SIGN_OUT_RESUME_GRACE_MS));
    expect(browserAsks()).toBe(true);
  });
});

describe("holdLeaveAgreed", () => {
  const browserAsks = () => {
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    return leave.defaultPrevented;
  };
  function Dirty() {
    useUnsavedGuard("dirty", true);
    return null;
  }

  it("is counted: released twice by one holder, another holder's agreement still stands", () => {
    render(<Dirty />);
    expect(browserAsks()).toBe(true);
    const first = holdLeaveAgreed();
    const second = holdLeaveAgreed();
    first();
    first(); // a second release by the same holder is nothing
    expect(browserAsks()).toBe(false);
    second();
    expect(browserAsks()).toBe(true);
    const third = holdLeaveAgreed(); // and the count has not gone below nothing
    expect(browserAsks()).toBe(false);
    third();
    expect(browserAsks()).toBe(true);
  });
});
