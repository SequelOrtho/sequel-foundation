"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../ui/Button";
import { SIGN_OUT_RESUME_GRACE_MS } from "../ui/UnreadBadge";
import { TOAST_STACK_CLASS, useToastDock } from "../ui/toast/dock";
import { keepDockRoom } from "../ui/toast/dock-room";
import { allowNextUnload, hasUnsavedChanges } from "../ui/unsaved-guard";
import { UnsavedQuestion } from "./UnsavedQuestion";
import { CALLBACK_URL_FIELD, SIGN_IN_START_PATH, safeCallbackUrl } from "./policy";
import { currentEnd, endStage, isPutAway, notePageSeconds, onEndReading, putAway, sessionEndText, untilNextStage, type EndStage } from "./session-end";

// The line in the last hour before a sign-in's seven days are up
// (DESIGN-CONVENTIONS §4, v0.57.0). SessionWatch renders it when the hub passes
// `secondsLeft`. Not a pop-up: it is docked in the toast stack, never takes the
// focus and never blocks the page.
//
// Sign In Again is a plain form post to the sign-in start route, so nothing is
// signed out and the hub's other tabs keep what is typed in them. When the page
// has unsaved edits it asks first, as SignOutForm does (./UnsavedQuestion.tsx).

/** How often the time left is worked out again. A longer timer would stand still while the computer sleeps. */
const LOOK_AGAIN_MS = 30_000;

type Shown = { stage: Exclude<EndStage, "over">; endsAt: number };

export function SessionEndWarning({
  secondsLeft,
  over,
  onTimeUp,
}: {
  secondsLeft: number;
  /** The signed-out screen shows: no line, and nothing more to work out. */
  over: boolean;
  /** The time is up and this tab is in view: called once. */
  onTimeUp: () => void;
}) {
  const [shown, setShown] = useState<Shown | null>(null);
  const timeUp = useRef(onTimeUp);
  useEffect(() => {
    timeUp.current = onTimeUp;
  });
  useEffect(() => notePageSeconds(secondsLeft), [secondsLeft]); // before the first look

  useEffect(() => {
    if (over) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let told = false;
    const look = () => {
      clearTimeout(timer);
      const now = Date.now();
      const endsAt = currentEnd(now);
      const stage = endsAt === null ? null : endStage(endsAt, now);
      if (stage !== "over") told = false; // signed in again, or there was a little left
      else if (!told && document.visibilityState === "visible") {
        told = true;
        timeUp.current();
      }
      const next = endsAt === null || stage === null || stage === "over" || isPutAway(stage, endsAt) ? null : { stage, endsAt };
      setShown((was) => (was?.stage === next?.stage && was?.endsAt === next?.endsAt ? was : next));
      timer = setTimeout(look, Math.min(LOOK_AGAIN_MS, endsAt === null ? Infinity : untilNextStage(endsAt, now)));
    };
    const stop = onEndReading(look);
    document.addEventListener("visibilitychange", look);
    timer = setTimeout(look, 0); // once SessionWatch's own effects have run: it asks the server for this
    return () => {
      clearTimeout(timer);
      stop();
      document.removeEventListener("visibilitychange", look);
    };
  }, [over]);

  const line = over ? null : shown;
  const text = line && sessionEndText(line.stage, line.endsAt);
  return (
    <>
      {/* Always in the page and empty until there is something to say: a region
          that arrives with its words is often not read. It holds the sentence
          only, so it is announced when the line shows and when its words change. */}
      <span role="status" data-no-print className="sr-only">
        {text}
      </span>
      {line && text && (
        <Line
          text={text}
          onNotNow={() => {
            putAway(line.stage, line.endsAt);
            setShown(null);
          }}
        />
      )}
    </>
  );
}

function Line({ text, onNotNow }: { text: string; onNotNow: () => void }) {
  const dock = useToastDock();
  const ref = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const backRef = useRef<HTMLInputElement>(null);
  const cameFrom = useRef<HTMLElement | null>(null);
  const sentAt = useRef(0);
  const [asking, setAsking] = useState(false);
  const stay = useCallback(() => setAsking(false), []);

  // Focus never falls off the page: a line that goes while the focus is in it
  // hands it back to where the person came from, or to the page's main part. So
  // does its question: closed first, because nothing behind an open modal can
  // take the focus.
  useLayoutEffect(() => {
    const box = ref.current;
    return () => {
      const question = box?.parentElement?.querySelector<HTMLDialogElement>(":scope > dialog[open]");
      if (!question && !box?.contains(document.activeElement)) return;
      question?.close?.();
      const to = cameFrom.current?.isConnected ? cameFrom.current : document.querySelector<HTMLElement>("main");
      if (to?.tagName === "MAIN" && !to.hasAttribute("tabindex")) to.setAttribute("tabindex", "-1");
      to?.focus({ preventScroll: true });
    };
  }, [dock]);

  // The line stays for up to 50 minutes and says to save: it must not hide the Save row at the page's end.
  useLayoutEffect(() => {
    const stack = (dock ?? ref.current)?.parentElement;
    return stack ? keepDockRoom(stack) : undefined;
  }, [dock]);

  const content = (
    <>
      <div
        ref={ref}
        role="region"
        aria-label="Sign-in ending"
        data-no-print
        onFocus={(e) => {
          const from = e.relatedTarget as HTMLElement | null;
          if (from && from !== document.body && !e.currentTarget.contains(from)) cameFrom.current = from;
        }}
        // The fade with no movement in it; reduced motion turns it off.
        className="animate-seq-fade-in-delayed flex max-w-md flex-wrap items-center gap-2 rounded-md border border-brand/30 bg-white px-4 py-2 text-left text-sm text-zinc-900 shadow-lg dark:bg-zinc-900 dark:text-zinc-100"
      >
        <span>{text}</span>
        <form
          ref={formRef}
          method="post"
          action={SIGN_IN_START_PATH}
          onSubmit={() => {
            sentAt.current = Date.now();
            // The page showing now: the app may have moved on since this was drawn.
            if (backRef.current) backRef.current.value = safeCallbackUrl(window.location.pathname + window.location.search, "");
          }}
        >
          <input ref={backRef} type="hidden" name={CALLBACK_URL_FIELD} defaultValue="" />
          <Button
            type="submit"
            size="sm"
            onClick={(e) => {
              if (!hasUnsavedChanges()) return;
              e.preventDefault();
              // Already on its way: Keep Editing could not stop it (as in SignOutForm).
              if (Date.now() - sentAt.current < SIGN_OUT_RESUME_GRACE_MS) return;
              setAsking(true);
            }}
          >
            Sign In Again
          </Button>
        </form>
        <Button size="sm" variant="outline" onClick={onNotNow}>
          Not Now
        </Button>
      </div>
      <UnsavedQuestion
        about="sign-in"
        open={asking}
        onStay={stay}
        // No `onSaved` (decided here; the owner's ruling is about Sign Out): with the changes saved the
        // question closes, the line is still there, and the person presses again. This form waits for no
        // save, so going at that moment could cut off one the page sends next; and it starts a new seven
        // days, which must not happen by itself at a computer someone may have left.
        onGo={() => {
          setAsking(false);
          allowNextUnload();
          formRef.current?.requestSubmit();
        }}
      />
    </>
  );
  // A page with no ToastViewport gets the same place in the window.
  return dock ? createPortal(content, dock) : createPortal(<div className={TOAST_STACK_CLASS}>{content}</div>, document.body);
}
