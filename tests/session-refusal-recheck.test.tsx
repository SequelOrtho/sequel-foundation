// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionWatch } from "../session";
import { LAST_ACTIVE_KEY, REFUSED_CHECK_PARAM, extendsSession, isRefusedCall } from "../session/expiry";

// A session ended on the server shows as a refusal of the page's next /api/
// call (v0.56.0). The wrong versions: the route's bare "Forbidden" and nothing
// else; a check for every refusal; a check that counts as activity, so a page
// whose calls are refused for another reason never reaches its idle end.

type Entry = { name: string; initiatorType: string; startTime: number; responseStatus?: number };
let observers: ((entries: Entry[]) => void)[] = [];
const O = window.location.origin;
const refused = (status = 403, path = "/api/projects"): Entry => ({ name: O + path, initiatorType: "fetch", startTime: performance.now(), responseStatus: status });
const say = (entry: Entry) => act(async () => observers.forEach((notify) => notify([entry])));
const alive = () => new Response(JSON.stringify({ user: { email: "a@b" } }));
const screenShown = () => screen.queryByRole("alertdialog", { name: "You’ve been signed out" }) !== null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  vi.setSystemTime(new Date("2026-12-25T12:00:00Z"));
  localStorage.clear();
  observers = [];
  vi.stubGlobal(
    "PerformanceObserver",
    class {
      notify: (entries: Entry[]) => void;
      constructor(cb: (list: { getEntries: () => Entry[] }) => void) {
        this.notify = (entries) => cb({ getEntries: () => entries });
      }
      observe() {
        observers.push(this.notify);
      }
      disconnect() {
        observers = observers.filter((o) => o !== this.notify);
      }
    },
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SessionWatch recheckOnRefusal", () => {
  it.each([401, 403])("a %i from the page's own call shows the signed-out screen when the session is over", async (status) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("null"));
    vi.stubGlobal("fetch", fetchMock);
    render(<SessionWatch recheckOnRefusal />);
    await say(refused(status));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([`/api/auth/session?${REFUSED_CHECK_PARAM}=1`]);
    expect(screenShown()).toBe(true);
    expect(screen.getByRole("link", { name: "Sign In Again" }).getAttribute("href")).toBe("/auth/signin?callbackUrl=%2F");
    vi.setSystemTime(Date.now() + 120_000);
    await say(refused());
    expect(fetchMock).toHaveBeenCalledTimes(1); // nothing more once the screen shows
  });
  it("says nothing while the session is alive, and asks at once, then at most once a minute", async () => {
    const fetchMock = vi.fn(async () => alive());
    vi.stubGlobal("fetch", fetchMock);
    render(<SessionWatch recheckOnRefusal />);
    // A check on return to the tab a moment ago does not put this one off.
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5; i++) await say(refused());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.setSystemTime(Date.now() + 60_000);
    await say(refused());
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(screenShown()).toBe(false);
  });
  it("a page refused over and over still reaches its idle end", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      observers.forEach((notify) => notify([{ name: O + url, initiatorType: "fetch", startTime: performance.now(), responseStatus: 200 }]));
      return alive();
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<SessionWatch recheckOnRefusal idleTimeoutSeconds={600} />);
    const loaded = localStorage.getItem(LAST_ACTIVE_KEY);
    for (let minute = 0; minute < 9; minute++) {
      await say(refused());
      await act(async () => vi.advanceTimersByTime(60_000));
    }
    expect(fetchMock.mock.calls.length).toBeGreaterThan(5);
    expect(localStorage.getItem(LAST_ACTIVE_KEY)).toBe(loaded);
    expect(screen.getByRole("alertdialog", { name: "Your session is about to end" })).toBeTruthy();
    await act(async () => vi.advanceTimersByTime(61_000));
    expect(screenShown()).toBe(true);
  });
  it("is off unless it is asked for, and without a session address", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<SessionWatch />);
    render(<SessionWatch sessionUrl={null} recheckOnRefusal />);
    expect(observers).toHaveLength(0);
    await say(refused());
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("which calls count", () => {
  it("only this page's own /api/ calls answered 401 or 403", () => {
    expect(isRefusedCall(refused(401), O)).toBe(true);
    expect(isRefusedCall({ ...refused(), initiatorType: "xmlhttprequest" }, O)).toBe(true);
    for (const status of [0, 200, 400, 404, 409, 500, 503, undefined]) expect(isRefusedCall({ ...refused(), responseStatus: status }, O)).toBe(false);
    for (const path of ["/projects", "/api/auth/session", "/apix"]) expect(isRefusedCall(refused(403, path), O)).toBe(false);
    expect(isRefusedCall({ ...refused(), name: "https://elsewhere.example/api/x" }, O)).toBe(false);
    expect(isRefusedCall({ ...refused(), name: "not a url" }, O)).toBe(false);
    expect(isRefusedCall({ ...refused(), initiatorType: "img" }, O)).toBe(false);
  });
  it("the check itself is no activity; the ordinary session read still is", () => {
    const read = { name: `${O}/api/auth/session`, initiatorType: "fetch", responseStatus: 200 };
    expect(extendsSession(read, O)).toBe(true);
    expect(extendsSession({ ...read, name: `${read.name}?${REFUSED_CHECK_PARAM}=1` }, O)).toBe(false);
  });
});
