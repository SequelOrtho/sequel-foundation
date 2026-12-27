// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as session from "../session";
import {
  SAVE_LAPSE_MS,
  SAVE_SETTLE_MS,
  restoreSaveCounting,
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
    await vi.advanceTimersByTimeAsync(SAVE_SETTLE_MS + 10);
    expect(done).not.toHaveBeenCalled();
    second.resolve();
    await vi.advanceTimersByTimeAsync(SAVE_SETTLE_MS - 1);
    expect(done).not.toHaveBeenCalled(); // quiet, but not yet for long enough
    await vi.advanceTimersByTimeAsync(2);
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
    await vi.advanceTimersByTimeAsync(2 + SAVE_SETTLE_MS);
    expect(done).toHaveBeenCalledWith("answered");
  });

  // The page reads the first answer's body, and only then sends its next save:
  // the count is at zero in between. Looking again at once missed that save.
  it("waits for a save the page sends only after reading the first one's answer", async () => {
    vi.useFakeTimers();
    const first = deferred();
    const second = deferred();
    void trackSave(first.promise).then(() => setTimeout(() => trackSave(second.promise), 20)); // the body, 20 ms later
    const done = vi.fn();
    void waitForSaves().then(done);
    first.resolve();
    await vi.advanceTimersByTimeAsync(SAVE_SETTLE_MS + 100);
    expect(done).not.toHaveBeenCalled();
    second.resolve();
    await vi.advanceTimersByTimeAsync(SAVE_SETTLE_MS + 1);
    expect(done).toHaveBeenCalledWith("answered");
  });

  it("held: keeps the quiet time first, for a flush that sends its save a step later", async () => {
    vi.useFakeTimers();
    const late = deferred();
    const done = vi.fn();
    void waitForSaves(SIGN_OUT_SAVE_WAIT_MS, { held: true }).then(done);
    await vi.advanceTimersByTimeAsync(SAVE_SETTLE_MS - 50);
    expect(done).not.toHaveBeenCalled();
    trackSave(late.promise); // the flush's save begins inside the quiet time
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).not.toHaveBeenCalled();
    late.resolve();
    await vi.advanceTimersByTimeAsync(SAVE_SETTLE_MS + 1);
    expect(done).toHaveBeenCalledWith("answered");
  });

  it("held with nothing sent: over after the quiet time, and says nothing was saved", async () => {
    vi.useFakeTimers();
    const done = vi.fn();
    void waitForSaves(SIGN_OUT_SAVE_WAIT_MS, { held: true }).then(done);
    await vi.advanceTimersByTimeAsync(SAVE_SETTLE_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledWith("none");
  });

  it("takes a quiet time of its own", async () => {
    vi.useFakeTimers();
    const save = deferred();
    trackSave(save.promise);
    const done = vi.fn();
    void waitForSaves(SIGN_OUT_SAVE_WAIT_MS, { settleMs: 0 }).then(done);
    save.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledWith("answered");
  });

  it("leaves no timer behind once it is over", async () => {
    vi.useFakeTimers();
    const save = deferred();
    trackSave(save.promise);
    const done = vi.fn();
    void waitForSaves().then(done);
    save.resolve();
    await vi.advanceTimersByTimeAsync(SAVE_SETTLE_MS);
    expect(done).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0); // the limit's timer among them
  });

  it("does not wait for a save whose age cannot be known (the clock was set back)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T12:00:00Z"));
    trackSave(new Promise(() => {}));
    const done = vi.fn();
    void waitForSaves().then(done);
    vi.setSystemTime(new Date("2026-12-26T11:00:00Z"));
    expect(savesInFlight()).toBe(0);
    await vi.advanceTimersByTimeAsync(SAVE_SETTLE_MS + 1);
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

  it("calls the page's fetch with the very arguments, and hands back its answer", async () => {
    const undo = trackSameOriginWrites();
    const init = { method: "POST", body: "{}" };
    const returned = window.fetch("/api/things", init);
    const response = new Response("ok");
    answers[0].resolve(response);
    expect(await returned).toBe(response); // the very answer, one step later
    // A request that is not counted comes back as the very promise.
    expect(window.fetch("/api/things")).toBe(real.mock.results[1].value);
    expect(window.fetch("https://elsewhere.example/x", { method: "POST" })).toBe(real.mock.results[2].value);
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

  it("leaves out the paths a hub names, by whole segments", () => {
    trackSameOriginWrites({ ignore: ["/api/ai/", "/api/export"] });
    void window.fetch("/api/ai/draft", { method: "POST" });
    void window.fetch("/api/ai", { method: "POST" });
    void window.fetch("/api/export", { method: "POST" });
    void window.fetch("/api/export/7/rows", { method: "POST" });
    expect(savesInFlight()).toBe(0);
    // Not a bare start of the path: a neighbour with a longer name is still a save.
    void window.fetch("/api/aid", { method: "POST" });
    void window.fetch("/api/exports-settings", { method: "POST" });
    expect(savesInFlight()).toBe(2);
  });

  it.each([["/"], ["//"], [""]])("an entry that names no segment (%j) turns nothing off", (entry) => {
    trackSameOriginWrites({ ignore: [entry] });
    void window.fetch("/api/things", { method: "POST" });
    void window.fetch("/", { method: "POST" });
    expect(savesInFlight()).toBe(2);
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

  it.each([
    ["/authors/7", 1],
    ["/api/authorize", 1],
    ["/auth", 0],
    ["/api/auth", 0],
  ])("the sign-in library's addresses are whole segments too: POST %s counts %i", (url, counted) => {
    trackSameOriginWrites();
    void window.fetch(url, { method: "POST" });
    expect(savesInFlight()).toBe(counted);
  });

  describe("when something replaces the page's fetch afterwards", () => {
    it("puts the count back on at the next look, and says so once", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const undo = trackSameOriginWrites();
      expect(restoreSaveCounting()).toBe(false); // nothing replaced: nothing to do
      window.fetch = real as unknown as typeof fetch; // a library put back the fetch it had saved earlier
      void window.fetch("/api/things", { method: "POST" });
      expect(savesInFlight()).toBe(0); // gone uncounted
      expect(restoreSaveCounting()).toBe(true);
      void window.fetch("/api/things", { method: "POST" });
      expect(savesInFlight()).toBe(1);
      window.fetch = real as unknown as typeof fetch;
      expect(restoreSaveCounting()).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      undo();
      expect(window.fetch).toBe(real);
      warn.mockRestore();
    });

    it("counts a request once when it now passes two wrappers", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      trackSameOriginWrites();
      const ours = window.fetch;
      window.fetch = ((...args: Parameters<typeof fetch>) => ours(...args)) as typeof fetch; // wrapped over, ours still inside
      expect(restoreSaveCounting()).toBe(true);
      void window.fetch("/api/things", { method: "POST" });
      expect(real).toHaveBeenCalledTimes(1);
      expect(savesInFlight()).toBe(1);
      warn.mockRestore();
    });

    it("does nothing when nobody is counting", () => {
      const undo = trackSameOriginWrites();
      const ours = window.fetch;
      window.fetch = ((...args: Parameters<typeof fetch>) => ours(...args)) as typeof fetch;
      undo();
      const theirs = window.fetch;
      expect(restoreSaveCounting()).toBe(false);
      expect(window.fetch).toBe(theirs);
      window.fetch = ours;
    });
  });

  // Watching a promise marks it handled. The page is handed a promise that
  // follows the watched one, so its failure is still the page's own.
  describe("a failed write under the wrapper", () => {
    const fail = async (use: (returned: Promise<Response>) => unknown) => {
      trackSameOriginWrites();
      const returned = window.fetch("/api/things", { method: "POST" });
      const reason = new DOMException("Aborted", "AbortError");
      const outcome = use(returned);
      answers[0].reject(reason);
      await new Promise((r) => setTimeout(r, 5));
      expect(savesInFlight()).toBe(0);
      return { reason, outcome };
    };

    it("that the page never looks at is reported as unhandled, once, as with no wrapper", async () => {
      const { reason } = await fail(() => {});
      expect(unhandled).toHaveBeenCalledTimes(1);
      expect(unhandled.mock.calls[0][0]).toBe(reason);
    });

    it("that the page catches is not reported, and the page gets the very reason", async () => {
      const { reason, outcome } = await fail((returned) => returned.catch((error: unknown) => error));
      expect(unhandled).not.toHaveBeenCalled();
      expect(await outcome).toBe(reason);
    });

    it("that the page awaits in a try is not reported", async () => {
      const { reason, outcome } = await fail(async (returned) => {
        try {
          await returned;
        } catch (error) {
          return error;
        }
      });
      expect(unhandled).not.toHaveBeenCalled();
      expect(await outcome).toBe(reason);
    });

    it("counted by hand with trackSave is not reported: the caller keeps the promise it passed in", async () => {
      const save = deferred();
      trackSave(save.promise);
      save.reject(new Error("refused"));
      await new Promise((r) => setTimeout(r, 5));
      expect(unhandled).not.toHaveBeenCalled();
    });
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
