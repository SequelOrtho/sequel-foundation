"use client";

import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { SIGN_OUT_FORM_ATTR } from "../ui/UnreadBadge";
import { onUnsavedChange, savingIsReported, unsavedState } from "../ui/unsaved-guard";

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
// arrive under it (decided here, not an owner ruling):
//   - refused, or something else unsaved: the ordinary words, which are now true;
//   - saved, nothing unsaved left: the question closes, as Wait would have done,
//     and the page's own answer is there to read. Nobody is signed out by it.
//     The alternative, finishing the Sign Out that was pressed, is on the
//     owner's list; staying signed in is not his decision.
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
}: {
  about: keyof typeof ORDINARY;
  open: boolean;
  /** Keep Editing, Wait, the close button, Escape; and the changes were saved while the question was up. */
  onStay: () => void;
  onGo: () => void;
}) {
  const state = useSyncExternalStore(onUnsavedChange, unsavedState, () => "none" as const);
  // Whether this asking has said "still being saved": only then does a saved answer close it.
  const [saidSaving, setSaidSaving] = useState(false);
  const reported = useSyncExternalStore(onUnsavedChange, savingIsReported, () => false);
  // Kept for as long as this asking is up, also when the editor that reported leaves the page.
  const [live, setLive] = useState(false);
  const saysSaving = open && state === "saving";
  if (saysSaving && !saidSaving) setSaidSaving(true);
  if (!open && saidSaving) setSaidSaving(false);
  if (open && reported && !live) setLive(true);
  if (!open && live) setLive(false);

  const answered = open && saidSaving && state === "none";
  useLayoutEffect(() => {
    if (answered) onStay();
  }, [answered, onStay]);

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
