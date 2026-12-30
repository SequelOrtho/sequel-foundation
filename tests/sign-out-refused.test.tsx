// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIGN_OUT_SAVE_WAIT_MS, SessionWatch, SignOutForm, onBeforeSignOut, onSessionMessage, trackSave } from "../session";
import { resetSigningOutForTests } from "../session/channel";
import { endSignOutWaitsForTests } from "../session/SignOutForm";
import { SAVE_LAPSE_MS, SAVE_SETTLE_MS, resetSavesForTests, savesFailed } from "../session/saves";
import { SIGN_OUT_FORM_ATTR, SIGN_OUT_RESUME_GRACE_MS, UnreadBadge, resetUnreadBadgeForTests } from "../ui/UnreadBadge";
import { readRememberedRaw, writeRememberedRaw } from "../ui/remembered-view";
import { resetUnsavedGuard, useUnsavedGuard } from "../ui/unsaved-guard";

// A Sign Out the person pressed is called off when a save is refused or fails
// during its wait (v0.58.6; the owner's ruling is quoted in
// session/SignOutForm.tsx). The wrong version signed the person out over the
// refusal: the page that would have said so was gone, and so was the edit.

const CALLED_OFF = ["You are still signed in", "The hub refused or did not confirm a save on this page, so Sign Out stopped. Check the page, then sign out again.", "Back to the Page", "Sign Out Without Saving"];
const ORDINARY = ["Sign out without saving?", "Your changes on this page have not been saved. If you sign out now they are lost.", "Keep Editing", "Sign Out Without Saving"];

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

const posted: string[] = [];
const answers: { resolve: (res: Response) => void; reject: (reason: unknown) => void }[] = [];
const server = vi.fn((_input: unknown, _init?: unknown) => new Promise<Response>((resolve, reject) => answers.push({ resolve, reject })));
const beacon = vi.fn((_url: string) => true);
const otherTab = vi.fn();
const flush = vi.fn();
let stopOtherTab: () => void;
const undo: (() => void)[] = [];
const onSubmit = (e: Event) => void posted.push((e.target as HTMLFormElement).getAttribute("action")!);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-28T15:00:00Z"));
  FakeChannel.all.clear();
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  vi.stubGlobal("fetch", server);
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { sendBeacon: beacon }));
  sessionStorage.clear();
  resetSavesForTests();
  resetUnsavedGuard();
  resetSigningOutForTests();
  resetUnreadBadgeForTests();
  posted.length = 0;
  answers.length = 0;
  for (const mock of [server, beacon, otherTab, flush]) mock.mockReset();
  beacon.mockReturnValue(true);
  server.mockImplementation(() => new Promise<Response>((resolve, reject) => answers.push({ resolve, reject })));
  stopOtherTab = onSessionMessage(otherTab);
  document.addEventListener("submit", onSubmit);
});
afterEach(async () => {
  for (const { resolve } of answers) resolve(new Response("ok"));
  await pass(SIGN_OUT_SAVE_WAIT_MS + SIGN_OUT_RESUME_GRACE_MS);
  endSignOutWaitsForTests();
  cleanup();
  for (const off of undo.splice(0)) off();
  stopOtherTab();
  document.removeEventListener("submit", onSubmit);
  resetSavesForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const answer = (n: number, status: number) => act(async () => answers[n].resolve(new Response(null, { status })));
const lose = (n: number) => act(async () => answers[n].reject(new TypeError("Failed to fetch")));
const button = (name: string) => screen.getByRole("button", { name });
/** The browser's order: the press takes the focus (which leaves the box), then clicks. */
const press = (name: string) =>
  act(async () => {
    const b = button(name);
    b.focus();
    fireEvent.click(b);
  });
const save = (path = "/api/other") => act(async () => void window.fetch(path, { method: "POST" }).catch(() => {}));
const browserAsks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const leavePage = () => act(async () => void window.dispatchEvent(new Event("pagehide")));
/** The dialog as a person meets it: its name, its description, its two buttons. */
function dialog(): (string | null | undefined)[] | null {
  const el = screen.queryByRole("dialog");
  if (!el) return null;
  const by = (attr: string) => document.getElementById(el.getAttribute(attr)!)?.textContent;
  return [by("aria-labelledby"), by("aria-describedby"), ...[...el.querySelectorAll("button")].map((b) => b.textContent).filter((t) => t !== "✕")];
}

/** A box that saves as it is left; refused, it puts the focus back on itself, as a hub's may. */
function NotesBox({ refocus = false }: { refocus?: boolean }) {
  return (
    <textarea
      aria-label="Notes"
      onBlur={(e) => {
        const box = e.currentTarget;
        void window.fetch("/api/notes/7", { method: "PATCH", body: box.value }).then(
          (res) => void (refocus && !res.ok && box.focus()),
          () => {},
        );
      }}
    />
  );
}
function Editor() {
  const [text, setText] = useState("");
  useUnsavedGuard("editor", text !== "");
  return <input aria-label="Title" value={text} onChange={(e) => setText(e.target.value)} />;
}
const type = (label: string, value: string) => act(async () => void fireEvent.change(screen.getByLabelText(label), { target: { value } }));
function Page({ children }: { children?: ReactNode }) {
  return (
    <>
      <SessionWatch sessionUrl={null} />
      <SignOutForm />
      {children}
    </>
  );
}
async function leaveTheBoxAndPress() {
  const box = screen.getByLabelText("Notes");
  await act(async () => box.focus());
  await type("Notes", "after");
  await press("Sign Out");
  expect(button("Signing Out…")).toBeTruthy();
}
/** Nothing was sent, to the server or to the other tabs, and the button is itself again under the dialog. */
async function calledOff() {
  expect(dialog()).toEqual(CALLED_OFF);
  const out = button("Sign Out");
  expect(out.getAttribute("aria-busy")).toBeNull();
  expect(out.getAttribute("aria-disabled")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("");
  await pass(SIGN_OUT_SAVE_WAIT_MS + SIGN_OUT_RESUME_GRACE_MS);
  expect([posted, beacon.mock.calls, otherTab.mock.calls]).toEqual([[], [], []]);
}

describe("a save refused or failed while a pressed Sign Out waits for it", () => {
  it.each([400, 403, 404, 409, 422, 429, 500, 503])("answered %s: called off, once the page has had its quiet time", async (status) => {
    writeRememberedRaw("list", '"mine"');
    document.title = "Notes";
    render(<Page><UnreadBadge count={3} /><NotesBox /></Page>);
    const title = document.title;
    expect(title).toContain("3");
    await leaveTheBoxAndPress();
    await answer(0, status);
    await pass(SAVE_SETTLE_MS - 1);
    expect(dialog()).toBeNull(); // the page says its own words first
    expect(button("Signing Out…")).toBeTruthy();
    await pass(1);
    await calledOff();
    expect(readRememberedRaw("list")).toBe('"mine"');
    expect(document.title).toBe(title);
  });

  it.each([200, 204, 303])("answered %s: signed out, no dialog", async (status) => {
    render(<Page><NotesBox /></Page>);
    await leaveTheBoxAndPress();
    await answer(0, status);
    await pass(SAVE_SETTLE_MS);
    expect(posted).toEqual(["/auth/sign-out"]);
    expect(dialog()).toBeNull();
  });

  it("the request fails with no answer: called off", async () => {
    render(<Page><NotesBox /></Page>);
    await leaveTheBoxAndPress();
    await lose(0);
    await pass(SAVE_SETTLE_MS);
    await calledOff();
  });

  it.each<[string, () => Promise<unknown>]>([
    ["rejects", () => Promise.reject(new Error("no"))],
    ["answers { ok: false }", () => Promise.resolve({ ok: false })],
  ])("a tracked save that %s: called off", async (_, outcome) => {
    render(<Page />);
    trackSave(new Promise((r) => setTimeout(r, 1000)).then(outcome)).catch(() => {});
    await press("Sign Out");
    await pass(1000 + SAVE_SETTLE_MS);
    await calledOff();
  });

  it.each<[string, () => unknown]>([
    ["throws", () => { throw new Error("the page's own fault"); }],
    ["rejects", () => Promise.reject(new Error("no"))],
    ["answers { ok: false }", async () => ({ ok: false })],
  ])("a flush that %s: called off, for the edit it held was not sent", async (_, sends) => {
    undo.push(onBeforeSignOut(sends));
    render(<Page />);
    await press("Sign Out");
    await pass(SAVE_SETTLE_MS);
    await calledOff();
  });

  it.each([
    ["the refusal first", [[0, 409], [1, 200]]],
    ["the refusal last", [[1, 200], [0, 409]]],
  ])("two saves, %s: called off when both are answered, not before", async (_, order) => {
    render(<Page />);
    await save();
    await save();
    await press("Sign Out");
    await answer(order[0][0], order[0][1]);
    await pass(1000);
    expect(dialog()).toBeNull();
    expect(button("Signing Out…")).toBeTruthy();
    await answer(order[1][0], order[1][1]);
    await pass(SAVE_SETTLE_MS);
    await calledOff();
  });

  it("one refused and one never answered: called off at five seconds, not before", async () => {
    render(<Page />);
    await save();
    await save();
    await press("Sign Out");
    await answer(0, 409);
    await pass(SIGN_OUT_SAVE_WAIT_MS - 1);
    expect(dialog()).toBeNull();
    await pass(1);
    await calledOff();
  });

  it("a save older than thirty seconds, refused while the press waits for another: called off", async () => {
    render(<Page />);
    await save();
    await pass(SAVE_LAPSE_MS + 1);
    await save();
    await press("Sign Out");
    await answer(0, 409);
    await answer(1, 200);
    await pass(SAVE_SETTLE_MS);
    await calledOff();
  });
});

// The session has ended: "You are still signed in" would be false, and the page would stay up for the next person.
describe("a save answered 401 in the wait: signed out as before, with no dialog", () => {
  async function postedWithNoDialog() {
    await pass(SAVE_SETTLE_MS);
    expect(posted).toEqual(["/auth/sign-out"]);
    expect(otherTab).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  }

  it("a box that saves as it is left", async () => {
    render(<Page><NotesBox /></Page>);
    await leaveTheBoxAndPress();
    await answer(0, 401);
    await postedWithNoDialog();
  });

  it("a flush that throws on its own 401, which counts as a second failure", async () => {
    undo.push(onBeforeSignOut(async () => {
      const res = await window.fetch("/api/workbench", { method: "PUT" });
      if (!res.ok) throw new Error("not saved");
    }));
    render(<Page />);
    await press("Sign Out");
    await answer(0, 401);
    expect(savesFailed()).toBe(2);
    await postedWithNoDialog();
  });

  it.each([[409, 401], [401, 409]])("two saves, answered %s and then %s", async (first, second) => {
    render(<Page />);
    await save();
    await save();
    await press("Sign Out");
    await answer(0, first);
    await answer(1, second);
    await postedWithNoDialog();
  });

  it("one answered 401 before the press does not excuse a later refusal", async () => {
    render(<Page />);
    await save();
    await answer(0, 401);
    await save();
    await press("Sign Out");
    await answer(1, 409);
    await pass(SAVE_SETTLE_MS);
    await calledOff();
  });
});

// ADOPTING.md "Sign Out waits for a save", item 3: the promise is all that is known of such a save.
describe("what a tracked save gives back", () => {
  async function tracked(outcome: () => unknown) {
    render(<Page />);
    trackSave(new Promise((r) => setTimeout(r, 500)).then(outcome)).catch(() => {});
    await press("Sign Out");
    await pass(500 + SAVE_SETTLE_MS);
  }
  const signedOut = () => {
    expect(posted).toEqual(["/auth/sign-out"]);
    expect(dialog()).toBeNull();
  };

  it.each<[string, () => unknown]>([
    ["the Response", () => new Response(null, { status: 401 })],
    ["{ ok: false, status: 401 }", () => ({ ok: false, status: 401 })],
  ])("as documented, a 401 as %s: signed out, no dialog", async (_, outcome) => {
    await tracked(outcome);
    signedOut();
  });

  it.each<[string, () => unknown]>([
    ["the Response", () => new Response(null, { status: 409 })],
    ["{ ok: false, status: 409 }", () => ({ ok: false, status: 409 })],
  ])("as documented, a 409 as %s: called off", async (_, outcome) => {
    await tracked(outcome);
    await calledOff();
  });

  it("as documented, a whole save with its path ignored is counted once, by its last attempt", async () => {
    render(<><SessionWatch sessionUrl={null} ignoreSavePaths={["/api/notes"]} /><SignOutForm /></>);
    void trackSave((async () => {
      const first = await window.fetch("/api/notes", { method: "PUT" });
      return first.ok ? first : window.fetch("/api/notes", { method: "PUT" });
    })());
    await press("Sign Out");
    await answer(0, 500);
    await pass(1000);
    expect(posted).toEqual([]); // the second attempt is waited for
    await answer(1, 200);
    await pass(SAVE_SETTLE_MS);
    signedOut();
  });

  it("THE SHAPE THE DOCS WARN ABOUT, a refusal it swallowed: read as saved, signed out with nobody told", async () => {
    await tracked(() => undefined);
    signedOut();
  });

  it("THE SHAPE THE DOCS WARN ABOUT, a 401 without its status: an ordinary failure, so the dialog shows over an ended session", async () => {
    await tracked(() => ({ ok: false }));
    await calledOff();
  });
});

describe("what does not call it off", () => {
  it("a save refused before the press", async () => {
    render(<Page />);
    await save();
    await answer(0, 409);
    await save();
    await press("Sign Out");
    await answer(1, 200);
    await pass(SAVE_SETTLE_MS);
    expect(posted).toEqual(["/auth/sign-out"]);
  });

  it("a read, a call to another site or an ignored path refused in the wait", async () => {
    render(<><SessionWatch sessionUrl={null} ignoreSavePaths={["/api/ask"]} /><SignOutForm /></>);
    await save(); // 0: what the press waits for
    await press("Sign Out");
    await act(async () => void window.fetch("/api/alerts")); // 1
    await save("https://elsewhere.example/api/things"); // 2
    await save("/api/ask"); // 3
    for (const n of [1, 2, 3]) await answer(n, 500);
    await answer(0, 200);
    await pass(SAVE_SETTLE_MS);
    expect(posted).toEqual(["/auth/sign-out"]);
    expect(dialog()).toBeNull();
  });

  it("Sign Out Without Saving, with a save refused in its wait", async () => {
    render(<Page><Editor /></Page>);
    await type("Title", "words");
    await save();
    await press("Sign Out");
    expect(dialog()).toEqual(ORDINARY);
    await press("Sign Out Without Saving");
    expect(posted).toEqual([]);
    await answer(0, 409);
    await pass(SAVE_SETTLE_MS);
    expect(posted).toEqual(["/auth/sign-out"]);
    expect(dialog()).toBeNull();
  });

  // Sign Out Anyway: sign-out-saving.test.tsx.

  it("a Sign Out finished by a save under its question is called off as before, with no dialog", async () => {
    function Sending() {
      const [sending, setSending] = useState(false);
      useUnsavedGuard("sending", sending, { saving: sending });
      return <button onClick={() => { setSending(true); void window.fetch("/api/entry", { method: "POST" }).then(() => setSending(false)); }}>Send</button>;
    }
    undo.push(onBeforeSignOut(() => { throw new Error("the page's own fault"); }));
    render(<Page><Sending /></Page>);
    await press("Send");
    await press("Sign Out");
    await answer(0, 200);
    await pass(SIGN_OUT_SAVE_WAIT_MS + SIGN_OUT_RESUME_GRACE_MS);
    expect(posted).toEqual([]);
    expect(dialog()).toBeNull();
  });
});

describe("the dialog's two ways", () => {
  it("Sign Out Without Saving is the way out of a page that sends a refused edit again at every press", async () => {
    undo.push(onBeforeSignOut(() => {
      flush();
      return window.fetch("/api/workbench", { method: "PUT" });
    }));
    render(<Page />);
    for (const n of [0, 1]) {
      await press("Sign Out");
      await answer(n, 403);
      await pass(SAVE_SETTLE_MS);
      expect(dialog()).toEqual(CALLED_OFF);
      if (n === 0) await press("Back to the Page");
    }
    expect(flush).toHaveBeenCalledTimes(2);
    expect(posted).toEqual([]);
    const go = button("Sign Out Without Saving");
    expect(go.hasAttribute(SIGN_OUT_FORM_ATTR)).toBe(true);
    await press("Sign Out Without Saving");
    expect(dialog()).toBeNull();
    expect(posted).toEqual(["/auth/sign-out"]);
    expect(flush).toHaveBeenCalledTimes(2); // the edit is dropped, not sent again
    await pass(SIGN_OUT_SAVE_WAIT_MS);
    expect(posted).toHaveLength(1);
  });

  it("it waits for a save already sent, and is not called off when that is refused; the browser does not ask", async () => {
    render(<Page><Editor /></Page>);
    await save();
    await save();
    await press("Sign Out");
    await type("Title", "words");
    await answer(0, 409);
    await pass(SIGN_OUT_SAVE_WAIT_MS);
    expect(dialog()).toEqual(CALLED_OFF);
    await press("Sign Out Without Saving");
    expect(button("Signing Out…")).toBeTruthy();
    expect(browserAsks()).toBe(false);
    await answer(1, 409);
    await pass(SAVE_SETTLE_MS);
    expect(posted).toEqual(["/auth/sign-out"]);
    expect(dialog()).toBeNull();
  });

  it.each(["Back to the Page", "Close", "Escape"])("%s closes it, sends nothing, and puts the focus back on Sign Out", async (way) => {
    render(<Page><NotesBox /></Page>);
    await leaveTheBoxAndPress();
    await answer(0, 409);
    await pass(SAVE_SETTLE_MS);
    if (way === "Escape") await act(async () => void fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true })));
    else await press(way);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(button("Sign Out"));
    await pass(SIGN_OUT_SAVE_WAIT_MS + SIGN_OUT_RESUME_GRACE_MS);
    expect([posted, beacon.mock.calls]).toEqual([[], []]);
  });

  it("a click beside it leaves it open", async () => {
    render(<Page><NotesBox /></Page>);
    await leaveTheBoxAndPress();
    await answer(0, 409);
    await pass(SAVE_SETTLE_MS);
    const el = screen.getByRole("dialog");
    await act(async () => {
      fireEvent.pointerDown(el);
      fireEvent.click(el);
    });
    expect(dialog()).toEqual(CALLED_OFF);
  });

  it("opens with the focus on its title: an Enter pressed again as it opens is on no button", async () => {
    render(<Page><NotesBox /></Page>);
    await leaveTheBoxAndPress();
    await answer(0, 409);
    await pass(SAVE_SETTLE_MS);
    const title = screen.getByRole("heading", { name: CALLED_OFF[0] });
    expect(document.activeElement).toBe(title);
    expect(title.closest("button, a")).toBeNull();
    expect(title.tabIndex).toBe(-1);
  });

  it("the focus goes back to the refused field when the page had put it there", async () => {
    render(<Page><NotesBox refocus /></Page>);
    await leaveTheBoxAndPress();
    await answer(0, 422);
    await pass(SAVE_SETTLE_MS);
    await press("Back to the Page");
    expect(document.activeElement).toBe(screen.getByLabelText("Notes"));
  });

  describe("the next press is a first press", () => {
    async function backOnThePage() {
      render(<Page><Editor /></Page>);
      await save();
      await press("Sign Out");
      await answer(0, 409);
      await pass(SAVE_SETTLE_MS);
      await press("Back to the Page");
    }
    it("with nothing under way it goes in the click", async () => {
      await backOnThePage();
      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      await act(async () => void button("Sign Out").dispatchEvent(click));
      expect(click.defaultPrevented).toBe(false);
      expect(posted).toEqual(["/auth/sign-out"]);
    });
    it("with a save under way it waits, and goes when that one is saved", async () => {
      await backOnThePage();
      await save();
      await press("Sign Out");
      expect(posted).toEqual([]);
      await answer(1, 200);
      await pass(SAVE_SETTLE_MS);
      expect(posted).toEqual(["/auth/sign-out"]);
    });
    it("on an unsaved page it asks the ordinary question", async () => {
      await backOnThePage();
      await type("Title", "words");
      await press("Sign Out");
      expect(dialog()).toEqual(ORDINARY);
    });
  });
});

describe("the page goes", () => {
  const MARKED = "/auth/sign-out?page-went=1";

  it.each<[string, () => Promise<void>]>([
    ["before any answer", async () => {}],
    ["after a refusal", () => answer(0, 409)],
    ["after a refusal, late in the quiet time", async () => { await answer(0, 409); await pass(SAVE_SETTLE_MS - 1); }],
  ])("during the wait, %s: the sign-out is sent as it goes, once", async (_, first) => {
    render(<Page><NotesBox /></Page>);
    await leaveTheBoxAndPress();
    await first();
    await leavePage();
    await leavePage();
    expect(beacon.mock.calls).toEqual([[MARKED]]);
    expect(otherTab).toHaveBeenCalledTimes(1);
  });

  it("and the page aborts its own save as it goes, heard before Sign Out's listener: still sent, once", async () => {
    // A browser runs what is waiting between two listeners of one event, so the aborted save
    // has already failed when Sign Out's listener is called. jsdom does not: one at a time here.
    const heard: EventListener[] = [];
    const add = window.addEventListener.bind(window);
    vi.spyOn(window, "addEventListener").mockImplementation((type: string, listener: unknown, options?: unknown) => {
      if (type === "pagehide") heard.push(listener as EventListener);
      add(type, listener as EventListener, options as AddEventListenerOptions);
    });
    window.addEventListener("pagehide", () => answers[0].reject(new DOMException("aborted", "AbortError")), { once: true });
    render(<Page><NotesBox /></Page>);
    await leaveTheBoxAndPress();
    expect(heard.length).toBeGreaterThan(1);
    for (const listener of heard) await act(async () => listener(new Event("pagehide")));
    expect(savesFailed()).toBe(1);
    expect(beacon.mock.calls).toEqual([[MARKED]]);
  });

  // The next page can take longer to come than the wait, so there may be no pagehide in it at all.
  describe("begins to go in the wait, and the next page is slow to come", () => {
    const begins = () => act(async () => void window.dispatchEvent(new Event("beforeunload", { cancelable: true })));

    it("and the page aborts its save as the leave begins, heard before or after Sign Out's listener: signed out as before", async () => {
      const heard: [EventListener, boolean][] = [];
      const add = window.addEventListener.bind(window);
      vi.spyOn(window, "addEventListener").mockImplementation((type: string, listener: unknown, options?: unknown) => {
        if (type === "beforeunload") heard.push([listener as EventListener, options === true]);
        add(type, listener as EventListener, options as AddEventListenerOptions);
      });
      window.addEventListener("beforeunload", () => answers[0].reject(new DOMException("aborted", "AbortError")), { once: true });
      render(<Page><NotesBox /></Page>);
      await leaveTheBoxAndPress();
      // As a browser does it: capturing listeners first, and what is waiting runs between two of them.
      const inOrder = [...heard.filter(([, capture]) => capture), ...heard.filter(([, capture]) => !capture)];
      expect(inOrder.length).toBeGreaterThan(1);
      for (const [listener] of inOrder) await act(async () => listener(new Event("beforeunload")));
      expect(savesFailed()).toBe(1);
      await pass(SAVE_SETTLE_MS);
      expect(posted).toEqual(["/auth/sign-out"]);
      expect(dialog()).toBeNull();
      await leavePage();
      expect(beacon.mock.calls).toEqual([["/auth/sign-out?page-went=posted"]]); // the second of the pair, as after any held post
    });

    it.each(["is lost", "is refused"])("and the save %s after that: signed out as before", async (way) => {
      render(<Page><NotesBox /></Page>);
      await leaveTheBoxAndPress();
      await begins();
      await (way === "is lost" ? lose(0) : answer(0, 409));
      await pass(SAVE_SETTLE_MS);
      expect(posted).toEqual(["/auth/sign-out"]);
      expect(dialog()).toBeNull();
    });

    it("twice, with the save lost in between (a link pressed twice): the first one counts", async () => {
      render(<Page><NotesBox /></Page>);
      await leaveTheBoxAndPress();
      await begins();
      await lose(0);
      await begins();
      await pass(SAVE_SETTLE_MS);
      expect(posted).toEqual(["/auth/sign-out"]);
      expect(dialog()).toBeNull();
    });

    it("a refusal from before that still calls it off", async () => {
      render(<Page><NotesBox /></Page>);
      await leaveTheBoxAndPress();
      await answer(0, 409);
      await begins();
      await pass(SAVE_SETTLE_MS);
      await calledOff();
    });

    it("the next press starts afresh", async () => {
      render(<Page />);
      await save();
      await begins(); // before any press: a download, say
      await press("Sign Out");
      await answer(0, 409);
      await pass(SAVE_SETTLE_MS);
      await calledOff();
    });
  });

  it("a refusal that arrives after it has gone does not stop the post on a page the browser puts back", async () => {
    render(<Page><NotesBox /></Page>);
    await leaveTheBoxAndPress();
    await leavePage();
    await answer(0, 409);
    await pass(SAVE_SETTLE_MS);
    expect(posted).toEqual(["/auth/sign-out"]);
    expect(dialog()).toBeNull();
  });

  it("after a called-off press: nothing is sent, and the browser asks about unsaved changes again at once", async () => {
    render(<Page><Editor /></Page>);
    await save();
    await press("Sign Out");
    await type("Title", "words");
    await answer(0, 409);
    expect(browserAsks()).toBe(false); // the press is held
    await pass(SAVE_SETTLE_MS);
    expect(dialog()).toEqual(CALLED_OFF);
    expect(browserAsks()).toBe(true);
    await leavePage();
    expect(beacon).not.toHaveBeenCalled();
  });
});

describe("nobody to tell: posted, as before, with no dialog", () => {
  it("the signed-out screen is up", async () => {
    render(<Page />);
    await save();
    await press("Sign Out");
    await act(async () => new FakeChannel([...FakeChannel.all][0].name).postMessage({ type: "signed-out" }));
    expect(document.querySelector("dialog[data-conceal]")).not.toBeNull();
    await answer(0, 409);
    await pass(SAVE_SETTLE_MS);
    expect(posted).toEqual(["/auth/sign-out"]);
    expect(document.body.textContent).not.toContain(CALLED_OFF[0]);
  });

  it("the header has gone", async () => {
    const own = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {});
    const { rerender } = render(<Page><NotesBox /></Page>);
    await leaveTheBoxAndPress();
    rerender(<NotesBox />);
    await answer(0, 409);
    await pass(SAVE_SETTLE_MS);
    expect(own).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });
});

it("two Sign Out forms on the page: the one that was pressed says it", async () => {
  render(<Page><SignOutForm label="Leave" /></Page>);
  await save();
  await press("Leave");
  await answer(0, 409);
  await pass(SAVE_SETTLE_MS);
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  await press("Back to the Page");
  expect(document.activeElement).toBe(button("Leave"));
  expect(posted).toEqual([]);
});

it("DESIGN-CONVENTIONS §4 quotes the words", () => {
  const conventions = readFileSync("docs/DESIGN-CONVENTIONS.md", "utf8");
  const [title, description, stay, go] = CALLED_OFF;
  for (const quoted of [`"${title}"`, `"${description}"`, `**${stay}**`, `**${go}**`]) expect(conventions).toContain(quoted);
});
