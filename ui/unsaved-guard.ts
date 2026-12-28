"use client";

import { useEffect, useState } from "react";
import { NAV_PROGRESS_ATTR, NAV_PROGRESS_OFF } from "./nav-progress-off";

// Global "unsaved changes" guard. Any surface with dirty local draft state calls
// useUnsavedGuard(key, dirty); while at least one key is dirty, a single
// beforeunload handler warns before the tab is closed or reloaded.
//
// Keys are namespaced by the caller so multiple editors coexist without
// clobbering each other. Two consequences worth knowing:
//
//   - The key must be unique per mounted surface. Two surfaces sharing a key
//     means one unmounting deletes the other's dirty flag and the warning
//     silently stops firing. Prefix with the surface ("editor:pilot").
//   - The handler is installed lazily and left in place — a no-op once every
//     key clears, which is cheaper than add/remove churn on each keystroke.
//
// Lifted from the Acquisition Hub, where it sat in the app while the rest of
// the §3 save kit lived here; it has no app-specific content.

/**
 * On a link that is itself the decision to lose the edits (SessionWatch's Sign
 * In Again): a guard that holds links in the app lets it through.
 */
export const DISCARD_LINK_ATTR = "data-discard";

const dirtyKeys = new Set<string>();
// Dirty keys whose editor keeps its draft in the tab (useUnsavedGuard's `keepsDraft`).
const keptKeys = new Set<string>();
// Dirty keys whose edit has been sent and not yet answered (useUnsavedGuard's `saving`).
const savingKeys = new Set<string>();
// Keys of mounted editors showing something the person must read (useUnsavedGuard's `toRead`).
const toReadKeys = new Set<string>();
// Keys of mounted editors that pass `saving` at all, dirty or not.
const savingAwareKeys = new Set<string>();
// Editors gone while their edit was being sent, with the key they had: nobody can say how it was answered.
const leftUnanswered = new Map<object, string>();
// Since watchForSaves: something other than an edit being sent and then saved was seen.
let notOnlySaved = false;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
let installed = false;
// The page may leave without a question (allowNextUnload): the browser must not ask again.
let leaveAgreed = false;
// How many callers hold the leave agreed for a while (holdLeaveAgreed). Only
// SignOutForm does, from a Sign Out press it has taken until that sign-out
// has gone: at every other time this is 0 and changes nothing.
let leaveHeld = 0;

function beforeUnload(e: BeforeUnloadEvent) {
  const agreed = leaveAgreed;
  leaveAgreed = false; // one leave only: a page that is still here afterwards is guarded again
  if (agreed || leaveHeld > 0 || dirtyKeys.size === 0) return;
  e.preventDefault();
  // Legacy browsers require returnValue to be set to trigger the prompt.
  e.returnValue = "";
}

// A file link (NAV_PROGRESS_OFF) pressed while something is unsaved opens its
// answer in a new tab, for that one press (v0.60.3). In this tab the browser
// asks "Leave site?" before it sends the request, a good file included, and
// nobody can know then whether a file will come: standing down instead would
// lose the edits whenever the answer is a page (seen in Chromium). In a new tab
// a file is saved and Chromium closes the tab; a refusal shows there, and this
// page keeps its edits. Heard last, on the window: a press some handler took
// is left to it. Nothing unsaved: nothing changes.
function openFileBeside(e: MouseEvent) {
  if (dirtyKeys.size === 0 || e.defaultPrevented) return;
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!a || a.getAttribute(NAV_PROGRESS_ATTR) !== NAV_PROGRESS_OFF[NAV_PROGRESS_ATTR]) return;
  if (a.hasAttribute("download") || (a.target && a.target !== "_self")) return;
  const before = a.getAttribute("target");
  a.setAttribute("target", "_blank");
  // The browser reads the target as soon as the click has been heard; then the link is as it was.
  setTimeout(() => {
    if (before === null) a.removeAttribute("target");
    else a.setAttribute("target", before);
  }, 0);
}

function ensureInstalled() {
  if (installed || typeof window === "undefined") return;
  window.addEventListener("beforeunload", beforeUnload);
  window.addEventListener("click", openFileBeside);
  installed = true;
}

/**
 * `keepsDraft` (v0.58.0) is for an editor that keeps what was typed in the tab
 * and puts it back when the page comes up again (after signing in again, say).
 * Leaving still asks, as before. The one thing it changes: the signed-out screen
 * does not say the changes are lost on account of this editor
 * (losesUnsavedChanges). Default false: as before.
 *
 * `saving` (v0.58.4) is for an editor that stays dirty until its save is
 * answered: true while what is on the page is exactly what was sent and has not
 * been answered. A bare busy flag is right only where the fields are locked
 * during the send. Where they stay editable, words typed after the send are in
 * no request, so compare with what was sent:
 *
 *   const now = JSON.stringify(values);
 *   const [sent, setSent] = useState<string | null>(null);
 *   // after every check that can stop the send, first in its `try`: setSent(now)
 *   // in that `finally`: setSent((s) => (s === now ? null : s))
 *   useUnsavedGuard("entry-form", dirty, { saving: sent !== null && now === sent });
 *
 * (ADOPTING.md "Sign Out while a form is being sent" has the whole recipe.)
 *
 * Leaving still asks. What it changes: while EVERY dirty key on the
 * page is saving, Sign Out's question and the last-hour line's Sign In Again
 * question say the changes are still being saved, not that they are lost. It is
 * false again with the answer, whatever the answer is; clear `dirty` in the
 * same update when it was saved, and ONLY then: since v0.58.5 an editor that
 * goes from saving to not dirty has said "saved", and a Sign Out that was held
 * by that question goes ahead. An editor that puts the old values back when it
 * is refused must not pass `saving`.
 * Not passed: as before.
 *
 * `toRead` (v0.58.5) is for an editor that passes `saving`: true, in the same
 * update that clears `dirty`, when the saved answer came with something the
 * person must read, and for as long as it is on the page. While it is true a
 * save that lands under the question, this editor's or another's, only closes
 * it, and nobody is signed out. It does nothing else.
 */
export function useUnsavedGuard(
  key: string,
  dirty: boolean,
  { keepsDraft = false, saving, toRead = false }: { keepsDraft?: boolean; saving?: boolean; toRead?: boolean } = {},
) {
  const [editor] = useState(() => ({}));
  useEffect(() => {
    ensureInstalled();
    // Still here: the clean-up before this was only the last values going. Under another key it
    // is another record's editor now, and the first one's answer is not known.
    if ((leftUnanswered.get(editor) ?? key) !== key) notOnlySaved = true;
    leftUnanswered.delete(editor);
    if ((dirty && !saving) || toRead) notOnlySaved = true;
    if (dirty) dirtyKeys.add(key);
    else dirtyKeys.delete(key);
    if (dirty && keepsDraft) keptKeys.add(key);
    else keptKeys.delete(key);
    if (dirty && saving) savingKeys.add(key);
    else savingKeys.delete(key);
    if (toRead) toReadKeys.add(key);
    else toReadKeys.delete(key);
    if (saving !== undefined) savingAwareKeys.add(key);
    else savingAwareKeys.delete(key);
    changed();
    return () => {
      if (dirty && saving) leftUnanswered.set(editor, key);
      dirtyKeys.delete(key);
      keptKeys.delete(key);
      savingKeys.delete(key);
      savingAwareKeys.delete(key);
      toReadKeys.delete(key);
      changed();
    };
  }, [editor, key, dirty, keepsDraft, saving, toRead]);
}

/** Aggregate dirty state — for tests, and for callers wanting to gate a router push. */
export function hasUnsavedChanges(): boolean {
  return dirtyKeys.size > 0;
}

/**
 * True when leaving the page now would lose something: some editor has unsaved
 * edits and does not keep a draft of them (`keepsDraft`). For words that say
 * "lost"; a question before leaving goes by hasUnsavedChanges.
 */
export function losesUnsavedChanges(): boolean {
  for (const key of dirtyKeys) if (!keptKeys.has(key)) return true;
  return false;
}

/**
 * What the page holds: nothing unsaved ("none"), unsaved edits that are all
 * being sent ("saving"), or at least one that is not ("unsaved"). For the
 * question before a sign-out; not on the `ui` barrel.
 */
export function unsavedState(): "none" | "unsaved" | "saving" {
  if (dirtyKeys.size === 0) return "none";
  for (const key of dirtyKeys) if (!savingKeys.has(key)) return "unsaved";
  return "saving";
}

/** Whether an editor on the page passes `saving`, so that the question's words can change while it is up. */
export function savingIsReported(): boolean {
  return savingAwareKeys.size > 0;
}

/** The question calls it when it opens: onlySavedSince counts from here. */
export function watchForSaves(): void {
  leftUnanswered.clear();
  notOnlySaved = unsavedState() === "unsaved";
}

/**
 * Whether every edit seen since watchForSaves was being sent and then said it
 * was saved. False for good, until the next watchForSaves, once anything else
 * was seen: an edit not being sent (refused, failed, typed since the send), an
 * editor that left the page or changed its key unanswered, or a saved answer
 * with something to read. False too while anything on the page is to be read,
 * also from before. Kept here and not in the question, so that no state
 * between two of its renders is missed.
 */
export function onlySavedSince(): boolean {
  return !notOnlySaved && leftUnanswered.size === 0 && toReadKeys.size === 0;
}

/** Calls back when unsavedState or savingIsReported may have changed; returns the function that stops it. */
export function onUnsavedChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The person has answered an in-app question and agreed to lose the edits
 * (SignOutForm's "Sign Out Without Saving"), or the session is over and they
 * can't be saved (SessionWatch's Sign In Again): the browser's own prompt is
 * skipped for the next unload, once.
 *
 * On the `ui` barrel since v0.58.7 (an engineering choice, not an owner
 * ruling; until then it was kept off it, with the words "an editor that leaves
 * by itself saves first, or clears its dirty flag"). That still holds for an
 * editor. The export is for a hub that draws a session-ended screen of its
 * own over a form registered with useUnsavedGuard: there is no session left
 * to save with, and without this call the browser asks "Leave site?" about
 * edits that cannot be saved. Call it only in the handler of the press that
 * unloads the page (a full page load, not a move the router makes): the
 * agreement is used up by the next unload whenever that comes, and the name
 * that takes an unused one back (withdrawLeaveAgreement) is not on the barrel.
 */
export function allowNextUnload(): void {
  leaveAgreed = true;
}

/**
 * The leave is agreed for as long as this is held, however often the browser
 * asks: returns the function that ends it (once). For a Sign Out press that
 * has been taken and is waiting for a save (v0.58.3): the person has decided
 * to go, so closing the tab during the wait must not meet "Leave site?",
 * which would stop the page and with it the sign-out. Not on the `ui` barrel.
 */
export function holdLeaveAgreed(): () => void {
  leaveHeld += 1;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    leaveHeld -= 1;
  };
}

/**
 * Takes back an agreement made with allowNextUnload that no unload used: the
 * leave it was for did not happen (a listener cancelled the sign-out's post,
 * or the page stayed), and the next one must be asked about as usual.
 */
export function withdrawLeaveAgreement(): void {
  leaveAgreed = false;
}

/** Test-only: drop every registered key. */
export function resetUnsavedGuard(): void {
  dirtyKeys.clear();
  keptKeys.clear();
  savingKeys.clear();
  savingAwareKeys.clear();
  leftUnanswered.clear();
  toReadKeys.clear();
  notOnlySaved = false;
  leaveAgreed = false;
  leaveHeld = 0;
}
