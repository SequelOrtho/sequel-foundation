"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, buttonClasses } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { SIGN_OUT_FORM_ATTR, SIGN_OUT_RESUME_GRACE_MS, clearUnreadBadge } from "../ui/UnreadBadge";
import { clearRememberedViews } from "../ui/remembered-view";
import { allowNextUnload, hasUnsavedChanges, holdLeaveAgreed, onUnsavedChange, onlySavedSince, unsavedState, withdrawLeaveAgreement } from "../ui/unsaved-guard";
import { UnsavedQuestion } from "./UnsavedQuestion";
import { announceSignOut } from "./channel";
import { SIGN_OUT_ALREADY_POSTED, SIGN_OUT_AS_PAGE_WENT_PARAM, SIGN_OUT_PATH } from "./policy";
import { SIGNED_OUT_AS_PAGE_WENT_KEY, SAVE_SETTLE_MS, SIGN_OUT_SAVE_WAIT_MS, flushBeforeSignOut, onSaveNews, restoreSaveCounting, savesFailed, savesInFlight, savesRefusedSignedOut, savesUnanswered, signOutMustWait, waitForSaves } from "./saves";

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
// When every unsaved edit is being sent (useUnsavedGuard's `saving`, v0.58.4)
// the question says so instead: Wait, or Sign Out Anyway. Both second buttons
// do the same thing. If they are all saved while that question is up, the Sign
// Out goes ahead without another press (v0.58.5, the owner's ruling, quoted in
// ./UnsavedQuestion.tsx).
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
// wait for the press is the plain submit it always was. There are two
// exceptions, held for SAVE_SETTLE_MS at least, with the button busy. A page
// that has registered a flush: the flush is given that moment to begin its
// save, even when it sent nothing. And a Sign Out finished by a save that
// landed under the question (v0.58.5): it is always held for that moment, and
// waits for no save. With any other save under way it does not go at all.
//
// A save refused or failed during that wait calls the Sign Out off (v0.58.6).
// The owner's ruling (2026-12-28): asked "should a Sign Out the person pressed
// also be called off when a save is refused during its wait?", he answered
// "Yes." When the wait ends nothing is sent, the button is itself again, and a
// dialog says so (CalledOff, below). How is decided here, not by him:
//   - what counts is savesFailed(): an answer of 400 or more, a request with no
//     answer (dropped, timed out, aborted by the page), a tracked save that
//     says `{ ok: false }`, a flush that throws or rejects;
//   - not once one of them is answered 401: the session has ended, so nobody is
//     "still signed in" and the page must not stay up. Posted, as before, also
//     when something else failed too (a flush that throws on its own 401);
//   - not what fails after the page has begun to leave (a reload, a link): a
//     page may abort its own save then, and the next page can take longer to
//     come than the wait. What was refused before that still counts;
//   - it is decided when the wait ENDS, not at the refusal: the page has its
//     quiet time to show its own words, and the request that goes with a
//     closing page (below) stands for the whole wait, whatever was refused;
//   - Sign Out Without Saving and Sign Out Anyway are never called off: the
//     person has chosen to leave. That is also the way out of a page that
//     sends a refused edit again at every press;
//   - with the header off the page, or the signed-out screen up, there is
//     nobody to tell: posted, as before.
//
// Otherwise, once a press is taken, the sign-out is sent, whatever goes wrong
// while waiting (decided here, not an owner ruling):
//   - a save never answered: sent when the wait ends;
//   - the page closed, reloaded or sent elsewhere while waiting, or in the
//     moments after the post: sent at that moment, in a request that
//     outlives the page. That request is only handed to the browser: if it
//     is lost, the person is still signed in and nothing says so. The
//     browser's "Leave site?" is not shown for a leave during the wait,
//     whatever the page has become: the prompt would stop the page and the
//     sign-out with it;
//   - the page only put out of sight (another tab, a phone's home screen):
//     nothing is sent early; the form is posted when the wait ends;
//   - this form taken off the page while waiting: sent from a form of its own.
// The form is posted when the wait ends even if somebody signed in again in
// another tab meanwhile, so that sign-in is ended by it too: the browser has
// one session, and the press was a press to sign out of it. Not so a Sign Out
// finished by a save under the question: nobody pressed again, so nothing is
// sent once this tab shows the signed-out screen, or when anything on the page
// is under way, unsaved or refused before it is sent (watchForWork).
// The question about unsaved changes still keeps a person signed in: it is
// asked at the press and before anything is waited for, as since v0.53.4, and
// they are told. Another way is a page-going request that is lost, above
// (nothing says so); the rest are in DESIGN-CONVENTIONS §4, "What it does
// not cover". A page's flush is not called once that question has been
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
  const stay = useCallback(() => setAsking(false), []);
  // A pressed Sign Out was called off: the dialog that says so is up.
  const [calledOff, setCalledOff] = useState(false);
  const [busy, setBusy] = useState(false);
  // Whether a save was under way when the press was held: the words follow it.
  const [saving, setSaving] = useState(false);
  const waiting = useRef(false);
  // The page's failed saves when the question opened.
  const failedBefore = useRef(0);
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

  // Holds the press until the page's saves are answered, or the limit. It then
  // ends in the sign-out being sent, with two exceptions: a plain press during
  // whose wait a save was refused or failed (`refused` below), and `finishing`.
  // `flush`: a plain press, not Sign Out Without Saving or Sign Out Anyway.
  // `finishing`: no press began it, but a save answered under the question. Then
  // nothing is waited for but the page's quiet time, and the Sign Out is called
  // off, with nothing sent,
  //   - when the signed-out screen shows (the session ended in another tab,
  //     say): the browser may hold somebody's new session by now;
  //   - when a save is under way or begins, or one is refused or fails, or
  //     anything on the page is unsaved (watchForWork).
  const waitThenSend = async (flush: boolean, finishing = false) => {
    if (waiting.current) return;
    const work = finishing ? watchForWork() : null;
    let posted = false;
    // Until the form is posted. After that it stands, whatever the page becomes.
    const standsDown = () => !posted && finishing && (work?.lost() || signedOutScreenShows());
    // Read before the flush below: one that throws has failed by the time it returns.
    const failedAtPress = savesFailed();
    const signedOutAtPress = savesRefusedSignedOut();
    // What had failed when the page began to leave, if it has.
    let failedAtLeave: number | null = null;
    const onLeaveBegins = () => {
      failedAtLeave ??= savesFailed();
    };
    // Capturing, to be called before a listener of the page's own that aborts its save.
    window.addEventListener("beforeunload", onLeaveBegins, true);
    waiting.current = true;
    setBusy(true);
    // The person has decided to go. Closing the tab during the wait must not
    // meet "Leave site?" on a page that has become unsaved meanwhile: the
    // prompt stops the page, and with it the sign-out, for as long as it is up.
    const releaseLeave = holdLeaveAgreed();
    // The page going away (closed, reloaded, sent elsewhere) is the only thing
    // that can stop the code below: the sign-out is then sent in a request
    // that outlives the page. Whether it arrives cannot be known from here.
    // Sent once. A page that is only put out of sight sends nothing early:
    // it is still here when the wait ends, and does what it would have done.
    let gone = false;
    const onHide = () => {
      if (gone || standsDown()) return;
      gone = true;
      leaving();
      // A page that comes straight back (a reload) asks at once whether it is still signed in.
      try {
        window.sessionStorage.setItem(SIGNED_OUT_AS_PAGE_WENT_KEY, String(Date.now()));
      } catch {
        // No storage: the next refused call, or a return to the tab, says so.
      }
      sendAsThePageGoes(action, posted);
    };
    window.addEventListener("pagehide", onHide);
    // Everything the wait set up is taken down when the page has gone, or has plainly stayed.
    const over = () => {
      stillUp.delete(over);
      clearTimeout(later);
      window.removeEventListener("pagehide", onHide);
      releaseLeave();
      // A second press may be waiting by now: its own hold and its busy state stand.
      if (!waiting.current) {
        withdrawLeaveAgreement();
        if (mounted.current) setBusy(false);
      }
    };
    try {
      const flushed = flush ? flushBeforeSignOut() : 0;
      // A finishing Sign Out goes over no save: what is counted then is a flush that may have sent nothing.
      if (mounted.current) setSaving(!finishing && savesInFlight() > 0);
      // After a flush the page is given a moment to begin its save, even with none begun yet.
      if (work) await Promise.race([new Promise((quiet) => setTimeout(quiet, SAVE_SETTLE_MS)), work.whenLost]);
      else await waitForSaves(SIGN_OUT_SAVE_WAIT_MS, { held: flushed > 0 });
    } catch {
      // Nothing here may keep the person signed in.
    } finally {
      work?.stop();
      window.removeEventListener("beforeunload", onLeaveBegins, true);
      waiting.current = false;
    }
    let later: ReturnType<typeof setTimeout> | undefined;
    stillUp.add(over);
    // A plain press, and a save was refused or failed since. Asked here only, once the
    // wait is over: `onHide` never asks it, so a page closed during the wait still sends
    // its sign-out, also when the page aborts its own save as it goes. A page that has
    // gone and been put back by the browser has sent its sign-out: it is finished.
    const refused =
      flush &&
      !finishing &&
      !gone &&
      mounted.current &&
      (failedAtLeave ?? savesFailed()) !== failedAtPress &&
      savesRefusedSignedOut() === signedOutAtPress &&
      !signedOutScreenShows();
    let stays = true;
    try {
      // A post a hub's listener cancelled is no sign-out: nothing is going.
      posted = !refused && !standsDown() && send();
      stays = !posted;
    } finally {
      if (stays) over();
      // Otherwise the listeners and the agreement stay until the page has gone:
      // a tab closed in the instant after the post is still signed out (the post
      // itself may not have left the browser yet). A page still here after
      // that has stayed (the browser's Stop button), and is itself again.
      else later = setTimeout(over, SIGN_OUT_RESUME_GRACE_MS);
    }
    if (refused) setCalledOff(true);
  };

  // The person chose to leave without what is unsaved. An edit not sent is
  // dropped (no flush); a save already sent is still waited for, and nothing it
  // is answered calls this off.
  const goWithoutSaving = () => {
    allowNextUnload();
    if (savesInFlight() > 0) void waitThenSend(false);
    else sendThenForget();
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
            failedBefore.current = savesFailed();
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
      <UnsavedQuestion
        about="sign-out"
        open={asking}
        onStay={stay}
        onGo={() => {
          setAsking(false);
          goWithoutSaving();
        }}
        onSaved={() => {
          setAsking(false);
          // That it goes ahead is the owner's ruling; everything about how is decided here.
          // The signed-out screen is up over the question: the session is over, nothing to sign out of.
          if (signedOutScreenShows()) return;
          // Another save was refused behind the question: its words are there to read now.
          if (savesFailed() !== failedBefore.current) return;
          restoreSaveCounting();
          // Another save is still under way: how it will be answered is not known, and nothing waits for it.
          if (savesUnanswered() > 0) return;
          // Held for the page's quiet time: this is the very moment it reads the answer, and a save
          // it sends next has not begun yet. One that begins calls the Sign Out off.
          void waitThenSend(true, true);
        }}
      />
      <CalledOff
        open={calledOff}
        onStay={() => setCalledOff(false)}
        onGo={() => {
          setCalledOff(false);
          goWithoutSaving();
        }}
      />
    </>
  );
}

// What a person who pressed Sign Out is told when it was called off (v0.58.6).
// The same in every hub, because some pages say nothing of a refused save, or
// say it in a toast that is gone in seconds. The words are true of everything
// that opens it: a 401 does not (the session is over), and a lost answer may
// have been saved, so it does not say "refused" alone, nor that the changes are
// lost.
//
// Not a third state of UnsavedQuestion: that one follows the unsaved guard and
// can finish a Sign Out by itself, and after a refusal neither may happen.
function CalledOff({ open, onStay, onGo }: { open: boolean; onStay: () => void; onGo: () => void }) {
  return (
    <Dialog
      open={open}
      onClose={onStay}
      title="You are still signed in"
      description="The hub refused or did not confirm a save on this page, so Sign Out stopped. Check the page, then sign out again."
      closeOnBackdrop={false}
      // It opens up to five seconds after the press: a second Enter must not close it unread.
      focusTitle
      footer={
        <>
          <Button variant="ghost" onClick={onStay}>
            Back to the Page
          </Button>
          {/* Marked like the form, as the question's own button is. */}
          <Button variant="danger" {...{ [SIGN_OUT_FORM_ATTR]: "" }} onClick={onGo}>
            Sign Out Without Saving
          </Button>
        </>
      }
    />
  );
}

// For a Sign Out that nobody pressed again (v0.58.5). The owner's ruling
// (2026-12-28), shown "once the automatic Sign Out starts, a different save
// still under way can be refused inside its five-second wait without the person
// being told. That has been the rule for a pressed Sign Out since v0.58.3.":
// "We should notify the person when this happens so they know work was not
// saved." How is decided here, not by him: this Sign Out never goes while
// another save is under way, so there is no wait in which one could be refused
// unseen; the question closes, and the page is there to say how it was answered.
// A Sign Out the person pressed does wait, and is called off at the end of the
// wait (waitThenSend's `refused`): ruled the same day, quoted at the top.
//
// This watches the quiet time. A save that begins, or that fails (a flush that
// throws or rejects), is told by saves.ts and ends it at once. The promise a
// flush returns is not a save that began (it may have had nothing to send): it
// only has to be settled by the end. The guard tells of an edit, of a save sent
// some way that is not counted there, and of something to read (`toRead`).
function watchForWork(): { lost: () => boolean; whenLost: Promise<void>; stop: () => void } {
  let news = false;
  let tell!: () => void;
  const whenLost = new Promise<void>((resolve) => (tell = resolve));
  const lost = () => news || savesUnanswered() > 0 || unsavedState() !== "none" || !onlySavedSince();
  const stops = [
    onSaveNews(() => {
      news = true;
      tell();
    }),
    // A step later: the guard calls in the middle of an editor's own update. The
    // guard alone is asked, and its answer kept: a flush may not have settled yet,
    // and that must not end the quiet time early.
    onUnsavedChange(() =>
      queueMicrotask(() => {
        if (unsavedState() === "none" && onlySavedSince()) return;
        news = true;
        tell();
      }),
    ),
  ];
  return { lost, whenLost, stop: () => stops.forEach((stop) => stop()) };
}

/** SessionWatch's signed-out screen, which hides the page (UnsavedLeaveGuard reads it the same way). */
function signedOutScreenShows(): boolean {
  return document.querySelector("dialog[data-conceal]") !== null;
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
// and the route changes nothing for it (signOutRoute). It says that the form was
// posted, so that the route can tell it from the only sign-out there is, also
// when a late answer has put the ended session's cookie back (v0.62.1).
function sendAsThePageGoes(action: string, posted: boolean): void {
  const marked = `${action}${action.includes("?") ? "&" : "?"}${SIGN_OUT_AS_PAGE_WENT_PARAM}=${posted ? SIGN_OUT_ALREADY_POSTED : "1"}`;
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
