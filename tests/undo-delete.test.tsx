// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearUndoOffer, offerUndo, undoDelete, UNDO_NOT_CONFIRMED_TTL, type UndoOfferOptions } from "../ui/UndoDelete";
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

  // v0.58.7. The wrong version showed the browser's own words for a dropped
  // connection, which also read as a failure when the restore may have arrived.
  it.each([
    ["the default restore", undefined],
    ["a hub's own restore that calls fetch", (t: UndoTicket) => fetch("/api/own-undo", { method: "POST", body: t.id }).then(() => undefined)],
  ])("says the undo wasn't confirmed, never the browser's words, when the connection drops (%s)", async (_name, restore) => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    render(<ToastViewport />);
    offerAndWaitOutToast(ticketIn(30 * 60_000), restore ? { restore } : undefined);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo Delete" }));
    });
    expect(getToasts().map((t) => [t.tone, t.message])).toEqual([
      ["danger", "The undo wasn't confirmed. Check your connection, then press Undo Delete again. If it then says the delete can't be undone, reload the page: the first try may have restored it."],
    ]);
    expect(document.body.textContent).not.toContain("Failed to fetch");
    // The strip stays, and its button can be pressed again.
    const again = screen.getByRole("button", { name: "Undo Delete" }) as HTMLButtonElement;
    expect(again.disabled).toBe(false);
    expect(again.getAttribute("aria-busy")).not.toBe("true");
  });

  // The offer is held in the open page only. The wrong version told the person to reload first, which takes the
  // button away with the delete's 30 minutes still open.
  it("sends the person to the button that is still there, never to a reload first; a second press restores", async () => {
    vi.useFakeTimers();
    const restore = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(undefined);
    render(<ToastViewport />);
    offerAndWaitOutToast(ticketIn(30 * 60_000), { restore });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo Delete" }));
    });
    const said = getToasts().find((t) => t.tone === "danger")!.message;
    expect(said.indexOf("press Undo Delete again")).toBeGreaterThan(-1);
    expect(said.indexOf("press Undo Delete again")).toBeLessThan(said.indexOf("reload"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo Delete" }));
    });
    expect(restore).toHaveBeenCalledTimes(2);
    expect(getToasts().some((t) => t.message.endsWith("restored"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Undo Delete" })).toBeNull();
  });

  // A later delete's Undo is on screen. The wrong version said "reload the page" with no name, which reads as being
  // about the Undo on screen and takes that one away.
  it("names the delete it is about, and sends nobody to a reload first, when a later delete has taken the strip", async () => {
    vi.useFakeTimers();
    let fail: (e: unknown) => void = () => {};
    const restore = vi.fn(() => new Promise<void>((_ok, no) => void (fail = no)));
    render(<ToastViewport />);
    const first = { ...ticketIn(30 * 60_000), id: "t-first", label: "The first record" };
    offerAndWaitOutToast(first, { restore });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo Delete" }));
    });
    offerAndWaitOutToast({ ...ticketIn(30 * 60_000), id: "t-second", label: "The second record" });
    await act(async () => {
      fail(new TypeError("Failed to fetch"));
    });
    const said = getToasts().filter((t) => t.tone === "danger").map((t) => t.message);
    expect(said).toEqual([
      "The undo of The first record wasn't confirmed, and it can no longer be tried again here. Use or dismiss the Undo on screen first, then reload the page to see whether The first record was restored.",
    ]);
    expect(said[0].indexOf("Use or dismiss the Undo on screen first")).toBeLessThan(said[0].indexOf("reload"));
    // The later delete's Undo is untouched.
    expect(document.body.textContent).toContain("The second record deleted");
    expect((screen.getByRole("button", { name: "Undo Delete" }) as HTMLButtonElement).disabled).toBe(false);
  });

  // The strip's own timer has taken the offer away by the time the failure arrives: nothing is on screen, so the
  // sentence must not speak of "the Undo on screen". The wrong version drops the check that an offer is there.
  it("says the plain reload sentence when the strip is already gone and no other delete holds it", async () => {
    vi.useFakeTimers();
    let fail: (e: unknown) => void = () => {};
    const restore = vi.fn(() => new Promise<void>((_ok, no) => void (fail = no)));
    render(<ToastViewport />);
    offerAndWaitOutToast(ticketIn(60_000), { restore });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo Delete" }));
    });
    await act(async () => {
      vi.advanceTimersByTime(61_000); // the offer's timer fires and clears the strip
    });
    expect(screen.queryByRole("region", { name: "Undo delete" })).toBeNull();
    await act(async () => {
      fail(new TypeError("Failed to fetch"));
    });
    expect(getToasts().filter((t) => t.tone === "danger").map((t) => t.message)).toEqual([
      "The undo wasn't confirmed, and it can no longer be tried again here. Reload the page to see whether it was restored.",
    ]);
  });

  // The sentences are two or three steps long and one of them is nowhere else on screen.
  it("keeps a not-confirmed sentence up longer than an ordinary error, and a route's own refusal as long as before", async () => {
    vi.useFakeTimers();
    const restore = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockRejectedValueOnce(new Error("This delete can't be undone."));
    render(<ToastViewport />);
    offerAndWaitOutToast(ticketIn(30 * 60_000), { restore });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo Delete" }));
    });
    expect(getToasts().filter((t) => t.tone === "danger").map((t) => t.ttl)).toEqual([UNDO_NOT_CONFIRMED_TTL]);
    expect(UNDO_NOT_CONFIRMED_TTL).toBeGreaterThanOrEqual(15_000);
    await act(async () => {
      vi.advanceTimersByTime(6_001);
    });
    expect(getToasts().some((t) => t.message.startsWith("The undo wasn't confirmed."))).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo Delete" }));
    });
    expect(getToasts().filter((t) => t.message === "This delete can't be undone.").map((t) => t.ttl)).toEqual([6000]);
  });

  it("names no button when there is none left: the window passed while the request was out", async () => {
    vi.useFakeTimers();
    let fail: (e: unknown) => void = () => {};
    const restore = vi.fn(() => new Promise<void>((_ok, no) => void (fail = no)));
    render(<ToastViewport />);
    offerAndWaitOutToast(ticketIn(60_000), { restore });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo Delete" }));
    });
    await act(async () => {
      vi.setSystemTime(Date.now() + 61_000);
      fail(new TypeError("Failed to fetch"));
    });
    expect(getToasts().filter((t) => t.tone === "danger").map((t) => t.message)).toEqual([
      "The undo wasn't confirmed, and it can no longer be tried again here. Reload the page to see whether it was restored.",
    ]);
    expect(screen.queryByRole("button", { name: "Undo Delete" })).toBeNull();
  });

  it("still says the fallback sentence when a restore throws something that is not an Error", async () => {
    const restore = vi.fn().mockRejectedValue("nope");
    const ticket = ticketIn(30 * 60_000);
    act(() => offerUndo(ticket, { restore }));
    await act(async () => {
      await undoDelete(ticket);
    });
    expect(getToasts().filter((t) => t.tone === "danger").map((t) => t.message)).toEqual(["Undo failed — please try again."]);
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
