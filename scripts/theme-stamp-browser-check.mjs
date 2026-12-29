#!/usr/bin/env node
// The first theme stamp on a page drawn in the browser, in a real browser
// (DESIGN-CONVENTIONS §1 "Dark mode is an attribute…", v0.61.0). jsdom paints
// nothing and runs no transition, so a control drawn light and fading to dark
// can only be seen here.
//
//   node scripts/theme-stamp-browser-check.mjs              20 loads of each scenario
//   node scripts/theme-stamp-browser-check.mjs --loads=50   another count (`--loads 50` is read the same)
//   node scripts/theme-stamp-browser-check.mjs --json       the tallies as JSON
//
// WHAT THE PAGE IS, PLAINLY. Not a Next app. It is an empty document with the
// real theme stylesheet, into which tests/browser/theme-stamp-page.tsx draws
// the real ThemeToggle, the real Button and the real not-found notice with
// React, after the empty document has had two animation frames. That stands
// for the page Next draws in the browser (an empty shell, where the layout's
// inline theme script does not run). The "script ran" scenarios put the real
// inline script (themeInitScript) first in <body>, as a layout does. Whether a
// given Next version commits a hub's header and its notice in one go is not
// shown here.
//
// What it reads: on every animation frame for 500 ms from the start of the
// document, the computed colour and background of five controls and the page
// ground, the theme on <html>, and how many CSS transitions are running; and,
// from a MutationObserver, every change of the hold attribute. A frame's
// callback runs before that frame is drawn, and reading a computed style there
// gives the value the frame is drawn with.
//
// What it gates (exit 1 when one fails; exit 2 when Playwright or Vite is
// missing):
//   dark, shell           no frame with a control or the ground in another
//                         colour than its last; no transition; the hold
//                         attribute set once and gone by the end
//   light, shell          the same colours on every frame; no transition; the
//                         hold attribute never set
//   dark / light, script  as light: nothing held, nothing fades
//   a click on the toggle a transition runs, the hold attribute is never set,
//                         and waitForPageAtRest (testing/a11y) resolves only
//                         once no transition is running
//   the browser's appearance changes in Browser mode: the same
//   dark, shell, a control with `transition-colors!` already drawn light
//                         before the stamp: no transition, and no frame after
//                         the stamp in another colour than its last. This is
//                         the row that shows the hold rule outranks an
//                         !important transition utility (it is in @layer
//                         theme; brand/theme.css says why). The control is in
//                         the document from the start, outside what React
//                         draws, so its light colours are computed and drawn
//                         before the toggle mounts: only then can a fade start.
// A count that is not a whole number of 1 or more is refused (exit 1) before
// Playwright is looked for: with no load every row would read "0 of 0" and pass.
// Not gated, reported as "info": the ground of the empty document before the
// page is drawn. With dark stored and a light browser it is light until the
// toggle mounts; nothing in this package runs before that on such a page.
//
// THIS IS THE AUTHOR'S AID AND THE RELEASE'S PROOF ON ONE MACHINE. It runs on
// one headless Chromium and in no CI: Playwright is not a dependency of this
// package (see scripts/floating-save-browser-check.mjs for how it is found).
// tests/theme-toggle.test.tsx is what CI holds.
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { themeInitFor, waitForPageAtRest } from "../testing/a11y.mjs";
import { chromiumLaunchOptions } from "../testing/browser.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const require = createRequire(import.meta.url);
const asJson = process.argv.includes("--json");

/** `--loads=N` or `--loads N`; 20 when the flag is absent. Anything but a whole number of 1 or more is refused. */
function loadsAsked(argv) {
  const at = argv.findIndex((a) => a === "--loads" || a.startsWith("--loads="));
  if (at === -1) return 20;
  const text = argv[at] === "--loads" ? (argv[at + 1] ?? "") : argv[at].slice(8);
  return /^[0-9]+$/.test(text) && Number(text) >= 1 && Number.isSafeInteger(Number(text)) ? Number(text) : null;
}
const loads = loadsAsked(process.argv.slice(2));
if (loads === null) {
  console.error("theme-stamp-browser-check: --loads takes a whole number, 1 or more (--loads=50). Nothing was run.");
  process.exit(1);
}
const KEY = "check.theme";
const HOLD = "data-theme-stamping";
const ORIGIN = "http://theme-stamp.test";
const PAGE = "tests/browser/theme-stamp-page.tsx";
// The !important transition utility of the last dark row, and the control that carries it.
const IMPORTANT_CLASS = "transition-colors!";
const IMPORTANT = `<style>#important{background-color:var(--background);color:var(--foreground);border:1px solid var(--foreground)}</style><button id="important" type="button" class="${IMPORTANT_CLASS}">Already drawn</button>`;

let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  console.error("theme-stamp-browser-check needs Playwright, which this package does not depend on. Run it from this repository's checkout, with Playwright resolvable (NODE_PATH), as in a cloud session.");
  process.exit(2);
}

async function bundle() {
  let build;
  let react;
  try {
    ({ build } = await import("vite"));
    ({ default: react } = await import("@vitejs/plugin-react"));
  } catch {
    console.error("theme-stamp-browser-check needs vite (it comes with vitest) and @vitejs/plugin-react. Run it from this repository's checkout after `npm ci`.");
    process.exit(2);
  }
  const out = await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [react()],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: { write: false, minify: false, lib: { entry: join(root, PAGE), formats: ["iife"], name: "page", fileName: "page" } },
  });
  const chunks = (Array.isArray(out) ? out : [out]).flatMap((o) => o.output);
  return chunks.find((c) => c.type === "chunk").code;
}

async function stylesheet() {
  const { compile } = await import("tailwindcss");
  const twDir = dirname(require.resolve("tailwindcss/package.json"));
  const theme = join(root, "brand/theme.css");
  const compiler = await compile(`@import "tailwindcss";\n@import "${theme}";`, {
    base: twDir,
    async loadStylesheet(id, base) {
      const path = id === "tailwindcss" ? resolve(twDir, "index.css") : resolve(base, id);
      return { path, base: dirname(path), content: readFileSync(path, "utf8") };
    },
  });
  const sources = [...["ui", "theme"].flatMap((d) => readdirSync(join(root, d)).filter((f) => /\.tsx?$/.test(f)).map((f) => join(root, d, f))), join(root, PAGE)];
  const words = new Set(sources.flatMap((f) => readFileSync(f, "utf8").split(/[\s"'`{}()<>=,;]+/)));
  words.add(IMPORTANT_CLASS);
  return compiler.build([...words]);
}

// Runs first in the document: the frame-by-frame record.
const RECORDER = `(() => {
  const R = (window.__rec = { frames: [], hold: [], mounted: null });
  const HOLD = ${JSON.stringify(HOLD)};
  new MutationObserver(() => R.hold.push({ t: performance.now(), on: document.documentElement.hasAttribute(HOLD) }))
    .observe(document.documentElement, { attributes: true, attributeFilter: [HOLD] });
  const SEL = { primary: "#primary", outline: "#outline", home: "[data-access-notice] a:nth-of-type(1)", second: "[data-access-notice] a:nth-of-type(2)", toggle: "header button", heading: "h1", important: "#important" };
  const pick = (el) => { if (!el) return null; const c = getComputedStyle(el); return c.backgroundColor + " | " + c.color + " | " + c.borderTopColor; };
  const tick = () => {
    const t = performance.now();
    const frame = { t, theme: document.documentElement.getAttribute("data-theme"), ground: document.body ? getComputedStyle(document.body).backgroundColor : null,
      transitions: document.getAnimations().filter((a) => a instanceof CSSTransition).length };
    for (const k in SEL) frame[k] = pick(document.querySelector(SEL[k]));
    R.frames.push(frame);
    if (t < 500) requestAnimationFrame(tick);
    else R.done = true;
  };
  requestAnimationFrame(tick);
})();`;

const [script, css] = await Promise.all([bundle(), stylesheet()]);
const { themeInitScript } = await (async () => {
  // theme/theme.ts is TypeScript; its one function is read as text so this stays a plain script.
  const src = readFileSync(join(root, "theme/theme.ts"), "utf8");
  const body = src.match(/export function themeInitScript\([^)]*\): string \{\n  return (`[\s\S]*?`);\n\}/);
  if (!body) throw new Error("themeInitScript was not found in theme/theme.ts");
  return { themeInitScript: new Function("storageKey", `return ${body[1]};`) };
})();

const html = ({ inline, important }) =>
  `<!doctype html><html lang="en" data-entity="SEQ"><head><meta charset="utf-8"><title>Theme stamp check</title><script>${RECORDER}</script><style>${css}</style></head><body>` +
  (inline ? `<script>${themeInitScript(KEY)}</script>` : "") +
  (important ? IMPORTANT : "") +
  `<div id="root"></div><script>window.process = { env: { NODE_ENV: "production" } };</script><script>${script.replaceAll("</script", "<\\/script")}</script>` +
  // The empty document has two frames, then the page is drawn in a task of its own.
  `<script>requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => { window.__rec.mounted = performance.now(); window.mountThemeStampPage(${JSON.stringify(KEY)}); }, 0)));</script></body></html>`;

const browser = await chromium.launch(chromiumLaunchOptions(chromium.executablePath()));
const CONTROLS = ["primary", "outline", "home", "second", "toggle", "heading", "ground"];

async function open({ stored, inline, important = false, scheme = "light" }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: scheme });
  await context.route(`${ORIGIN}/**`, (route) => route.fulfill({ contentType: "text/html", body: html({ inline, important }) }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  if (stored) await page.addInitScript(themeInitFor(KEY, stored));
  await page.goto(`${ORIGIN}/`, { waitUntil: "load" });
  return { context, page, errors };
}

/** One load, read once its 500 ms are over. `last` is each control's value on the final frame. */
async function load(opts) {
  const { context, page, errors } = await open(opts);
  await page.waitForFunction(() => window.__rec.done === true);
  await waitForPageAtRest(page, KEY, opts.stored ? {} : { mode: opts.scheme });
  const rec = await page.evaluate(() => window.__rec);
  const end = await page.evaluate((hold) => ({ theme: document.documentElement.getAttribute("data-theme"), hold: document.documentElement.hasAttribute(hold) }), HOLD);
  await context.close();
  const drawn = rec.frames.filter((f) => f.primary !== null);
  const last = drawn[drawn.length - 1];
  const other = {};
  for (const c of CONTROLS) other[c] = drawn.filter((f) => f[c] !== last[c]).map((f) => f[c]);
  // The empty document, before anything is drawn: its ground is the browser's or the no-script fallback's, and no toggle is there yet to stamp it.
  const emptyOther = rec.frames.filter((f) => f.primary === null && f.ground !== last.ground).length;
  return { errors, end, last, other, emptyOther, drawn: drawn.length, frames: rec.frames.length, transitions: Math.max(0, ...rec.frames.map((f) => f.transitions)), holdSet: rec.hold.filter((h) => h.on).length, holdChanges: rec.hold.length, mountedAt: rec.mounted, firstDrawn: drawn[0]?.t ?? null };
}

const rows = [];
const record = (scenario, what, value, ok, rule) => rows.push({ scenario, what, value, ok, rule });

/** `loads` loads of one set-up, tallied. `light` is the light scenario's last values, to name a frame "light" or "between". */
async function tally(name, opts, expect, light) {
  const t = { loads: 0, loadsWithOtherFrames: 0, loadsWithLightFrames: 0, loadsWithBetweenFrames: 0, loadsWithTransitions: 0, holdSetLoads: 0, holdLeft: 0, wrongEnd: 0, errors: 0, otherFramesByControl: {}, drawnFrames: 0 };
  let last = null;
  for (let i = 0; i < loads; i += 1) {
    const r = await load(opts);
    last = r.last;
    t.loads += 1;
    t.drawnFrames += r.drawn;
    const others = CONTROLS.flatMap((c) => r.other[c].map((v) => ({ c, v })));
    for (const { c } of others) t.otherFramesByControl[c] = (t.otherFramesByControl[c] ?? 0) + 1;
    if (others.length) t.loadsWithOtherFrames += 1;
    if (light && others.some(({ c, v }) => v === light[c])) t.loadsWithLightFrames += 1;
    if (light && others.some(({ c, v }) => v !== light[c])) t.loadsWithBetweenFrames += 1;
    if (r.emptyOther > 0) t.loadsWithEmptyOther = (t.loadsWithEmptyOther ?? 0) + 1;
    if (r.transitions > 0) t.loadsWithTransitions += 1;
    if (r.holdSet > 0) t.holdSetLoads += 1;
    if (r.end.hold) t.holdLeft += 1;
    if (r.end.theme !== expect.theme) t.wrongEnd += 1;
    if (r.errors.length) t.errors += 1;
  }
  record(name, "loads whose controls or ground had a frame in another colour than their last", `${t.loadsWithOtherFrames} of ${t.loads}${light ? ` (light frames in ${t.loadsWithLightFrames}, colours in between in ${t.loadsWithBetweenFrames})` : ""}`, t.loadsWithOtherFrames === 0, "0");
  record(name, "loads in which a CSS transition ran", `${t.loadsWithTransitions} of ${t.loads}`, t.loadsWithTransitions === 0, "0");
  record(name, "loads in which the hold attribute was set", `${t.holdSetLoads} of ${t.loads}`, t.holdSetLoads === (expect.held ? t.loads : 0), expect.held ? "every load" : "0");
  record(name, "loads that ended with the hold attribute still on <html>", `${t.holdLeft} of ${t.loads}`, t.holdLeft === 0, "0");
  record(name, `loads that did not end in the ${expect.theme} theme, or had a page error`, `${t.wrongEnd + t.errors} of ${t.loads}`, t.wrongEnd + t.errors === 0, "0");
  record(name, "info: loads whose empty document, before the page was drawn, had a frame with another ground than the last", `${t.loadsWithEmptyOther ?? 0} of ${t.loads}`, true, "not gated");
  return { tally: t, last };
}

/** A theme switch by the person: it must still fade, and nothing is held. */
async function switched(name, opts, act, expectTheme) {
  let faded = 0;
  let held = 0;
  let restEarly = 0;
  let wrong = 0;
  for (let i = 0; i < loads; i += 1) {
    const { context, page } = await open(opts);
    await page.waitForFunction(() => window.__rec.done === true);
    await waitForPageAtRest(page, KEY, opts.stored ? {} : { mode: opts.scheme });
    await page.evaluate(() => {
      window.__rec.hold.length = 0;
      window.__seen = 0;
      const tick = () => {
        window.__seen = Math.max(window.__seen, document.getAnimations().filter((a) => a instanceof CSSTransition).length);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await act(page);
    await page.waitForFunction((t) => document.documentElement.getAttribute("data-theme") === t, expectTheme);
    await page.waitForFunction(() => window.__seen > 0, null, { timeout: 2000 }).catch(() => {});
    await waitForPageAtRest(page, KEY, { mode: expectTheme });
    const after = await page.evaluate(() => ({ seen: window.__seen, running: document.getAnimations().filter((a) => a instanceof CSSTransition).length, held: window.__rec.hold.length, theme: document.documentElement.getAttribute("data-theme") }));
    if (after.seen > 0) faded += 1;
    if (after.held > 0) held += 1;
    if (after.running > 0) restEarly += 1;
    if (after.theme !== expectTheme) wrong += 1;
    await context.close();
  }
  record(name, "switches in which a CSS transition ran (the fade is kept)", `${faded} of ${loads}`, faded === loads, "every switch");
  record(name, "switches in which the hold attribute was set", `${held} of ${loads}`, held === 0, "0");
  record(name, "switches after which waitForPageAtRest resolved with a transition still running", `${restEarly} of ${loads}`, restEarly === 0, "0");
  record(name, `switches that did not end in the ${expectTheme} theme`, `${wrong} of ${loads}`, wrong === 0, "0");
}

/**
 * Dark stored, no inline script, and a control with an !important transition utility in the document from the start.
 * Its light colours are drawn before the toggle mounts, so the stamp changes colours that have a transition to run:
 * the hold has to outrank the utility for nothing to fade.
 */
async function importantUtility(name) {
  let drawnLightFirst = 0;
  let transitioned = 0;
  let between = 0;
  let important = 0;
  let wrong = 0;
  for (let i = 0; i < loads; i += 1) {
    const { context, page, errors } = await open({ stored: "dark", inline: false, important: true });
    await page.waitForFunction(() => window.__rec.done === true);
    await waitForPageAtRest(page, KEY);
    const rec = await page.evaluate(() => window.__rec);
    const duration = await page.evaluate(() => getComputedStyle(document.querySelector("#important")).transitionDuration);
    const theme = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    await context.close();
    const stampedAt = rec.hold.find((h) => h.on)?.t ?? null;
    const last = rec.frames[rec.frames.length - 1].important;
    if (rec.frames.some((f) => f.t < (stampedAt ?? 0) && f.important !== null && f.important !== last)) drawnLightFirst += 1;
    if (rec.frames.some((f) => f.transitions > 0)) transitioned += 1;
    if (stampedAt === null || rec.frames.some((f) => f.t > stampedAt && f.important !== last)) between += 1;
    // At rest the utility is what the control's transition reads: it really is there, and really has a duration.
    if (duration !== "0s") important += 1;
    if (theme !== "dark" || errors.length) wrong += 1;
  }
  record(name, "loads in which the control was drawn in its light colours before the stamp (without this the row shows nothing)", `${drawnLightFirst} of ${loads}`, drawnLightFirst === loads, "every load");
  record(name, "loads in which the control, at rest, has the utility's transition", `${important} of ${loads}`, important === loads, "every load");
  record(name, "loads in which a CSS transition ran", `${transitioned} of ${loads}`, transitioned === 0, "0");
  record(name, "loads in which the control had a frame after the stamp in another colour than its last", `${between} of ${loads}`, between === 0, "0");
  record(name, "loads that did not end in the dark theme, or had a page error", `${wrong} of ${loads}`, wrong === 0, "0");
}

let version = "";
try {
  version = browser.version();
  const light = await tally("light, shell (no inline script)", { stored: "light", inline: false }, { theme: "light", held: false });
  await tally("dark, shell (no inline script)", { stored: "dark", inline: false }, { theme: "dark", held: true }, light.last);
  await tally("Browser mode with a dark browser, shell", { stored: null, inline: false, scheme: "dark" }, { theme: "dark", held: true }, light.last);
  await tally("light, the inline script ran first", { stored: "light", inline: true }, { theme: "light", held: false });
  await tally("dark, the inline script ran first", { stored: "dark", inline: true }, { theme: "dark", held: false }, light.last);
  await importantUtility("dark, shell, a control with `transition-colors!` drawn light before the stamp");
  // Dark is stored; one click moves to Browser, which a light browser resolves to light.
  await switched("a click on the toggle (dark to Browser, a light browser), shell", { stored: "dark", inline: false }, (page) => page.click("header button"), "light");
  await switched("the browser's appearance changes in Browser mode (light to dark), the inline script ran first", { stored: null, inline: true, scheme: "light" }, (page) => page.emulateMedia({ colorScheme: "dark" }), "dark");
} finally {
  await browser.close();
}

const failed = rows.filter((r) => !r.ok);
const gated = rows.filter((r) => r.rule !== "not gated");
if (asJson) console.log(JSON.stringify({ chromium: version, loads, rows }, null, 2));
else {
  console.log(`Chromium ${version}; ${loads} loads of each scenario; each load sampled on every frame for 500 ms`);
  let at = "";
  for (const r of rows) {
    if (r.scenario !== at) console.log(`\n${(at = r.scenario)}`);
    console.log(`  ${r.rule === "not gated" ? "    " : r.ok ? "ok  " : "FAIL"} ${r.what}: ${r.value}${r.ok ? "" : ` (rule: ${r.rule})`}`);
  }
  console.log(`\n${failed.length ? `${failed.length} outside their rule` : "all inside their rules"} (${gated.length} gated rows)`);
}
process.exit(gated.length === 0 || failed.length ? 1 : 0);
