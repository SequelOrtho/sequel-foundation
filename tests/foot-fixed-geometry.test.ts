// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BACK_TO_TOP_BOTTOM_CLASS } from "../ui/BackToTop";
import { FLOATING_SAVE_ACTIVE_CLASS } from "../ui/FloatingSaveBar";
import {
  FLOATING_SAVE_HEIGHT_VAR,
  FLOATING_SAVE_ON_NOTICE_HEIGHT_VAR,
  NOTICE_ROOM_VAR,
  registerFloatingSave,
  reserveNoticeRoom,
  resetFloatingSaveForTests,
} from "../ui/floating-save";
import { TOAST_STACK_CLASS } from "../ui/toast/dock";
import { compileClasses, flattenCss } from "./_tailwind";

// What is fixed (or sticky) to the window's foot stands clear of a notice docked
// there (a session's last-hour line, DESIGN-CONVENTIONS §4): it adds
// `--seq-notice-room` to its distance from the foot, with a 0 fallback, so
// nothing moves while no notice shows (v0.58.0: "Back to top" sat under the
// line). No layout here (vitest has none): the compiled declaration, the
// registry's numbers, and a guard over the source for the next such element.

const ROOT = resolve(__dirname, "..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

/** The compiled `bottom` of one class token. */
async function compiledBottom(token: string): Promise<string> {
  const rule = (await compileClasses([token])).find((r) => r.token === token);
  expect(rule, token).toBeTruthy();
  const decl = rule!.decls.find((d) => d.startsWith("bottom:"));
  expect(decl, token).toBeTruthy();
  return decl!.replace(/\s+/g, " ");
}

describe("BackToTop: the compiled distance from the foot", () => {
  it("adds the Save bar's height, the notice's room and the height of a bar standing on a notice, each 0 when there is none", async () => {
    expect(await compiledBottom(BACK_TO_TOP_BOTTOM_CLASS)).toBe(
      "bottom: calc(1.5rem + var(--seq-floating-save-h,0px) + var(--seq-notice-room,0px) + var(--seq-floating-save-on-notice-h,0px))",
    );
  });

  it("with none of the three set it is 1.5rem, where the pill was before", async () => {
    const decl = await compiledBottom(BACK_TO_TOP_BOTTOM_CLASS);
    const names = [...decl.matchAll(/var\((--[\w-]+),0px\)/g)].map((m) => m[1]);
    expect(names).toEqual([FLOATING_SAVE_HEIGHT_VAR, NOTICE_ROOM_VAR, FLOATING_SAVE_ON_NOTICE_HEIGHT_VAR]);
    // Every var() has the 0px fallback: with the three taken out nothing is left but the 1.5rem.
    expect(decl.replace(/ \+ var\(--[\w-]+,0px\)/g, "")).toBe("bottom: calc(1.5rem)");
  });

  it("the pill carries that token and no second bottom-* beside it (Tailwind v4 decides by the stylesheet's order)", () => {
    const source = read("ui/BackToTop.tsx");
    const cls = /className=\{`([^`]*)`\}/.exec(source)![1].replace("${BACK_TO_TOP_BOTTOM_CLASS}", BACK_TO_TOP_BOTTOM_CLASS);
    const tokens = cls.split(/\s+/);
    expect(tokens).toContain("fixed");
    expect(tokens.filter((t) => /(^|:)-?bottom-/.test(t))).toEqual([BACK_TO_TOP_BOTTOM_CLASS]);
  });
});

describe("the toast stack and the Save bar: left as they were, each for its reason", () => {
  it("the stack's compiled bottom is v0.57.1's: the notice is in the stack, so the stack does not stand on the notice's room", async () => {
    const token = TOAST_STACK_CLASS.split(" ").find((t) => t.startsWith("bottom-"))!;
    expect(await compiledBottom(token)).toBe("bottom: calc(1rem + var(--seq-floating-save-h,0px))");
  });

  it("the Save bar's class is v0.57.1's and its inline bottom is the notice's room", () => {
    expect(FLOATING_SAVE_ACTIVE_CLASS).toBe("sticky bottom-0 z-10");
    expect(read("ui/FloatingSaveBar.tsx")).toContain("style={floating && notice ? { bottom: `var(${NOTICE_ROOM_VAR}, 0px)` } : undefined}");
  });
});

describe("the registry: what the root carries in each combination, and where that puts the pill", () => {
  const PILL_PX = 24; // 1.5rem
  const LINE_GAP_PX = 8; // the room is the stack's top edge plus this (ui/toast/dock-room.ts)
  const px = (root: HTMLElement, name: string) => parseFloat(root.style.getPropertyValue(name) || "0");
  /** The pill's bottom edge above the window's foot, as its compiled calc() adds it up. */
  const pillBottom = (root: HTMLElement) => PILL_PX + px(root, FLOATING_SAVE_HEIGHT_VAR) + px(root, NOTICE_ROOM_VAR) + px(root, FLOATING_SAVE_ON_NOTICE_HEIGHT_VAR);

  it.each([
    { room: 0, bar: 0 },
    { room: 0, bar: 60 },
    { room: 124, bar: 0 },
    { room: 124, bar: 60 },
    { room: 300, bar: 145 },
  ])("notice room $room, bar $bar: the pill is at or above the notice and the bar, and exactly 1.5rem with neither", ({ room, bar }) => {
    resetFloatingSaveForTests();
    const root = document.createElement("div");
    reserveNoticeRoom(room, root);
    const settle = bar ? registerFloatingSave(Symbol(), bar, root) : () => {};
    // The bar's top edge: it stands on the notice's room, or on the foot.
    const barTop = bar ? room + bar : 0;
    // The line's top edge (and every toast's bottom): the room less its gap.
    const lineTop = room ? room - LINE_GAP_PX : 0;
    expect(pillBottom(root)).toBe(PILL_PX + room + bar);
    expect(pillBottom(root)).toBeGreaterThanOrEqual(barTop);
    expect(pillBottom(root)).toBeGreaterThanOrEqual(lineTop);
    // The bar's height is on the root once, never under both names (the pill would rise twice).
    expect([px(root, FLOATING_SAVE_HEIGHT_VAR), px(root, FLOATING_SAVE_ON_NOTICE_HEIGHT_VAR)]).toEqual(room ? [0, bar] : [bar, 0]);
    settle();
    reserveNoticeRoom(0, root);
    expect(root.getAttribute("style") ?? "").toBe("");
    expect(pillBottom(root)).toBe(PILL_PX);
  });

  it("follows the notice coming and going under a floating bar, and the tallest of two bars", () => {
    resetFloatingSaveForTests();
    const root = document.createElement("div");
    const now = () => [FLOATING_SAVE_HEIGHT_VAR, NOTICE_ROOM_VAR, FLOATING_SAVE_ON_NOTICE_HEIGHT_VAR].map((name) => root.style.getPropertyValue(name));
    const one = registerFloatingSave(Symbol(), 60, root);
    expect(now()).toEqual(["60px", "", ""]);
    reserveNoticeRoom(100, root);
    expect(now()).toEqual(["", "100px", "60px"]);
    const two = registerFloatingSave(Symbol(), 90, root);
    expect(now()).toEqual(["", "100px", "90px"]);
    two();
    expect(now()).toEqual(["", "100px", "60px"]);
    reserveNoticeRoom(0, root);
    expect(now()).toEqual(["60px", "", ""]);
    one();
    expect(now()).toEqual(["", "", ""]);
    resetFloatingSaveForTests();
  });
});

// ── The guard ───────────────────────────────────────────────────────────────
// A class string (or an inline style, or a theme rule) that fixes or sticks
// something to the window's foot adds `var(--seq-notice-room,0px)` to its
// bottom, or is on the list below with its reason. Class constants are followed
// through `${NAME}`, so a token moved into a constant is still read.

const SCANNED = ["ui", "session", "assistant", "alerts", "access", "brand", "theme"];

/** Left alone, each with its reason. `token` is the foot token as written in the source. */
const ALLOWED: { file: string; token: string; why: string }[] = [
  {
    file: "ui/toast/dock.ts",
    token: "bottom-[calc(1rem+var(--seq-floating-save-h,0px))]",
    why: "The notice is docked in this stack, at its foot, and --seq-notice-room is measured from the stack's own height: a stack that stood on that room would carry the notice up with it.",
  },
  {
    file: "ui/FloatingSaveBar.tsx",
    token: "bottom-0",
    why: "The bar takes the room as an inline `bottom: var(--seq-notice-room, 0px)`, only while it floats and a notice shows, so the classes hubs' tests read did not change (v0.57.0). Held by the test above.",
  },
];

/**
 * Not a foot element by rule: `inset-0` covers the whole window (a dialog's
 * ground, a concealing screen). It must not rise: a strip of the page would
 * show under it.
 */
const COVERS_THE_WINDOW = /^inset-0$/;
const FOOT = /^-?(?:bottom-|inset-y-|inset-\[|inset-(?:px|\d))/;
const bare = (token: string) => token.slice(token.lastIndexOf(":", token.includes("[") ? token.indexOf("[") : token.length) + 1);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(?:ts|tsx|mjs)$/.test(name) ? [path] : [];
  });
}

/** Source with whole-line comments blanked, so prose about "fixed … bottom" is not read as a class string. */
const code = (source: string) =>
  source
    .split("\n")
    .map((line) => (/^\s*(?:\/\/|\/\*|\*)/.test(line) ? "" : line))
    .join("\n");

const LITERAL = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;

type Hit = { file: string; token: string };

/** Every foot token in a string that also fixes or sticks, in `sources` (file → text). */
function footHits(sources: Record<string, string>): { hits: Hit[]; carrying: Hit[] } {
  const constants = new Map<string, string>();
  const writtenIn = new Map<string, string>();
  for (const [file, text] of Object.entries(sources)) {
    for (const m of code(text).matchAll(/const\s+([A-Z][A-Z0-9_]*)\s*=\s*("(?:[^"\\\n]|\\.)*"|`(?:[^`\\$]|\\.)*`)/g)) {
      constants.set(m[1], m[2].slice(1, -1));
      writtenIn.set(m[1], file);
    }
  }
  // A token that came in through a constant is reported once, at the file that writes it.
  const home = (file: string, raw: string, token: string) => {
    if (raw.split(/\s+/).includes(token)) return file;
    for (const [name, value] of constants) if (value.split(/\s+/).includes(token)) return writtenIn.get(name)!;
    return file;
  };
  const hits: Hit[] = [];
  const carrying: Hit[] = [];
  for (const [file, text] of Object.entries(sources)) {
    for (const m of code(text).matchAll(LITERAL)) {
      const raw = m[0].slice(1, -1);
      let value = raw;
      for (let i = 0; i < 3; i++) value = value.replace(/\$\{([A-Z][A-Z0-9_]*)\}/g, (all, name: string) => constants.get(name) ?? all);
      const tokens = value.split(/\s+/).filter(Boolean);
      if (!tokens.some((t) => /^(?:fixed|sticky)$/.test(bare(t)))) continue;
      for (const token of tokens) {
        const b = bare(token);
        if (!FOOT.test(b) || COVERS_THE_WINDOW.test(b)) continue;
        (/^bottom-\[calc\(.*var\(--seq-notice-room,0px\).*\)\]$/.test(b) ? carrying : hits).push({ file: home(file, raw, token), token });
      }
    }
  }
  return { hits, carrying };
}

const sources = () => Object.fromEntries(SCANNED.flatMap((dir) => files(join(ROOT, dir))).map((path) => [relative(ROOT, path), readFileSync(path, "utf8")]));

describe("guard: nothing new is fixed or sticky to the foot without the notice's room", () => {
  it("every such class string adds var(--seq-notice-room,0px) or is on the list, and the list has no stale entry", () => {
    const { hits, carrying } = footHits(sources());
    const key = (h: Hit) => `${h.file} ${h.token}`;
    const found = [...new Set(hits.map(key))].sort();
    expect(found, "a class string fixed or sticky to the window's foot must add var(--seq-notice-room,0px) to its bottom (see BACK_TO_TOP_BOTTOM_CLASS), or be listed in ALLOWED with its reason").toEqual(
      ALLOWED.map(key).sort(),
    );
    for (const entry of ALLOWED) expect(entry.why.length, key(entry)).toBeGreaterThan(40);
    // The one that carries it today; an empty list would mean the scan reads nothing.
    expect([...new Set(carrying.map(key))]).toEqual([`ui/BackToTop.tsx ${BACK_TO_TOP_BOTTOM_CLASS}`]);
  });

  it("the scan sees what it is for: planted strings, straight and through a constant, with a variant, sticky, and one that covers the window", () => {
    const planted = footHits({
      "ui/A.tsx": 'export const A = <div className="fixed bottom-4 right-4" />;',
      "ui/B.tsx": 'const B_FOOT = "bottom-[calc(1rem+var(--seq-floating-save-h,0px))]";\nexport const B = <div className={`fixed ${B_FOOT} left-0`} />;',
      "ui/C.tsx": 'export const C = <div className="md:sticky md:bottom-0" />;',
      "ui/D.tsx": 'export const D = <div className="fixed inset-x-0 -bottom-px" />;',
      "ui/E.tsx": 'export const E = <div className="fixed inset-0 z-50" />;',
      "ui/F.tsx": 'export const F = <div className="fixed bottom-[calc(1rem+var(--seq-notice-room,0px))]" />;',
      "ui/G.tsx": '// a comment about "fixed bottom-4" is prose\nexport const G = <div className="fixed top-0" />;',
      "ui/H.tsx": 'export const H = <div className="fixed bottom-[calc(1rem+var(--seq-notice-room))]" />;',
    });
    const once = (list: Hit[]) => [...new Map(list.map((h) => [`${h.file} ${h.token}`, h])).values()];
    expect(once(planted.hits)).toEqual([
      { file: "ui/A.tsx", token: "bottom-4" },
      { file: "ui/B.tsx", token: "bottom-[calc(1rem+var(--seq-floating-save-h,0px))]" },
      { file: "ui/C.tsx", token: "md:bottom-0" },
      { file: "ui/D.tsx", token: "-bottom-px" },
      { file: "ui/H.tsx", token: "bottom-[calc(1rem+var(--seq-notice-room))]" }, // no 0px fallback: it would not resolve with no notice
    ]);
    expect(planted.carrying).toEqual([{ file: "ui/F.tsx", token: "bottom-[calc(1rem+var(--seq-notice-room,0px))]" }]);
  });

  it("no inline style fixes or sticks anything in these folders (it would pass the class scan unseen)", () => {
    const inline = Object.entries(sources())
      .filter(([, text]) => /position:\s*["'`](?:fixed|sticky)["'`]/.test(code(text)))
      .map(([file]) => file);
    expect(inline).toEqual([]);
  });

  it("the theme fixes or sticks nothing to the foot", () => {
    const rules = flattenCss(read("brand/theme.css")).filter(
      (r) => r.decls.some((d) => /^position:\s*(?:fixed|sticky)/.test(d)) && r.decls.some((d) => /^(?:bottom|inset|inset-block|inset-block-end):/.test(d)),
    );
    expect(rules.map((r) => r.selector)).toEqual([]);
  });
});
