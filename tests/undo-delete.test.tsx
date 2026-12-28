// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearUndoOffer, dismissUndo, offerUndo, undoDelete, useUndoOffer, type UndoOfferOptions } from "../ui/UndoDelete";
import * as ui from "../ui";
import { ToastViewport } from "../ui/toast/ToastViewport";
import { clearAllToasts, getToasts, UNDO_TOAST_TTL } from "../ui/toast/store";
import type { UndoTicket } from "../undo";

afterEach(() => {
  cleanup();
  act(() => {
    clearUndoOffer();
    clearAllToasts();
  });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ticketIn = (ms: number, id = "snap-1"): UndoTicket => ({
  id,
  label: "Routing rule “Falls”",
  expiresAt: new Date(Date.now() + ms).toISOString(),
});

/** Offer Undo and let the 10-second toast run out, so the docked strip shows. */
function offerAndWaitOutToast(ticket: UndoTicket, opts?: UndoOfferOptions) {
  act(() => offerUndo(ticket, opts));
  act(() => {
    vi.advanceTimersByTime(UNDO_TOAST_TTL + 1);
  });
}

describe("offerUndo + the docked UndoStrip", () => {
  it("shows the Undo toast first, then keeps Undo on screen in the toast stack; Undo restores once and clears both", async () => {
    vi.useFakeTimers();
    const restore = vi.fn().mockResolvedValue(undefined);
    const onRestored = vi.fn();
    render(<ToastViewport />);
    act(() => offerUndo(ticketIn(30 * 60_000), { restore, onRestored }));
    expect(getToasts().map((t) => t.message)).toEqual(["Routing rule “Falls” deleted"]);
    expect(screen.queryByRole("region", { name: "Undo delete" })).toBeNull();

    act(() => {
      vi.advanceTimersByTime(UNDO_TOAST_TTL + 1);
    });
    expect(screen.getByText(/You can undo this until .* \(30 minutes from the delete\)/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo Delete" }));
    });
    expect(restore).toHaveBeenCalledTimes(1);
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("region", { name: "Undo delete" })).toBeNull();
    expect(getToasts().map((t) => t.message)).toEqual(["Routing rule “Falls” restored"]);
  });

  it("keeps the offer after the page that deleted unmounts (a delete that goes back to the list)", () => {
    vi.useFakeTimers();
    function DetailPage() {
      return <button onClick={() => offerUndo(ticketIn(30 * 60_000))}>delete</button>;
    }
    const { rerender } = render(
      <>
        <DetailPage />
        <ToastViewport />
      </>,
    );
    fireEvent.click(screen.getByText("delete"));
    rerender(<ToastViewport />);
    act(() => {
      vi.advanceTimersByTime(UNDO_TOAST_TTL + 1);
    });
    expect(screen.getByRole("button", { name: "Undo Delete" })).toBeTruthy();
  });

  it("the strip's Undo Delete reads as busy while its restore is in flight (v0.30.0 review F2)", async () => {
    vi.useFakeTimers();
    const restore = vi.fn(() => new Promise<void>(() => {}));
    render(<ToastViewport />);
    offerAndWaitOutToast(ticketIn(30 * 60_000), { restore });
    const strip = screen.getByRole("region", { name: "Undo delete" });
    const undo = () => [...strip.querySelectorAll("button")].find((b) => b.textContent === "Undo Delete")!;
    expect(undo().getAttribute("aria-busy")).toBe("false");
    await act(async () => {
      fireEvent.click(undo());
    });
    expect(undo().getAttribute("aria-busy")).toBe("true");
    expect(undo().disabled).toBe(true);
    // Dismiss is unavailable meanwhile, not itself working: plain disabled.
    const dismiss = [...strip.querySelectorAll("button")].find((b) => b.textContent === "Dismiss")!;
    expect(dismiss.disabled).toBe(true);
    expect(dismiss.getAttribute("aria-busy")).toBe("false");
  });

  it("a refresh that fails after the restore still reads as restored", async () => {
    const restore = vi.fn().mockResolvedValue(undefined);
    const onRestored = vi.fn(() => {
      throw new Error("refresh failed");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ticket = ticketIn(30 * 60_000);
    act(() => offerUndo(ticket, { restore, onRestored }));
    await act(async () => {
      await undoDelete(ticket);
    });
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(getToasts().map((t) => [t.tone, t.message])).toEqual([["success", "Routing rule “Falls” restored"]]);
  });

  it("restores once however many Undo buttons are clicked", async () => {
    let finish: () => void = () => {};
    const restore = vi.fn(() => new Promise<void>((r) => (finish = r)));
    const ticket = ticketIn(30 * 60_000);
    act(() => offerUndo(ticket, { restore }));
    await act(async () => {
      const a = undoDelete(ticket);
      const b = undoDelete(ticket);
      finish();
      await Promise.all([a, b]);
    });
    expect(restore).toHaveBeenCalledTimes(1);
    expect(getToasts().filter((t) => t.tone === "danger")).toEqual([]);
  });

  it("shows the route's refusal and keeps the strip while the window is open", async () => {
    vi.useFakeTimers();
    const restore = vi.fn().mockRejectedValue(new Error("This delete can't be undone."));
    render(<ToastViewport />);
    offerAndWaitOutToast(ticketIn(30 * 60_000), { restore });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo Delete" }));
    });
    expect(getToasts().some((t) => t.tone === "danger" && t.message === "This delete can't be undone.")).toBe(true);
    expect(screen.getByRole("button", { name: "Undo Delete" })).toBeTruthy();
  });

  it("hides the strip when the window closes, and Dismiss hides it at once", () => {
    vi.useFakeTimers();
    render(<ToastViewport />);
    offerAndWaitOutToast(ticketIn(UNDO_TOAST_TTL + 5_000));
    expect(screen.getByRole("button", { name: "Undo Delete" })).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(5_001);
    });
    expect(screen.queryByRole("button", { name: "Undo Delete" })).toBeNull();

    offerAndWaitOutToast(ticketIn(30 * 60_000, "snap-2"));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("button", { name: "Undo Delete" })).toBeNull();
  });

  it("a newer delete replaces the earlier offer", () => {
    act(() => offerUndo(ticketIn(30 * 60_000, "first")));
    act(() => offerUndo({ ...ticketIn(30 * 60_000, "second"), label: "Task “Call vendor”" }));
    expect(getToasts().map((t) => t.message)).toEqual(["Task “Call vendor” deleted"]);
  });

  it("posts the ticket id to /api/undo by default", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const ticket = ticketIn(30 * 60_000);
    act(() => offerUndo(ticket));
    await act(async () => {
      await undoDelete();
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/undo", expect.objectContaining({ method: "POST", body: JSON.stringify({ id: "snap-1" }) }));
  });
});

// An Undo whose request got no answer (v0.59.0). The rule: an
// instruction lives beside the button it names, in the strip, tied to its
// ticket, and goes when the button goes; where this page offers no button for
// that delete, a toast states a fact about the named record. The sentences
// are written out here, so a change of wording is a change of this file.
const S1 = (label: string) => `The undo of ${label} wasn't confirmed. Check your connection, then press Undo Delete again.`;
const S1B = (label: string) => `The first try to undo ${label} may have worked. Look for ${label} where it was before trying again.`;
const S2 = (label: string) => `The undo of ${label} wasn't confirmed, so it may or may not be back. This page may not show it yet.`;

const MIN30 = 30 * 60_000;
const alphaIn = (ms = MIN30): UndoTicket => ({ id: "a", label: "Alpha", expiresAt: new Date(Date.now() + ms).toISOString() });
const betaIn = (ms = MIN30): UndoTicket => ({ id: "b", label: "Beta", expiresAt: new Date(Date.now() + ms).toISOString() });
const dropped = () => new TypeError("Failed to fetch");
/** A restore the test answers when it chooses. */
function held() {
  const calls: { ticket: UndoTicket; ok: () => void; fail: (err: unknown) => void }[] = [];
  const restore = vi.fn(
    (ticket: UndoTicket) => new Promise<void>((ok, fail) => calls.push({ ticket, ok: () => ok(), fail })),
  );
  return { restore, calls };
}
const strip = () => screen.queryByRole("region", { name: "Undo delete" });
const inStrip = (name: string) =>
  [...(strip()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === name) as HTMLButtonElement | undefined;
const said = () => strip()?.querySelector('[role="alert"]')?.textContent ?? null;
const messages = () => getToasts().map((t) => t.message);
const page = () => document.body.textContent ?? "";
async function press(button: HTMLElement | undefined) {
  expect(button).toBeTruthy();
  await act(async () => {
    fireEvent.click(button!);
  });
}
/** Offer Alpha, wait out its toast, press Undo Delete, and let the request drop. */
async function alphaUnconfirmed(restore: UndoOfferOptions["restore"], ticket = alphaIn()) {
  render(<ToastViewport />);
  offerAndWaitOutToast(ticket, { restore });
  await press(inStrip("Undo Delete"));
  return ticket;
}

describe("an Undo whose request got no answer", () => {
  it("T1: says so in the strip beside an enabled Undo Delete, with no toast; the retry that works leaves only “restored”", async () => {
    vi.useFakeTimers();
    const restore = vi.fn().mockRejectedValueOnce(dropped()).mockResolvedValue(undefined);
    const alpha = await alphaUnconfirmed(restore);
    expect(said()).toBe(S1("Alpha"));
    expect(strip()!.contains(inStrip("Undo Delete")!)).toBe(true);
    expect(inStrip("Undo Delete")!.disabled).toBe(false);
    expect(messages()).toEqual([]);
    await press(inStrip("Undo Delete"));
    expect(restore).toHaveBeenCalledTimes(2);
    expect(restore).toHaveBeenLastCalledWith(alpha);
    expect(page()).not.toContain("wasn't confirmed");
    expect(messages()).toEqual(["Alpha restored"]);
    expect(strip()).toBeNull();
  });

  for (const viaHub of [false, true]) {
    it(`T2: a later delete takes the strip${viaHub ? " (the hub calls dismissUndo() first)" : ""}: no sentence points at its button, and a toast names the earlier one`, async () => {
      vi.useFakeTimers();
      const restoreBeta = vi.fn().mockResolvedValue(undefined);
      await alphaUnconfirmed(vi.fn().mockRejectedValue(dropped()));
      expect(said()).toBe(S1("Alpha"));
      const beta = betaIn();
      act(() => {
        if (viaHub) dismissUndo();
        offerUndo(beta, { restore: restoreBeta });
      });
      // During Beta's toast: one Undo control, Beta's; one fact toast, Alpha's.
      expect(screen.getAllByRole("button").filter((b) => /^Undo/.test(b.textContent ?? "")).map((b) => b.textContent)).toEqual(["Undo"]);
      expect(messages().filter((m) => m.includes("wasn't confirmed"))).toEqual([S2("Alpha")]);
      expect(messages()).toContain("Beta deleted");
      const nothingPointsAtBeta = () => {
        expect(page()).not.toContain("press Undo Delete again");
        expect(page()).not.toMatch(/reload/i);
        expect(page()).not.toContain("undo of Beta");
        expect(page()).not.toContain("undo Beta");
      };
      nothingPointsAtBeta();
      act(() => {
        vi.advanceTimersByTime(UNDO_TOAST_TTL + 1);
      });
      nothingPointsAtBeta();
      expect(said()).toBe("");
      await press(inStrip("Undo Delete"));
      expect(restoreBeta).toHaveBeenCalledTimes(1);
      expect(restoreBeta).toHaveBeenCalledWith(beta);
    });
  }

  it("T3: the strip's own Dismiss leaves nothing: no strip, no toast", async () => {
    vi.useFakeTimers();
    await alphaUnconfirmed(vi.fn().mockRejectedValue(dropped()));
    expect(said()).toBe(S1("Alpha"));
    await press(inStrip("Dismiss"));
    expect(strip()).toBeNull();
    expect(messages()).toEqual([]);
    expect(page()).not.toContain("wasn't confirmed");
  });

  it("T4: a request that drops after a later delete took the strip is a toast naming it; the later strip is untouched", async () => {
    vi.useFakeTimers();
    const { restore, calls } = held();
    render(<ToastViewport />);
    offerAndWaitOutToast(alphaIn(), { restore });
    await press(inStrip("Undo Delete"));
    offerAndWaitOutToast(betaIn());
    expect(messages()).toEqual([]);
    await act(async () => {
      calls[0].fail(dropped());
    });
    expect(messages()).toEqual([S2("Alpha")]);
    expect(getToasts()[0].tone).toBe("danger");
    expect(strip()!.textContent).toContain("Beta deleted.");
    expect(said()).toBe("");
    expect(inStrip("Undo Delete")!.disabled).toBe(false);
  });

  it("T5: the window passed when the request drops: a toast, and no strip", async () => {
    vi.useFakeTimers();
    const { restore, calls } = held();
    await alphaUnconfirmed(restore, alphaIn(UNDO_TOAST_TTL + 5_000));
    act(() => {
      vi.advanceTimersByTime(5_001);
    });
    expect(messages()).toEqual([]);
    await act(async () => {
      calls[0].fail(dropped());
    });
    expect(messages()).toEqual([S2("Alpha")]);
    expect(strip()).toBeNull();
  });

  it("T6: an unconfirmed offer whose window ends leaves the toast", async () => {
    vi.useFakeTimers();
    await alphaUnconfirmed(vi.fn().mockRejectedValue(dropped()), alphaIn(UNDO_TOAST_TTL + 5_000));
    expect(said()).toBe(S1("Alpha"));
    expect(messages()).toEqual([]);
    act(() => {
      vi.advanceTimersByTime(5_001);
    });
    expect(strip()).toBeNull();
    expect(messages()).toEqual([S2("Alpha")]);
  });

  it("T7: a refusal on a fresh offer is the route's words only; after an unanswered try it is those words and the second sentence, the button still there", async () => {
    vi.useFakeTimers();
    const refused = new Error("This delete can't be undone.");
    render(<ToastViewport />);
    offerAndWaitOutToast(alphaIn(), { restore: vi.fn().mockRejectedValue(refused) });
    await press(inStrip("Undo Delete"));
    expect(getToasts().map((t) => [t.tone, t.message])).toEqual([["danger", "This delete can't be undone."]]);
    expect(said()).toBe("");
    expect(inStrip("Undo Delete")!.disabled).toBe(false);

    act(() => {
      clearUndoOffer();
      clearAllToasts();
    });
    offerAndWaitOutToast(betaIn(), { restore: vi.fn().mockRejectedValueOnce(dropped()).mockRejectedValue(refused) });
    await press(inStrip("Undo Delete"));
    expect(said()).toBe(S1("Beta"));
    await press(inStrip("Undo Delete"));
    expect(getToasts().map((t) => [t.tone, t.message])).toEqual([["danger", "This delete can't be undone."]]);
    expect(said()).toBe(S1B("Beta"));
    expect(inStrip("Undo Delete")!.disabled).toBe(false);
  });

  it("T8: the sentence is not drawn while the retry is in flight, and is drawn again when that drops too", async () => {
    vi.useFakeTimers();
    const { restore, calls } = held();
    await alphaUnconfirmed(restore);
    await act(async () => {
      calls[0].fail(dropped());
    });
    expect(said()).toBe(S1("Alpha"));
    await press(inStrip("Undo Delete"));
    expect(inStrip("Undo Delete")!.disabled).toBe(true);
    expect(said()).toBe("");
    await act(async () => {
      calls[1].fail(dropped());
    });
    expect(said()).toBe(S1("Alpha"));
    expect(messages()).toEqual([]);
  });

  for (const outcome of ["works", "drops"] as const) {
    it(`T9: a later delete while the retry is in flight, and the retry ${outcome}`, async () => {
      vi.useFakeTimers();
      const { restore, calls } = held();
      await alphaUnconfirmed(restore);
      await act(async () => {
        calls[0].fail(dropped());
      });
      expect(said()).toBe(S1("Alpha"));
      await press(inStrip("Undo Delete"));
      offerAndWaitOutToast(betaIn());
      // The retry's outcome will speak; nothing is said before it.
      expect(messages()).toEqual([]);
      await act(async () => {
        if (outcome === "works") calls[1].ok();
        else calls[1].fail(dropped());
      });
      expect(messages()).toEqual(outcome === "works" ? ["Alpha restored"] : [S2("Alpha")]);
      expect(strip()!.textContent).toContain("Beta deleted.");
      expect(said()).toBe("");
    });
  }

  it("a refusal for an unconfirmed undo that a later delete displaced in flight is the route's words and the toast naming it", async () => {
    vi.useFakeTimers();
    const { restore, calls } = held();
    await alphaUnconfirmed(restore);
    await act(async () => {
      calls[0].fail(dropped());
    });
    expect(said()).toBe(S1("Alpha"));
    await press(inStrip("Undo Delete"));
    offerAndWaitOutToast(betaIn());
    await act(async () => {
      calls[1].fail(new Error("This delete can't be undone."));
    });
    expect(messages()).toEqual(["This delete can't be undone.", S2("Alpha")]);
    expect(said()).toBe("");
  });

  it("F1: no answer and then a refusal re-reads the view through onUnconfirmed, once, never through onRestored; not on the first unanswered try", async () => {
    vi.useFakeTimers();
    const onUnconfirmed = vi.fn();
    const onRestored = vi.fn();
    const restore = vi.fn().mockRejectedValueOnce(dropped()).mockRejectedValue(new Error("This delete can't be undone."));
    render(<ToastViewport />);
    const alpha = alphaIn();
    offerAndWaitOutToast(alpha, { restore, onUnconfirmed, onRestored });
    await press(inStrip("Undo Delete"));
    expect(said()).toBe(S1("Alpha"));
    expect(onUnconfirmed).not.toHaveBeenCalled();
    await press(inStrip("Undo Delete"));
    expect(said()).toBe(S1B("Alpha"));
    expect(onUnconfirmed).toHaveBeenCalledTimes(1);
    expect(onUnconfirmed).toHaveBeenCalledWith(alpha);
    expect(onRestored).not.toHaveBeenCalled();
  });

  it("a displaced unconfirmed offer's fact toast does not call onUnconfirmed: no answer came, and a re-read then can reload the page", async () => {
    vi.useFakeTimers();
    const ofAlpha = vi.fn();
    const ofBeta = vi.fn();
    render(<ToastViewport />);
    offerAndWaitOutToast(alphaIn(), { restore: vi.fn().mockRejectedValue(dropped()), onUnconfirmed: ofAlpha });
    await press(inStrip("Undo Delete"));
    expect(said()).toBe(S1("Alpha"));
    act(() => offerUndo(betaIn(), { onUnconfirmed: ofBeta }));
    expect(messages()).toContain(S2("Alpha"));
    expect(ofAlpha).not.toHaveBeenCalled();
    expect(ofBeta).not.toHaveBeenCalled();
  });

  it("a first try that drops after a later delete took the strip does not call onUnconfirmed", async () => {
    vi.useFakeTimers();
    const { restore, calls } = held();
    const onUnconfirmed = vi.fn();
    render(<ToastViewport />);
    offerAndWaitOutToast(alphaIn(), { restore, onUnconfirmed });
    await press(inStrip("Undo Delete"));
    offerAndWaitOutToast(betaIn());
    await act(async () => {
      calls[0].fail(dropped());
    });
    expect(messages()).toEqual([S2("Alpha")]);
    expect(onUnconfirmed).not.toHaveBeenCalled();
  });

  it("a first try that drops after its window passed does not call onUnconfirmed", async () => {
    vi.useFakeTimers();
    const { restore, calls } = held();
    const onUnconfirmed = vi.fn();
    render(<ToastViewport />);
    offerAndWaitOutToast(alphaIn(UNDO_TOAST_TTL + 5_000), { restore, onUnconfirmed });
    await press(inStrip("Undo Delete"));
    act(() => {
      vi.advanceTimersByTime(5_001);
    });
    await act(async () => {
      calls[0].fail(dropped());
    });
    expect(messages()).toEqual([S2("Alpha")]);
    expect(strip()).toBeNull();
    expect(onUnconfirmed).not.toHaveBeenCalled();
  });

  it("an unconfirmed undo displaced in flight and then refused is the route's words and the fact toast, and does not call onUnconfirmed", async () => {
    vi.useFakeTimers();
    const { restore, calls } = held();
    const onUnconfirmed = vi.fn();
    render(<ToastViewport />);
    offerAndWaitOutToast(alphaIn(), { restore, onUnconfirmed });
    await press(inStrip("Undo Delete"));
    await act(async () => {
      calls[0].fail(dropped());
    });
    expect(said()).toBe(S1("Alpha"));
    await press(inStrip("Undo Delete"));
    offerAndWaitOutToast(betaIn());
    await act(async () => {
      calls[1].fail(new Error("This delete can't be undone."));
    });
    expect(messages()).toEqual(["This delete can't be undone.", S2("Alpha")]);
    expect(onUnconfirmed).not.toHaveBeenCalled();
  });

  for (const outcome of ["gets no answer", "is refused"] as const) {
    it(`F3: a fact toast goes while a new try for its ticket runs with no offer, and is back once when that try ${outcome}`, async () => {
      vi.useFakeTimers();
      let answer: { ok: (r: Response) => void; fail: (err: unknown) => void } | null = null;
      const fetchMock = vi
        .fn()
        .mockRejectedValueOnce(dropped())
        .mockImplementation(() => new Promise<Response>((ok, fail) => (answer = { ok, fail })));
      vi.stubGlobal("fetch", fetchMock);
      render(<ToastViewport />);
      const alpha = alphaIn();
      await act(async () => {
        await undoDelete(alpha);
      });
      expect(messages()).toEqual([S2("Alpha")]);
      let second: Promise<void> = Promise.resolve();
      await act(async () => {
        second = undoDelete(alpha);
      });
      expect(messages()).toEqual([]);
      await act(async () => {
        if (outcome === "is refused") answer!.ok(new Response(JSON.stringify({ error: "This delete can't be undone." }), { status: 400 }));
        else answer!.fail(dropped());
        await second;
      });
      expect(messages()).toEqual(outcome === "is refused" ? ["This delete can't be undone.", S2("Alpha")] : [S2("Alpha")]);
    });
  }

  it("T10, T11, T14: undoDelete(ticket) with no offer is a toast; no offer is held meanwhile; offering the same id again takes the toast away", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(dropped()));
    const seen: (string | null)[] = [];
    function Probe() {
      const offer = useUndoOffer();
      seen.push(offer ? offer.ticket.id : null);
      return null;
    }
    render(
      <>
        <Probe />
        <ToastViewport />
      </>,
    );
    await act(async () => {
      await undoDelete(alphaIn());
    });
    expect(messages()).toEqual([S2("Alpha")]);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((id) => id === null)).toBe(true);
    expect(strip()).toBeNull();

    act(() => offerUndo(alphaIn()));
    expect(messages()).toEqual(["Alpha deleted"]);
    expect(seen.at(-1)).toBe("a");
  });

  const byName = (name: string) => Object.assign(Object.create(null) as object, { name, message: "no answer" });
  for (const [what, err] of [
    ["an AbortError", new DOMException("aborted", "AbortError")],
    ["a TimeoutError", new DOMException("timed out", "TimeoutError")],
    ["an object named TypeError that is not this realm's TypeError", byName("TypeError")],
  ] as const) {
    it(`T12: ${what} reads as no answer`, async () => {
      vi.useFakeTimers();
      expect(err instanceof TypeError).toBe(false);
      await alphaUnconfirmed(vi.fn().mockRejectedValue(err));
      expect(said()).toBe(S1("Alpha"));
      expect(messages()).toEqual([]);
    });
  }

  it("T13: focus goes to Undo Delete when it had fallen to the body, and is never taken from another control", async () => {
    vi.useFakeTimers();
    render(<input aria-label="elsewhere" />);
    await alphaUnconfirmed(vi.fn().mockRejectedValue(dropped()));
    expect(said()).toBe(S1("Alpha"));
    expect(document.activeElement).toBe(inStrip("Undo Delete"));

    const elsewhere = screen.getByLabelText("elsewhere");
    act(() => elsewhere.focus());
    await press(inStrip("Undo Delete"));
    expect(said()).toBe(S1("Alpha"));
    expect(document.activeElement).toBe(elsewhere);
  });

  it("T15: the strip holds an empty alert paragraph before anything has gone wrong", () => {
    vi.useFakeTimers();
    render(<ToastViewport />);
    offerAndWaitOutToast(alphaIn());
    const p = strip()!.querySelector('p[role="alert"]');
    expect(p).toBeTruthy();
    expect(p!.textContent).toBe("");
    expect(p!.className).toContain("text-ryg-red-text");
  });

  it("the sentences are exported from the ui barrel for hubs' tests", () => {
    expect(ui.undoNotConfirmedRetry("Alpha")).toBe(S1("Alpha"));
    expect(ui.undoNotConfirmedRefused("Alpha")).toBe(S1B("Alpha"));
    expect(ui.undoNotConfirmedFact("Alpha")).toBe(S2("Alpha"));
  });
});
