#!/usr/bin/env node
// The floating Save bar in a real browser (DESIGN-CONVENTIONS §3 "The Save row
// follows you…", items 3, 6 and 8). jsdom lays nothing out, so what the bar leaves under
// itself can only be seen here.
//
//   npm run check:browser            every scenario at 390x844, 768x1024, 1280x800
//   npm run check:browser -- --json  the measurements as JSON
//
// It bundles tests/browser/floating-save-page.tsx (the real component) with
// Vite, compiles the real theme with the pinned Tailwind, and drives the page
// in headless Chromium. Exit 1 when a measurement is outside its rule.
//
// Playwright is NOT a dependency of this package and CI does not run this:
// it needs a machine that has Playwright and a Chromium (a hub's checkout, or
// a cloud session, where both are installed). It loads `playwright` the way
// Node resolves any module (NODE_PATH included) and falls back to the cloud
// session's Chromium (testing/browser.mjs). Exit 2 when there is none.
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromiumLaunchOptions } from "../testing/browser.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const require = createRequire(import.meta.url);
const asJson = process.argv.includes("--json");

let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  console.error("check:browser needs Playwright, which this package does not depend on. Run it where `require('playwright')` resolves (a hub's checkout or a cloud session).");
  process.exit(2);
}

// ── The page: one script, one stylesheet ───────────────────────────────────
async function bundle() {
  const { build } = await import("vite");
  const { default: react } = await import("@vitejs/plugin-react");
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
/** Runs in the page. Rects of the bar, the focused control, its messages and (for the notes) the caret's line. */
function read() {
  const bar = document.querySelector("[data-no-print]");
  const active = document.activeElement;
  const b = bar.getBoundingClientRect();
  const span = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  };
  const described = (active?.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean).map((id) => document.getElementById(id));
  let caret = null;
  if (active instanceof HTMLTextAreaElement) {
    // The fixture's lines never wrap, so the caret's line is counted, not measured.
    const cs = getComputedStyle(active);
    const lines = active.value.split("\n").length;
    const lineHeight = (active.scrollHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / lines;
    const line = active.value.slice(0, active.selectionEnd).split("\n").length - 1;
    const top = active.getBoundingClientRect().top + active.clientTop + parseFloat(cs.paddingTop) + line * lineHeight - active.scrollTop;
    caret = { top, bottom: top + lineHeight };
  }
  if (active?.id === "editor") {
    // The fixture's editable lines are one <div> each: the caret's line is the <div> the selection is in.
    const node = getSelection().focusNode;
    const line = node && (node.nodeType === 1 ? node : node.parentElement).closest("#editor > div");
    caret = span(line);
  }
  const under = (s) => (s ? Math.round((s.bottom - b.top) * 10) / 10 : null);
  return {
    held: bar.getAttribute("data-floating") === "true",
    sticky: getComputedStyle(bar).position === "sticky",
    barTop: b.top,
    barHeight: b.height,
    scrollY: window.scrollY,
    padding: document.documentElement.style.scrollPaddingBottom,
    activeId: active?.id ?? null,
    // Positive: that many px of it are lower than the row's top edge (under the row). Negative: clear by that much.
    controlUnder: under(span(active)),
    controlTop: span(active)?.top ?? null,
    messageUnder: described.length ? Math.max(...described.map((el) => under(span(el)))) : null,
    caretUnder: under(caret),
    caretTop: caret?.top ?? null,
  };
}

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

const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60)))));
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

async function open(browser, viewport, html) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setContent(html, { waitUntil: "load" });
  await page.waitForSelector("#save");
  await settle(page);
  return { page, errors, close: () => context.close() };
}

const clear = (v) => v !== null && v <= 0;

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
    await page.keyboard.type("x");
    await heldBar(page);
    await settle(page);
    let m = await page.evaluate(read);
    record(vp, "1 tall control", "caret's line under the row after a first change typed at the window's foot (px)", m.caretUnder, clear(m.caretUnder), "<= 0");
    record(vp, "1 tall control", "caret's line above the window's top (px)", Math.round(Math.max(0, -m.caretTop)), m.caretTop >= 0, "0");
    // The row held; the caret sent to the last line, then typed at.
    await page.keyboard.press("Control+End");
    await settle(page);
    m = await page.evaluate(read);
    record(vp, "1 tall control", "caret's line under the row after Ctrl+End (px)", m.caretUnder, clear(m.caretUnder), "<= 0");
    await page.keyboard.type("y");
    await settle(page);
    m = await page.evaluate(read);
    record(vp, "1 tall control", "caret's line under the row after typing on the last line (px)", m.caretUnder, clear(m.caretUnder), "<= 0");
    // A click on a line just above the row, then new lines typed there.
    await page.evaluate(() => document.getElementById("notes").scrollIntoView({ block: "start" }));
    await settle(page);
    const above = await page.evaluate(() => ({ x: document.getElementById("notes").getBoundingClientRect().left + 40, y: document.querySelector("[data-no-print]").getBoundingClientRect().top - 12 }));
    await page.mouse.click(above.x, above.y);
    for (let i = 0; i < 3; i += 1) await page.keyboard.press("Enter");
    await settle(page);
    m = await page.evaluate(read);
    record(vp, "1 tall control", "caret's line under the row after three new lines typed just above it (px)", m.caretUnder, clear(m.caretUnder), "<= 0");
    // The row grows while the caret's line is just above it.
    await page.mouse.click(above.x, above.y);
    await settle(page);
    await page.evaluate(() => window.check.barNote(true));
    await settle(page);
    m = await page.evaluate(read);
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
    await page.keyboard.press("Tab");
    await settle(page);
    let m = await page.evaluate(read);
    record(vp, "2 message", "focused control under the row after Tab (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "2 message", "its hint and error under the row after Tab (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
    record(vp, "2 message", "the focus is on the field tabbed to", m.activeId, m.activeId === "f13", "f13");
    // The same by a script's focus() (a hub sending the cursor to the field a refused save names).
    await page.evaluate(() => {
      document.getElementById("f12").focus({ preventScroll: true });
      window.scrollBy({ top: document.getElementById("f13").getBoundingClientRect().top - (document.querySelector("[data-no-print]").getBoundingClientRect().top - 10), behavior: "instant" });
      document.getElementById("f13").focus();
    });
    await settle(page);
    m = await page.evaluate(read);
    record(vp, "2 message", "its hint and error under the row after focus() (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
  },

  // 3a. A first change makes the row held over the control being typed in.
  async "3a first change"(page, vp) {
    await placeAtFoot(page, "f10", 6);
    await clickOn(page, "f10");
    const before = await page.evaluate(read);
    await page.keyboard.type("a");
    await heldBar(page);
    await settle(page);
    const m = await page.evaluate(read);
    record(vp, "3a first change", "control under the row once it is held (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "3a first change", "its hint under the row (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
    record(vp, "3a first change", "the focus stays on the field", m.activeId, m.activeId === "f10" && before.activeId === "f10", "f10");
  },

  // 3b. A refused save's message makes the row held over the focused control.
  async "3b refused save"(page, vp) {
    await placeAtFoot(page, "f10", 6);
    await clickOn(page, "f10");
    await page.evaluate(() => window.check.refuse("f10"));
    await heldBar(page);
    await settle(page);
    const m = await page.evaluate(read);
    record(vp, "3b refused save", "control under the row once it is held (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "3b refused save", "its hint and error under the row (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
    record(vp, "3b refused save", "the focus stays on the field", m.activeId, m.activeId === "f10", "f10");
  },

  // 3c. The held row grows (a line added to it) over the focused control.
  async "3c row grows"(page, vp) {
    await makeDirty(page);
    await focusAboveRow(page, "f13", 8);
    await page.evaluate(() => window.check.barNote(true));
    await settle(page);
    const m = await page.evaluate(read);
    record(vp, "3c row grows", "control under the taller row (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "3c row grows", "its hint under the taller row (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
  },

  // 3d. A message appears under the focused control while the row is held (a refused save names it).
  async "3d message appears"(page, vp) {
    await makeDirty(page);
    await focusAboveRow(page, "f13", 8);
    await page.evaluate(() => window.check.refuse("f13"));
    await settle(page);
    const m = await page.evaluate(read);
    record(vp, "3d message appears", "control under the row (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "3d message appears", "its hint and new error under the row (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
  },

  // 3e. A summary drawn above pushes the focused control down under the held row.
  async "3e pushed down"(page, vp) {
    await makeDirty(page);
    await focusAboveRow(page, "f13", 8);
    await page.evaluate(() => window.check.summary(true));
    await settle(page);
    const m = await page.evaluate(read);
    record(vp, "3e pushed down", "control under the row (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "3e pushed down", "its hint under the row (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
  },

  // 4. Focus arriving on a button inside the held row does not move the page.
  async "4 focus in the row"(page, vp) {
    await makeDirty(page);
    await page.evaluate(() => window.scrollBy({ top: 300, behavior: "instant" }));
    await settle(page);
    let y = await page.evaluate(() => window.scrollY);
    await page.evaluate(() => document.getElementById("save").focus());
    await settle(page);
    let now = await page.evaluate(() => window.scrollY);
    record(vp, "4 focus in the row", "page moved by focus() on Save (px)", now - y, now === y, "0");
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), y);
    await page.keyboard.press("Tab");
    await settle(page);
    const m = await page.evaluate(read);
    record(vp, "4 focus in the row", "page moved by Tab to the row's next button (px)", m.scrollY - y, m.scrollY === y && m.activeId === "cancel", "0");
    // Tab from the last stop before the row into it, as a person arrives there.
    await page.evaluate((y) => {
      window.scrollTo({ top: y, behavior: "instant" });
      document.getElementById("editor").focus({ preventScroll: true });
    }, y);
    await page.keyboard.press("Tab");
    await settle(page);
    const t = await page.evaluate(read);
    record(vp, "4 focus in the row", "page moved by Tab from the last stop before the row to Save (px)", t.scrollY - y, t.scrollY === y && t.activeId === "save", "0");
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
    await page.evaluate(() => window.check.barNote(true));
    await settle(page);
    await page.evaluate(() => window.check.barNote(false));
    await settle(page);
    const now = await page.evaluate(() => window.scrollY);
    record(vp, "5 must not move", "page moved while a clear control is typed in and the row grows and shrinks (px)", now - y, now === y, "0");
    // The person scrolls the focused control under the row with the wheel: it stays where they put it.
    await focusAboveRow(page, "f13", 8);
    const m0 = await page.evaluate(read);
    await page.mouse.move(vp.width / 2, 200);
    await page.mouse.wheel(0, -60);
    await settle(page);
    await new Promise((r) => setTimeout(r, 400));
    const m1 = await page.evaluate(read);
    record(vp, "5 must not move", "page moved after the person's own wheel scroll of -60px (px)", Math.round(m1.scrollY - m0.scrollY), Math.round(m1.scrollY - m0.scrollY) === -60, "-60");
    record(vp, "5 must not move", "the focus is where it was", m1.activeId, m1.activeId === "f13", "f13");
    // A script's focus({ preventScroll: true }) on a control below the window is honoured.
    await page.evaluate(() => document.getElementById("f20").focus({ preventScroll: true }));
    await settle(page);
    const m2 = await page.evaluate(read);
    record(vp, "5 must not move", "page moved by focus({ preventScroll: true }) on a control below the window (px)", Math.round(m2.scrollY - m1.scrollY), m2.scrollY === m1.scrollY && m2.activeId === "f20", "0");
  },

  // 7. Tab through every field, then back: no focused control and no message of one is left under the held row.
  async "7 Tab walk"(page, vp) {
    await makeDirty(page);
    let controls = 0;
    let messages = 0;
    let stops = 0;
    const step = async (key) => {
      await page.keyboard.press(key);
      await settle(page);
      const m = await page.evaluate(read);
      if (m.activeId === "notes" || m.activeId === "editor" || m.activeId === "save" || m.activeId === "cancel") return m.activeId;
      stops += 1;
      if (!clear(m.controlUnder)) controls += 1;
      if (m.messageUnder !== null && !clear(m.messageUnder)) messages += 1;
      return m.activeId;
    };
    for (let i = 0; i < 40 && (await step("Tab")) !== "save"; i += 1);
    for (let i = 0; i < 40 && (await step("Shift+Tab")) !== "f1"; i += 1);
    record(vp, "7 Tab walk", "fields and buttons stopped at, forward and back", stops, stops >= 40, ">= 40");
    record(vp, "7 Tab walk", "focused controls left under the row", controls, controls === 0, "0");
    record(vp, "7 Tab walk", "focused controls whose hint was left under the row", messages, messages === 0, "0");
  },

  // 8. The row standing on a notice docked at the window's foot (a session's last-hour line).
  async "8 on a notice"(page, vp) {
    await page.evaluate(() => window.check.notice(48));
    await placeAtFoot(page, "f10", 54);
    await clickOn(page, "f10");
    await page.keyboard.type("a");
    await heldBar(page);
    await settle(page);
    const m = await page.evaluate(read);
    record(vp, "8 on a notice", "control under the row once it is held (px)", m.controlUnder, clear(m.controlUnder), "<= 0");
    record(vp, "8 on a notice", "its hint under the row (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
    await page.evaluate(() => document.getElementById("save").focus());
    await settle(page);
    const t = await page.evaluate(read);
    record(vp, "8 on a notice", "page moved by focus() on Save (px)", t.scrollY - m.scrollY, t.scrollY === m.scrollY && t.activeId === "save", "0");
  },

  // 9. A press with the mouse on a control partly under the held row: the click lands, then the control is cleared.
  async "9 a press"(page, vp) {
    await makeDirty(page);
    const partly = (id) =>
      page.evaluate((id) => {
        const bar = document.querySelector("[data-no-print]").getBoundingClientRect();
        const r = document.getElementById(id).getBoundingClientRect();
        window.scrollBy({ top: r.top - (bar.top - 12), behavior: "instant" });
        const now = document.getElementById(id).getBoundingClientRect();
        return { x: now.left + now.width / 2, y: now.top + 6 };
      }, id);
    let at = await partly("add");
    await page.mouse.click(at.x, at.y);
    await settle(page);
    let m = await page.evaluate(read);
    const presses = await page.evaluate(() => document.getElementById("add").dataset.presses);
    record(vp, "9 a press", "clicks a button partly under the row took, of one press", presses, presses === "1", "1");
    record(vp, "9 a press", "that button under the row after the press (px)", m.controlUnder, m.activeId === "add" && clear(m.controlUnder), "<= 0");
    at = await partly("f16");
    await page.mouse.click(at.x, at.y);
    await settle(page);
    m = await page.evaluate(read);
    const selected = await page.evaluate(() => document.activeElement.selectionEnd - document.activeElement.selectionStart);
    record(vp, "9 a press", "a text box partly under the row, after a press on it (px)", m.controlUnder, m.activeId === "f16" && clear(m.controlUnder), "<= 0");
    record(vp, "9 a press", "its hint under the row (px)", m.messageUnder, clear(m.messageUnder), "<= 0");
    record(vp, "9 a press", "characters the press left selected", selected, selected === 0, "0");
  },

  // 10. An editable region taller than the room: the caret's line stays above the row.
  async "10 editable region"(page, vp) {
    await page.evaluate(() => document.getElementById("editor").scrollIntoView({ block: "start" }));
    await settle(page);
    const at = await page.evaluate(() => ({ x: document.getElementById("editor").getBoundingClientRect().left + 60, y: document.documentElement.clientHeight - 14 }));
    await page.mouse.click(at.x, at.y);
    await page.keyboard.type("x");
    await heldBar(page);
    await settle(page);
    const m = await page.evaluate(read);
    record(vp, "10 editable region", "caret's line under the row after a first change typed at the window's foot (px)", m.caretUnder, clear(m.caretUnder), "<= 0");
    record(vp, "10 editable region", "the focus stays in the region", m.activeId, m.activeId === "editor", "editor");
  },
};

/** The bar's own limits: on a window under 400px tall it stays in its place and the page is never moved. */
async function shortWindow(browser, html) {
  const vp = { width: 390, height: 380 };
  const { page, close } = await open(browser, vp, html);
  await placeAtFoot(page, "f10", 6);
  await clickOn(page, "f10");
  const y = await page.evaluate(() => window.scrollY);
  await page.keyboard.type("a");
  await settle(page);
  const m = await page.evaluate(read);
  record(vp, "6 short window", "the row is sticky", m.sticky, m.sticky === false, "false");
  record(vp, "6 short window", "page moved by a first change (px)", m.scrollY - y, m.scrollY === y, "0");
  await close();
}

const [script, css] = await Promise.all([bundle(), stylesheet()]);
const html = `<!doctype html><html lang="en" data-entity="SEQ" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Floating Save check</title><style>${css}</style></head><body><div id="root"></div><script>window.process = { env: { NODE_ENV: "production" } };</script><script>${script.replaceAll("</script", "<\\/script")}</script></body></html>`;

const browser = await chromium.launch(chromiumLaunchOptions(chromium.executablePath()));
const version = browser.version();
// --only=<first characters of a scenario's name> runs that scenario alone.
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
try {
  for (const vp of VIEWPORTS) {
    for (const [name, run] of Object.entries(SCENARIOS)) {
      if (only && !name.startsWith(only)) continue;
      const { page, errors, close } = await open(browser, vp, html);
      try {
        await run(page, vp);
      } catch (e) {
        record(vp, name, "the scenario ran", String(e).split("\n")[0], false, "no error");
      }
      if (errors.length) record(vp, name, "page errors", errors.join(" | "), false, "none");
      await close();
    }
  }
  if (!only) await shortWindow(browser, html);
} finally {
  await browser.close();
}

const failed = rows.filter((r) => !r.ok);
if (asJson) console.log(JSON.stringify(rows, null, 2));
else {
  for (const r of rows) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.viewport.padEnd(9)} ${r.scenario.padEnd(20)} ${r.measure}: ${r.value} (rule: ${r.rule})`);
  console.log(`\nChromium ${version}: ${rows.length - failed.length} of ${rows.length} measurements inside their rule; ${failed.length} outside.`);
}
process.exit(failed.length ? 1 : 0);
