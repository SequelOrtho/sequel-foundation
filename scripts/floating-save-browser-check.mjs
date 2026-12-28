#!/usr/bin/env node
// The floating Save bar in a real browser (DESIGN-CONVENTIONS §3 "The Save row
// follows you…", items 3, 6 and 8). jsdom lays nothing out, so what the bar leaves under
// itself can only be seen here.
//
//   npm run check:browser            every scenario at 390x844, 768x1024, 1280x800
//   npm run check:browser -- --json  the measurements as JSON
//   npm run check:browser -- --only=7  one scenario, by its number
//
// Every scenario also gates the state its measurements rest on (rows that
// begin "state:"): a row that grew, a control that was under the row before
// the move, what has the focus. A measurement of something that is not drawn
// is null, and null is never inside a rule (scripts/floating-save-check-rules.mjs).
//
// It bundles tests/browser/floating-save-page.tsx (the real component) with
// Vite, compiles the real theme with the pinned Tailwind, and drives the page
// in headless Chromium. Exit 1 when a measurement is outside its rule, or
// when nothing was measured. Rows marked "info" are reported and never gate.
//
// Run it from THIS repository's checkout, after `npm ci`. It is not for a
// hub's checkout: it needs `vite` and `@vitejs/plugin-react`, which this
// package does not bring into a hub. Here `vite` is not named in package.json
// either: it comes with vitest. Playwright is NOT a dependency of this
// package, so `npm test` and CI do not run this. It loads `playwright` the
// way Node resolves any module (NODE_PATH included: a cloud session has it
// installed globally) and falls back to the cloud session's Chromium
// (testing/browser.mjs). Exit 2 when Playwright, Vite or the plugin is missing.
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromiumLaunchOptions } from "../testing/browser.mjs";
import { clear, exitCode, measured, walkTally } from "./floating-save-check-rules.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const require = createRequire(import.meta.url);
const asJson = process.argv.includes("--json");

let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  console.error("check:browser needs Playwright, which this package does not depend on. Run it from this repository's checkout, with Playwright resolvable (NODE_PATH), as in a cloud session.");
  process.exit(2);
}

// ── The page: one script, one stylesheet ───────────────────────────────────
async function bundle() {
  let build;
  let react;
  try {
    ({ build } = await import("vite"));
    ({ default: react } = await import("@vitejs/plugin-react"));
  } catch {
    console.error("check:browser needs vite (it comes with vitest) and @vitejs/plugin-react. Run it from this repository's checkout after `npm ci`.");
    process.exit(2);
  }
  const out = await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [react()],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      minify: false,
      lib: { entry: join(root, "tests/browser/floating-save-page.tsx"), formats: ["iife"], name: "page", fileName: "page" },
    },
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
  // Every word of the sources is offered as a class; Tailwind keeps the ones that are.
  const sources = [...readdirSync(join(root, "ui")).filter((f) => /\.tsx?$/.test(f)).map((f) => join(root, "ui", f)), join(root, "tests/browser/floating-save-page.tsx")];
  const words = new Set(sources.flatMap((f) => readFileSync(f, "utf8").split(/[\s"'`{}()<>=,;]+/)));
  return compiler.build([...words]);
}

// ── What is read from the page ─────────────────────────────────────────────
/** Runs in the page: the raw boxes only. What they mean is decided in Node by `measured` (scripts/floating-save-check-rules.mjs), where `npm test` holds it. */
function read() {
  const bar = document.querySelector("[data-no-print]");
  const active = document.activeElement;
  const b = bar.getBoundingClientRect();
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  };
  const describedIds = (active?.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  let caret = null;
  let caretAtEnd = null;
  let lines = null;
  if (active instanceof HTMLTextAreaElement) {
    // The fixture's lines never wrap, so the caret's line is counted, not measured.
    const cs = getComputedStyle(active);
    lines = active.value.split("\n").length;
    const lineHeight = (active.scrollHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / lines;
    const line = active.value.slice(0, active.selectionEnd).split("\n").length - 1;
    const top = active.getBoundingClientRect().top + active.clientTop + parseFloat(cs.paddingTop) + line * lineHeight - active.scrollTop;
    caret = { top, bottom: top + lineHeight };
    caretAtEnd = active.selectionEnd === active.value.length;
  }
  if (active?.id === "editor") {
    // The fixture's editable lines are one <div> each: the caret's line is the <div> the selection is in.
    const node = getSelection().focusNode;
    const line = node && (node.nodeType === 1 ? node : node.parentElement).closest("#editor > div");
    caret = box(line);
  }
  return {
    held: bar.getAttribute("data-floating") === "true",
    sticky: getComputedStyle(bar).position === "sticky",
    unsaved: document.querySelector("form").dataset.unsaved === "true",
    barTop: b.top,
    barHeight: b.height,
    viewport: document.documentElement.clientHeight,
    scrollY: window.scrollY,
    activeId: active?.id ?? null,
    value: active && "value" in active ? active.value : null,
    control: box(active),
    describedIds,
    described: describedIds.map((id) => box(document.getElementById(id))),
    error: active ? box(document.getElementById(`${active.id}-error`)) : null,
    errorNamed: active ? describedIds.includes(`${active.id}-error`) : false,
    caret,
    caretAtEnd,
    lines,
    main: document.getElementById("main") !== null && document.getElementById("main").tabIndex === -1,
  };
}
/** What the page shows now, as measurements: under the row is positive px, clear is negative, not drawn is null. */
const look = async (page) => measured(await page.evaluate(read));
/** Runs in the page: where `id` stands against the row, for a scenario that needs it partly under the row. */
function standing(id) {
  const bar = document.querySelector("[data-no-print]");
  const b = bar.getBoundingClientRect();
  const r = document.getElementById(id).getBoundingClientRect();
  return { held: bar.getAttribute("data-floating") === "true", above: Math.round(b.top - r.top), under: Math.round(r.bottom - b.top), drawn: r.height > 0 };
}
const partlyUnder = (w) => w.held && w.drawn && w.above > 0 && w.under > 0;

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
];

const rows = [];
/** One measurement and its rule. */
function record(viewport, scenario, measure, value, ok, rule) {
  rows.push({ viewport: `${viewport.width}x${viewport.height}`, scenario, measure, value, rule, ok });
}
/** The state a measurement rests on, gated like any other row: without it the measurement could pass for the wrong reason. */
const state = (viewport, scenario, what, value, ok, rule) => record(viewport, scenario, `state: ${what}`, value, ok, rule);
/** A measurement that is reported and does not gate (what this release does not fix). */
function report(viewport, scenario, measure, value) {
  rows.push({ viewport: `${viewport.width}x${viewport.height}`, scenario, measure, value, rule: "reported, not gated", ok: true, info: true });
}

// Two frames, then longer than the bar waits after a press before a move that came due during it (500ms).
const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 650)))));
const brief = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 40)))));
const heldBar = (page) => page.waitForSelector('[data-no-print][data-floating="true"]', { timeout: 5000 });
/** Scroll so `id`'s bottom edge is `gap` px above the window's foot (negative: below it). */
const placeAtFoot = (page, id, gap) =>
  page.evaluate(([id, gap]) => window.scrollBy({ top: document.getElementById(id).getBoundingClientRect().bottom - (document.documentElement.clientHeight - gap), behavior: "instant" }), [id, gap]);
const clickOn = async (page, id) => {
  const box = await page.evaluate((id) => {
    const r = document.getElementById(id).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, id);
  await page.mouse.click(box.x, box.y);
};
/** Make the form unsaved from its first field, so the row is held, then leave the page at its top. */
async function makeDirty(page) {
  await page.focus("#f1");
  await page.keyboard.type("a");
  await heldBar(page);
  await settle(page);
}

async function open(browser, viewport, html, touch = false) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: touch });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setContent(html, { waitUntil: "load" });
  await page.waitForSelector("#save");
  await settle(page);
  return { page, errors, close: () => context.close() };
}


/** Focus `id` without the browser's own scroll, then scroll so the lowest of it and its messages is `gap` px above the row's top edge. */
const focusAboveRow = (page, id, gap) =>
  page.evaluate(([id, gap]) => {
    const el = document.getElementById(id);
    el.focus({ preventScroll: true });
    const ids = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
    const lowest = Math.max(el.getBoundingClientRect().bottom, ...ids.map((d) => document.getElementById(d).getBoundingClientRect().bottom));
    window.scrollBy({ top: lowest - (document.querySelector("[data-no-print]").getBoundingClientRect().top - gap), behavior: "instant" });
  }, [id, gap]);

const SCENARIOS = {
  // 1. A control taller than the room above the row: the caret's line stays above the row.
  async "1 tall control"(page, vp) {
    // A first change typed on a line at the window's foot: the row becomes held over the caret.
    await page.evaluate(() => document.getElementById("notes").scrollIntoView({ block: "start" }));
    await settle(page);
    const at = await page.evaluate(() => ({ x: document.getElementById("notes").getBoundingClientRect().left + 40, y: document.documentElement.clientHeight - 14 }));
    await page.mouse.click(at.x, at.y);
    const clicked = await look(page);
    state(vp, "1 tall control", "before the change: the form is clean, the notes focused, the caret's line ends this far above the window's foot (px), where the row will stand", `${clicked.unsaved}, ${clicked.activeId}, ${clicked.caret ? Math.round(clicked.viewport - clicked.caret.bottom) : null}`, clicked.unsaved === false && clicked.activeId === "notes" && clicked.caret !== null && clicked.viewport - clicked.caret.bottom < 40 && clicked.viewport - clicked.caret.bottom > -20, "false, notes, -20 to 40");
    await page.keyboard.type("x");
    await heldBar(page);
    await settle(page);
    let m = await look(page);
    state(vp, "1 tall control", "the row is held and the page was moved to clear the caret's line (px)", `${m.held}, ${Math.round(m.scrollY - clicked.scrollY)}`, m.held && m.scrollY > clicked.scrollY, "true, > 0");
    record(vp, "1 tall control", "caret's line under the row after a first change typed at the window's foot (px)", m.caretUnder, clear(m.caretUnder), "<= 0");
    record(vp, "1 tall control", "caret's line above the window's top (px)", Math.round(Math.max(0, -m.caretTop)), typeof m.caretTop === "number" && m.caretTop >= 0, "0");
    // The row held; the caret sent to the last line, then typed at.
    await page.keyboard.press("Control+End");
    await settle(page);
    m = await look(page);
    state(vp, "1 tall control", "after Ctrl+End the caret is at the end of the notes, the row held", `${m.caretAtEnd}, ${m.held}`, m.caretAtEnd === true && m.held, "true, true");
    record(vp, "1 tall control", "caret's line under the row after Ctrl+End (px)", m.caretUnder, clear(m.caretUnder), "<= 0");
    await page.keyboard.type("y");
    await settle(page);
    m = await look(page);
    state(vp, "1 tall control", "the letter typed is the last of the notes, the caret after it", `${m.value?.slice(-1)}, ${m.caretAtEnd}`, m.value?.endsWith("y") === true && m.caretAtEnd === true, "y, true");
    record(vp, "1 tall control", "caret's line under the row after typing on the last line (px)", m.caretUnder, clear(m.caretUnder), "<= 0");
    // A click on a line just above the row, then new lines typed there.
    await page.evaluate(() => document.getElementById("notes").scrollIntoView({ block: "start" }));
    await settle(page);
    const above = await page.evaluate(() => ({ x: document.getElementById("notes").getBoundingClientRect().left + 40, y: document.querySelector("[data-no-print]").getBoundingClientRect().top - 12 }));
    await page.mouse.click(above.x, above.y);
    const linesBefore = (await look(page)).lines;
    for (let i = 0; i < 3; i += 1) await page.keyboard.press("Enter");
    await settle(page);
    m = await look(page);
    state(vp, "1 tall control", "three lines were added to the notes, the row held", `${m.lines - linesBefore}, ${m.held}`, m.lines - linesBefore === 3 && m.held && m.activeId === "notes", "3, true");
    record(vp, "1 tall control", "caret's line under the row after three new lines typed just above it (px)", m.caretUnder, clear(m.caretUnder), "<= 0");
    // The row grows while the caret's line is just above it.
    await page.mouse.click(above.x, above.y);
    await settle(page);
    const rowWas = await look(page);
    await page.evaluate(() => window.check.barNote(true));
    await settle(page);
    m = await look(page);
    state(vp, "1 tall control", "the row grew (px), held before and after, and the caret's line was above it before", `${Math.round(m.barHeight - rowWas.barHeight)}, ${rowWas.held}, ${m.held}, ${rowWas.caretUnder}`, m.barHeight - rowWas.barHeight >= 40 && rowWas.held && m.held && clear(rowWas.caretUnder), ">= 40, true, true, <= 0");
    state(vp, "1 tall control", "the page was moved to clear the caret's line when the row grew (px)", Math.round(m.scrollY - rowWas.scrollY), m.scrollY > rowWas.scrollY, "> 0");
    record(vp, "1 tall control", "caret's line under the row after the row grew over it (px)", m.caretUnder, clear(m.caretUnder), "<= 0");
    record(vp, "1 tall control", "the focus stays in the notes", m.activeId, m.activeId === "notes", "notes");
  },

  // 2. The message under a control that takes the focus while the row is held.
  async "2 message"(page, vp) {
    await page.evaluate(() => window.check.refuse("f13"));
    await makeDirty(page);
    // f13 partly in view: its top 10px above the row's top edge, the rest and its messages under the row.
    await page.evaluate(() => {
      document.getElementById("f12").focus({ preventScroll: true });
      window.scrollBy({ top: document.getElementById("f13").getBoundingClientRect().top - (document.querySelector("[data-no-print]").getBoundingClientRect().top - 10), behavior: "instant" });
    });
    const f13 = await page.evaluate(standing, "f13");
    state(vp, "2 message", "before Tab: the row is held and f13 is partly under it (px above its top edge, px under)", `${f13.held}, ${f13.above}, ${f13.under}`, partlyUnder(f13), "true, > 0, > 0");
    await page.keyboard.press("Tab");
    await settle(page);
    let m = await look(page);
    record(vp, "2 message", "focused control under the row after Tab (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "2 message", "its hint and error under the row after Tab (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
    record(vp, "2 message", "the focus is on the field tabbed to", m.activeId, m.activeId === "f13", "f13");
    record(vp, "2 message", "the field's error is drawn and named by it", m.errorDrawn, m.errorDrawn === true, "true");
    // The same by a script's focus() (a hub sending the cursor to the field a refused save names).
    await page.evaluate(() => {
      document.getElementById("f12").focus({ preventScroll: true });
      window.scrollBy({ top: document.getElementById("f13").getBoundingClientRect().top - (document.querySelector("[data-no-print]").getBoundingClientRect().top - 10), behavior: "instant" });
    });
    const again = await page.evaluate(standing, "f13");
    state(vp, "2 message", "before focus(): the row is held and f13 is partly under it (px above its top edge, px under)", `${again.held}, ${again.above}, ${again.under}`, partlyUnder(again), "true, > 0, > 0");
    await page.evaluate(() => document.getElementById("f13").focus());
    await settle(page);
    m = await look(page);
    state(vp, "2 message", "after focus(): f13 has the focus, its error drawn and named, the row held", `${m.activeId}, ${m.errorDrawn}, ${m.held}`, m.activeId === "f13" && m.errorDrawn === true && m.held, "f13, true, true");
    record(vp, "2 message", "its hint and error under the row after focus() (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
  },

  // 3a. A first change makes the row held over the control being typed in.
  async "3a first change"(page, vp) {
    await placeAtFoot(page, "f10", 6);
    await clickOn(page, "f10");
    const before = await look(page);
    await page.keyboard.type("a");
    await heldBar(page);
    await settle(page);
    const m = await look(page);
    state(vp, "3a first change", "the form was clean; now the row is held, the letter is in the field, and the page was moved (px)", `${before.unsaved}, ${m.held}, ${m.value}, ${Math.round(m.scrollY - before.scrollY)}`, before.unsaved === false && m.held && m.value === "a" && m.scrollY > before.scrollY, "false, true, a, > 0");
    record(vp, "3a first change", "control under the row once it is held (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "3a first change", "its hint under the row (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
    record(vp, "3a first change", "the focus stays on the field", m.activeId, m.activeId === "f10" && before.activeId === "f10", "f10");
  },

  // 3b. A refused save's message makes the row held over the focused control.
  async "3b refused save"(page, vp) {
    await placeAtFoot(page, "f10", 6);
    await clickOn(page, "f10");
    const before = await look(page);
    await page.evaluate(() => window.check.refuse("f10"));
    await heldBar(page);
    await settle(page);
    const m = await look(page);
    state(vp, "3b refused save", "the form was clean with f10 focused; now the row is held and the page was moved (px)", `${before.unsaved}, ${before.activeId}, ${m.held}, ${Math.round(m.scrollY - before.scrollY)}`, before.unsaved === false && before.activeId === "f10" && m.held && m.scrollY > before.scrollY, "false, f10, true, > 0");
    record(vp, "3b refused save", "control under the row once it is held (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "3b refused save", "its hint and error under the row (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
    record(vp, "3b refused save", "the focus stays on the field", m.activeId, m.activeId === "f10", "f10");
    record(vp, "3b refused save", "the field's error is drawn and named by it", m.errorDrawn, m.errorDrawn === true, "true");
  },

  // 3c. The held row grows (a line added to it) over the focused control.
  async "3c row grows"(page, vp) {
    await makeDirty(page);
    await focusAboveRow(page, "f13", 8);
    const was = await look(page);
    await page.evaluate(() => window.check.barNote(true));
    await settle(page);
    const m = await look(page);
    state(vp, "3c row grows", "before: the row held, f13 focused, its hint this far under the row (px)", `${was.held}, ${was.activeId}, ${was.messageUnder}`, was.held && was.activeId === "f13" && was.messageUnder === -8, "true, f13, -8");
    state(vp, "3c row grows", "the row grew (px), is still held, f13 still focused, and the page was moved (px)", `${Math.round(m.barHeight - was.barHeight)}, ${m.held}, ${m.activeId}, ${Math.round(m.scrollY - was.scrollY)}`, m.barHeight - was.barHeight >= 40 && m.held && m.activeId === "f13" && m.scrollY > was.scrollY, ">= 40, true, f13, > 0");
    record(vp, "3c row grows", "control under the taller row (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "3c row grows", "its hint under the taller row (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
  },

  // 3d. A message appears under the focused control while the row is held (a refused save names it).
  async "3d message appears"(page, vp) {
    await makeDirty(page);
    await focusAboveRow(page, "f13", 8);
    const was = await look(page);
    await page.evaluate(() => window.check.refuse("f13"));
    await settle(page);
    const m = await look(page);
    state(vp, "3d message appears", "before: the row held, f13 focused, no error drawn, its hint this far under the row (px)", `${was.held}, ${was.activeId}, ${was.errorDrawn}, ${was.messageUnder}`, was.held && was.activeId === "f13" && was.errorDrawn === false && was.messageUnder === -8, "true, f13, false, -8");
    state(vp, "3d message appears", "after: the row held, f13 focused, and the page was moved (px)", `${m.held}, ${m.activeId}, ${Math.round(m.scrollY - was.scrollY)}`, m.held && m.activeId === "f13" && m.scrollY > was.scrollY, "true, f13, > 0");
    record(vp, "3d message appears", "control under the row (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "3d message appears", "its hint and new error under the row (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
    record(vp, "3d message appears", "the field's error is drawn and named by it", m.errorDrawn, m.errorDrawn === true, "true");
  },

  // 3e. A summary drawn above pushes the focused control down under the held row.
  async "3e pushed down"(page, vp) {
    await makeDirty(page);
    await focusAboveRow(page, "f13", 8);
    await page.evaluate(() => window.check.summary(true));
    await settle(page);
    const m = await look(page);
    const summary = await page.evaluate(() => Math.round(document.getElementById("summary")?.getBoundingClientRect().height ?? 0));
    state(vp, "3e pushed down", "the summary is drawn above the fields (px tall); the row held, f13 focused", `${summary}, ${m.held}, ${m.activeId}`, summary >= 100 && m.held && m.activeId === "f13", ">= 100, true, f13");
    record(vp, "3e pushed down", "control under the row (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "3e pushed down", "its hint under the row (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
  },

  // 4. Focus arriving on a button inside the held row: NOT fixed in this release (DESIGN-CONVENTIONS §3, item 8(h)).
  // The browser brings the button into view by its own rule and may move the page. Reported, never gated.
  async "4 focus in the row"(page, vp) {
    await makeDirty(page);
    await page.evaluate(() => window.scrollBy({ top: 300, behavior: "instant" }));
    await settle(page);
    const y = await page.evaluate(() => window.scrollY);
    await page.evaluate(() => document.getElementById("save").focus());
    await settle(page);
    report(vp, "4 focus in the row", "page moved by focus() on Save (px)", (await page.evaluate(() => window.scrollY)) - y);
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), y);
    await page.keyboard.press("Tab");
    await settle(page);
    report(vp, "4 focus in the row", "page moved by Tab to the row's next button (px)", (await page.evaluate(() => window.scrollY)) - y);
    await page.evaluate((y) => {
      window.scrollTo({ top: y, behavior: "instant" });
      document.getElementById("f20").focus({ preventScroll: true });
    }, y);
    await page.keyboard.press("Tab");
    await settle(page);
    report(vp, "4 focus in the row", "page moved by Tab from the last field to Save (px)", (await page.evaluate(() => window.scrollY)) - y);
  },

  // 5. Must-nots: nothing covered, nothing moves; the person's own scrolling is left alone.
  async "5 must not move"(page, vp) {
    await makeDirty(page);
    await page.evaluate(() => window.scrollBy({ top: 300, behavior: "instant" }));
    await settle(page);
    // The first field wholly inside the window: typed in while the row grows and shrinks far below it.
    await page.evaluate(() => [...document.querySelectorAll("input")].find((i) => i.getBoundingClientRect().top > 40).focus({ preventScroll: true }));
    const y = await page.evaluate(() => window.scrollY);
    await page.keyboard.type("b");
    const small = await look(page);
    await page.evaluate(() => window.check.barNote(true));
    await settle(page);
    const tall = await look(page);
    await page.evaluate(() => window.check.barNote(false));
    await settle(page);
    const back = await look(page);
    state(vp, "5 must not move", "a text box well clear of the row is focused and took the letter (px under the row, its hint, the letter)", `${small.controlUnder}, ${small.messageUnder}, ${small.value?.slice(-1)}`, small.controlUnder !== null && small.controlUnder < -100 && small.messageUnder !== null && small.messageUnder < -100 && small.value?.endsWith("b") === true, "< -100, < -100, b");
    state(vp, "5 must not move", "the row grew (px) and shrank back (px), held throughout", `${Math.round(tall.barHeight - small.barHeight)}, ${Math.round(back.barHeight - small.barHeight)}, ${small.held}, ${tall.held}, ${back.held}`, tall.barHeight - small.barHeight >= 40 && back.barHeight === small.barHeight && small.held && tall.held && back.held, ">= 40, 0, true, true, true");
    state(vp, "5 must not move", "the control was still clear of the taller row (px under it, its hint)", `${tall.controlUnder}, ${tall.messageUnder}`, clear(tall.controlUnder) && clear(tall.messageUnder), "<= 0, <= 0");
    const now = await page.evaluate(() => window.scrollY);
    record(vp, "5 must not move", "page moved while a clear control is typed in and the row grows and shrinks (px)", now - y, now === y, "0");
    // The person scrolls the focused control under the row with the wheel: it stays where they put it.
    await focusAboveRow(page, "f13", 8);
    const m0 = await look(page);
    await page.mouse.move(vp.width / 2, 200);
    await page.mouse.wheel(0, -60);
    await settle(page);
    await new Promise((r) => setTimeout(r, 400));
    const m1 = await look(page);
    state(vp, "5 must not move", "before the wheel: the row held, f13 focused, its hint this far under the row (px)", `${m0.held}, ${m0.activeId}, ${m0.messageUnder}`, m0.held && m0.activeId === "f13" && m0.messageUnder === -8, "true, f13, -8");
    state(vp, "5 must not move", "after the wheel: the hint is under the row (px), the row still held", `${m1.messageUnder}, ${m1.held}`, m1.messageUnder > 0 && m1.held, "> 0, true");
    record(vp, "5 must not move", "page moved after the person's own wheel scroll of -60px (px)", Math.round(m1.scrollY - m0.scrollY), Math.round(m1.scrollY - m0.scrollY) === -60, "-60");
    record(vp, "5 must not move", "the focus is where it was", m1.activeId, m1.activeId === "f13", "f13");
    // A script's focus({ preventScroll: true }) on a control below the window is honoured.
    await page.evaluate(() => document.getElementById("f20").focus({ preventScroll: true }));
    await settle(page);
    const m2 = await look(page);
    state(vp, "5 must not move", "f20 is wholly below the window (px below its foot), the row held", `${m2.controlTop === null ? null : Math.round(m2.controlTop - m2.viewport)}, ${m2.held}`, m2.controlTop !== null && m2.controlTop > m2.viewport && m2.held, "> 0, true");
    record(vp, "5 must not move", "page moved by focus({ preventScroll: true }) on a control below the window (px)", Math.round(m2.scrollY - m1.scrollY), m2.scrollY === m1.scrollY && m2.activeId === "f20", "0");
  },

  // 7. Tab through every field, then back: no focused control and no message of one is left under the held row.
  async "7 Tab walk"(page, vp) {
    await makeDirty(page);
    const stops = [];
    const step = async (key) => {
      await page.keyboard.press(key);
      await brief(page); // Tab is no press: a move is made at once
      const m = await look(page);
      if (m.activeId === "notes" || m.activeId === "editor" || m.activeId === "save" || m.activeId === "cancel") return m.activeId;
      stops.push(m);
      return m.activeId;
    };
    for (let i = 0; i < 40 && (await step("Tab")) !== "save"; i += 1);
    for (let i = 0; i < 40 && (await step("Shift+Tab")) !== "f1"; i += 1);
    // The counting is scripts/floating-save-check-rules.mjs: a named message that is not on the page counts as left under.
    const tally = walkTally(stops);
    // At the form's end the row is in its own place, not held: only the last three fields may be stopped at so.
    const held = stops.filter((m) => m.held).length;
    const elsewhere = stops.filter((m) => !m.held && !["f18", "f19", "f20"].includes(m.activeId)).length;
    const fields = new Set(stops.filter((m) => /^f\d+$/.test(m.activeId ?? "")).map((m) => m.activeId)).size;
    state(vp, "7 Tab walk", "stops with the row held; stops with it not held other than at the last three fields; different fields f1 to f20 stopped at", `${held}, ${elsewhere}, ${fields}`, held >= 34 && elsewhere === 0 && fields === 20, ">= 34, 0, 20");
    record(vp, "7 Tab walk", "fields and buttons stopped at, forward and back", tally.stops, tally.stops >= 40, ">= 40");
    record(vp, "7 Tab walk", "focused controls left under the row", tally.controlsUnder, tally.controlsUnder === 0, "0");
    record(vp, "7 Tab walk", "stops that name a message, and how many of those messages were measured", `${tally.messagesNamed}, ${tally.messagesMeasured}`, tally.messagesMeasured >= 38 && tally.messagesMeasured === tally.messagesNamed, ">= 38, all of them");
    record(vp, "7 Tab walk", "focused controls whose hint was left under the row", tally.messagesUnder, tally.messagesUnder === 0, "0");
  },

  // 8. The row standing on a notice docked at the window's foot (a session's last-hour line).
  async "8 on a notice"(page, vp) {
    await page.evaluate(() => window.check.notice(48));
    await placeAtFoot(page, "f10", 54);
    await clickOn(page, "f10");
    const before = await look(page);
    await page.keyboard.type("a");
    await heldBar(page);
    await settle(page);
    const m = await look(page);
    state(vp, "8 on a notice", "the form was clean with f10 focused; the notice is drawn (px tall); the page was moved (px)", `${before.unsaved}, ${before.activeId}, ${await page.evaluate(() => Math.round(document.getElementById("notice")?.getBoundingClientRect().height ?? 0))}, ${Math.round(m.scrollY - before.scrollY)}`, before.unsaved === false && before.activeId === "f10" && m.activeId === "f10" && (await page.evaluate(() => document.getElementById("notice")?.getBoundingClientRect().height)) === 48 && m.scrollY > before.scrollY, "false, f10, 48, > 0");
    const stands = await page.evaluate(() => Math.round(document.documentElement.clientHeight - document.querySelector("[data-no-print]").getBoundingClientRect().bottom));
    record(vp, "8 on a notice", "the row is held, its foot this far above the window's (the notice is 48px)", `${stands}, held ${m.held}`, stands === 48 && m.held, "48, held true");
    record(vp, "8 on a notice", "control under the row once it is held (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "8 on a notice", "its hint under the row (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
    await page.evaluate(() => document.getElementById("save").focus());
    await settle(page);
    const t = await look(page);
    report(vp, "8 on a notice", "page moved by focus() on Save (px)", t.scrollY - m.scrollY);
  },

  // 9. A press with the mouse on a control partly under the held row: the click lands, and the page stays where
  // it is, then and afterwards (a control focused by a press is left where the person found it, as a browser does).
  async "9 a press"(page, vp) {
    await makeDirty(page);
    const partly = (id) =>
      page.evaluate((id) => {
        const bar = document.querySelector("[data-no-print]").getBoundingClientRect();
        const r = document.getElementById(id).getBoundingClientRect();
        window.scrollBy({ top: r.top - (bar.top - 12), behavior: "instant" });
        const now = document.getElementById(id).getBoundingClientRect();
        return { x: now.left + now.width / 2, y: now.top + 6, scrollY: window.scrollY };
      }, id);
    let at = await partly("add");
    let where = await page.evaluate(standing, "add");
    state(vp, "9 a press", "before the press: the row held, the button partly under it (px above its top edge, px under)", `${where.held}, ${where.above}, ${where.under}`, partlyUnder(where), "true, > 0, > 0");
    await page.mouse.click(at.x, at.y);
    await settle(page);
    let m = await look(page);
    const presses = await page.evaluate(() => document.getElementById("add").dataset.presses);
    record(vp, "9 a press", "clicks a button partly under the row took, of one press", presses, presses === "1", "1");
    record(vp, "9 a press", "page moved by the press on that button, once it has settled (px)", m.scrollY - at.scrollY, m.activeId === "add" && m.scrollY === at.scrollY, "0");
    at = await partly("f16");
    where = await page.evaluate(standing, "f16");
    state(vp, "9 a press", "before the press: the row held, the text box partly under it (px above its top edge, px under)", `${where.held}, ${where.above}, ${where.under}`, partlyUnder(where), "true, > 0, > 0");
    await page.mouse.click(at.x, at.y);
    await settle(page);
    m = await look(page);
    const selected = await page.evaluate(() => document.activeElement.selectionEnd - document.activeElement.selectionStart);
    record(vp, "9 a press", "page moved by a press on a text box partly under the row, once it has settled (px)", m.scrollY - at.scrollY, m.activeId === "f16" && m.scrollY === at.scrollY, "0");
    record(vp, "9 a press", "characters the press left selected", selected, selected === 0, "0");
    await page.keyboard.type("typed");
    await settle(page);
    m = await look(page);
    const value = await page.evaluate(() => document.getElementById("f16").value);
    record(vp, "9 a press", "what was typed into it arrived", value, value === "typed", "typed");
    report(vp, "9 a press", "after typing in it: the text box under the row (px) (the browser's own doing)", m.controlUnder);
  },

  // 10. An editable region taller than the room: the caret's line stays above the row.
  async "10 editable region"(page, vp) {
    await page.evaluate(() => document.getElementById("editor").scrollIntoView({ block: "start" }));
    await settle(page);
    const at = await page.evaluate(() => ({ x: document.getElementById("editor").getBoundingClientRect().left + 60, y: document.documentElement.clientHeight - 14 }));
    await page.mouse.click(at.x, at.y);
    const clicked = await look(page);
    state(vp, "10 editable region", "before the change: the form is clean, the region focused, the caret's line ends this far above the window's foot (px), where the row will stand", `${clicked.unsaved}, ${clicked.activeId}, ${clicked.caret ? Math.round(clicked.viewport - clicked.caret.bottom) : null}`, clicked.unsaved === false && clicked.activeId === "editor" && clicked.caret !== null && clicked.viewport - clicked.caret.bottom < 40 && clicked.viewport - clicked.caret.bottom > -20, "false, editor, -20 to 40");
    await page.keyboard.type("x");
    await heldBar(page);
    await settle(page);
    const m = await look(page);
    state(vp, "10 editable region", "the row is held and the page was moved to clear the caret's line (px)", `${m.held}, ${Math.round(m.scrollY - clicked.scrollY)}`, m.held && m.scrollY > clicked.scrollY, "true, > 0");
    record(vp, "10 editable region", "caret's line under the row after a first change typed at the window's foot (px)", m.caretUnder, clear(m.caretUnder), "<= 0");
    record(vp, "10 editable region", "the focus stays in the region", m.activeId, m.activeId === "editor", "editor");
  },

  // 11. A finger tap on a control partly under the held row: the tap's click lands on what was tapped.
  // (A touch browser sends pointerdown, pointerup, and only then mousedown, focus, mouseup, click.)
  async "11 a tap"(page, vp) {
    await makeDirty(page);
    const partly = (id) =>
      page.evaluate((id) => {
        const bar = document.querySelector("[data-no-print]").getBoundingClientRect();
        window.scrollBy({ top: document.getElementById(id).getBoundingClientRect().top - (bar.top - 12), behavior: "instant" });
        const now = document.getElementById(id).getBoundingClientRect();
        window.check.clicks.length = 0;
        return { x: now.left + now.width / 2, y: now.top + 6, scrollY: window.scrollY };
      }, id);
    const fingers = await page.evaluate(() => navigator.maxTouchPoints);
    state(vp, "11 a tap", "the browser has a touch screen (touch points)", fingers, fingers > 0, "> 0");
    for (const id of ["add", "f16"]) {
      const at = await partly(id);
      const where = await page.evaluate(standing, id);
      state(vp, "11 a tap", `${id}: before the tap the row is held and it is partly under the row (px above its top edge, px under)`, `${where.held}, ${where.above}, ${where.under}`, partlyUnder(where), "true, > 0, > 0");
      await page.touchscreen.tap(at.x, at.y);
      await brief(page);
      const clicks = await page.evaluate(() => window.check.clicks);
      record(vp, "11 a tap", `${id}: clicks one tap gave, and what they landed on`, clicks.map((c) => c.on).join(",") || "none", clicks.length === 1 && clicks[0].on === id, id);
      record(vp, "11 a tap", `${id}: page moved between the tap's down and its click (px)`, clicks.length ? clicks[0].scrollY - at.scrollY : null, clicks.length === 1 && clicks[0].scrollY === at.scrollY, "0");
      await settle(page);
    }
    const presses = await page.evaluate(() => document.getElementById("add").dataset.presses);
    record(vp, "11 a tap", "presses the button took", presses, presses === "1", "1");
    const m = await look(page);
    record(vp, "11 a tap", "the text box has the focus after its tap", m.activeId, m.activeId === "f16", "f16");
  },

  // 12. A field that turns the form unsaved as it loses the focus, then the mouse held on a button at the window's
  // foot: the row becomes held DURING the press. The page stays where it is while the button is down.
  async "12 held mid-press"(page, vp) {
    await page.evaluate(() => {
      const el = document.getElementById("onblur");
      el.scrollIntoView({ block: "center" });
      el.focus({ preventScroll: true });
    });
    await page.keyboard.type("typed");
    const sticky = await page.evaluate(() => getComputedStyle(document.querySelector("[data-no-print]")).position);
    const typedIn = await look(page);
    state(vp, "12 held mid-press", "before the press: the commit-on-blur field holds what was typed, the form is still clean, the row not sticky", `${typedIn.activeId}, ${typedIn.value}, ${typedIn.unsaved}, ${sticky}`, typedIn.activeId === "onblur" && typedIn.value === "typed" && typedIn.unsaved === false && sticky !== "sticky", "onblur, typed, false, not sticky");
    await placeAtFoot(page, "add", 44); // the button's foot 44px above the window's: the coming row covers its lower part
    const at = await page.evaluate(() => {
      const r = document.getElementById("add").getBoundingClientRect();
      window.check.clicks.length = 0;
      return { x: r.left + r.width / 2, y: r.top + 5, scrollY: window.scrollY }; // pressed on the part the row will not cover
    });
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await heldBar(page);
    await new Promise((r) => setTimeout(r, 120));
    const down = await look(page);
    record(vp, "12 held mid-press", "the row is held while the button is down, over the pressed button (px under)", down.controlUnder, down.held && down.activeId === "add" && down.controlUnder > 0, "> 0");
    record(vp, "12 held mid-press", "page moved while the button is down (px)", down.scrollY - at.scrollY, down.scrollY === at.scrollY, "0");
    await page.mouse.up();
    await brief(page);
    const clicks = await page.evaluate(() => window.check.clicks);
    const presses = await page.evaluate(() => document.getElementById("add").dataset.presses);
    record(vp, "12 held mid-press", "what the click landed on", clicks.map((c) => c.on).join(",") || "none", clicks.length === 1 && clicks[0].on === "add", "add");
    record(vp, "12 held mid-press", "presses the button took", presses, presses === "1", "1");
    await settle(page);
    const after = await look(page);
    record(vp, "12 held mid-press", "the button under the row once the press has settled (px)", after.controlUnder, clear(after.controlUnder), "<= 0");
  },

  // 13. A slider dragged near the window's foot: its first change makes the row held with the button still down.
  async "13 a drag"(page, vp) {
    await placeAtFoot(page, "range", 10);
    const at = await page.evaluate(() => {
      const r = document.getElementById("range").getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, scrollY: window.scrollY };
    });
    const clean = await look(page);
    state(vp, "13 a drag", "before the drag: the form is clean, the row not held, the slider at 50", `${clean.unsaved}, ${clean.held}, ${await page.evaluate(() => document.getElementById("range").value)}`, clean.unsaved === false && clean.held === false && (await page.evaluate(() => document.getElementById("range").value)) === "50", "false, false, 50");
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 30, at.y, { steps: 4 });
    await heldBar(page);
    await new Promise((r) => setTimeout(r, 700)); // longer than the settle time: the button is still down
    const down = await look(page);
    record(vp, "13 a drag", "the row is held over the slider while it is dragged (px under)", down.controlUnder, down.held && down.activeId === "range" && down.controlUnder > 0, "> 0");
    record(vp, "13 a drag", "page moved while the button is down (px)", down.scrollY - at.scrollY, down.scrollY === at.scrollY, "0");
    await page.mouse.move(at.x + 60, at.y, { steps: 4 });
    await page.mouse.up();
    await settle(page);
    const after = await look(page);
    const value = await page.evaluate(() => document.getElementById("range").value);
    record(vp, "13 a drag", "the slider's value after the drag (it started at 50)", value, Number(value) > 55, "> 55");
    record(vp, "13 a drag", "the slider under the row once the press has settled (px)", after.controlUnder, clear(after.controlUnder), "<= 0");
  },

  // 14. The person's own scrolling: the focus in the last field, the page at the form's end with the row in its
  // place, then the wheel turned up. Every notch moves the page by exactly what was turned.
  async "14 scroll up from the end"(page, vp) {
    for (const gap of [0, 4, 16]) {
      await page.evaluate((gap) => {
        window.scrollTo({ top: 0, behavior: "instant" });
        window.check.gap(gap);
      }, gap);
      if (gap === 0) await makeDirty(page);
      await page.evaluate(() => {
        document.getElementById("f20").focus({ preventScroll: true });
        // The form's foot 40px above the window's: the row is in its own place there, at the form's end.
        window.scrollBy({ top: document.querySelector("form").getBoundingClientRect().bottom - document.documentElement.clientHeight + 40, behavior: "instant" });
      });
      await settle(page);
      const start = await look(page);
      const measured = await page.evaluate(() => {
        const ids = document.activeElement.getAttribute("aria-describedby").split(" ");
        const hint = Math.max(...ids.map((id) => document.getElementById(id).getBoundingClientRect().bottom));
        return Math.round(document.querySelector("[data-no-print]").getBoundingClientRect().top - hint);
      });
      record(vp, "14 scroll up from the end", `gap ${gap}px: the form is unsaved and the row sticky but in its place, the last field focused, the gap as asked`, `held ${start.held}, ${start.activeId}, ${measured}px`, start.held === false && start.sticky === true && start.unsaved === true && start.activeId === "f20" && measured === gap, `held false, f20, ${gap}px`);
      await page.mouse.move(vp.width / 2, 300);
      const moved = [];
      let y = start.scrollY;
      for (let i = 0; i < 5; i += 1) {
        await page.mouse.wheel(0, -60);
        await brief(page);
        await new Promise((r) => setTimeout(r, 120));
        const now = await page.evaluate(() => window.scrollY);
        moved.push(Math.round(now - y));
        y = now;
      }
      await settle(page);
      const end = await look(page);
      record(vp, "14 scroll up from the end", `gap ${gap}px: page moved by five wheel notches of -60px (px each)`, moved.join(","), moved.every((d) => d === -60), "-60,-60,-60,-60,-60");
      record(vp, "14 scroll up from the end", `gap ${gap}px: the page 300px up and still there after the settle time, the row held`, `${Math.round(end.scrollY - start.scrollY)}, held ${end.held}`, Math.round(end.scrollY - start.scrollY) === -300 && end.held === true, "-300, held true");
    }
  },

  // 15. A click on blank space focuses <main tabIndex={-1}>, which contains the row: nothing moves.
  async "15 a click on blank space"(page, vp) {
    await makeDirty(page);
    const at = await page.evaluate(() => {
      const r = document.querySelector("h1").getBoundingClientRect();
      return { x: r.right - 10, y: r.top + 6, scrollY: window.scrollY };
    });
    await page.mouse.click(at.x, at.y);
    await settle(page);
    const m = await look(page);
    record(vp, "15 a click on blank space", "what has the focus (the page's main, as in a hub)", `${m.activeId}, tabIndex -1 ${m.main}`, m.activeId === "main" && m.main, "main, tabIndex -1 true");
    const contains = await page.evaluate(() => document.getElementById("main").contains(document.querySelector("[data-no-print]")));
    state(vp, "15 a click on blank space", "the row is held, and the focused main contains it", `${m.held}, ${contains}`, m.held && contains, "true, true");
    record(vp, "15 a click on blank space", "page moved (px)", m.scrollY - at.scrollY, m.scrollY === at.scrollY, "0");
    await page.evaluate(() => window.scrollBy({ top: 250, behavior: "instant" }));
    const y = await page.evaluate(() => window.scrollY);
    await page.evaluate(() => document.getElementById("f1").focus({ preventScroll: true }));
    const edge = await page.evaluate(() => document.getElementById("main").getBoundingClientRect().left + 6); // main's own padding: blank
    await page.mouse.click(edge, 300);
    await settle(page);
    const n = await look(page);
    record(vp, "15 a click on blank space", "with the page scrolled 250px: what has the focus, and the row", `${n.activeId}, held ${n.held}`, n.activeId === "main" && n.held, "main, held true");
    record(vp, "15 a click on blank space", "page moved by a click with the page scrolled 250px (px)", n.scrollY - y, n.scrollY === y, "0");
  },

  // 16. Other ways a person could be moved against their will, or lose what they typed. Each is tried.
  async "16 other ways"(page, vp) {
    const S = "16 other ways";
    const y = () => page.evaluate(() => window.scrollY);
    await makeDirty(page);

    // (a) Keys that scroll the page while a text box has the focus: the page is left where the browser put it.
    await focusAboveRow(page, "f13", 8);
    const keys = await look(page);
    state(vp, S, "(a) before the keys: the row held, f13 focused, its hint this far under the row (px)", `${keys.held}, ${keys.activeId}, ${keys.messageUnder}`, keys.held && keys.activeId === "f13" && keys.messageUnder === -8, "true, f13, -8");
    for (const key of ["PageUp", "ArrowUp", "Control+Home", "PageDown", "Control+End"]) {
      await page.keyboard.press(key);
      await settle(page); // the browser's own scroll for a key is animated: let it end
      const soon = await y();
      await settle(page);
      const later = await y();
      record(vp, S, `(a) ${key} in a text box: page moved by the bar after the key (px)`, later - soon, later === soon, "0");
    }
    // The same with the page's main focused (Space and PageDown scroll the page there).
    await page.evaluate(() => {
      window.scrollTo({ top: 200, behavior: "instant" });
      document.getElementById("main").focus({ preventScroll: true });
    });
    const onMain = await look(page);
    state(vp, S, "(a) the page's main has the focus, the row held", `${onMain.activeId}, ${onMain.held}`, onMain.activeId === "main" && onMain.held, "main, true");
    for (const key of ["Space", "PageDown", "PageUp", "ArrowDown"]) {
      const before = await y();
      await page.keyboard.press(key);
      await settle(page); // the browser's own scroll for a key is animated: let it end
      const soon = await y();
      await settle(page);
      const later = await y();
      record(vp, S, `(a) ${key} with the page's main focused: the key scrolled the page (px)`, Math.round(soon - before), soon !== before, "not 0");
      record(vp, S, `(a) ${key} with the page's main focused: moved by the bar afterwards (px)`, later - soon, later === soon, "0");
    }

    // (b) A selection dragged in the tall text box down to just above the row.
    await page.evaluate(() => document.getElementById("notes").scrollIntoView({ block: "start" }));
    await brief(page);
    const drag = await page.evaluate(() => {
      const r = document.getElementById("notes").getBoundingClientRect();
      return { x: r.left + 30, from: 80, to: document.querySelector("[data-no-print]").getBoundingClientRect().top - 40, scrollY: window.scrollY };
    });
    await page.mouse.move(drag.x, drag.from);
    await page.mouse.down();
    await page.mouse.move(drag.x + 40, drag.to, { steps: 6 });
    await new Promise((r) => setTimeout(r, 700));
    const dragging = await look(page);
    state(vp, S, "(b) while the button is down: the notes have the focus, characters are selected, the row held", `${dragging.activeId}, ${await page.evaluate(() => document.getElementById("notes").selectionEnd - document.getElementById("notes").selectionStart)}, ${dragging.held}`, dragging.activeId === "notes" && dragging.held && (await page.evaluate(() => document.getElementById("notes").selectionEnd - document.getElementById("notes").selectionStart)) > 20, "notes, > 20, true");
    record(vp, S, "(b) a selection dragged down to 40px above the row: page moved while the button is down (px)", (await y()) - drag.scrollY, (await y()) === drag.scrollY, "0");
    await page.mouse.up();
    await settle(page);
    const picked = await page.evaluate(() => document.getElementById("notes").selectionEnd - document.getElementById("notes").selectionStart);
    record(vp, S, "(b) page moved after the release (px), with the selection kept", `${(await y()) - drag.scrollY}, ${picked > 0 ? "kept" : "lost"}`, (await y()) === drag.scrollY && picked > 0, "0, kept");

    // (c) Text composed with an input method in a field just above the row.
    await focusAboveRow(page, "f12", 8);
    const composing = await look(page);
    state(vp, S, "(c) before composing: the row held, f12 focused and empty, its hint this far under the row (px)", `${composing.held}, ${composing.activeId}, "${composing.value}", ${composing.messageUnder}`, composing.held && composing.activeId === "f12" && composing.value === "" && composing.messageUnder === -8, 'true, f12, "", -8');
    const cdp = await page.context().newCDPSession(page);
    const before = await y();
    await cdp.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
    await cdp.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 });
    await brief(page);
    const during = await y();
    await cdp.send("Input.insertText", { text: "日本" });
    await settle(page);
    const composed = await page.evaluate(() => document.getElementById("f12").value);
    record(vp, S, "(c) composing with an input method: page moved (px), and the text that arrived", `${during - before},${(await y()) - before}, ${composed}`, during === before && (await y()) === before && composed === "日本", "0,0, 日本");

    // (e) A script's focus({ preventScroll: true }) on a control partly under the row: honoured, nothing moves.
    await page.evaluate(() => {
      const bar = document.querySelector("[data-no-print]").getBoundingClientRect();
      document.getElementById("f1").focus({ preventScroll: true });
      window.scrollBy({ top: document.getElementById("f14").getBoundingClientRect().top - (bar.top - 12), behavior: "instant" });
    });
    const e0 = await y();
    const f14 = await page.evaluate(standing, "f14");
    state(vp, S, "(e) before the focus: the row held, f14 partly under it (px above its top edge, px under)", `${f14.held}, ${f14.above}, ${f14.under}`, partlyUnder(f14), "true, > 0, > 0");
    await page.evaluate(() => document.getElementById("f14").focus({ preventScroll: true }));
    await settle(page);
    record(vp, S, "(e) focus({ preventScroll: true }) on a control partly under the row: page moved (px)", (await y()) - e0, (await y()) === e0 && (await page.evaluate(() => document.activeElement.id)) === "f14", "0");

    // (f) A field inside a scrolling box of its own, reached with Tab while the box is partly under the row.
    await page.evaluate(() => {
      const bar = document.querySelector("[data-no-print]").getBoundingClientRect();
      document.getElementById("range").focus({ preventScroll: true });
      window.scrollBy({ top: document.getElementById("box").getBoundingClientRect().top - (bar.top - 30), behavior: "instant" });
    });
    const boxAt = await page.evaluate(standing, "box");
    state(vp, S, "(f) before Tab: the row held, the scrolling box partly under it (px above its top edge, px under), the slider focused", `${boxAt.held}, ${boxAt.above}, ${boxAt.under}, ${await page.evaluate(() => document.activeElement.id)}`, partlyUnder(boxAt) && (await page.evaluate(() => document.activeElement.id)) === "range", "true, > 0, > 0, range");
    await page.keyboard.press("Tab");
    await settle(page);
    let m = await look(page);
    const boxSoon = await y();
    await settle(page);
    record(vp, S, "(f) a field in its own scrolling box, after Tab: under the row (px), and moved again later (px)", `${m.controlUnder}, ${(await y()) - boxSoon}`, m.activeId === "boxed" && clear(m.controlUnder) && (await y()) === boxSoon, "<= 0, 0");

    // (g) Two forms with a row each: a first change in the second form, at the window's foot.
    await placeAtFoot(page, "g4", 6);
    await clickOn(page, "g4");
    const g0 = await y();
    const second = await page.evaluate(() => ({ active: document.activeElement.id, held: document.querySelector("#form2 [data-no-print]").getAttribute("data-floating") === "true", sticky: getComputedStyle(document.querySelector("#form2 [data-no-print]")).position }));
    state(vp, S, "(g) before the change: g4 focused, the second form's row not held and not sticky (that form is clean)", `${second.active}, ${second.held}, ${second.sticky}`, second.active === "g4" && second.held === false && second.sticky !== "sticky", "g4, false, not sticky");
    await page.keyboard.type("a");
    await page.waitForSelector('#form2 [data-no-print][data-floating="true"]', { timeout: 5000 });
    await settle(page);
    const two = await page.evaluate(() => {
      const bar = document.querySelector("#form2 [data-no-print]").getBoundingClientRect();
      const first = document.querySelector("form [data-no-print]");
      const hint = document.getElementById("g4-hint").getBoundingClientRect();
      return { under: Math.round(hint.bottom - bar.top), firstHeld: first.getAttribute("data-floating") === "true", value: document.getElementById("g4").value, active: document.activeElement.id };
    });
    const g1 = await y();
    await settle(page);
    record(vp, S, "(g) two rows on one page: the second form's field hint under its row (px); what was typed; moved again later (px)", `${two.under}, ${two.value}, ${(await y()) - g1}`, two.under <= 0 && two.value === "a" && two.active === "g4" && (await y()) === g1 && g1 > g0, "<= 0, a, 0");

    // (h) A dialog fixed over the window's foot, inside the form: focus in it moves nothing.
    await page.evaluate(() => {
      window.scrollTo({ top: 600, behavior: "instant" });
      window.check.dialog(true);
    });
    await brief(page);
    const h0 = await y();
    await page.evaluate(() => document.getElementById("in-dialog").focus());
    const inDialog = await page.evaluate(() => {
      const bar = document.querySelector("[data-no-print]");
      const b = bar.getBoundingClientRect();
      const d = document.getElementById("in-dialog").getBoundingClientRect();
      return { active: document.activeElement.id, held: bar.getAttribute("data-floating") === "true", under: Math.round(d.bottom - b.top), fixed: getComputedStyle(document.getElementById("dialog")).position, before: (bar.compareDocumentPosition(document.getElementById("in-dialog")) & 10) === 2 };
    });
    state(vp, S, "(h) the dialog's field has the focus, lies over the held row (px under its top edge), is before the row in the document, in a fixed box", `${inDialog.active}, ${inDialog.held}, ${inDialog.under}, ${inDialog.before}, ${inDialog.fixed}`, inDialog.active === "in-dialog" && inDialog.held && inDialog.under > 0 && inDialog.before && inDialog.fixed === "fixed", "in-dialog, true, > 0, true, fixed");
    await page.keyboard.type("in the dialog");
    await settle(page);
    const typed = await page.evaluate(() => document.getElementById("in-dialog").value);
    record(vp, S, "(h) focus and typing in a dialog fixed over the row: page moved (px), and what was typed", `${(await y()) - h0}, ${typed}`, (await y()) === h0 && typed === "in the dialog", "0, in the dialog");
    await page.evaluate(() => window.check.dialog(false));

    // (n) The window made too short for the row to float, and tall again.
    await focusAboveRow(page, "f13", 8);
    const n0 = await y();
    await page.setViewportSize({ width: vp.width, height: 380 });
    await settle(page);
    await page.setViewportSize(vp);
    await settle(page);
    m = await look(page);
    report(vp, S, "(n) the window made 380px tall and tall again: page moved (px); the focused field under the row (px)", `${Math.round(m.scrollY - n0)}; ${m.controlUnder}`);
  },

  // 17. A double click on a text box partly under the row: both clicks land on it, and it selects a word.
  async "17 a double click"(page, vp) {
    await makeDirty(page);
    await page.evaluate(() => {
      const el = document.getElementById("f16");
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      set.call(el, "several words here");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const at = await page.evaluate(() => {
      const bar = document.querySelector("[data-no-print]").getBoundingClientRect();
      window.scrollBy({ top: document.getElementById("f16").getBoundingClientRect().top - (bar.top - 14), behavior: "instant" });
      const r = document.getElementById("f16").getBoundingClientRect();
      window.check.clicks.length = 0;
      return { x: r.left + 30, y: r.top + 7, scrollY: window.scrollY };
    });
    const where = await page.evaluate(standing, "f16");
    state(vp, "17 a double click", "before it: the row held, the text box partly under it (px above its top edge, px under), holding three words", `${where.held}, ${where.above}, ${where.under}, ${await page.evaluate(() => document.getElementById("f16").value)}`, partlyUnder(where) && (await page.evaluate(() => document.getElementById("f16").value)) === "several words here", "true, > 0, > 0, several words here");
    await page.mouse.dblclick(at.x, at.y, { delay: 40 });
    await brief(page);
    const clicks = await page.evaluate(() => window.check.clicks);
    const picked = await page.evaluate(() => document.getElementById("f16").selectionEnd - document.getElementById("f16").selectionStart);
    record(vp, "17 a double click", "what the two clicks landed on, and the page's place at each against before", clicks.map((c) => `${c.on}@${c.scrollY - at.scrollY}`).join(","), clicks.length === 2 && clicks.every((c) => c.on === "f16" && c.scrollY === at.scrollY), "f16@0,f16@0");
    record(vp, "17 a double click", "characters the double click selected (a word)", picked, picked > 2, "> 2");
    // Typed straight away, while a move is still due: nothing typed is lost.
    await page.keyboard.type("new");
    await settle(page);
    const m = await look(page);
    const value = await page.evaluate(() => document.getElementById("f16").value);
    record(vp, "17 a double click", "the text after typing over the selected word at once", value, value === "new words here", "new words here");
    report(vp, "17 a double click", "after typing in it: the text box under the row (px) (the browser's own doing)", m.controlUnder);
  },

  // 18. Smooth scrolling asked for by the page, and reduced motion asked for by the person: the move is made at once.
  async "18 no motion added"(page, vp) {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => (document.documentElement.style.scrollBehavior = "smooth"));
    await placeAtFoot(page, "f10", 6);
    await brief(page);
    await page.evaluate(() => document.getElementById("f10").focus({ preventScroll: true }));
    const before = await look(page);
    const motion = await page.evaluate(() => `${matchMedia("(prefers-reduced-motion: reduce)").matches}, ${getComputedStyle(document.documentElement).scrollBehavior}`);
    state(vp, "18 no motion added", "reduced motion is asked for, and the page asks for smooth scrolling; the form clean, f10 focused", `${motion}, ${before.unsaved}, ${before.activeId}`, motion === "true, smooth" && before.unsaved === false && before.activeId === "f10", "true, smooth, false, f10");
    await page.keyboard.type("a");
    await heldBar(page);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
    const soon = await look(page);
    state(vp, "18 no motion added", "one frame after the row is held: the page has been moved (px), the row held", `${Math.round(soon.scrollY - before.scrollY)}, ${soon.held}`, soon.scrollY > before.scrollY && soon.held, "> 0, true");
    await settle(page);
    const later = await look(page);
    record(vp, "18 no motion added", "one frame after the row is held: the field's hint under the row (px)", soon.messageUnder, clear(soon.messageUnder), "<= 0");
    record(vp, "18 no motion added", "page moved after that frame (px)", later.scrollY - soon.scrollY, later.scrollY === soon.scrollY, "0");
  },

  // 19. A finger dragging the page: a focused field is dragged under the row and stays there.
  async "19 a finger scroll"(page, vp) {
    await makeDirty(page);
    await focusAboveRow(page, "f13", 8);
    const start = await look(page);
    const fingers = await page.evaluate(() => navigator.maxTouchPoints);
    state(vp, "19 a finger scroll", "a touch screen (touch points); the row held, f13 focused, its hint this far under the row (px)", `${fingers}, ${start.held}, ${start.activeId}, ${start.messageUnder}`, fingers > 0 && start.held && start.activeId === "f13" && start.messageUnder === -8, "> 0, true, f13, -8");
    const cdp = await page.context().newCDPSession(page);
    const x = Math.round(vp.width / 2);
    const touch = (type, yy) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: yy }] });
    await touch("touchStart", 300);
    for (let i = 1; i <= 8; i += 1) {
      await touch("touchMove", 300 + i * 10);
      await new Promise((r) => setTimeout(r, 16));
    }
    await touch("touchEnd", 380);
    await settle(page);
    const end = await look(page);
    const dragged = Math.round(end.scrollY - start.scrollY);
    record(vp, "19 a finger scroll", "the finger moved the page (px, up)", dragged, dragged < -20, "< -20");
    record(vp, "19 a finger scroll", "the focused field's hint is where the finger left it, under the row (px), not put back", end.messageUnder, end.messageUnder > 0 && end.activeId === "f13" && end.held, "> 0");
  },

  // 20. The window gets its focus back. The person has scrolled a focused field's hint under the row, switches to
  // another window and returns: the browser sends focusin again to the element that already has the focus. That is
  // not a focus that moved, and the page stays where the person put it.
  // A headless browser cannot take its window's focus away (tried: a second page brought to the front, with focus
  // emulation on and off, sends the page nothing). So the events a browser sends are dispatched by hand: blur on the
  // window, focusout on the element, then focus on the window and focusin on the element.
  async "20 the window's focus returns"(page, vp) {
    await makeDirty(page);
    await focusAboveRow(page, "f13", 8);
    await page.mouse.move(vp.width / 2, 300);
    await page.mouse.wheel(0, -20);
    await settle(page);
    const before = await look(page);
    record(vp, "20 the window's focus returns", "the person scrolled the focused field's hint under the row, the field itself clear (px)", `${before.messageUnder}, ${before.controlUnder}`, before.held && before.activeId === "f13" && before.messageUnder > 0 && clear(before.controlUnder), "> 0, <= 0");
    await page.evaluate(() => {
      const el = document.activeElement;
      window.dispatchEvent(new FocusEvent("blur"));
      el.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
      window.dispatchEvent(new FocusEvent("focus"));
      el.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }));
    });
    await settle(page);
    const after = await look(page);
    record(vp, "20 the window's focus returns", "page moved when the focus came back to the same field (px)", after.scrollY - before.scrollY, after.scrollY === before.scrollY && after.activeId === "f13", "0");
    // The focus really moving to another field whose hint is under the row is still cleared (Shift+Tab and Tab back).
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await brief(page);
    const moved = await look(page);
    state(vp, "20 the window's focus returns", "the row is still held, and the page was moved when the focus really moved (px)", `${moved.held}, ${Math.round(moved.scrollY - after.scrollY)}`, moved.held && moved.scrollY !== after.scrollY, "true, not 0");
    record(vp, "20 the window's focus returns", "after the focus really moved away and back: the field's hint under the row (px)", moved.messageUnder, moved.activeId === "f13" && clear(moved.messageUnder), "<= 0");
  },
};

/** Scenarios run in a context with a touch screen. */
const TOUCH = new Set(["11 a tap", "19 a finger scroll"]);

/** The bar's own limits: on a window under 400px tall it stays in its place and the page is never moved. */
async function shortWindow(browser, html) {
  const vp = { width: 390, height: 380 };
  const { page, close } = await open(browser, vp, html);
  await placeAtFoot(page, "f10", 6);
  await clickOn(page, "f10");
  const y = await page.evaluate(() => window.scrollY);
  await page.keyboard.type("a");
  await settle(page);
  const m = await look(page);
  const unsaved = await page.evaluate(() => `${document.querySelector("form").dataset.unsaved}, ${document.getElementById("f10").value}`);
  state(vp, "6 short window", "the window is 380px tall, f10 has the focus, the form is unsaved with what was typed", `${m.viewport}, ${m.activeId}, ${unsaved}`, m.viewport === 380 && m.activeId === "f10" && unsaved === "true, a", "380, f10, true, a");
  record(vp, "6 short window", "the row is sticky", m.sticky, m.sticky === false, "false");
  record(vp, "6 short window", "page moved by a first change (px)", m.scrollY - y, m.scrollY === y, "0");
  await close();
}

const [script, css] = await Promise.all([bundle(), stylesheet()]);
const html = `<!doctype html><html lang="en" data-entity="SEQ" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Floating Save check</title><style>${css}</style></head><body><div id="root"></div><script>window.process = { env: { NODE_ENV: "production" } };</script><script>${script.replaceAll("</script", "<\\/script")}</script></body></html>`;

const browser = await chromium.launch(chromiumLaunchOptions(chromium.executablePath()));
const version = browser.version();
// --only=<a scenario's number, or its whole name> runs that scenario alone (--only=3a, --only=7).
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
try {
  for (const vp of VIEWPORTS) {
    for (const [name, run] of Object.entries(SCENARIOS)) {
      if (only && name !== only && !name.startsWith(`${only} `)) continue;
      const { page, errors, close } = await open(browser, vp, html, TOUCH.has(name));
      try {
        await run(page, vp);
      } catch (e) {
        record(vp, name, "the scenario ran", String(e).split("\n")[0], false, "no error");
      }
      if (errors.length) record(vp, name, "page errors", errors.join(" | "), false, "none");
      await close();
    }
  }
  if (!only || only === "6" || only === "6 short window") await shortWindow(browser, html);
} finally {
  await browser.close();
}

const failed = rows.filter((r) => !r.ok);
const gated = rows.filter((r) => !r.info);
if (asJson) console.log(JSON.stringify(rows, null, 2));
else {
  for (const r of rows) console.log(`${r.info ? "info" : r.ok ? "ok  " : "FAIL"} ${r.viewport.padEnd(9)} ${r.scenario.padEnd(26)} ${r.measure}: ${r.value} (rule: ${r.rule})`);
  console.log(`\nChromium ${version}: ${gated.length - failed.length} of ${gated.length} measurements inside their rule; ${failed.length} outside; ${rows.length - gated.length} reported and not gated.`);
}
if (gated.length === 0) console.error("Nothing was measured (does --only name a scenario?).");
process.exit(exitCode(rows));
