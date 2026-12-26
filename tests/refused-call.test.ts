import { afterEach, describe, expect, it, vi } from "vitest";
import { rowsFor, type HubAlertBase } from "../alerts";
import { createAlertsFeed } from "../alerts/client";
import { REFUSAL_BODY_WAIT_MS, settleRefusal } from "../session/refused-call";

// A refused call the page can see (session/refused-call, v0.58.0): a caller
// that uses only the status of a 401 or 403 still lets the answer arrive
// whole, so SessionWatch's `recheckOnRefusal` hears of it. The helper never
// throws, leaves the body for the caller, and touches no other answer. The
// shared alerts feed is the foundation's own caller of that kind.

/** A response whose body says whether it was read to its end. Nothing is read until somebody asks. */
function tracked(status: number, body: unknown = { error: "Not signed in" }, opts: { endless?: boolean; broken?: boolean } = {}) {
  const seen = { pulls: 0, ended: false };
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        seen.pulls++;
        if (opts.broken) return controller.error(new Error("connection lost"));
        if (seen.pulls === 1) return controller.enqueue(bytes);
        if (opts.endless) return new Promise<void>(() => {});
        seen.ended = true;
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  const res = new Response(stream, { status, headers: { "content-type": "application/json" } });
  return { res, seen };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("settleRefusal", () => {
  it.each([401, 403])("reads a %i to its end and leaves the body for the caller", async (status) => {
    const { res, seen } = tracked(status);
    const back = await settleRefusal(res);
    expect(back).toBe(res);
    expect(seen.ended).toBe(true);
    expect(res.bodyUsed).toBe(false);
    expect(await res.json()).toEqual({ error: "Not signed in" });
  });

  it.each([200, 201, 400, 404, 409, 500, 503])("does not touch a %i", async (status) => {
    const { res, seen } = tracked(status);
    expect(await settleRefusal(res)).toBe(res);
    expect(seen.pulls).toBe(0);
    expect(res.bodyUsed).toBe(false);
    expect(await res.json()).toEqual({ error: "Not signed in" });
  });

  it("does not wait for an answer that is not a refusal, however long its body takes", async () => {
    vi.useFakeTimers();
    const { res } = tracked(200, {}, { endless: true });
    // No timer is advanced: this resolves on its own or the test times out.
    expect(await settleRefusal(res)).toBe(res);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives back a refusal whose body was already read, without throwing", async () => {
    const { res } = tracked(401);
    await res.text();
    expect(res.bodyUsed).toBe(true);
    await expect(settleRefusal(res)).resolves.toBe(res);
  });

  it("gives back a refusal with no body", async () => {
    const res = new Response(null, { status: 403 });
    await expect(settleRefusal(res)).resolves.toBe(res);
  });

  it("swallows a body that fails on the way, and the caller's own read still says so", async () => {
    const { res } = tracked(401, {}, { broken: true });
    await expect(settleRefusal(res)).resolves.toBe(res);
    await expect(res.json()).rejects.toThrow();
  });

  it("stops waiting for a refusal whose body never ends, and leaves no timer behind", async () => {
    vi.useFakeTimers();
    const { res, seen } = tracked(401, {}, { endless: true });
    let done = false;
    const settled = settleRefusal(res).then((r) => ((done = true), r));
    await vi.advanceTimersByTimeAsync(REFUSAL_BODY_WAIT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await settled).toBe(res);
    expect(seen.ended).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves no timer behind after a refusal that arrived", async () => {
    vi.useFakeTimers();
    const { res } = tracked(401);
    await settleRefusal(res);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never throws on something that is not a real response", async () => {
    const standIns = [
      { ok: false, status: 401, json: async () => ({}) },
      { ok: false, status: 0, type: "opaque", body: null, bodyUsed: false },
      { ok: false, status: 403, bodyUsed: false, body: {}, clone: () => { throw new Error("no copy"); } },
      { ok: false, status: 401, bodyUsed: false, body: {}, clone: () => ({ arrayBuffer: () => { throw new Error("no read"); } }) },
      { ok: false, status: 401, bodyUsed: false, body: {}, clone: () => ({ arrayBuffer: () => Promise.reject(new Error("lost")) }) },
      { get status(): number { throw new Error("no status"); } },
      null,
      undefined,
    ];
    for (const standIn of standIns) {
      await expect(settleRefusal(standIn as unknown as Response)).resolves.toBe(standIn);
    }
    // An opaque answer (status 0) and a network error's response are left alone too.
    const failed = Response.error();
    await expect(settleRefusal(failed)).resolves.toBe(failed);
  });
});

describe("the alerts feed lets a refused answer arrive whole", () => {
  const VIEWER = "ana@example.com";
  const alert = (over: Partial<HubAlertBase> = {}): HubAlertBase => ({
    id: "al_1", createdAt: "2026-11-13T15:00:00.000Z", message: "A work item was assigned to you.", href: "/my-tasks", recipients: [VIEWER], readBy: [], dismissedBy: [], ...over,
  });
  const feedAnswer = () => new Response(JSON.stringify({ alerts: rowsFor([alert()], VIEWER) }), { status: 200 });

  /** A feed that has loaded one unread alert; the next answers come from `next`. */
  async function loadedFeed() {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(feedAnswer());
    vi.stubGlobal("fetch", fetchMock);
    const feed = createAlertsFeed();
    await feed.refreshAlerts();
    return { feed, fetchMock };
  }

  it.each([401, 403])("a feed read answered %i", async (status) => {
    const { res, seen } = tracked(status);
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(res));
    await expect(createAlertsFeed().refreshAlerts()).resolves.toBeUndefined();
    expect(seen.ended).toBe(true);
  });

  it.each([401, 403])("a receipt write answered %i, which still rolls back", async (status) => {
    const { feed, fetchMock } = await loadedFeed();
    const { res, seen } = tracked(status);
    fetchMock.mockResolvedValueOnce(res);
    expect(await feed.setAlertsRead(["al_1"], true)).toBe(false);
    expect(seen.ended).toBe(true);
  });

  it("a removal and its Undo answered 401, with the answers they gave before", async () => {
    const { feed, fetchMock } = await loadedFeed();
    const refused = tracked(401);
    fetchMock.mockResolvedValueOnce(refused.res);
    expect(await feed.removeAlerts(["al_1"])).toEqual({ ok: false, removed: [] });
    expect(refused.seen.ended).toBe(true);

    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const taken = await feed.removeAlerts(["al_1"]);
    expect(taken.ok).toBe(true);
    const again = tracked(401);
    fetchMock.mockResolvedValueOnce(again.res);
    expect(await feed.restoreAlerts(taken.removed)).toBe(false);
    expect(again.seen.ended).toBe(true);
  });

  it("an answer that is not a refusal is left as it was: a failed read and a failed write read no body", async () => {
    const { feed, fetchMock } = await loadedFeed();
    const down = tracked(500);
    fetchMock.mockResolvedValueOnce(down.res);
    await feed.refreshAlerts();
    expect(down.seen.pulls).toBe(0);
    const gone = tracked(404);
    fetchMock.mockResolvedValueOnce(gone.res);
    expect(await feed.setAlertsRead(["al_1"], true)).toBe(false);
    expect(gone.seen.pulls).toBe(0);
    const fine = tracked(200, {});
    fetchMock.mockResolvedValueOnce(fine.res);
    expect(await feed.setAlertsRead(["al_1"], true)).toBe(true);
    expect(fine.seen.pulls).toBe(0);
  });

  it("a refused write whose body never ends still answers", async () => {
    const { feed, fetchMock } = await loadedFeed();
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(tracked(401, {}, { endless: true }).res);
    const answer = feed.setAlertsRead(["al_1"], true);
    await vi.advanceTimersByTimeAsync(REFUSAL_BODY_WAIT_MS);
    expect(await answer).toBe(false);
  });
});
