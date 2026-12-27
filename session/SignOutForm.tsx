"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, buttonClasses } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { SIGN_OUT_FORM_ATTR, SIGN_OUT_RESUME_GRACE_MS, clearUnreadBadge } from "../ui/UnreadBadge";
import { clearRememberedViews } from "../ui/remembered-view";
import { allowNextUnload, hasUnsavedChanges, holdLeaveAgreed, withdrawLeaveAgreement } from "../ui/unsaved-guard";
import { announceSignOut } from "./channel";
import { SIGNED_OUT_PATH, SIGN_OUT_AS_PAGE_WENT_PARAM, SIGN_OUT_PATH } from "./policy";
import { SIGNED_OUT_AS_PAGE_WENT_KEY, SIGN_OUT_SAVE_WAIT_MS, flushBeforeSignOut, restoreSaveCounting, savesInFlight, signOutMustWait, waitForSaves } from "./saves";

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
//
// A save under way is waited for (v0.58.3, ./saves.ts). A hub that ends the
// session on the server refuses every request after the sign-out, so a save
// sent just before the press and handled after it lost the edit. With a save
// under way, or a page that registered something to send first
// (onBeforeSignOut), the press is held: the button reads busy, a second press
// does nothing, and the form is submitted when the saves are answered or
// SIGN_OUT_SAVE_WAIT_MS after the press, whichever is first. With nothing to
// wait for the press is the plain submit it always was. A page that has
// registered a flush is the exception: its press is always held, for the
// moment the flush is given to begin its save (SAVE_SETTLE_MS), and the
// button reads busy for that moment even when the flush sent nothing.
//
// Once a press is taken, the sign-out is sent, whatever the saves answered
// and whatever goes wrong while waiting (decided here, not an owner ruling):
//   - a save refused, failed or never answered: sent when the wait ends;
//   - an error in a page's flush: caught, then as above;
//   - the page closed, reloaded, sent elsewhere or put out of sight (another
//     tab, a phone's home screen) while waiting, or in the moments after the
//     post: sent at that moment, in a request that outlives the page. The
//     edit may be lost; the person is signed out. The browser's "Leave
//     site?" is not shown for a leave during the wait, whatever the page has
//     become: the prompt would stop the page and the sign-out with it;
//   - this form taken off the page while waiting: sent from a form of its own.
// The one thing that still keeps a person signed in is the question about
// unsaved changes, asked at the press and before anything is waited for, as
// since v0.53.4. A page's flush is not called once that question has been
// answered "without saving": the person chose to drop the edit.

// What a press that waited still has up: its listeners and its agreement to leave.
const stillUp = new Set<() => void>();

/** Test-only: take down what earlier presses left up for the page's going. */
export function endSignOutWaitsForTests(): void {
  for (const over of Array.from(stillUp)) over();
}

export function SignOutForm({
  children,
  label = "Sign Out",
  busyLabel = "Signing Out…",
  action = SIGN_OUT_PATH,
  className = "flex items-center gap-2",
  buttonClassName = buttonClasses({ variant: "ghost", size: "sm", className: "whitespace-nowrap" }),
}: {
  children?: ReactNode;
  label?: string;
  /** The button's words while it waits for a save to be answered. */
  busyLabel?: string;
  action?: string;
  className?: string;
  buttonClassName?: string;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const sentAt = useRef(0);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  // Whether a save was under way when the press was held: the words follow it.
  const [saving, setSaving] = useState(false);
  const waiting = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const leaving = () => {
    sentAt.current = Date.now();
    clearUnreadBadge({ untilInput: true });
    clearRememberedViews();
    announceSignOut();
  };

  // The sign-out goes now. Through the form where it is still on the page, so
  // a hub's own submit listener hears it; otherwise from a form made for it.
  // Says whether it went: a listener of the hub's may cancel the form's post.
  const send = (): boolean => {
    // The browser's "Leave site?" must not stop this post. After a wait the
    // leave is agreed for as long as the wait's hold lasts (waitThenSend), even
    // if the page has become unsaved since the press; with no wait, Sign Out
    // Without Saving has just agreed to it.
    let went = true;
    try {
      const form = formRef.current;
      if (form?.isConnected) {
        // Last to hear the submit: whether anything cancelled it.
        const heard = (e: Event) => {
          if (e.target === form) went = !e.defaultPrevented;
        };
        window.addEventListener("submit", heard);
        try {
          form.requestSubmit();
        } finally {
          window.removeEventListener("submit", heard);
        }
        // Cancelled: nothing is leaving, so the next leave is asked about as usual,
        // and so is the next press (it is not "still on its way").
        if (!went) {
          withdrawLeaveAgreement();
          sentAt.current = 0;
        }
        return went;
      }
    } catch {
      // The form could not be submitted as it stands: the other way.
    }
    leaving();
    const own = document.createElement("form");
    own.method = "post";
    own.action = action;
    own.hidden = true;
    document.body.appendChild(own);
    own.submit();
    return true;
  };

  // The agreement to leave is for the leave that follows at once. A page still
  // here later (the browser's Stop button; a page with no guarded editor, whose
  // agreement nothing used up) has stayed, and its next edit is guarded again.
  const sendThenForget = () => {
    if (send()) setTimeout(withdrawLeaveAgreement, SIGN_OUT_RESUME_GRACE_MS);
  };

  // Holds the press until the page's saves are answered, or the limit. Every
  // way out of it ends in the sign-out being sent.
  const waitThenSend = async (flush: boolean) => {
    if (waiting.current) return;
    waiting.current = true;
    setBusy(true);
    // The person has decided to go. Closing the tab during the wait must not
    // meet "Leave site?" on a page that has become unsaved meanwhile: the
    // prompt stops the page, and with it the sign-out, for as long as it is up.
    const releaseLeave = holdLeaveAgreed();
    // The page going away is the only thing that can stop the code below.
    // Two ways of going, told apart because they need different things.
    //
    // Closed, reloaded or sent elsewhere (pagehide): a beacon, which outlives
    // the page. Whether it arrives cannot be known from here.
    //
    // Put out of sight (another tab, a phone's home screen): the page may be
    // ended with no other word, so the sign-out is sent at once; but the page
    // may also still be here when the wait ends, so it is sent in a way whose
    // answer can be read. Only an answer from the route counts as "signed
    // out". With one, the form is NOT posted when the wait ends: the person
    // may have signed in again in another tab since, with a session the
    // form's post would carry and end. With none by then (lost, refused,
    // still on its way), the form is posted as ever: a person who pressed
    // Sign Out is not left signed in because a request was lost.
    const marking = () => {
      leaving();
      // A page that comes straight back (a reload) asks at once whether it is still signed in.
      try {
        window.sessionStorage.setItem(SIGNED_OUT_AS_PAGE_WENT_KEY, String(Date.now()));
      } catch {
        // No storage: the next refused call, or a return to the tab, says so.
      }
    };
    let beaconed = false;
    let whenHidden: { answered: boolean } | null = null;
    const onHide = () => {
      // Already answered: signed out. A second request could only end a newer sign-in.
      if (beaconed || whenHidden?.answered) return;
      beaconed = true;
      if (!whenHidden) marking();
      sendAsThePageGoes(action);
    };
    const onHidden = () => {
      if (document.visibilityState !== "hidden" || whenHidden || beaconed) return;
      marking();
      whenHidden = sendAndHearBack(action);
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHidden);
    // Everything the wait set up is taken down when the page has gone, or has plainly stayed.
    const over = () => {
      stillUp.delete(over);
      clearTimeout(later);
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHidden);
      releaseLeave();
      // A second press may be waiting by now: its own hold and its busy state stand.
      if (!waiting.current) {
        withdrawLeaveAgreement();
        if (mounted.current) setBusy(false);
      }
    };
    try {
      const flushed = flush ? flushBeforeSignOut() : 0;
      if (mounted.current) setSaving(savesInFlight() > 0);
      // After a flush the page is given a moment to begin its save, even with none begun yet.
      await waitForSaves(SIGN_OUT_SAVE_WAIT_MS, { held: flushed > 0 });
    } catch {
      // Nothing here may keep the person signed in.
    } finally {
      waiting.current = false;
    }
    let later: ReturnType<typeof setTimeout> | undefined;
    stillUp.add(over);
    // Answered already, from when the page was put out of sight: no second
    // sign-out; go where the form's answer would have led.
    const signedOut = (whenHidden as { answered: boolean } | null)?.answered === true;
    let stays = true;
    try {
      if (signedOut) window.location.assign(SIGNED_OUT_PATH);
      // A post a hub's listener cancelled is no sign-out: nothing is going.
      stays = !signedOut && !send();
    } finally {
      if (stays) over();
      // Otherwise the listeners and the agreement stay until the page has gone:
      // a tab closed in the instant after the post is still signed out (the post
      // itself may not have left the browser yet). A page still here after
      // that has stayed (the browser's Stop button), and is itself again.
      else later = setTimeout(over, SIGN_OUT_RESUME_GRACE_MS);
    }
  };

  return (
    <>
      <form
        ref={formRef}
        method="post"
        action={action}
        className={className}
        {...{ [SIGN_OUT_FORM_ATTR]: "" }}
        onSubmit={leaving}
      >
        {children}
        <button
          type="submit"
          className={buttonClassName}
          // Not `disabled`: the button keeps the focus that pressed it.
          aria-busy={busy || undefined}
          aria-disabled={busy || undefined}
          onClick={(e) => {
            if (waiting.current) {
              e.preventDefault();
              return;
            }
            if (!hasUnsavedChanges()) {
              restoreSaveCounting();
              if (!signOutMustWait()) return;
              e.preventDefault();
              void waitThenSend(true);
              return;
            }
            e.preventDefault();
            // Sent moments ago and still leaving (a slow answer): asking again would offer a
            // Keep Editing that can't stop it. Later than this the page has most likely stayed.
            if (Date.now() - sentAt.current < SIGN_OUT_RESUME_GRACE_MS) return;
            setAsking(true);
          }}
        >
          {busy ? busyLabel : label}
        </button>
        {/* Kept in the page (empty) so the wait is announced when it begins. */}
        <span role="status" className="sr-only">
          {!busy ? "" : saving ? "Finishing a save, then signing out." : "Signing out."}
        </span>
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
                // The edit on the page is dropped; a save already sent is still waited for.
                if (savesInFlight() > 0) void waitThenSend(false);
                else sendThenForget();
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

// A request that outlives the page: the person pressed Sign Out and then
// closed the tab, or left, before the sign-out had gone. It is marked, so the
// route can tell it from a press.
//
// It also goes when the page that leaves is the sign-out's own (the form's
// post was answered and the signed-out page is replacing this one): from here
// that cannot be told from a tab closed with the post still in the air. So an
// ordinary held Sign Out posts twice, the form and then this. The second one
// reaches the route with the session cookie gone and the signed-out time set,
// and the route changes nothing for it (signOutRoute).
function markedAddress(action: string): string {
  return `${action}${action.includes("?") ? "&" : "?"}${SIGN_OUT_AS_PAGE_WENT_PARAM}=1`;
}

function sendAsThePageGoes(action: string): void {
  const marked = markedAddress(action);
  try {
    if (typeof navigator.sendBeacon === "function" && navigator.sendBeacon(marked)) return;
  } catch {
    // Try the other way.
  }
  try {
    void fetch(marked, { method: "POST", keepalive: true, credentials: "same-origin" }).catch(() => {});
  } catch {
    // Nothing more a closing page can do.
  }
}

// For a page put out of sight: the same marked request, sent so that its
// answer can be read. `answered` turns true only when the route has answered
// (its redirect, not followed, or any ok answer). An error answer, a request
// that fails and one still on its way all leave it false.
function sendAndHearBack(action: string): { answered: boolean } {
  const outcome = { answered: false };
  try {
    void fetch(markedAddress(action), { method: "POST", keepalive: true, credentials: "same-origin", redirect: "manual" }).then(
      (res) => {
        outcome.answered = res.ok || res.type === "opaqueredirect";
      },
      () => {},
    );
  } catch {
    // Not sent: the form's post does it.
  }
  return outcome;
}
