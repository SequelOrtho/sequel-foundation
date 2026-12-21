"use client";

import { useRef, useState, type ReactNode } from "react";
import { Button, buttonClasses } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { SIGN_OUT_FORM_ATTR, SIGN_OUT_RESUME_GRACE_MS, clearUnreadBadge } from "../ui/UnreadBadge";
import { clearRememberedViews } from "../ui/remembered-view";
import { allowNextUnload, hasUnsavedChanges } from "../ui/unsaved-guard";
import { announceSignOut } from "./channel";
import { SIGN_OUT_PATH } from "./policy";

// The header's Sign Out control (DESIGN-CONVENTIONS §4 "Signing out"). A plain
// HTML form POST to the hub's /auth/sign-out route, never a Server Action, so it
// works from any page, before hydration, across a deploy, and after the session
// has already expired. `children` render before the button (the signed-in
// email). Submitting tells the hub's other open tabs (SessionWatch), takes
// the unread count off this tab (UnreadBadge) and forgets this tab's list
// filters (useRememberedState), so the next person starts clean.
//
// Unsaved work is asked about BEFORE the form is submitted (v0.53.4). The
// browser's own "Leave site?" prompt comes after the submit, when the other
// tabs have already been told and this one has marked itself as leaving, and
// nothing tells the page that the person chose to stay: a cancelled Sign Out
// hid the other tabs behind the signed-out screen and left this one unable to
// show it. So while useUnsavedGuard has unsaved edits the click opens a dialog
// and nothing else happens; Sign Out Without Saving submits, and the browser
// does not ask a second time. The click is held, not the submit, so a hub's own
// listener for the form's submit (its waiting count, a saved draft) hears only
// a sign-out that is really going.
//
// The other tabs are told at the submit and not later (on `pagehide`, say): a
// background poll of theirs that is answered after the sign-out would re-issue
// the session cookie, and their stores stop polling on this message.

export function SignOutForm({
  children,
  label = "Sign Out",
  action = SIGN_OUT_PATH,
  className = "flex items-center gap-2",
  buttonClassName = buttonClasses({ variant: "ghost", size: "sm", className: "whitespace-nowrap" }),
}: {
  children?: ReactNode;
  label?: string;
  action?: string;
  className?: string;
  buttonClassName?: string;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const sentAt = useRef(0);
  const [asking, setAsking] = useState(false);
  return (
    <>
      <form
        ref={formRef}
        method="post"
        action={action}
        className={className}
        {...{ [SIGN_OUT_FORM_ATTR]: "" }}
        onSubmit={() => {
          sentAt.current = Date.now();
          clearUnreadBadge({ untilInput: true });
          clearRememberedViews();
          announceSignOut();
        }}
      >
        {children}
        <button
          type="submit"
          className={buttonClassName}
          onClick={(e) => {
            if (!hasUnsavedChanges()) return;
            e.preventDefault();
            // Sent moments ago and still leaving (a slow answer): asking again would offer a
            // Keep Editing that can't stop it. Later than this the page has most likely stayed.
            if (Date.now() - sentAt.current < SIGN_OUT_RESUME_GRACE_MS) return;
            setAsking(true);
          }}
        >
          {label}
        </button>
      </form>
      {/* Outside the form, so its buttons can never submit it. */}
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title="Sign out without saving?"
        description="Your changes on this page have not been saved. If you sign out now they are lost."
        closeOnBackdrop={false}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAsking(false)}>
              Keep Editing
            </Button>
            <Button
              variant="danger"
              // Marked like the form: a click here is the sign-out, not activity that wakes a hub's paused poll.
              {...{ [SIGN_OUT_FORM_ATTR]: "" }}
              onClick={() => {
                setAsking(false);
                allowNextUnload();
                formRef.current?.requestSubmit();
              }}
            >
              Sign Out Without Saving
            </Button>
          </>
        }
      />
    </>
  );
}
