import { isHubPath } from "./render";

// Offers: the one way Ask the Hub's wording reaches a form (AI-CRAFT §2.6
// "An offer is added by a click", v0.43.0; owner, 2026-11-30, Mike, asked how
// the assistant's wording should get into a department owner's draft: "Owner
// clicks to add (Recommended)").
//
// The assistant still writes nothing. A hub tool that is named an offer tool
// checks a piece of wording against the hub's own rules and hands it back as
// an offer in its result; the panel shows the offer as a card with a button;
// the person's click sends it, inside the browser, to a form that is open on
// the page; the form puts it into its own unsaved state; and only the form's
// own Save, pressed by the person, sends anything to the server, under that
// form's own rules. No offer is taken without a click, and none is taken by a
// form that did not ask for that kind.
//
// Pure and client-safe: no React, no SDK. The event half touches `window`
// only when called.

/** One piece of wording the person may add to a form with a click. */
export type AssistantOffer = {
  /** Unique in the conversation: the tool call's id, with the offer's place in that call's result. */
  id: string;
  /** What kind of form takes it; a hub's own word ("draft"). A form listens for one kind (`onAssistantOffer(kind, …)`) and is handed no other. */
  kind: string;
  /** Where it would go, in the person's words ("First 15 minutes · Laboratory · Internet outage"). */
  label: string;
  /** The wording itself, plain text. */
  text: string;
  /** What the form needs to place it (a card, a list, a field): short strings, the hub's own keys. */
  target: Record<string, string>;
  /** The Hub page whose form takes it, for when that form is not open. */
  link?: string;
};

export const MAX_OFFER_TEXT_CHARS = 2000;
export const MAX_OFFER_LABEL_CHARS = 200;
/** Offers one tool result may carry. */
export const MAX_OFFERS_PER_RESULT = 12;
/** Offers the panel keeps for a conversation; the oldest go first. */
export const MAX_OFFERS_KEPT = 60;
const MAX_TARGET_KEYS = 8;
const MAX_TARGET_CHARS = 200;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const short = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;

/** An offer as a tool result or a stored conversation may hold it; null for anything else. */
export function toOffer(raw: unknown, id: string): AssistantOffer | null {
  if (!isObj(raw)) return null;
  if (!short(raw.kind, 40) || !short(raw.label, MAX_OFFER_LABEL_CHARS) || !short(raw.text, MAX_OFFER_TEXT_CHARS)) return null;
  if (!isObj(raw.target)) return null;
  const entries = Object.entries(raw.target);
  if (entries.length > MAX_TARGET_KEYS) return null;
  const target: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (typeof v !== "string" || v.length > MAX_TARGET_CHARS || k.length > 40) return null;
    target[k] = v;
  }
  const link = typeof raw.link === "string" && isHubPath(raw.link) ? raw.link : undefined;
  return { id, kind: raw.kind, label: raw.label, text: raw.text, target, ...(link ? { link } : {}) };
}

/**
 * What an offer tool spreads into its result: `{ ...offerResult({ kind, label,
 * text, target, link }) }`. The loop reads it back with `offersInToolResult`
 * and gives each offer its id.
 */
export function offerResult(...offers: Omit<AssistantOffer, "id">[]): { offers: Omit<AssistantOffer, "id">[] } {
  return { offers };
}

/**
 * The offers a tool result carries: the `offers` array at the top of its JSON
 * and nothing deeper, so text a tool read from a record can never become one.
 * The loop calls this only for a tool the hub named an offer tool.
 */
export function offersInToolResult(content: string, callId: string): AssistantOffer[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }
  if (!isObj(parsed) || !Array.isArray(parsed.offers)) return [];
  const out: AssistantOffer[] = [];
  for (const [i, raw] of parsed.offers.slice(0, MAX_OFFERS_PER_RESULT).entries()) {
    const offer = toOffer(raw, `${callId}.${i}`);
    if (offer) out.push(offer);
  }
  return out;
}

/**
 * The fixed block the loop adds to the system prompt when the step has an
 * offer tool, inside the cached prefix: what an offer is, and what the model
 * must never claim about it.
 */
export const ASSISTANT_OFFER_PROMPT = [
  "Offers. Some of your tools offer wording to the person. When such a tool succeeds, the person sees the wording on a card under your answer, with a button that adds it to the form they have open.",
  "You never add, save, submit or change anything yourself, and you never say that you did. Say that the wording is offered, that nothing is added unless they press the button, and that nothing is saved until they save the form themselves.",
  "Offer wording only when the person asks for help writing something, and only through an offer tool: wording you write in your answer alone cannot be added with a button.",
  "When an offer tool refuses a piece of wording, say why in plain words and offer a corrected one only if the reason can be put right.",
].join("\n");

// --- In the browser: the panel sends, a form takes --------------------------------------------------------------

export const ASSISTANT_OFFER_EVENT = "sequel:assistant-offer";

type OfferDetail = { offer: AssistantOffer; taken: boolean; after?: () => void };

/**
 * What a form's handler answers: `false` when the offer is not for it (another
 * kind, another record, a form that is read-only just now); `true` when it
 * put the wording into its unsaved state; or a function to run once the panel
 * has closed, for moving focus to where the wording went (the page is inert
 * while the panel is open, so focus cannot move before).
 */
export type OfferTaken = boolean | (() => void);

/**
 * Listen for offers of one kind; returns the unsubscribe. Call it from an
 * effect in the form that takes them. The handler is never called for an
 * offer of another kind, so a form cannot take one that was not meant for its
 * kind of form; it still decides for itself whether the offer is for the
 * record it is editing. Only the first form to take an offer gets it.
 */
export function onAssistantOffer(kind: string, handler: (offer: AssistantOffer) => OfferTaken): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<OfferDetail>).detail;
    if (!detail || detail.taken || detail.offer.kind !== kind) return;
    const answer = handler(detail.offer);
    if (!answer) return;
    detail.taken = true;
    if (typeof answer === "function") detail.after = answer;
  };
  window.addEventListener(ASSISTANT_OFFER_EVENT, listener);
  return () => window.removeEventListener(ASSISTANT_OFFER_EVENT, listener);
}

/** Send an offer to the forms on the page (the panel's button). `taken` is false when no form took it. */
export function sendAssistantOffer(offer: AssistantOffer): { taken: boolean; after?: () => void } {
  if (typeof window === "undefined") return { taken: false };
  const detail: OfferDetail = { offer, taken: false };
  window.dispatchEvent(new CustomEvent(ASSISTANT_OFFER_EVENT, { detail }));
  return { taken: detail.taken, ...(detail.after ? { after: detail.after } : {}) };
}
