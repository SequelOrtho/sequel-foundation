// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type FormEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIGN_OUT_SAVE_WAIT_MS, SessionWatch, SignOutForm, onBeforeSignOut } from "../session";
import { resetSigningOutForTests } from "../session/channel";
import { endSignOutWaitsForTests } from "../session/SignOutForm";
import { SAVE_SETTLE_MS, resetSavesForTests } from "../session/saves";
import { resetSessionEndForTests } from "../session/session-end";
import { SIGN_OUT_FORM_ATTR, SIGN_OUT_RESUME_GRACE_MS, resetUnreadBadgeForTests } from "../ui/UnreadBadge";
import { resetUnsavedGuard, unsavedState, useUnsavedGuard } from "../ui/unsaved-guard";

// The question while a form is being sent (v0.58.4). The wrong version: a form
// that is unsaved until its answer made Sign Out say "have not been saved" and
// "they are lost" of an entry the server was saving at that moment.

const ORDINARY_OUT = ["Sign out without saving?", "Your changes on this page have not been saved. If you sign out now they are lost.", "Keep Editing", "Sign Out Without Saving"];
const SAVING_OUT = ["Your changes are still being saved", "Wait for the answer before you sign out. If you sign out now, check afterwards whether they were saved.", "Wait", "Sign Out Anyway"];
const ORDINARY_IN = ["Sign in again without saving?", "Your changes on this page have not been saved. If you sign in again now they are lost.", "Keep Editing", "Sign In Without Saving"];
const SAVING_IN = ["Your changes are still being saved", "Wait for the answer before you sign in again. If you sign in again now, check afterwards whether they were saved.", "Wait", "Sign In Anyway"];

const posted: string[] = [];
const answers: ((res: Response) => void)[] = [];
const server = vi.fn((_input: unknown, _init?: unknown) => new Promise<Response>((resolve) => answers.push(resolve)));
const onSubmit = (e: Event) => {
  const action = (e.target as HTMLFormElement).getAttribute("action");
  if (action) posted.push(action);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-27T15:00:00Z"));
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("fetch", server);
  localStorage.clear();
  sessionStorage.clear();
  resetSavesForTests();
  resetUnsavedGuard();
  resetSigningOutForTests();
  resetUnreadBadgeForTests();
  resetSessionEndForTests();
  posted.length = 0;
  answers.length = 0;
  server.mockClear();
  document.addEventListener("submit", onSubmit);
});
afterEach(async () => {
  for (const answer of answers) answer(new Response("ok"));
  await act(async () => void (await vi.advanceTimersByTimeAsync(SIGN_OUT_SAVE_WAIT_MS + SIGN_OUT_RESUME_GRACE_MS)));
  endSignOutWaitsForTests();
  cleanup();
  document.removeEventListener("submit", onSubmit);
  resetSavesForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * A form that stays unsaved until its answer and stays editable while it sends.
 * "compare" is the wiring ADOPTING.md documents; "busy" the one it warns about;
 * "none" a form that passes nothing.
 */
type Wiring = "compare" | "busy" | "none";
function EntryForm({ wiring = "compare", guard = "entry" }: { wiring?: Wiring; guard?: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const saving = wiring === "busy" ? busy : sent !== null && text === sent;
  useUnsavedGuard(guard, text !== "", wiring === "none" ? undefined : { saving });
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setSent(text);
    setError("");
    try {
      const res = await fetch("/api/entries", { method: "POST", body: JSON.stringify({ text }) });
      if (res.ok) setText((now) => (now === text ? "" : now));
      else setError("This entry was refused.");
    } finally {
      setBusy(false);
      setSent((s) => (s === text ? null : s));
    }
  }
  return (
    <form onSubmit={submit}>
      <input aria-label="Entry" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="submit">{busy ? "Sending…" : "Send"}</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
function Other({ start = "" }: { start?: string }) {
  const [text, setText] = useState(start);
  useUnsavedGuard("other", text !== "");
  return <input aria-label="Other" value={text} onChange={(e) => setText(e.target.value)} />;
}

const LINE = 50 * 60; // seconds left: the last-hour line shows
function Page({ wiring, other, line, extra = true }: { wiring?: Wiring; other?: string; line?: boolean; extra?: boolean }) {
  return (
    <>
      <SessionWatch sessionUrl={null} secondsLeft={line ? LINE : undefined} />
      <SignOutForm />
      {extra && <EntryForm wiring={wiring} />}
      {other !== undefined && <Other start={other} />}
    </>
  );
}

const button = (name: string) => screen.getByRole("button", { name });
/** The browser's order: the press takes the focus, then clicks. */
async function press(name: string) {
  await act(async () => {
    const b = button(name);
    b.focus();
    fireEvent.click(b);
  });
}
async function typeAndSend() {
  fireEvent.change(screen.getByLabelText("Entry"), { target: { value: "typed" } });
  await press("Send");
}
const answer = (n: number, status: number) => act(async () => answers[n](new Response("{}", { status })));
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** The question as a person meets it: its name, its description, its two buttons. */
function question(): (string | null | undefined)[] | null {
  const dialog = screen.queryByRole("dialog");
  if (!dialog) return null;
  const by = (attr: string) => document.getElementById(dialog.getAttribute(attr)!)?.textContent;
  const buttons = [...dialog.querySelectorAll("button")].map((b) => b.textContent).filter((t) => t !== "✕");
  return [by("aria-labelledby"), by("aria-describedby"), ...buttons];
}
const browserAsks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const entry = () => screen.getByLabelText<HTMLInputElement>("Entry").value;

describe("Sign Out while the page's only unsaved form is being sent", () => {
  it("says the changes are still being saved; nothing has been posted; closing the tab still warns", async () => {
    render(<Page />);
    await typeAndSend();
    await press("Sign Out");
    expect(question()).toEqual(SAVING_OUT);
    expect(posted).toEqual([]);
    expect(browserAsks()).toBe(true);
  });

  it("before the send, and after a refusal, the ordinary words", async () => {
    render(<Page />);
    fireEvent.change(screen.getByLabelText("Entry"), { target: { value: "typed" } });
    await press("Sign Out");
    expect(question()).toEqual(ORDINARY_OUT);
    await press("Keep Editing");
    await press("Send");
    await answer(0, 409);
    await press("Sign Out");
    expect(question()).toEqual(ORDINARY_OUT);
  });

  it.each(["Wait", "Close"])("%s returns to the form and its answer, with nothing sent twice and nobody signed out", async (name) => {
    render(<Page />);
    await typeAndSend();
    await press("Sign Out");
    await press(name);
    expect(question()).toBeNull();
    expect(document.activeElement).toBe(button("Sign Out"));
    await answer(0, 409);
    expect(screen.getByRole("alert").textContent).toBe("This entry was refused.");
    expect(entry()).toBe("typed");
    await pass(SIGN_OUT_SAVE_WAIT_MS + 1000);
    expect(server).toHaveBeenCalledTimes(1);
    expect(posted).toEqual([]);
  });

  it("Sign Out Anyway waits for the answer, then signs out once; no flush is asked to send anything again", async () => {
    const flush = vi.fn();
    const off = onBeforeSignOut(flush);
    render(<Page />);
    await typeAndSend();
    await press("Sign Out");
    expect(button("Sign Out Anyway").closest(`[${SIGN_OUT_FORM_ATTR}]`)).not.toBeNull();
    expect(button("Wait").closest(`[${SIGN_OUT_FORM_ATTR}]`)).toBeNull();
    await press("Sign Out Anyway");
    expect(question()).toBeNull();
    expect(button("Signing Out…").getAttribute("aria-busy")).toBe("true");
    await pass(3000);
    expect(posted).toEqual([]);
    await answer(0, 200);
    await pass(SAVE_SETTLE_MS + 40);
    expect(posted).toEqual(["/auth/sign-out"]);
    expect(server).toHaveBeenCalledTimes(1);
    expect(flush).not.toHaveBeenCalled();
    off();
  });

  it("Sign Out Anyway with no answer goes at five seconds, not before", async () => {
    render(<Page />);
    await typeAndSend();
    await press("Sign Out");
    await press("Sign Out Anyway");
    await pass(SIGN_OUT_SAVE_WAIT_MS - 1);
    expect(posted).toEqual([]);
    expect(browserAsks()).toBe(false); // the person agreed to leave
    await pass(1);
    expect(posted).toEqual(["/auth/sign-out"]);
  });
});

describe("the answer arrives while the question is up", () => {
  it("refused: the question turns into the ordinary one, and its description is a live region", async () => {
    render(<Page />);
    await typeAndSend();
    await press("Sign Out");
    const live = screen.getByRole("dialog").querySelector('[role="status"]')!;
    expect(live.textContent).toBe(SAVING_OUT[1]);
    button("Wait").focus();
    const focused = document.activeElement;
    await answer(0, 409);
    expect(question()).toEqual(ORDINARY_OUT);
    expect(live.isConnected && live.textContent).toBe(ORDINARY_OUT[1]); // the same element, so the change is read out
    expect(document.activeElement).toBe(focused); // now "Keep Editing"
    expect(posted).toEqual([]);
  });

  // The owner's ruling, 2026-12-27 (session/UnsavedQuestion.tsx): the save finishes the Sign Out.
  it("saved: the question closes and the Sign Out that was pressed goes, once, with no other press", async () => {
    render(<Page />);
    await typeAndSend();
    await press("Sign Out");
    await pass(SIGN_OUT_SAVE_WAIT_MS * 3); // however long the save takes, nothing goes before its answer
    expect(question()).toEqual(SAVING_OUT);
    expect(posted).toEqual([]);
    await answer(0, 200);
    expect(question()).toBeNull();
    expect(entry()).toBe("");
    const leaving = button("Signing Out…");
    expect(document.activeElement).toBe(leaving);
    expect(leaving.getAttribute("aria-busy")).toBe("true");
    await press("Signing Out…"); // a second press adds nothing
    await pass(SAVE_SETTLE_MS - 1);
    expect(posted).toEqual([]);
    await pass(1);
    expect(posted).toEqual(["/auth/sign-out"]);
    await pass(SIGN_OUT_SAVE_WAIT_MS + SIGN_OUT_RESUME_GRACE_MS);
    expect(posted).toEqual(["/auth/sign-out"]);
    expect(server).toHaveBeenCalledTimes(1);
  });

  it("saved, and the page then sends its next save: that one is waited for, and what a page holds is sent first", async () => {
    const flush = vi.fn();
    const off = onBeforeSignOut(flush);
    render(<Page />);
    await typeAndSend();
    await press("Sign Out");
    await answer(0, 200);
    expect(flush).toHaveBeenCalledTimes(1); // as at any press with nothing unsaved
    await pass(SAVE_SETTLE_MS - 50);
    void window.fetch("/api/next", { method: "POST" });
    await pass(2000);
    expect(posted).toEqual([]);
    await answer(1, 200);
    await pass(SAVE_SETTLE_MS);
    expect(posted).toEqual(["/auth/sign-out"]);
    off();
  });

  it("two forms being sent: the first answer changes nothing, the second finishes it", async () => {
    render(<><Page /><section aria-label="second"><EntryForm guard="second" /></section></>);
    const [a, b] = screen.getAllByLabelText("Entry");
    for (const input of [a, b]) {
      await act(async () => void fireEvent.change(input, { target: { value: "typed" } }));
      await act(async () => void fireEvent.submit(input.closest("form")!));
    }
    await press("Sign Out");
    await answer(0, 200);
    await pass(1000);
    expect(question()).toEqual(SAVING_OUT);
    expect(posted).toEqual([]);
    await answer(1, 200);
    await pass(SAVE_SETTLE_MS);
    expect(posted).toEqual(["/auth/sign-out"]);
  });

  it("two forms being sent, one refused: the ordinary question, whichever is answered first", async () => {
    for (const statuses of [[409, 200], [200, 409]]) {
      answers.length = 0;
      render(<><Page /><EntryForm guard="second" /></>);
      for (const input of screen.getAllByLabelText("Entry")) {
        await act(async () => void fireEvent.change(input, { target: { value: "typed" } }));
        await act(async () => void fireEvent.submit(input.closest("form")!));
      }
      await press("Sign Out");
      await answer(0, statuses[0]);
      await answer(1, statuses[1]);
      await pass(SIGN_OUT_SAVE_WAIT_MS + 1000);
      expect(question()).toEqual(ORDINARY_OUT);
      expect(posted).toEqual([]);
      cleanup();
    }
  });

  it("the request fails: the ordinary question, nobody signed out", async () => {
    server.mockImplementationOnce(() => new Promise((_, reject) => setTimeout(() => reject(new TypeError("Failed to fetch")), 1000)));
    function Catching() {
      const [text, setText] = useState("");
      const [sent, setSent] = useState<string | null>(null);
      useUnsavedGuard("catching", text !== "", { saving: sent !== null && text === sent });
      const send = async () => {
        try {
          setSent(text);
          await fetch("/api/entries", { method: "POST" });
          setText("");
        } catch {
          // the page would say so here
        } finally {
          setSent(null);
        }
      };
      return (
        <>
          <input aria-label="Entry" value={text} onChange={(e) => setText(e.target.value)} />
          <button onClick={send}>Send</button>
        </>
      );
    }
    render(<><Page extra={false} /><Catching /></>);
    await typeAndSend();
    await press("Sign Out");
    expect(question()).toEqual(SAVING_OUT);
    await pass(1000 + SIGN_OUT_SAVE_WAIT_MS);
    expect(question()).toEqual(ORDINARY_OUT);
    expect(posted).toEqual([]);
  });

  it.each(["Wait", "Close"])("%s, then saved: the person chose to stay, and nothing signs them out later", async (name) => {
    render(<Page />);
    await typeAndSend();
    await press("Sign Out");
    await press(name);
    await answer(0, 200);
    expect(entry()).toBe("");
    await pass(SIGN_OUT_SAVE_WAIT_MS + SIGN_OUT_RESUME_GRACE_MS);
    expect(posted).toEqual([]);
    expect(button("Sign Out").getAttribute("aria-busy")).toBeNull();
    // Asked afresh the next time, and an answer to an earlier send closes nothing.
    fireEvent.change(screen.getByLabelText("Entry"), { target: { value: "next" } });
    await press("Sign Out");
    expect(question()).toEqual(ORDINARY_OUT);
  });

  it("refused, and the page then drops the edit by itself: the question closes, and that is not a save", async () => {
    render(<Page />);
    await typeAndSend();
    await press("Sign Out");
    await answer(0, 409);
    expect(question()).toEqual(ORDINARY_OUT);
    await act(async () => void fireEvent.change(screen.getByLabelText("Entry"), { target: { value: "" } }));
    expect(question()).toBeNull();
    await pass(SIGN_OUT_SAVE_WAIT_MS + 1000);
    expect(posted).toEqual([]);
  });

  // Gone while still being sent: how it was answered is not known, so nobody is signed out by it.
  it("the form leaves the page with its answer (a hub that goes to the new record): the question closes too", async () => {
    const { rerender } = render(<Page />);
    await typeAndSend();
    await press("Sign Out");
    rerender(<Page extra={false} />);
    expect(question()).toBeNull();
    expect(posted).toEqual([]);
    await pass(SIGN_OUT_SAVE_WAIT_MS + 1000);
    expect(posted).toEqual([]);
  });

  it("a form that left like that before the question opened does not hold the next one back", async () => {
    const { rerender } = render(<Page />);
    await typeAndSend();
    rerender(<Page extra={false} />);
    await answer(0, 200);
    rerender(<Page />);
    await typeAndSend();
    await press("Sign Out");
    await answer(1, 200);
    await pass(SAVE_SETTLE_MS);
    expect(posted).toEqual(["/auth/sign-out"]);
  });
});

describe("typed on after the send, in a form that stays editable", () => {
  const typeOn = (value: string) => act(async () => void fireEvent.change(screen.getByLabelText("Entry"), { target: { value } }));

  it("wired as documented: the ordinary words, for the later words are in no request", async () => {
    render(<Page />);
    await typeAndSend();
    await typeOn("typed and more");
    await press("Sign Out");
    expect(question()).toEqual(ORDINARY_OUT);
    await answer(0, 200); // the first words are saved; the later ones still are not
    expect(question()).toEqual(ORDINARY_OUT);
    expect(entry()).toBe("typed and more");
    await pass(SIGN_OUT_SAVE_WAIT_MS + 1000);
    expect(posted).toEqual([]);
  });

  it("typed on under the question (a page that fills a field by itself): saved, but not all of it, so nobody is signed out", async () => {
    render(<Page />);
    await typeAndSend();
    await press("Sign Out");
    expect(question()).toEqual(SAVING_OUT);
    await typeOn("typed and more");
    await answer(0, 200);
    await pass(SIGN_OUT_SAVE_WAIT_MS + 1000);
    expect(question()).toEqual(ORDINARY_OUT);
    expect(posted).toEqual([]);
  });

  it("wired as documented: put back to what was sent, it is being saved again; the last-hour line goes by the same rule", async () => {
    render(<Page line />);
    await pass(0);
    await typeAndSend();
    await typeOn("typed and more");
    await press("Sign In Again");
    expect(question()).toEqual(ORDINARY_IN);
    await press("Keep Editing");
    await typeOn("typed");
    await press("Sign In Again");
    expect(question()).toEqual(SAVING_IN);
  });

  // Not wanted: what ADOPTING.md warns about. The hook cannot see what was sent, so the caller has to say.
  it("THE WIRING THE DOCS WARN ABOUT, a bare busy flag: the later words are called still being saved, though no request holds them", async () => {
    render(<Page wiring="busy" />);
    await typeAndSend();
    await typeOn("typed and more");
    await press("Sign Out");
    expect(server.mock.calls.map(([, init]) => (init as RequestInit).body)).toEqual([JSON.stringify({ text: "typed" })]);
    expect(question()?.[0]).toBe(SAVING_OUT[0]);
    const adopting = readFileSync("ADOPTING.md", "utf8");
    expect(adopting).toContain("**Not `saving: busy` alone, unless the fields are locked while the form sends**");
    expect(adopting).toContain("{ saving: sent !== null && now === sent }"); // the wiring the tests above use
  });
});

describe("the recipe as ADOPTING.md prints it", () => {
  /** The printed recipe. `overlap` leaves the busy guard out, for a form that may send again meanwhile. */
  function Recipe({ by = "onSubmit", overlap = false }: { by?: "onSubmit" | "action"; overlap?: boolean }) {
    const [text, setText] = useState("");
    const [busy, setBusy] = useState(false);
    const valid = text !== "not valid";
    const now = JSON.stringify({ text });
    const [sent, setSent] = useState<string | null>(null);
    useUnsavedGuard("recipe", text !== "", { saving: sent !== null && now === sent });
    async function submit() {
      if ((busy && !overlap) || !valid) return;
      try {
        setSent(now);
        setBusy(true);
        const res = await fetch("/api/entries", { method: "POST", body: now });
        if (res.ok) setText((t) => (t === text ? "" : t));
      } finally {
        setSent((s) => (s === now ? null : s));
        setBusy(false);
      }
    }
    const props = by === "action" ? { action: submit } : { onSubmit: (e: FormEvent) => { e.preventDefault(); void submit(); } };
    return (
      <>
        <SignOutForm />
        <form {...props}>
          <input aria-label="Entry" value={text} onChange={(e) => setText(e.target.value)} />
          <button type="submit">Send</button>
        </form>
      </>
    );
  }
  const type = (value: string) => act(async () => void fireEvent.change(screen.getByLabelText("Entry"), { target: { value } }));

  it("two sends that overlap: the first answer does not take the second one's mark", async () => {
    render(<Recipe overlap />);
    await type("first");
    await press("Send");
    await type("second");
    await press("Sign Out");
    expect(question()).toEqual(ORDINARY_OUT); // not sent yet
    await press("Keep Editing");
    await press("Send");
    expect(server).toHaveBeenCalledTimes(2);
    await answer(0, 200);
    await press("Sign Out");
    expect(question()).toEqual(SAVING_OUT);
    await answer(1, 409);
    expect(question()).toEqual(ORDINARY_OUT);
    expect(entry()).toBe("second");
  });

  it("a check that stops the send leaves no mark: the ordinary words, for nothing was sent", async () => {
    render(<Recipe />);
    await type("not valid");
    await press("Send");
    expect(server).not.toHaveBeenCalled();
    await press("Sign Out");
    expect(question()).toEqual(ORDINARY_OUT);
  });

  it("nor does the busy guard: words typed after a send, and a second Send that is ignored", async () => {
    render(<Recipe />);
    await typeAndSend();
    await type("typed and more");
    await press("Send");
    expect(server).toHaveBeenCalledTimes(1);
    await press("Sign Out");
    expect(question()).toEqual(ORDINARY_OUT);
    await answer(0, 409);
    expect(question()).toEqual(ORDINARY_OUT);
    expect(entry()).toBe("typed and more");
  });

  it("sent by a form action the mark is held back until the action ends: the ordinary words, and nothing lost", async () => {
    render(<Recipe by="action" />);
    await typeAndSend();
    expect(server).toHaveBeenCalledTimes(1);
    await press("Sign Out");
    expect(question()).toEqual(ORDINARY_OUT);
    await answer(0, 409);
    expect(entry()).toBe("typed");
  });

  it("a File is {} to JSON.stringify; its name, size and lastModified tell two apart", () => {
    const [a, b] = ["one", "three"].map((words) => new File([words], `${words}.txt`, { lastModified: 1 }));
    expect(JSON.stringify({ a })).toBe('{"a":{}}');
    const said = (f: File) => JSON.stringify([f.name, f.size, f.lastModified]);
    expect(said(a)).not.toBe(said(b));
  });

  it("is what the page says", () => {
    const adopting = readFileSync("ADOPTING.md", "utf8");
    for (const line of [
      "const [sent, setSent] = useState<string | null>(null);",
      "  if (busy || !valid) return; // every check that can stop the send, first\n  try {\n    setSent(now);\n",
      "setSent((s) => (s === now ? null : s));",
    ]) expect(adopting).toContain(line);
  });
});

describe("the words change while the question is up: read out from a region that was already there", () => {
  const region = () => screen.getByRole("dialog").querySelector('[role="status"]');

  it("ordinary first, then a send begins under it", async () => {
    render(<Page />);
    fireEvent.change(screen.getByLabelText("Entry"), { target: { value: "typed" } });
    await press("Sign Out");
    const live = region()!;
    expect(live.textContent).toBe(ORDINARY_OUT[1]);
    await act(async () => void fireEvent.submit(screen.getByLabelText("Entry").closest("form")!)); // a save on a timer, say
    expect(question()).toEqual(SAVING_OUT);
    expect(region()).toBe(live);
    expect(live.textContent).toBe(SAVING_OUT[1]);
  });

  it("stays the same element when the editor that reported leaves the page", async () => {
    const { rerender } = render(<Page other="also typed" />);
    await typeAndSend();
    await press("Sign Out");
    const live = region();
    rerender(<Page other="also typed" extra={false} />);
    expect(question()).toEqual(ORDINARY_OUT);
    expect(live).not.toBeNull();
    expect(region()).toBe(live);
  });

  it("is not in the markup where no editor passes `saving`", async () => {
    render(<Page wiring="none" />);
    await typeAndSend();
    await press("Sign Out");
    expect(region()).toBeNull();
  });
});

describe("something else on the page is unsaved", () => {
  it("and is not being sent: the ordinary words, until it is not unsaved any more", async () => {
    render(<Page other="also typed" />);
    await typeAndSend();
    await press("Sign Out");
    expect(question()).toEqual(ORDINARY_OUT);
    await press("Keep Editing");
    fireEvent.change(screen.getByLabelText("Other"), { target: { value: "" } });
    await press("Sign Out");
    expect(question()).toEqual(SAVING_OUT);
  });

  it("the sent form is saved while the other is not: the ordinary words stay up", async () => {
    render(<Page other="also typed" />);
    await typeAndSend();
    await press("Sign Out");
    await answer(0, 200);
    expect(question()).toEqual(ORDINARY_OUT);
  });

  it("counts every editor: two being sent is still being saved, one sent and one not is unsaved", () => {
    function Two({ a, b }: { a: [boolean, boolean]; b: [boolean, boolean] }) {
      useUnsavedGuard("a", a[0], { saving: a[1] });
      useUnsavedGuard("b", b[0], { saving: b[1], keepsDraft: true });
      return null;
    }
    const { rerender, unmount } = render(<Two a={[true, true]} b={[true, true]} />);
    expect(unsavedState()).toBe("saving");
    rerender(<Two a={[true, true]} b={[true, false]} />);
    expect(unsavedState()).toBe("unsaved");
    rerender(<Two a={[true, true]} b={[false, true]} />); // saving with nothing unsaved counts for nothing
    expect(unsavedState()).toBe("saving");
    rerender(<Two a={[false, true]} b={[false, true]} />);
    expect(unsavedState()).toBe("none");
    rerender(<Two a={[true, true]} b={[false, false]} />);
    unmount();
    expect(unsavedState()).toBe("none");
  });
});

describe("a form that does not pass `saving`", () => {
  it("is asked about as before, and the question stays up when the page becomes saved under it", async () => {
    render(<Page wiring="none" />);
    await typeAndSend();
    await press("Sign Out");
    expect(question()).toEqual(ORDINARY_OUT);
    await answer(0, 200);
    expect(entry()).toBe("");
    expect(question()).toEqual(ORDINARY_OUT);
    await pass(SIGN_OUT_SAVE_WAIT_MS + 1000);
    expect(posted).toEqual([]);
  });
});

describe("the last-hour line's Sign In Again", () => {
  const open = async (props: Parameters<typeof Page>[0] = {}) => {
    render(<Page line {...props} />);
    await pass(0);
    await typeAndSend();
    await press("Sign In Again");
  };

  it("says the changes are still being saved; Wait posts nothing", async () => {
    await open();
    expect(question()).toEqual(SAVING_IN);
    await press("Wait");
    expect(question()).toBeNull();
    expect(posted).toEqual([]);
  });
  it("Sign In Anyway goes at once, as Sign In Without Saving does, and the browser does not ask", async () => {
    await open();
    await press("Sign In Anyway");
    expect(posted).toEqual(["/auth/signin/start"]);
    expect(browserAsks()).toBe(false);
  });
  it("the ordinary words when something else is unsaved, when the form is refused, and for a form that passes nothing", async () => {
    await open({ other: "also typed" });
    expect(question()).toEqual(ORDINARY_IN);
    cleanup();
    await open();
    await answer(1, 409);
    expect(question()).toEqual(ORDINARY_IN);
    cleanup();
    await open({ wiring: "none" });
    expect(question()).toEqual(ORDINARY_IN);
  });
  // Not covered by the owner's ruling, which is about Sign Out (SessionEndWarning.tsx says why it differs).
  it("closes when the changes are saved under it, and the line stays", async () => {
    await open();
    await answer(0, 200);
    expect(question()).toBeNull();
    expect(button("Sign In Again")).toBeTruthy();
    await pass(SIGN_OUT_SAVE_WAIT_MS + 1000);
    expect(posted).toEqual([]);
  });
});

it("DESIGN-CONVENTIONS §4 quotes the words", () => {
  const conventions = readFileSync("docs/DESIGN-CONVENTIONS.md", "utf8");
  for (const [title, description, stay, go] of [SAVING_OUT, SAVING_IN]) {
    for (const quoted of [`"${title}"`, `"${description}"`, `**${stay}**`, `**${go}**`]) expect(conventions).toContain(quoted);
  }
});
