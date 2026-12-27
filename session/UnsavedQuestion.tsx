"use client";

import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { SIGN_OUT_FORM_ATTR } from "../ui/UnreadBadge";
import { forgetLeftUnanswered, onUnsavedChange, savingIsReported, someLeftUnanswered, unsavedState } from "../ui/unsaved-guard";

// The question Sign Out (SignOutForm) and the last-hour line's Sign In Again
// (SessionEndWarning) ask before unsaved edits are left. One component, so the
// two cannot drift. Not on the `session` barrel.
//
// Two sets of words (v0.58.4). When every unsaved edit on the page is being
// sent (useUnsavedGuard's `saving`), "have not been saved" and "they are lost"
// may both be untrue, so the question says what is known. With no editor
// passing `saving` only the first set can show, and nothing else here acts.
//
// The words follow the page while the question is up, because the answer can
// arrive under it:
//   - refused, or something else unsaved: the ordinary words, which are now true;
//   - saved, nothing unsaved left: the question closes and the Sign Out that
//     was pressed goes ahead (`onSaved`, v0.58.5). The owner's ruling
//     (2026-12-27): asked "Should a save that lands under the "still being
//     saved" question finish the Sign Out, or leave the person signed in as
//     built?", with the recommendation to finish it, he answered "3-Agree with
//     your recommendation".
// Decided here, not in his ruling:
//   - Sign In Again passes no `onSaved`: its question closes and the person
//     presses again (SessionEndWarning says why);
//   - "saved" is an editor that says so: one that was being sent and is then not
//     dirty. Where that is not known the question only closes, as Wait would
//     have done, and nobody is signed out: an editor that left the page while
//     its edit was being sent, or an edit that was refused and then dropped.
//
// The description is a live region from the moment the question opens on a page
// where an editor passes `saving`, so a change of words either way is a change
// inside a region that was already there. With no such editor the words never
// change, and the markup is what it was in v0.58.3.

const ORDINARY = {
  "sign-out": {
    title: "Sign out without saving?",
    description: "Your changes on this page have not been saved. If you sign out now they are lost.",
    stay: "Keep Editing",
    go: "Sign Out Without Saving",
  },
  "sign-in": {
    title: "Sign in again without saving?",
    description: "Your changes on this page have not been saved. If you sign in again now they are lost.",
    stay: "Keep Editing",
    go: "Sign In Without Saving",
  },
};

const BEING_SAVED: typeof ORDINARY = {
  "sign-out": {
    title: "Your changes are still being saved",
    description: "Wait for the answer before you sign out. If you sign out now, check afterwards whether they were saved.",
    stay: "Wait",
    go: "Sign Out Anyway",
  },
  "sign-in": {
    title: "Your changes are still being saved",
    description: "Wait for the answer before you sign in again. If you sign in again now, check afterwards whether they were saved.",
    stay: "Wait",
    go: "Sign In Anyway",
  },
};

export function UnsavedQuestion({
  about,
  open,
  onStay,
  onGo,
  onSaved = onStay,
}: {
  about: keyof typeof ORDINARY;
  open: boolean;
  /** Keep Editing, Wait, the close button, Escape; and nothing is unsaved any more, for a reason not known to be a save. */
  onStay: () => void;
  onGo: () => void;
  /** Everything it said was still being saved has been saved, and nothing else is unsaved. Not passed: `onStay`. */
  onSaved?: () => void;
}) {
  const state = useSyncExternalStore(onUnsavedChange, unsavedState, () => "none" as const);
  // Null until this asking has said "still being saved": only then does an answer close it.
  // Then what the page last held, so a save that landed is told from an edit refused and dropped.
  const [last, setLast] = useState<"saving" | "unsaved" | null>(null);
  const reported = useSyncExternalStore(onUnsavedChange, savingIsReported, () => false);
  // Kept for as long as this asking is up, also when the editor that reported leaves the page.
  const [live, setLive] = useState(false);
  const saysSaving = open && state === "saving";
  if (saysSaving && last !== "saving") setLast("saving");
  if (open && state === "unsaved" && last === "saving") setLast("unsaved");
  if (!open && last) setLast(null);
  if (open && reported && !live) setLive(true);
  if (!open && live) setLive(false);

  useLayoutEffect(() => {
    if (open) forgetLeftUnanswered();
  }, [open]);

  const answered = open && last !== null && state === "none";
  const landed = answered && last === "saving";
  useLayoutEffect(() => {
    if (!answered) return;
    if (landed && !someLeftUnanswered()) onSaved();
    else onStay();
  }, [answered, landed, onSaved, onStay]);

  // An answered question closes before it is painted again: no word of it changes on the way.
  const words = (saysSaving || answered ? BEING_SAVED : ORDINARY)[about];
  return (
    <Dialog
      open={open}
      onClose={onStay}
      title={words.title}
      description={live ? <span role="status">{words.description}</span> : words.description}
      closeOnBackdrop={false}
      footer={
        <>
          <Button variant="ghost" onClick={onStay}>
            {words.stay}
          </Button>
          <Button
            variant="danger"
            // Marked like the form: a click here is the sign-out, not activity that wakes a hub's paused poll.
            {...(about === "sign-out" ? { [SIGN_OUT_FORM_ATTR]: "" } : {})}
            onClick={onGo}
          >
            {words.go}
          </Button>
        </>
      }
    />
  );
}
