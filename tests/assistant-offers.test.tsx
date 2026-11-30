// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { streamJob } from "../llm/stream";
import { AskHubPanel, type AskHubStepAnswer } from "../assistant/AskHubPanel";
import {
  ASSISTANT_OFFER_PROMPT,
  ASSISTANT_PRIVACY_PROMPT,
  MAX_OFFER_TEXT_CHARS,
  MAX_OFFERS_KEPT,
  MAX_OFFERS_PER_RESULT,
  compactHistory,
  keptQuestions,
  offerResult,
  offersInToolResult,
  onAssistantOffer,
  readStoredConversation,
  renumberOffers,
  sendAssistantOffer,
  toOffer,
  EMPTY_CONVERSATION,
  type AssistantOffer,
  type Message,
  type StoredOffer,
} from "../assistant";
import { runAssistantStep, type AssistantToolDefinition } from "../assistant/server";

// Offers (AI-CRAFT §2.6 "An offer is added by a click", v0.43.0). The wrong
// versions these catch: text a reading tool found in a record shown as an
// offer; an offer read from a failed or a forged tool call; wording put into
// a form with no click, or into a form that did not ask for its kind; the
// panel saying "added" when no form took it; anything sent to the server by
// the click; an offer shown under the wrong question after the conversation
// is compacted; and a stored offer that is not one breaking the header.

vi.mock("next/link", () => ({
  default: (p: { href: string; children: unknown; onClick?: () => void }) => (
    <a href={p.href} onClick={p.onClick}>
      {p.children as never}
    </a>
  ),
}));

const OFFER = { kind: "draft", label: "First 15 minutes · Laboratory", text: "Move to the paper requisition forms.", target: { card: "lab.internet", list: "now" }, link: "/cards/lab" };
const TOOLS: AssistantToolDefinition[] = [
  { name: "read_thing", description: "Reads.", input_schema: { type: "object", properties: {} } },
  { name: "offer_wording", description: "Offers.", input_schema: { type: "object", properties: {} } },
];
const SYSTEM = { prompt: "You answer questions about this hub.", context: "Role: member." };
const q = (text: string): Message => ({ role: "user", content: text });

function fakeClient() {
  const create = vi.fn(async (_body: Record<string, unknown>, _opts?: unknown) => ({
    content: [{ type: "text", text: "Offered." }],
    stop_reason: "end_turn",
    usage: { input_tokens: 1, output_tokens: 1 },
  }));
  return { client: { messages: { create } } as never, create };
}

describe("an offer, as data", () => {
  it("is read from the top of an offer tool's result and nowhere deeper, each with an id from its call", () => {
    const content = JSON.stringify({ ok: true, ...offerResult(OFFER, { ...OFFER, text: "A second line." }) });
    expect(offersInToolResult(content, "t1")).toEqual([
      { id: "t1.0", ...OFFER },
      { id: "t1.1", ...OFFER, text: "A second line." },
    ]);
    // Nested inside a record, an "offers" key is the record's own data.
    expect(offersInToolResult(JSON.stringify({ record: { offers: [OFFER] } }), "t1")).toEqual([]);
    expect(offersInToolResult("not json", "t1")).toEqual([]);
    expect(offersInToolResult(JSON.stringify([OFFER]), "t1")).toEqual([]);
  });
  it("refuses anything that is not an offer, and drops a link that is not a Hub path", () => {
    for (const bad of [
      null,
      "text",
      { ...OFFER, text: "" },
      { ...OFFER, text: "x".repeat(MAX_OFFER_TEXT_CHARS + 1) },
      { ...OFFER, kind: 3 },
      { ...OFFER, label: "  " },
      { ...OFFER, target: "lab" },
      { ...OFFER, target: { card: 7 } },
      { ...OFFER, target: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, "v"])) },
    ]) {
      expect(toOffer(bad, "id")).toBeNull();
    }
    expect(toOffer({ ...OFFER, link: "https://evil.example" }, "id")).toEqual({ id: "id", ...OFFER, link: undefined });
    expect(toOffer({ ...OFFER, link: "//evil.example" }, "id")?.link).toBeUndefined();
    const many = JSON.stringify(offerResult(...Array.from({ length: MAX_OFFERS_PER_RESULT + 5 }, () => OFFER)));
    expect(offersInToolResult(many, "t").length).toBe(MAX_OFFERS_PER_RESULT);
  });
});

describe("the step loop and offers", () => {
  const call = (name: string): Message[] => [q("Help me word a step."), { role: "assistant", content: [{ type: "tool_use", id: "t1", name, input: {} }] }];
  const result = JSON.stringify({ ok: true, ...offerResult(OFFER) });

  it("collects offers only from a tool the hub named an offer tool, and adds the offer block inside the cached prompt", async () => {
    const { client, create } = fakeClient();
    const out = await runAssistantStep({ messages: call("offer_wording"), tools: TOOLS, offerTools: ["offer_wording"], runTool: async () => ({ content: result }), system: SYSTEM, client });
    expect(out.offers).toEqual([{ id: "t1.0", ...OFFER }]);
    expect((create.mock.calls[0][0] as { system: unknown }).system).toEqual([
      { type: "text", text: SYSTEM.prompt },
      { type: "text", text: ASSISTANT_OFFER_PROMPT },
      { type: "text", text: ASSISTANT_PRIVACY_PROMPT, cache_control: { type: "ephemeral" } },
      { type: "text", text: SYSTEM.context },
    ]);
  });
  it("reads no offer from a reading tool's result, whatever it holds", async () => {
    const { client } = fakeClient();
    const out = await runAssistantStep({ messages: call("read_thing"), tools: TOOLS, offerTools: ["offer_wording"], runTool: async () => ({ content: result }), system: SYSTEM, client });
    expect(out.offers).toEqual([]);
  });
  it("reads none from an offer tool that failed or threw, none from a name the step does not offer, and none with no offer tool named", async () => {
    const { client, create } = fakeClient();
    const failed = await runAssistantStep({ messages: call("offer_wording"), tools: TOOLS, offerTools: ["offer_wording"], runTool: async () => ({ content: result, isError: true }), system: SYSTEM, client });
    expect(failed.offers).toEqual([]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const threw = await runAssistantStep({ messages: call("offer_wording"), tools: TOOLS, offerTools: ["offer_wording"], runTool: async () => { throw new Error("no"); }, system: SYSTEM, client });
    expect(threw.offers).toEqual([]);
    // Named as an offer tool but not among this person's tools: refused before the runner, so no offer.
    const runTool = vi.fn(async () => ({ content: result }));
    const forged = await runAssistantStep({ messages: call("offer_wording"), tools: [TOOLS[0]], offerTools: ["offer_wording"], runTool, system: SYSTEM, client });
    expect(runTool).not.toHaveBeenCalled();
    expect(forged.offers).toEqual([]);
    // And the offer block is not sent to someone with no offer tool.
    expect(JSON.stringify((create.mock.calls.at(-1)![0] as { system: unknown }).system)).not.toContain(ASSISTANT_OFFER_PROMPT.slice(0, 40));
    const none = await runAssistantStep({ messages: call("offer_wording"), tools: TOOLS, runTool: async () => ({ content: result }), system: SYSTEM, client });
    expect(none.offers).toEqual([]);
    vi.restoreAllMocks();
  });
  it("the offer block tells the model it never adds or saves, and the loop's files write nothing", () => {
    expect(ASSISTANT_OFFER_PROMPT).toMatch(/never add, save, submit or change anything yourself/);
    expect(ASSISTANT_OFFER_PROMPT).toMatch(/nothing is added unless they press the button/);
    const src = readFileSync(join(__dirname, "..", "assistant", "offers.ts"), "utf8");
    // The click stays in the browser: no request is made from the offers module.
    expect(src).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon/);
  });
});

describe("sending and taking, in the browser", () => {
  const offer: AssistantOffer = { id: "t1.0", ...OFFER };
  it("goes to the first form that takes it, and to none that says it is not theirs", () => {
    const other = vi.fn(() => false as const);
    const mine = vi.fn(() => true as const);
    const late = vi.fn(() => true as const);
    const offs = [onAssistantOffer("draft", other), onAssistantOffer("draft", mine), onAssistantOffer("draft", late)];
    expect(sendAssistantOffer(offer)).toEqual({ taken: true });
    expect(other).toHaveBeenCalledWith(offer);
    expect(mine).toHaveBeenCalledTimes(1);
    expect(late).not.toHaveBeenCalled();
    offs.forEach((off) => off());
    expect(sendAssistantOffer(offer)).toEqual({ taken: false });
  });
  it("a form is never handed an offer of another kind, even one it would take", () => {
    const content = vi.fn(() => true as const);
    const draft = vi.fn(() => true as const);
    const offs = [onAssistantOffer("content", content), onAssistantOffer("draft", draft)];
    expect(sendAssistantOffer({ ...offer, kind: "draft" }).taken).toBe(true);
    expect(content).not.toHaveBeenCalled();
    expect(draft).toHaveBeenCalledTimes(1);
    expect(sendAssistantOffer({ ...offer, kind: "note" }).taken).toBe(false);
    expect(content).not.toHaveBeenCalled();
    offs.forEach((off) => off());
  });
  it("hands back what the form wants run after the panel closes", () => {
    const after = vi.fn();
    const off = onAssistantOffer("draft", () => after);
    const sent = sendAssistantOffer(offer);
    expect(sent.taken).toBe(true);
    expect(after).not.toHaveBeenCalled();
    sent.after?.();
    expect(after).toHaveBeenCalledTimes(1);
    off();
  });
});

describe("what the panel keeps", () => {
  const a = (text: string): Message => ({ role: "assistant", content: [{ type: "text", text }] });
  it("renumbers offers with the questions a compaction keeps, and drops those of a dropped question", () => {
    // Question 1 was never answered (its step failed), so compaction drops it.
    const messages: Message[] = [q("zero"), a("A0"), q("one"), q("two"), a("A2"), q("three")];
    expect(keptQuestions(messages)).toEqual([0, 2, 3]);
    expect(compactHistory(messages).filter((m) => m.role === "user").length).toBe(3);
    const offers: StoredOffer[] = [0, 1, 2].map((n) => ({ id: `o${n}`, ...OFFER, q: n }));
    expect(renumberOffers(offers, keptQuestions(messages)).map((o) => [o.id, o.q])).toEqual([["o0", 0], ["o2", 1]]);
    const many: StoredOffer[] = Array.from({ length: MAX_OFFERS_KEPT + 10 }, (_, n) => ({ id: `m${n}`, ...OFFER, q: 0 }));
    const kept = renumberOffers(many, [0]);
    expect(kept.length).toBe(MAX_OFFERS_KEPT);
    expect(kept.at(-1)!.id).toBe(`m${MAX_OFFERS_KEPT + 9}`);
  });
  it("reads stored offers back strictly: a conversation from before offers is unchanged, and a broken offer is left out", () => {
    const messages: Message[] = [q("zero"), a("A0")];
    expect(readStoredConversation(EMPTY_CONVERSATION, { messages, links: [] })).toEqual({ messages, links: [] });
    const good = { id: "t1.0", ...OFFER, q: 0, added: true };
    const read = readStoredConversation(EMPTY_CONVERSATION, {
      messages,
      links: [],
      offers: [good, { ...good, id: 7 }, { ...good, q: -1 }, { ...good, text: 3 }, "x", null, { ...good, id: "t1.1", link: "https://evil.example", added: "yes" }],
    });
    expect(read.offers).toEqual([good, { id: "t1.1", ...OFFER, link: undefined, q: 0 }].map((o) => JSON.parse(JSON.stringify(o))));
  });
});

describe("the panel's offer cards", () => {
  const fetchMock = vi.fn();
  const step = (result: AskHubStepAnswer) => streamJob(async () => result);
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
    window.sessionStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  const Panel = () => (
    <AskHubPanel
      role="owner"
      starters={[]}
      intro="It never saves anything."
      placeholder="Ask a question"
      buttonTitle="Ask"
      offerCopy={{ action: "Add to My Draft", added: "Added to your draft. It is not saved until you save the draft.", open: "Open the Draft Editor →" }}
    />
  );
  const ask = async () => {
    fetchMock.mockResolvedValueOnce(
      step({ turns: [{ role: "assistant", content: [{ type: "text", text: "Here is a line you could use." }] }], done: true, links: [], offers: [{ id: "t1.0", ...OFFER }] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ask the Hub" }));
    fireEvent.change(screen.getByLabelText("Your question"), { target: { value: "Help me word a step" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    return screen.findByRole("button", { name: "Add to My Draft: First 15 minutes · Laboratory" });
  };

  it("shows the wording on a card under its answer; with no form open it says so, links to the form and sends nothing", async () => {
    render(<Panel />);
    const add = await ask();
    expect(screen.getByText("Move to the paper requisition forms.")).toBeTruthy();
    expect(screen.getByText(/Suggested wording, to check before you use it/)).toBeTruthy();
    const posts = fetchMock.mock.calls.length;
    fireEvent.click(add);
    expect(screen.getByText(/The form this goes into is not open on this page/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the Draft Editor →" }).getAttribute("href")).toBe("/cards/lab");
    expect(screen.queryByText(/Added to your draft/)).toBeNull();
    expect(fetchMock.mock.calls.length).toBe(posts);
    // The offers are kept for the tab but never posted with the conversation.
    expect(JSON.parse(window.sessionStorage.getItem("sf.view.assistant.owner")!).offers).toHaveLength(1);
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ messages: [{ role: "user", content: "Help me word a step" }] });
  });

  it("a click hands the wording to the open form, which alone decides; the panel closes, focus goes where the form says, and the card reads added", async () => {
    const field = document.createElement("textarea");
    document.body.appendChild(field);
    const took: AssistantOffer[] = [];
    const off = onAssistantOffer("draft", (o) => {
      took.push(o);
      field.value = o.text;
      return () => field.focus();
    });
    render(<Panel />);
    const add = await ask();
    // Nothing reaches the form until the click.
    expect(took).toEqual([]);
    const posts = fetchMock.mock.calls.length;
    fireEvent.click(add);
    expect(took).toEqual([{ id: "t1.0", ...OFFER, q: 0 }]);
    await waitFor(() => expect(screen.queryByRole("dialog", { hidden: true })).toBeNull());
    expect(document.activeElement).toBe(field);
    expect(fetchMock.mock.calls.length).toBe(posts);
    fireEvent.click(screen.getByRole("button", { name: "Ask the Hub" }));
    expect(screen.getByText(/Added to your draft\. It is not saved until you save the draft\./)).toBeTruthy();
    off();
    field.remove();
  });

  it("while a question is being answered the button waits, so a mark is never written over by the answer that is on its way", async () => {
    const took = vi.fn(() => true as const);
    const off = onAssistantOffer("draft", took);
    render(<Panel />);
    await ask();
    let release!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (release = resolve)));
    fireEvent.change(screen.getByLabelText("Your question"), { target: { value: "And another" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    const add = screen.getByRole("button", { name: "Add to My Draft: First 15 minutes · Laboratory" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.click(add);
    expect(took).not.toHaveBeenCalled();
    release(step({ turns: [{ role: "assistant", content: [{ type: "text", text: "Nothing more." }] }], done: true, links: [] }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Add to My Draft: First 15 minutes · Laboratory" }) as HTMLButtonElement).disabled).toBe(false));
    // The offer is still under its own question, and now takes a press.
    fireEvent.click(screen.getByRole("button", { name: "Add to My Draft: First 15 minutes · Laboratory" }));
    expect(took).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Ask the Hub" }));
    expect(screen.getByText(/Added to your draft/)).toBeTruthy();
    off();
  });

  it("a form whose focus move throws leaves focus on the header button, and the panel still closes", async () => {
    const off = onAssistantOffer("draft", () => () => {
      throw new Error("gone");
    });
    render(<Panel />);
    fireEvent.click(await ask());
    await waitFor(() => expect(screen.queryByRole("dialog", { hidden: true })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ask the Hub" }));
    off();
  });
});
