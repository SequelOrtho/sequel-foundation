import { describe, expect, it } from "vitest";
import {
  CHECK_SERVER_KEEP_ALIVE_MS,
  CHROMIUM_PATH_ENV,
  CLOUD_CHROMIUM_PATH,
  chromiumLaunchOptions,
  fallbackChromiumPath,
  keepAliveFlag,
} from "../testing/browser.mjs";

const PINNED = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const on = (...paths: string[]) => ({ env: {}, exists: (p: string) => paths.includes(p) });

describe("fallbackChromiumPath", () => {
  it("launches the pinned build wherever it exists (CI, a laptop)", () => {
    expect(fallbackChromiumPath(PINNED, on(PINNED, CLOUD_CHROMIUM_PATH))).toBeUndefined();
  });

  it("falls back to the cloud session's Chromium when the pinned build is missing", () => {
    expect(fallbackChromiumPath(PINNED, on(CLOUD_CHROMIUM_PATH))).toBe(CLOUD_CHROMIUM_PATH);
  });

  it("changes nothing when neither is there, so Playwright's own install message shows", () => {
    expect(fallbackChromiumPath(PINNED, on())).toBeUndefined();
  });

  it("takes another Chromium from the environment variable", () => {
    const other = "/usr/bin/chromium";
    const options = { env: { [CHROMIUM_PATH_ENV]: other }, exists: (p: string) => p === other || p === CLOUD_CHROMIUM_PATH };
    expect(fallbackChromiumPath(PINNED, options)).toBe(other);
  });

  it("ignores an environment path that does not exist, and an empty one", () => {
    const missing = { env: { [CHROMIUM_PATH_ENV]: "/nope" }, exists: (p: string) => p === CLOUD_CHROMIUM_PATH };
    expect(fallbackChromiumPath(PINNED, missing)).toBeUndefined();
    const empty = { env: { [CHROMIUM_PATH_ENV]: "" }, exists: (p: string) => p === CLOUD_CHROMIUM_PATH };
    expect(fallbackChromiumPath(PINNED, empty)).toBe(CLOUD_CHROMIUM_PATH);
  });

  it("the environment variable never overrides a pinned build that exists", () => {
    const options = { env: { [CHROMIUM_PATH_ENV]: "/usr/bin/chromium" }, exists: () => true };
    expect(fallbackChromiumPath(PINNED, options)).toBeUndefined();
  });

  it("treats no pinned path as missing", () => {
    expect(fallbackChromiumPath(undefined, on(CLOUD_CHROMIUM_PATH))).toBe(CLOUD_CHROMIUM_PATH);
  });
});

describe("chromiumLaunchOptions", () => {
  it("is empty when the pinned build is used, so it spreads beside a hub's own options", () => {
    expect(chromiumLaunchOptions(PINNED, on(PINNED))).toEqual({});
  });

  it("carries the fallback as executablePath", () => {
    expect(chromiumLaunchOptions(PINNED, on(CLOUD_CHROMIUM_PATH))).toEqual({ executablePath: CLOUD_CHROMIUM_PATH });
  });

  it("reads the real machine by default", () => {
    expect(chromiumLaunchOptions(process.execPath)).toEqual({});
  });
});

// v0.60.6: the server a browser check starts keeps an idle connection for the
// whole run, so no request is written to a socket the server is closing.
describe("the browser check's server keep-alive", () => {
  it("is a whole number of milliseconds, at least 30 minutes", () => {
    expect(Number.isInteger(CHECK_SERVER_KEEP_ALIVE_MS)).toBe(true);
    expect(CHECK_SERVER_KEEP_ALIVE_MS).toBeGreaterThanOrEqual(30 * 60 * 1000);
    expect(CHECK_SERVER_KEEP_ALIVE_MS).toBe(3_600_000);
  });

  it("is written as next start's own flag, digits only", () => {
    expect(keepAliveFlag()).toBe("--keepAliveTimeout 3600000");
    expect(keepAliveFlag()).toBe(`--keepAliveTimeout ${CHECK_SERVER_KEEP_ALIVE_MS}`);
  });

  it("ships matching JS and types", async () => {
    const { readFileSync } = await import("node:fs");
    const runtime = Object.keys(await import("../testing/browser.mjs")).sort();
    const dts = readFileSync(new URL("../testing/browser.d.mts", import.meta.url), "utf8");
    const declared = [...dts.matchAll(/export declare (?:const|function) (\w+)/g)].map((m) => m[1]).sort();
    expect(declared).toEqual(runtime);
  });
});
