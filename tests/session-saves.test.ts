// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as session from "../session";
import {
  SAVE_LAPSE_MS,
  SIGN_OUT_SAVE_WAIT_MS,
  flushBeforeSignOut,
  onBeforeSignOut,
  resetSavesForTests,
  savesInFlight,
  signOutMustWait,
  trackSameOriginWrites,
  trackSave,
  waitForSaves,
} from "../session/saves";

// Saves under way, so Sign Out can wait for them (v0.58.3). The wrong version:
// the Sign Out form was posted while a save was still on its way, the server
// handled the sign-out first and refused the save, and the edit went with the
// page.

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const unhandled = vi.fn();
beforeEach(() => {
  resetSavesForTests();
  unhandled.mockClear();
  process.on("unhandledRejection", unhandled);
});
afterEach(() => {
  process.off("unhandledRejection", unhandled);
  resetSavesForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("trackSave", () => {
  it("gives back the very promise it was given", () => {
    const save = deferred();
    expect(trackSave(save.promise)).toBe(save.promise);
  });

  it("counts a save until it is answered", async () => {
    const save = deferred();
    trackSave(save.promise);
    expect(savesInFlight()).toBe(1);
    save.resolve();
    await save.promise;
    expect(savesInFlight()).toBe(0);
  });

  it("counts a save that fails as answered, and adds no unhandled rejection of its own", async () => {
    const save = deferred();
    const tracked = trackSave(save.promise);
    const seen = tracked.catch((error: unknown) => error);
    save.reject(new Error("refused"));
    expect(await seen).toBeInstanceOf(Error);
    await new Promise((r) => setTimeout(r, 0));
    expect(savesInFlight()).toBe(0);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("counts each of several, and each once", async () => {
    const a = deferred();
    const b = deferred();
    trackSave(a.promise);
    trackSave(b.promise);
    trackSave(a.promise); // the same save tracked twice is two waits on one answer
    expect(savesInFlight()).toBe(3);
    a.resolve();
    await a.promise;
    expect(savesInFlight()).toBe(1);
    b.resolve();
    await b.promise;
    expect(savesInFlight()).toBe(0);
  });

  it("stops counting a save that is never answered", () => {
    vi.useFakeTimers();
    trackSave(new Promise(() => {}));
    vi.advanceTimersByTime(SAVE_LAPSE_MS - 1);
    expect(savesInFlight()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(savesInFlight()).toBe(0);
  });

  it("takes something that is not a promise without throwing or counting", () => {
    expect(trackSave(undefined as unknown as Promise<void>)).toBeUndefined();
    expect(trackSave({ then: 1 } as unknown as Promise<void>)).toEqual({ then: 1 });
    expect(savesInFlight()).toBe(0);
  });

  it("counts nothing where there is no window (a server render)", () => {
    vi.stubGlobal("window", undefined);
    const save = deferred();
    expect(trackSave(save.promise)).toBe(save.promise);
    expect(onBeforeSignOut(() => {})).toBeTypeOf("function");
    expect(trackSameOriginWrites()).toBeTypeOf("function");
    expect(savesInFlight()).toBe(0);
    expect(signOutMustWait()).toBe(false);
    vi.unstubAllGlobals();
    expect(savesInFlight()).toBe(0);
    expect(signOutMustWait()).toBe(false);
  });

  it("is one count for the window, whichever copy of the module asks", async () => {
    vi.resetModules();
    const again = await import("../session/saves");
    const save = deferred();
    again.trackSave(save.promise);
    expect(savesInFlight()).toBe(1);
    save.resolve();
    await save.promise;
    expect(again.savesInFlight()).toBe(0);
  });
});

describe("waitForSaves", () => {
  it("is over at once with nothing under way", async () => {
    expect(await waitForSaves()).toBe("none");
  });

  it("ends when the save is answered, either way", async () => {
    const ok = deferred();
    trackSave(ok.promise);
    const waited = waitForSaves();
    ok.resolve();
    expect(await waited).toBe("answered");

    const bad = deferred();
    trackSave(bad.promise).catch(() => {});
    const again = waitForSaves();
    bad.reject(new Error("refused"));
    expect(await again).toBe("answered");
  });

  it("ends at the limit when the save is never answered, and not before", async () => {
    vi.useFakeTimers();
    trackSave(new Promise(() => {}));
    const done = vi.fn();
    void waitForSaves().then(done);
    await vi.advanceTimersByTimeAsync(SIGN_OUT_SAVE_WAIT_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledWith("limit");
  });

  it("waits for a save queued behind the one it knew of", async () => {
    vi.useFakeTimers();
    const first = deferred();
    const second = deferred();
    // The page sends the next save from the first one's answer.
    void trackSave(first.promise).then(() => trackSave(second.promise));
    const done = vi.fn();
    void waitForSaves().then(done);
    first.resolve();
    await vi.advanceTimersByTimeAsync(10);
    expect(done).not.toHaveBeenCalled();
    second.resolve();
    await vi.advanceTimersByTimeAsync(10);
    expect(done).toHaveBeenCalledWith("answered");
  });

  it("counts the limit from the call: saves that keep coming cannot hold it longer", async () => {
    vi.useFakeTimers();
    const keepComing = () => {
      const save = deferred();
      void trackSave(save.promise).then(keepComing);
      setTimeout(save.resolve, 400);
    };
    keepComing();
    const done = vi.fn();
    void waitForSaves().then(done);
    await vi.advanceTimersByTimeAsync(SIGN_OUT_SAVE_WAIT_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledWith("limit");
  });

  it("does not wait past the moment an old save stops counting", async () => {
    vi.useFakeTimers();
    trackSave(new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(SAVE_LAPSE_MS - 1000);
    const done = vi.fn();
    void waitForSaves().then(done);
    await vi.advanceTimersByTimeAsync(999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(done).toHaveBeenCalledWith("answered");
  });

  it("takes a limit of its own, and never a negative one", async () => {
    vi.useFakeTimers();
    trackSave(new Promise(() => {}));
    const done = vi.fn();
    void waitForSaves(200).then(done);
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toHaveBeenCalledWith("limit");
    const now = vi.fn();
    void waitForSaves(-5).then(now);
    await vi.advanceTimersByTimeAsync(0);
    expect(now).toHaveBeenCalledWith("limit");
  });
});

describe("onBeforeSignOut", () => {
  it("calls every flush, and waits for what one returns", async () => {
    const sent = deferred();
    const a = vi.fn(() => sent.promise);
    const b = vi.fn();
    onBeforeSignOut(a);
    onBeforeSignOut(b);
    expect(signOutMustWait()).toBe(true);
    expect(savesInFlight()).toBe(0);
    flushBeforeSignOut();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(savesInFlight()).toBe(1);
    sent.resolve();
    await sent.promise;
    expect(savesInFlight()).toBe(0);
  });

  it("goes on past a flush that throws", () => {
    const after = vi.fn();
    onBeforeSignOut(() => {
      throw new Error("the page's own fault");
    });
    onBeforeSignOut(after);
    expect(() => flushBeforeSignOut()).not.toThrow();
    expect(after).toHaveBeenCalled();
  });

  it("forgets a flush that was taken away", () => {
    const flush = vi.fn();
    const off = onBeforeSignOut(flush);
    off();
    off();
    expect(signOutMustWait()).toBe(false);
    flushBeforeSignOut();
    expect(flush).not.toHaveBeenCalled();
  });

  it("lets a flush take itself away while it runs", () => {
    const other = vi.fn();
    const off: (() => void)[] = [];
    off.push(onBeforeSignOut(() => off[0]()));
    onBeforeSignOut(other);
    flushBeforeSignOut();
    expect(other).toHaveBeenCalledTimes(1);
  });
});

describe("trackSameOriginWrites", () => {
  const answers: ReturnType<typeof deferred<Response>>[] = [];
  const real = vi.fn((..._args: unknown[]) => {
    const answer = deferred<Response>();
    answers.push(answer);
    return answer.promise;
  });
  beforeEach(() => {
    answers.length = 0;
    real.mockClear();
    vi.stubGlobal("fetch", real);
    resetSavesForTests();
  });

  it("returns the very promise the page's fetch returned, called with the very arguments", () => {
    const undo = trackSameOriginWrites();
    const init = { method: "POST", body: "{}" };
    const returned = window.fetch("/api/things", init);
    expect(returned).toBe(real.mock.results[0].value);
    expect(real.mock.calls[0]).toHaveLength(2);
    expect(real.mock.calls[0][0]).toBe("/api/things");
    expect(real.mock.calls[0][1]).toBe(init);
    expect(init).toEqual({ method: "POST", body: "{}" });
    undo();
  });

  it("passes the caller's `this` and argument count through", () => {
    const undo = trackSameOriginWrites();
    const seen: unknown[] = [];
    const spy = function (this: unknown, ...args: unknown[]) {
      seen.push(this, args.length);
      return Promise.resolve(new Response());
    };
    resetSavesForTests();
    vi.stubGlobal("fetch", spy);
    const off = trackSameOriginWrites();
    const holder = { fetch: window.fetch };
    void holder.fetch("/api/x");
    expect(seen).toEqual([holder, 1]);
    off();
    undo();
  });

  it("counts a write to this site from the call until its answer begins", async () => {
    trackSameOriginWrites();
    void window.fetch("/api/things", { method: "POST" });
    expect(savesInFlight()).toBe(1);
    answers[0].resolve(new Response("ok"));
    await answers[0].promise;
    expect(savesInFlight()).toBe(0);
  });

  it.each([
    ["PUT", "/api/things/1"],
    ["PATCH", "/api/things/1"],
    ["DELETE", "/api/things/1"],
    ["post", "/api/things"],
    ["POST", "/projects/7"], // a server action posts to the page's own path
    ["POST", `${"http://localhost:3000"}/api/things`],
    ["POST", "api/relative"],
  ])("counts %s %s", (method, url) => {
    trackSameOriginWrites();
    void window.fetch(url, { method });
    expect(savesInFlight()).toBe(1);
  });

  it.each([
    ["GET", "/api/things"],
    ["get", "/api/things"],
    ["HEAD", "/api/things"],
    ["OPTIONS", "/api/things"],
    [undefined, "/api/things"],
    ["POST", "https://elsewhere.example/api/things"],
    ["POST", "//elsewhere.example/api/things"],
    ["POST", "/auth/sign-out"],
    ["POST", "/auth/signin/start"],
    ["POST", "/api/auth/signout"],
    ["POST", "/api/auth/callback/credentials"],
  ])("does not count %s %s", (method, url) => {
    trackSameOriginWrites();
    void window.fetch(url, method ? { method } : undefined);
    expect(savesInFlight()).toBe(0);
    expect(real).toHaveBeenCalledTimes(1);
  });

  it("reads the method and address of a Request, and of a URL", () => {
    trackSameOriginWrites();
    void window.fetch(new Request("http://localhost:3000/api/things", { method: "POST" }));
    expect(savesInFlight()).toBe(1);
    void window.fetch(new Request("http://localhost:3000/api/things"));
    expect(savesInFlight()).toBe(1);
    void window.fetch(new URL("http://localhost:3000/api/things"), { method: "DELETE" });
    expect(savesInFlight()).toBe(2);
    // The second argument's method is the one fetch uses.
    void window.fetch(new Request("http://localhost:3000/api/things", { method: "POST" }), { method: "GET" });
    expect(savesInFlight()).toBe(2);
  });

  it("counts an aborted or failed write as answered", async () => {
    trackSameOriginWrites();
    const returned = window.fetch("/api/things", { method: "POST" });
    returned.catch(() => {});
    answers[0].reject(new DOMException("Aborted", "AbortError"));
    await returned.catch(() => {});
    expect(savesInFlight()).toBe(0);
    await new Promise((r) => setTimeout(r, 0));
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("leaves out the paths a hub names, by their start", () => {
    trackSameOriginWrites({ ignore: ["/api/ai/", "/api/export"] });
    void window.fetch("/api/ai/draft", { method: "POST" });
    void window.fetch("/api/export", { method: "POST" });
    void window.fetch("/api/exports/7", { method: "POST" });
    expect(savesInFlight()).toBe(0);
    void window.fetch("/api/aid", { method: "POST" });
    expect(savesInFlight()).toBe(1);
  });

  it("drops an ignore entry that is not a path, so it can never turn everything off", () => {
    trackSameOriginWrites({ ignore: ["", "api", 7 as unknown as string] });
    void window.fetch("/api/things", { method: "POST" });
    expect(savesInFlight()).toBe(1);
  });

  it("lets a request through, uncounted, when its address cannot be read", () => {
    trackSameOriginWrites();
    const odd = { toString: () => "http://[" };
    expect(() => window.fetch(odd as unknown as string, { method: "POST" })).not.toThrow();
    expect(real).toHaveBeenCalledTimes(1);
    expect(savesInFlight()).toBe(0);
  });

  it("lets the page's fetch throw as it would have", () => {
    resetSavesForTests();
    vi.stubGlobal("fetch", () => {
      throw new TypeError("as the page's fetch threw");
    });
    trackSameOriginWrites();
    expect(() => window.fetch("/api/things", { method: "POST" })).toThrow("as the page's fetch threw");
    expect(savesInFlight()).toBe(0);
  });

  it("wraps once for any number of callers, and puts the page's fetch back after the last", () => {
    const a = trackSameOriginWrites();
    const wrapped = window.fetch;
    expect(wrapped).not.toBe(real);
    const b = trackSameOriginWrites({ ignore: ["/api/ai/"] });
    expect(window.fetch).toBe(wrapped);
    void window.fetch("/api/things", { method: "POST" });
    expect(real).toHaveBeenCalledTimes(1); // one wrapper: the real fetch is called once
    a();
    a(); // undone twice is undone once
    expect(window.fetch).toBe(wrapped);
    void window.fetch("/api/things", { method: "POST" });
    expect(savesInFlight()).toBe(2);
    b();
    expect(window.fetch).toBe(real);
  });

  it("wraps once across two copies of the module (a hot reload)", async () => {
    trackSameOriginWrites();
    const wrapped = window.fetch;
    vi.resetModules();
    const again = await import("../session/saves");
    const off = again.trackSameOriginWrites();
    expect(window.fetch).toBe(wrapped);
    void window.fetch("/api/things", { method: "POST" });
    expect(real).toHaveBeenCalledTimes(1);
    expect(savesInFlight()).toBe(1);
    off();
  });

  it("stays in the chain and passes through, uncounted, when something wrapped fetch after it", () => {
    const undo = trackSameOriginWrites();
    const ours = window.fetch;
    const theirs = vi.fn((...args: Parameters<typeof fetch>) => ours(...args));
    window.fetch = theirs as typeof fetch;
    undo();
    expect(window.fetch).toBe(theirs); // not ours to remove
    void window.fetch("/api/things", { method: "POST" });
    expect(real).toHaveBeenCalledTimes(1);
    expect(savesInFlight()).toBe(0);
    // Asked for again: the wrapper already in the chain counts again; no second one.
    const again = trackSameOriginWrites();
    void window.fetch("/api/things", { method: "POST" });
    expect(real).toHaveBeenCalledTimes(2);
    expect(savesInFlight()).toBe(1);
    again();
    window.fetch = ours;
  });

  it("the ignore list of a caller that has gone no longer applies", () => {
    const a = trackSameOriginWrites({ ignore: ["/api/ai/"] });
    trackSameOriginWrites();
    a();
    void window.fetch("/api/ai/draft", { method: "POST" });
    expect(savesInFlight()).toBe(1);
  });
});

describe("what a hub can reach", () => {
  it("is exported from the session entry", () => {
    for (const name of ["trackSave", "savesInFlight", "onBeforeSignOut", "waitForSaves", "trackSameOriginWrites", "SIGN_OUT_SAVE_WAIT_MS"]) {
      expect(session).toHaveProperty(name);
    }
    expect(session).not.toHaveProperty("resetSavesForTests");
  });

  it("is a module with no React and no Next in it", () => {
    const source = readFileSync("session/saves.ts", "utf8");
    expect(source).not.toMatch(/from "react|from "next|"use client"/);
  });
});
