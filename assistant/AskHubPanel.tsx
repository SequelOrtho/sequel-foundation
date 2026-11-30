"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Button } from "../ui/Button";
import { inputClasses } from "../ui/input-class";
import { useRememberedState } from "../ui/useRememberedState";
import { consumeLlmStream } from "../llm/stream-client";
import { compactHistory, exchanges, keptQuestions, MAX_QUESTION_CHARS, MAX_STEPS, type Message } from "./conversation";
import { MAX_OFFERS_KEPT, sendAssistantOffer, type AssistantOffer } from "./offers";
import { renderAnswer, type Inline } from "./render";
import { ASSISTANT_DEFAULT_NAME, assistantPrivacyNote } from "./withheld";
import {
  ASK_BUTTON_CLASS,
  conversationKey,
  EMPTY_CONVERSATION,
  readStoredConversation,
  redactionNotice,
  renumberOffers,
  type StoredOffer,
  stepErrorMessage,
  STEP_TIMEOUT_MS,
} from "./panel-copy";

// The family Ask the Hub panel (foundation AI-CRAFT §2.6, DESIGN-CONVENTIONS §3
// "Ask the Hub"), lifted from the Missed Punch Hub, itself a cut-down copy of
// the Project Hub's components/AskHub.tsx. A header button opens a side panel
// where the signed-in person asks a question; the hub's step route answers
// only from what this person may open. The browser drives the loop one step
// at a time and keeps the conversation for this tab only, under the
// remembered-view prefix (`sf.view.assistant.<role>`), so Sign Out, the
// signed-out screen and a role switch clear it. It reads; it never changes
// anything. Where a hub has an offer tool (AI-CRAFT §2.6 "An offer is added by
// a click", v0.43.0), wording it offers shows as a card under the answer, with
// a button: the click hands the wording to a form open on the page
// (`sendAssistantOffer`), which puts it into its own unsaved state. The panel
// then closes so the person sees where it went. Nothing is sent to the server
// by that click.
//
// The panel is a native modal <dialog> docked to the right: Escape, ✕ and a
// backdrop click close it, focus returns to the button, and a
// browser-initiated close is mirrored back into state. It is not the
// foundation Dialog, which centres a fixed-width card: this panel docks full
// height on the right (full width on a phone) beside the page.
//
// What the hub passes in: the role (the storage key), the starter questions,
// the intro line under the heading (say what it never does, in the hub's own
// words), the textarea placeholder and the button's tooltip.

/** What one step of the hub's route streams back as its result. */
export type AskHubStepAnswer = { turns: Message[]; done: boolean; links: string[]; offers?: AssistantOffer[]; redactions?: string[] };

/** The words on an offer's card. Buttons are Title Case; the rest are sentences. */
export type AskHubOfferCopy = {
  /** The button that hands the wording to the open form ("Add to My Draft"). */
  action: string;
  /** Said on a card whose wording a form took ("Added to your draft. It is not saved until you save the draft."). */
  added: string;
  /** Said when no open form took it ("Open this card's draft editor, then press the button again."). */
  missed: string;
  /** The link to the page whose form takes it ("Open the Draft Editor →"). */
  open: string;
  /** The line above the wording ("Suggested wording, to check with your team"). */
  heading: string;
};

export const DEFAULT_OFFER_COPY: AskHubOfferCopy = {
  action: "Add to My Form",
  added: "Added to your form. It is not saved until you save the form.",
  missed: "The form this goes into is not open on this page. Open it, then press the button again.",
  open: "Open the Form →",
  heading: "Suggested wording, to check before you use it",
};

export type AskHubPanelProps = {
  /** The active role: the conversation is kept per role, so a role switch starts clean. */
  role: string;
  /** Starter questions shown on an empty conversation (sentence case — they are questions). */
  starters: readonly string[];
  /** The line under the heading: answers come only from what you can open, and what it never does. */
  intro: ReactNode;
  /** The textarea's placeholder ("Ask about your missed punches, approvals or how to do something"). */
  placeholder: string;
  /** The header button's tooltip. */
  buttonTitle: string;
  /** The hub's step route. */
  endpoint?: string;
  /**
   * What this hub calls its assistant (v0.37.0) — the button, the heading, the
   * default privacy line and the error lines say it. Title Case, like a button
   * ("Ask the Directory"); defaults to "Ask the Hub".
   */
  name?: string;
  /**
   * The standing line under the input saying some details are left out on
   * purpose (AI-CRAFT §2.6 "withheld on purpose is said in words"; owner
   * ruling: the line is standing). Omitted (or `true`) = DEFAULT_PRIVACY_NOTE;
   * a string = the hub's own sentence (sentence case; a blank one falls back
   * to the family sentence); `false` = no line.
   */
  privacyNote?: string | boolean;
  /** The words on an offer's card, where the hub has an offer tool; any left out fall back to DEFAULT_OFFER_COPY. */
  offerCopy?: Partial<AskHubOfferCopy>;
};

function OfferCard({
  offer,
  copy,
  missed,
  busy,
  onAdd,
  onNavigate,
}: {
  offer: StoredOffer;
  copy: AskHubOfferCopy;
  missed: boolean;
  /** A question is being answered: the conversation is being rewritten step by step, so a press waits for it. */
  busy: boolean;
  onAdd: () => void;
  onNavigate: () => void;
}) {
  return (
    <div data-offer={offer.id} className="rounded-lg border border-dashed border-zinc-300 px-3 py-2 dark:border-zinc-600">
      <p className="text-xs font-semibold text-brand-muted">
        <span aria-hidden="true">✎ </span>
        {copy.heading}
      </p>
      <p className="mt-0.5 text-xs text-brand-muted">{offer.label}</p>
      <p className="mt-1 whitespace-pre-wrap break-words">{offer.text}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={onAdd} disabled={busy} aria-label={`${copy.action}: ${offer.label}`}>
          {copy.action}
        </Button>
        {offer.added && (
          <span role="status" className="text-xs text-brand-muted">
            <span aria-hidden="true">✓ </span>
            {copy.added}
          </span>
        )}
      </div>
      {missed && (
        <p role="status" className="mt-2 text-xs text-brand-muted">
          {copy.missed}
          {offer.link && (
            <>
              {" "}
              <Link href={offer.link} onClick={onNavigate} className="whitespace-nowrap font-medium text-brand underline underline-offset-2">
                {copy.open}
              </Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}

function InlineText({ parts, onNavigate }: { parts: Inline[]; onNavigate: () => void }) {
  return (
    <>
      {parts.map((p, i) =>
        p.type === "link" ? (
          <Link key={i} href={p.href} onClick={onNavigate} className="font-medium text-brand underline underline-offset-2">
            {p.text}
          </Link>
        ) : p.type === "bold" ? (
          <strong key={i}>{p.text}</strong>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

function Answer({ text, links, onNavigate }: { text: string; links: ReadonlySet<string>; onNavigate: () => void }) {
  return (
    <div className="space-y-2">
      {renderAnswer(text, links).map((b, i) => {
        if (b.type === "paragraph") {
          return (
            <p key={i}>
              <InlineText parts={b.inlines} onNavigate={onNavigate} />
            </p>
          );
        }
        const List = b.ordered ? "ol" : "ul";
        return (
          <List key={i} className={`${b.ordered ? "list-decimal" : "list-disc"} space-y-1 pl-5`}>
            {b.items.map((item, j) => (
              <li key={j}>
                <InlineText parts={item} onNavigate={onNavigate} />
              </li>
            ))}
          </List>
        );
      })}
    </div>
  );
}

/** The panel's privacy line: the family sentence (naming the assistant) unless the hub names its own or passes `false`. */
export function privacyNoteText(privacyNote: string | boolean | undefined, name: string = ASSISTANT_DEFAULT_NAME): string | null {
  if (privacyNote === false) return null;
  if (typeof privacyNote === "string" && privacyNote.trim()) return privacyNote.trim();
  return assistantPrivacyNote(name);
}

export function AskHubPanel({
  role,
  starters,
  intro,
  placeholder,
  buttonTitle,
  endpoint = "/api/assistant/step",
  privacyNote,
  name = ASSISTANT_DEFAULT_NAME,
  offerCopy,
}: AskHubPanelProps) {
  const privacyText = privacyNoteText(privacyNote, name);
  const copy: AskHubOfferCopy = { ...DEFAULT_OFFER_COPY, ...offerCopy };
  // Offers no open form took, for this visit to the page: each says so and links to its form.
  const [missed, setMissed] = useState<ReadonlySet<string>>(new Set());
  // What a form asked to run once the panel has closed (moving focus to where the wording went).
  const afterClose = useRef<(() => void) | null>(null);
  const [open, setOpen] = useState(false);
  const [stored, setStored, resetStored] = useRememberedState(
    conversationKey(role),
    EMPTY_CONVERSATION,
    readStoredConversation,
  );
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  // The native modal dialog: the page goes inert, Tab stays inside, Escape
  // closes, and focus returns to the button (as the foundation Dialog does) —
  // through a ref to it, not whatever held focus when the panel opened, which
  // a click on a button that doesn't take focus (Safari, Firefox on a Mac)
  // leaves on the page.
  useEffect(() => {
    const el = dialogRef.current;
    if (!el || !open) return;
    const trigger = triggerRef.current;
    if (typeof el.showModal === "function") {
      if (!el.open) el.showModal();
    } else {
      el.setAttribute("open", "");
    }
    inputRef.current?.focus();
    return () => {
      if (typeof el.close === "function" && el.open) el.close();
      else el.removeAttribute("open");
      // A form that took an offer says where focus goes; otherwise back to the button.
      const after = afterClose.current;
      afterClose.current = null;
      let moved = false;
      if (after) {
        try {
          after();
          moved = true;
        } catch {
          // The form's own focus move failed: fall back to the button.
        }
      }
      if (!moved && trigger && trigger.isConnected) trigger.focus();
    };
  }, [open]);

  const list = exchanges(stored.messages);
  const links = new Set(stored.links);

  useEffect(() => {
    logRef.current?.scrollTo?.({ top: logRef.current.scrollHeight });
  }, [list.length, busy]);

  async function ask(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    if (q.length > MAX_QUESTION_CHARS) {
      setError(`Keep a question under ${MAX_QUESTION_CHARS} characters.`);
      return;
    }
    setError(null);
    setNotice(null);
    setQuestion("");
    setBusy(true);
    const asked: Message[] = [...stored.messages, { role: "user", content: q }];
    let messages = compactHistory(asked);
    let known = stored.links;
    // Offers follow their questions through the compaction; new ones go under this question.
    let offers = renumberOffers(stored.offers ?? [], keptQuestions(asked));
    const asking = exchanges(messages).length - 1;
    const keep = () => ({ messages, links: known, ...(offers.length > 0 ? { offers } : {}) });
    setStored(keep());
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        setStatus("Thinking…");
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ messages }),
          signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
        });
        const out = await consumeLlmStream<AskHubStepAnswer>(res, { onStatus: setStatus });
        const removed = redactionNotice(out.redactions);
        if (removed) setNotice(removed);
        messages = [...messages, ...out.turns];
        known = [...new Set([...known, ...out.links])];
        const have = new Set(offers.map((o) => o.id));
        const fresh = (out.offers ?? []).filter((o) => !have.has(o.id)).map((o) => ({ ...o, q: asking }));
        if (fresh.length > 0) offers = [...offers, ...fresh].slice(-MAX_OFFERS_KEPT);
        setStored(keep());
        if (out.done) break;
      }
    } catch (err) {
      setError(stepErrorMessage(err, name));
    } finally {
      setBusy(false);
      setStatus(null);
      // Back to the question box only if focus is still where the person
      // asked from (the box, Ask, or lost to the page when a starter or the
      // busy button left) — never away from a link they have moved to.
      const active = document.activeElement;
      const fromAsk =
        active == null ||
        active === document.body ||
        active === dialogRef.current ||
        active === inputRef.current ||
        active === submitRef.current;
      if (fromAsk) inputRef.current?.focus();
    }
  }

  function addOffer(offer: StoredOffer) {
    // While a question is being answered the loop writes the conversation from its own copy each step, and a mark made
    // now would be written over: the button is disabled then, and a press that slips through does nothing.
    if (busy) return;
    const sent = sendAssistantOffer(offer);
    if (!sent.taken) {
      setMissed((m) => new Set(m).add(offer.id));
      return;
    }
    setMissed((m) => {
      const next = new Set(m);
      next.delete(offer.id);
      return next;
    });
    setStored({ ...stored, offers: (stored.offers ?? []).map((o) => (o.id === offer.id ? { ...o, added: true as const } : o)) });
    // The form has the wording in its unsaved state: close, so the person sees it there.
    afterClose.current = sent.after ?? null;
    setOpen(false);
  }

  function newConversation() {
    setMissed(new Set());
    resetStored();
    setError(null);
    setNotice(null);
    setQuestion("");
    inputRef.current?.focus();
  }

  const close = () => setOpen(false);
  // Where the last press began: a text selection dragged out over the backdrop is not a backdrop click.
  const pressedOnBackdrop = useRef(false);
  const last = list[list.length - 1];

  return (
    <>
      <button ref={triggerRef} type="button" onClick={() => setOpen(true)} title={buttonTitle} className={ASK_BUTTON_CLASS}>
        <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor">
          <path d="M10 1.5l1.7 4.8 4.8 1.7-4.8 1.7L10 14.5l-1.7-4.8L3.5 8l4.8-1.7zM16 12.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
        </svg>
        <span className="sr-only lg:not-sr-only">{name}</span>
      </button>
      {open && (
        <dialog
          ref={dialogRef}
          aria-labelledby={titleId}
          onCancel={(e) => {
            e.preventDefault();
            close();
          }}
          onPointerDown={(e) => {
            pressedOnBackdrop.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            const fromBackdrop = pressedOnBackdrop.current;
            pressedOnBackdrop.current = false;
            if (fromBackdrop && e.target === e.currentTarget) close();
          }}
          onClose={close}
          className="m-0 ml-auto h-dvh max-h-dvh w-full max-w-full border-0 bg-white p-0 text-left text-zinc-900 shadow-xl backdrop:bg-black/40 sm:max-w-md sm:border-l sm:border-zinc-200 dark:bg-zinc-900 dark:text-zinc-100 sm:dark:border-zinc-700"
        >
          <div className="flex h-full flex-col">
            <div className="flex items-start justify-between gap-3 border-b border-zinc-200 px-4 py-3 dark:border-zinc-700">
              <div>
                <h2 id={titleId} className="text-lg font-semibold text-brand-navy dark:text-zinc-100">
                  {name}
                </h2>
                <p className="text-xs text-brand-muted">{intro}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button size="sm" variant="outline" onClick={newConversation} disabled={busy || stored.messages.length === 0}>
                  New Conversation
                </Button>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={close}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-brand-muted hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <span aria-hidden>✕</span>
                </button>
              </div>
            </div>

            <div ref={logRef} className="relative flex-1 space-y-5 overflow-y-auto px-4 py-4 text-sm">
              {list.length === 0 && (
                <div>
                  <p className="text-brand-muted">Try one of these, or ask your own question:</p>
                  <ul className="mt-2 space-y-2">
                    {starters.map((s) => (
                      <li key={s}>
                        <button
                          type="button"
                          onClick={() => ask(s)}
                          className="w-full rounded-md border border-zinc-200 px-3 py-2 text-left hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
                        >
                          {s}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {list.map((x, i) => (
                <div key={i} className="space-y-2">
                  <p className="ml-8 rounded-lg bg-zinc-100 px-3 py-2 dark:bg-zinc-800">
                    <span className="sr-only">You asked: </span>
                    {x.question}
                  </p>
                  {x.answer && <Answer text={x.answer} links={links} onNavigate={close} />}
                  {(stored.offers ?? [])
                    .filter((o) => o.q === i)
                    .map((o) => (
                      <OfferCard key={o.id} offer={o} copy={copy} missed={missed.has(o.id)} busy={busy} onAdd={() => addOffer(o)} onNavigate={close} />
                    ))}
                </div>
              ))}
            </div>

            <div aria-live="polite" className="px-4 text-sm">
              {notice && <p className="pb-2 text-brand-muted">{notice}</p>}
              {busy && <p className="pb-2 text-brand-muted">{status ?? "Thinking…"}</p>}
              {!busy && last && !last.answer && !error && (
                <p className="pb-2 text-brand-muted">No answer came back for that one. Ask again, or try another way.</p>
              )}
              {error && <p className="pb-2 text-red-700 dark:text-red-300">{error}</p>}
              {!busy && last?.answer && <p className="sr-only">Answer ready.</p>}
            </div>

            <form
              noValidate
              className="border-t border-zinc-200 px-4 py-3 dark:border-zinc-700"
              onSubmit={(e) => {
                e.preventDefault();
                void ask(question);
              }}
            >
              <label htmlFor={`${titleId}-q`} className="sr-only">
                Your question
              </label>
              <textarea
                id={`${titleId}-q`}
                ref={inputRef}
                rows={2}
                maxLength={MAX_QUESTION_CHARS}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void ask(question);
                  }
                }}
                placeholder={placeholder}
                className={inputClasses("resize-none")}
                aria-describedby={privacyText ? `${titleId}-privacy` : undefined}
              />
              {privacyText && (
                <p id={`${titleId}-privacy`} className="mt-1 text-xs text-brand-muted">
                  {privacyText}
                </p>
              )}
              <div className="mt-2 flex justify-end">
                <Button ref={submitRef} type="submit" busy={busy} busyLabel="Asking…">
                  Ask
                </Button>
              </div>
            </form>
          </div>
        </dialog>
      )}
    </>
  );
}
