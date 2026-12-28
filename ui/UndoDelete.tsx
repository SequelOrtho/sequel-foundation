"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { Button } from "./Button";
import { dismissToast, toastError, toastSaved, toastUndo, useToasts } from "./toast/store";
import { undoTicketExpired, UNDO_WINDOW_MINUTES, type UndoTicket } from "../undo/window";

// Undo for deletes (DESIGN-CONVENTIONS §3 "Deletes can be undone for 30
// minutes"). A delete route answers `{ undo: UndoTicket }`; the surface calls
// `offerUndo(ticket)`, which fires the Undo toast (10 s) and keeps the same
// Undo on screen in the toast stack (`UndoStrip`, rendered by the
// ToastViewport every hub already mounts) until the 30-minute window closes.
// The offer lives in a module-level store like the toasts, so it survives the
// client navigation most deletes end with ("back to the list"). The server is
// the authority on the window — the strip only hides itself when it ends.
//
// An Undo whose request got no answer (v0.59.0). The request may have
// arrived, so nothing here says it failed. The rule: an instruction lives
// beside the button it names, in the strip, tied to its ticket, and goes when
// the button goes. Where this page offers no button for that delete any more,
// the person is told a fact about the named record in a toast, with nothing
// to press, dismiss or reload. There is no list of notices.

/** In the strip, beside its Undo Delete: the undo got no answer and can be tried again. */
export const undoNotConfirmedRetry = (label: string) =>
  `The undo of ${label} wasn't confirmed. Check your connection, then press Undo Delete again.`;
/** In the strip, in that sentence's place: the try after an unanswered one was refused. */
export const undoNotConfirmedRefused = (label: string) =>
  `The first try to undo ${label} may have worked. Look for ${label} where it was before trying again.`;
/** A toast: the undo got no answer and this page has no Undo for that delete
 *  any more. A fact, with no instruction: the view was not re-read. */
export const undoNotConfirmedFact = (label: string) =>
  `The undo of ${label} wasn't confirmed, so it may or may not be back. This page may not show it yet.`;

/** "No answer": the request was dropped, aborted or timed out, so its outcome
 *  is not known. Read by name: an error from another realm (jsdom, an iframe)
 *  is not `instanceof` this one's TypeError. A 502 / 504 a gateway answers is
 *  an answer, and reads as the route's fallback words. */
function noAnswer(err: unknown): boolean {
  const name = (err as { name?: unknown } | null)?.name;
  return name === "TypeError" || name === "AbortError" || name === "TimeoutError";
}

/** The family restore route every hub mounts. */
export const UNDO_RESTORE_PATH = "/api/undo";

/** POST the ticket to the hub's restore route; throws the route's message on refusal. */
export async function postUndo(ticket: Pick<UndoTicket, "id">, path: string = UNDO_RESTORE_PATH): Promise<void> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: ticket.id }),
  });
  if (res.ok) return;
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  throw new Error(typeof body?.error === "string" ? body.error : "Undo failed — please try again.");
}

export type UndoOfferOptions = {
  /** Toast wording; defaults to "<label> deleted". */
  message?: string;
  /** Defaults to POST /api/undo. */
  restore?: (ticket: UndoTicket) => Promise<void>;
  /** Re-fetch or router.refresh() so the restored record reappears. */
  onRestored?: (ticket: UndoTicket) => void;
  /** Re-read the view (v0.59.0). Called in one place only: when a retry that
   *  follows an unanswered try is answered with a refusal while this is still
   *  the strip's offer (the strip then says to look where the record was).
   *  The server has just answered, so a re-read is safe. It is never called
   *  when no answer came: a re-read on a dead connection (Next's
   *  `router.refresh()`) can reload the page and lose the strip and unsaved
   *  work. Pass the re-read `onRestored` does, without its "restored"
   *  announcement, and never a navigation. `onRestored` is never called for
   *  this. */
  onUnconfirmed?: (ticket: UndoTicket) => void;
};

export type UndoOffer = {
  ticket: UndoTicket;
  busy: boolean;
  toastId: number;
  /** Set once a restore for this offer got no answer: "retry" while the last
   *  try got none, "refused" once a later try was answered with a refusal. */
  unconfirmed?: "retry" | "refused";
};

type Entry = UndoOffer & { opts: UndoOfferOptions; timer: ReturnType<typeof setTimeout> | null };

let entry: Entry | null = null;
let snapshot: UndoOffer | null = null;
const inflight = new Set<string>();
const listeners = new Set<() => void>();
/** The fact toast last pushed for a ticket id, so there is one per id at a time. */
const factToasts = new Map<string, number>();

/** A retry was refused and the strip says to look where the record was: let
 *  the hub re-read its view. Called from nowhere else. */
function tellUnconfirmed(ticket: UndoTicket, opts: UndoOfferOptions) {
  try {
    opts.onUnconfirmed?.(ticket);
  } catch (err) {
    console.error("undo: onUnconfirmed failed", err);
  }
}

function emit() {
  snapshot = entry && { ticket: entry.ticket, busy: entry.busy, toastId: entry.toastId, unconfirmed: entry.unconfirmed };
  for (const l of listeners) l();
}

function dropFact(id: string) {
  const toastId = factToasts.get(id);
  if (toastId === undefined) return;
  dismissToast(toastId);
  factToasts.delete(id);
}

function pushFact(ticket: UndoTicket) {
  dropFact(ticket.id);
  factToasts.set(ticket.id, toastError(undoNotConfirmedFact(ticket.label)));
}

/** Clear the offer. An unconfirmed offer that goes this way leaves its fact
 *  toast behind, unless `quiet` (the person's own Dismiss, a success, or a
 *  caller that speaks for itself) or a restore for it is in flight (its
 *  outcome will speak). */
function clear(id?: string, quiet = false) {
  if (!entry || (id && entry.ticket.id !== id)) return;
  const gone = entry;
  if (gone.timer) clearTimeout(gone.timer);
  dismissToast(gone.toastId);
  entry = null;
  emit();
  if (!quiet && gone.unconfirmed && !inflight.has(gone.ticket.id)) pushFact(gone.ticket);
}

/** Offer Undo for a delete that just succeeded. Replaces any earlier offer
 *  (the strip holds the latest delete; an earlier one stays undoable on the
 *  server until its own window ends). */
export function offerUndo(ticket: UndoTicket, opts: UndoOfferOptions = {}) {
  clear();
  dropFact(ticket.id);
  const toastId = toastUndo(opts.message ?? `${ticket.label} deleted`, () => undoDelete(ticket));
  const ms = new Date(ticket.expiresAt).getTime() - Date.now();
  const timer = setTimeout(() => clear(ticket.id), Math.max(0, ms));
  entry = { ticket, busy: false, toastId, opts, timer };
  emit();
}

/** Run the restore for the current offer (or the given ticket). Runs once per
 *  ticket at a time, however many buttons are clicked. */
export async function undoDelete(ticket: UndoTicket | undefined = entry?.ticket): Promise<void> {
  if (!ticket || inflight.has(ticket.id)) return;
  inflight.add(ticket.id);
  const isOffer = () => entry?.ticket.id === ticket.id;
  const opts = entry && isOffer() ? entry.opts : {};
  // A fact toast for this ticket goes while the new try runs: its outcome
  // will speak.
  const hadFact = factToasts.has(ticket.id);
  dropFact(ticket.id);
  // Known only here: whether this try follows one that got no answer.
  const wasUnconfirmed = hadFact || (!!entry && isOffer() && entry.unconfirmed !== undefined);
  if (entry && isOffer()) {
    dismissToast(entry.toastId);
    entry = { ...entry, busy: true };
    emit();
  }
  let failure: { err: unknown } | null = null;
  try {
    await (opts.restore ?? postUndo)(ticket);
  } catch (err) {
    failure = { err };
  }
  inflight.delete(ticket.id);
  if (failure) {
    const stillOffered = !!entry && isOffer() && !undoTicketExpired(ticket);
    if (noAnswer(failure.err)) {
      if (entry && stillOffered) {
        // The sentence goes in the strip, beside the button it names. No toast.
        entry = { ...entry, busy: false, unconfirmed: "retry" };
        emit();
      } else {
        clear(ticket.id, true);
        pushFact(ticket);
      }
      return;
    }
    toastError(failure.err instanceof Error ? failure.err.message : "Undo failed — please try again.");
    if (entry && stillOffered) {
      const refused = entry.unconfirmed !== undefined;
      entry = { ...entry, busy: false, unconfirmed: refused ? "refused" : undefined };
      emit();
      // The server has just answered and the strip now says to look where
      // the record was: the one moment the hub's re-read is asked for.
      if (refused) tellUnconfirmed(ticket, entry.opts);
    } else {
      clear(ticket.id, true);
      if (wasUnconfirmed) pushFact(ticket);
    }
    return;
  }
  clear(ticket.id, true);
  dropFact(ticket.id);
  toastSaved(`${ticket.label} restored`);
  // The record is back; a failing refresh must not read as a failed undo.
  try {
    opts.onRestored?.(ticket);
  } catch (err) {
    console.error("undo: onRestored failed", err);
  }
}

/** Hide the strip. The delete stays undoable on the server until its window
 *  ends. Called on an offer whose undo was not confirmed, it leaves the fact
 *  toast for that delete (the strip's own Dismiss button does not). */
export function dismissUndo() {
  clear();
}

/** The strip's Dismiss button: the person read the strip and chose. */
function dismissByPerson() {
  clear(undefined, true);
}

/** Test-only: reset between cases. */
export function clearUndoOffer() {
  inflight.clear();
  clear(undefined, true);
  factToasts.clear();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
const getSnapshot = () => snapshot;

export function useUndoOffer(): UndoOffer | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/**
 * Keeps Undo on screen past the toast. The ToastViewport renders it once the
 * Undo toast has gone, so no hub mounts it by hand; it renders nothing
 * without an offer.
 */
export function UndoStrip({ hideWhileToastShows = false }: { hideWhileToastShows?: boolean }) {
  const offer = useUndoOffer();
  const toasts = useToasts();
  const region = useRef<HTMLDivElement>(null);
  // Not drawn while a try is in flight, so a second unanswered try fills the
  // paragraph again and is announced again.
  const said =
    !offer || offer.busy || !offer.unconfirmed
      ? ""
      : offer.unconfirmed === "retry"
        ? undoNotConfirmedRetry(offer.ticket.label)
        : undoNotConfirmedRefused(offer.ticket.label);
  // The pressed button was unmounted (the toast's Undo) or disabled, so focus
  // may have fallen to the body: put it on the button the sentence names.
  // Never taken from anywhere else.
  useEffect(() => {
    if (!said || document.activeElement !== document.body) return;
    region.current?.querySelector<HTMLButtonElement>("button[data-undo-delete]")?.focus();
  }, [said]);
  if (!offer) return null;
  if (hideWhileToastShows && toasts.some((t) => t.id === offer.toastId)) return null;
  const { ticket, busy } = offer;
  return (
    <div
      ref={region}
      role="region"
      aria-label="Undo delete"
      className="max-w-md rounded-md border border-brand/30 bg-white px-4 py-2 text-sm text-zinc-900 shadow-lg dark:bg-zinc-900 dark:text-zinc-100"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span>
          {ticket.label} deleted. You can undo this until {timeOf(ticket.expiresAt)} ({UNDO_WINDOW_MINUTES} minutes
          from the delete).
        </span>
        <Button size="sm" variant="outline" busy={busy} data-undo-delete="" onClick={() => void undoDelete(ticket)}>
          Undo Delete
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={dismissByPerson}>
          Dismiss
        </Button>
      </div>
      {/* Always mounted while the strip is, empty until there is something to
          say: a region inserted already filled is often not read (FND-6). */}
      <p role="alert" data-undo-unconfirmed="" className={`text-ryg-red-text${said ? " mt-2" : ""}`}>
        {said}
      </p>
    </div>
  );
}
