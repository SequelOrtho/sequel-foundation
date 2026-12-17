import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COLUMN_PRESETS, STACK_SIZES, columnTally } from "../ui/column-window";
import { TABLE_CSS_END, TABLE_CSS_START, tableCss, withTableCss } from "../scripts/table-css.mjs";
import { compileThemeCss, flattenCss } from "./_tailwind";

// The "no table scrolls sideways" rules of brand/theme.css (DESIGN-CONVENTIONS
// §3, v0.51.0). They are generated (scripts/table-css.mjs), so the first test
// is that the file an app imports holds exactly what the generator writes;
// the rest read the rules the way a browser will, flattened. What they DO in a
// layout only a browser can show: the release's browser check is recorded in
// CLAUDE.md ("Lessons learned (Dec 2026, tables without sideways scroll)").
const theme = readFileSync(join(__dirname, "../brand/theme.css"), "utf8");
const block = theme.slice(theme.indexOf(TABLE_CSS_START), theme.indexOf(TABLE_CSS_END) + TABLE_CSS_END.length);
const rules = flattenCss(block);
const find = (selector: string, within?: (w: string[]) => boolean) => rules.filter((r) => r.selector === selector && (!within || within(r.within)));
const decl = (selector: string, within?: (w: string[]) => boolean) => find(selector, within).flatMap((r) => r.decls);

describe("the generated table rules", () => {
  it("brand/theme.css holds exactly what scripts/table-css.mjs writes (run it after an edit)", () => {
    expect(withTableCss(theme)).toBe(theme);
    expect(block).toBe(tableCss());
  });

  it("are unlayered, like the frozen-header rules, so a cell's own utilities cannot undo a card", () => {
    for (const layer of theme.matchAll(/@layer [a-z]+ \{([\s\S]*?)\n\}/g)) {
      expect(layer[1]).not.toContain("data-stack");
      expect(layer[1]).not.toContain("data-col-");
    }
  });

  it("reach an app's stylesheet whole: Tailwind passes every query through", async () => {
    const css = await compileThemeCss(["w-full"]);
    for (const size of STACK_SIZES) expect(css).toContain(`@container seq-table not (min-width: ${size}rem)`);
    expect(css).toContain("container: seq-table / inline-size");
    expect(css).toContain("container: seq-cols / inline-size");
    expect((css.match(/@container seq-cols /g) ?? []).length).toBe(COLUMN_PRESETS.wide.bands + COLUMN_PRESETS.narrow.bands);
  });
});

describe("a stacking table", () => {
  it("the box is a size container and never a scroller", () => {
    expect(decl("[data-table-box]")).toEqual(["container: seq-table / inline-size"]);
    expect(block).not.toMatch(/overflow(-x)?:\s*(auto|scroll)/);
  });

  it("the cell labels are real elements that are not drawn while the table is a table", () => {
    expect(decl("[data-cell-label]")).toContain("display: none");
  });

  it.each(STACK_SIZES.map((s) => [s]))("under %srem of box: no header row, a card per row, a labelled block per cell", (size) => {
    const inBand = (w: string[]) => w.length === 1 && w[0] === `@container seq-table not (min-width: ${size}rem)`;
    const t = `table[data-stack="${size}"]`;
    const row = `${t} > :is(tbody, tfoot) > tr`;
    expect(decl(t, inBand)).toContain("display: block");
    expect(decl(`${t} > :is(thead, colgroup)`, inBand)).toEqual(["display: none"]);
    expect(decl(row, inBand)).toEqual(expect.arrayContaining(["display: block", "border: 1px solid var(--seq-card-line)", "break-inside: avoid"]));
    expect(decl(`${row} > :is(td, th)`, inBand)).toEqual(
      expect.arrayContaining(["display: block", "width: auto", "min-width: 0", "max-width: none", "white-space: normal", "overflow-wrap: anywhere"]),
    );
    expect(decl(`${row} > :is(td, th) > [data-cell-label]`, inBand)).toEqual(["display: block"]);
    expect(decl(`${row} > [data-stack-cell="headline"]`, inBand)).toEqual(["font-weight: 600"]);
    expect(decl(`${row} > [data-stack-cell="actions"]`, inBand)).toEqual(expect.arrayContaining(["display: flex", "gap: 0.5rem"]));
    // actions keep a 24px target (WCAG 2.5.8)
    expect(decl(`${row} > [data-stack-cell="actions"] :is(a, button, select, input):not(.hidden, [hidden])`, inBand)).toEqual(["min-width: 1.5rem", "min-height: 1.5rem"]);
    // ShowMoreTbody's control row and an empty-state row: a plain line, not a card
    expect(decl(`${row}[data-stack-row="plain"]`, inBand)).toEqual(expect.arrayContaining(["border: 0"]));
    // a detail row joins the card above it
    expect(decl(`${row}[data-stack-row="detail"]`, inBand)).toContain("margin-top: -1px");
  });

  it("every stack width gets the same rules: the blocks differ only in their number", () => {
    const blocks = STACK_SIZES.map((size) => {
      const at = block.indexOf(`@container seq-table not (min-width: ${size}rem)`);
      const end = block.indexOf("\n}\n", at);
      return block.slice(at, end).replaceAll(String(size), "N");
    });
    expect(blocks[0].length).toBeGreaterThan(800);
    expect(new Set(blocks).size).toBe(1);
  });

  it("nothing here changes a table at or above its stack width", () => {
    // Outside a query the block touches only its own marks, never a table, a row or a cell.
    const loose = rules.filter((r) => r.within.length === 0).map((r) => r.selector);
    expect(loose).toEqual([
      ":root",
      ':root[data-theme="dark"]',
      "[data-table-box]",
      "[data-cell-label]",
      "[data-stack-wrap]",
      "[data-col-window]",
      "[data-col-window] > *",
      '[data-col-window="wide"]',
      '[data-col-window="narrow"]',
      "[data-col-controls]",
    ]);
  });
});

describe("a windowed grid", () => {
  it("the box is a size container whose padding is the room of the columns that always show", () => {
    expect(decl("[data-col-window]")).toEqual(["container: seq-cols / inline-size", "padding-inline-end: var(--col-held, 0px)"]);
    expect(decl("[data-col-window] > *")).toContain("width: calc(100% + var(--col-held, 0px))");
    for (const [name, p] of Object.entries(COLUMN_PRESETS)) expect(decl(`[data-col-window="${name}"]`)).toEqual([`--col-held: ${p.held}rem`]);
  });

  it("Previous / Next are not drawn unless a band says a column is hidden", () => {
    expect(decl("[data-col-controls]")).toEqual(["display: none"]);
  });

  it.each(Object.entries(COLUMN_PRESETS))("%s: one band per column count, edge to edge, with no gap and no overlap", (name, p) => {
    const bands = [...block.matchAll(/@container seq-cols (.*) \{\n    \[data-col-window="(\w+)"\]/g)].filter((m) => m[2] === name).map((m) => m[1]);
    expect(bands).toHaveLength(p.bands);
    bands.forEach((query, i) => {
      const k = i + 1;
      const upper = `(not (min-width: ${(k + 1) * p.column}rem))`;
      // the last band has no upper edge: a wider box keeps windowing at that count
      if (k === p.bands) expect(query).toBe(`(min-width: ${k * p.column}rem)`);
      else expect(query).toBe(k === 1 ? upper : `(min-width: ${k * p.column}rem) and ${upper}`);
    });
  });

  it.each(Object.entries(COLUMN_PRESETS))("%s: band k shows k columns, on screen only", (name, p) => {
    const box = `[data-col-window="${name}"]`;
    for (let k = 1; k <= p.bands; k++) {
      const reach = columnTally(k);
      const query = [k === 1 ? "" : `(min-width: ${k * p.column}rem)`, k === p.bands ? "" : `(not (min-width: ${(k + 1) * p.column}rem))`].filter(Boolean).join(" and ");
      const within = (w: string[]) => w.length === 2 && w[0] === "@media screen" && w[1] === `@container seq-cols ${query}`;
      expect(decl(`${box} [data-col-controls]`, within)).toEqual([`--col-visible: ${k}`]);
      expect(decl(`${box}[data-col-count*="${columnTally(k + 1)}"] [data-col-controls]`, within)).toEqual(["display: flex"]);
      expect(
        decl(`${box}[data-col-tail*="${reach}"] :is([data-col-offset="-"], [data-col-offset*="${reach}"]), ${box}:not([data-col-tail*="${reach}"]) [data-col-rest*="${reach}"]`, within),
      ).toEqual(["display: none"]);
    }
  });

  it("print shows every column: no rule hides a column outside `@media screen`", () => {
    const hiding = rules.filter((r) => /data-col-(offset|rest)/.test(r.selector));
    expect(hiding.length).toBe(COLUMN_PRESETS.wide.bands + COLUMN_PRESETS.narrow.bands);
    for (const r of hiding) expect(r.within[0]).toBe("@media screen");
  });

  it("no box is too wide for a band: every width has exactly one, so a long axis cannot overflow unseen", () => {
    for (const [name, p] of Object.entries(COLUMN_PRESETS)) {
      const queries = [...block.matchAll(/@container seq-cols (.*) \{\n    \[data-col-window="(\w+)"\]/g)].filter((m) => m[2] === name).map((m) => m[1]);
      const matches = (q: string, rem: number) => {
        const min = /^\(min-width: ([\d.]+)rem\)/.exec(q)?.[1];
        const not = /\(not \(min-width: ([\d.]+)rem\)\)$/.exec(q)?.[1];
        return (min === undefined || rem >= Number(min)) && (not === undefined || rem < Number(not));
      };
      for (const rem of [0.5, p.column, p.column * 2 - 0.001, p.column * 2, 40, 79.999, 80, 120, 400]) {
        expect(queries.filter((q) => matches(q, rem)), `${name} at ${rem}rem`).toHaveLength(1);
      }
      // the widest boxes get the last band's count
      expect(queries.findIndex((q) => matches(q, 400)) + 1).toBe(p.bands);
    }
  });

  it.each(Object.keys(COLUMN_PRESETS))("%s: in the narrowest band the grid gives up its minimums instead of running past the box", (name) => {
    const box = `[data-col-window="${name}"]`;
    const first = (w: string[]) => w.length === 2 && w[0] === "@media screen" && !w[1].includes(" and ");
    expect(decl(`${box} table`, first)).toEqual(["table-layout: fixed", "width: 100%", "min-width: 0"]);
    expect(decl(`${box} > table`, first)).toEqual(["width: calc(100% + var(--col-held, 0px))"]);
    expect(decl(`${box} table :is(th, td)`, first)).toEqual(["min-width: 0"]);
    expect(decl(`${box} table :is(th, td), ${box} table :is(th, td) *`, first)).toEqual(["white-space: normal", "overflow-wrap: anywhere"]);
    // and only there: no other band touches the table's layout
    expect(find(`${box} table`)).toHaveLength(1);
  });

  it("on paper the whole grid is held to the page: fixed layout, the box's width, cells that wrap, nothing sticky", () => {
    const print = (w: string[]) => w.length === 1 && w[0] === "@media print";
    expect(decl("[data-col-window] table", print)).toEqual(["table-layout: fixed", "width: 100%", "min-width: 0"]);
    expect(decl("[data-col-window] > table", print)).toEqual(["width: calc(100% + var(--col-held, 0px))"]);
    expect(decl("[data-col-window] table :is(th, td)", print)).toEqual(["position: static", "min-width: 0"]);
    expect(decl("[data-col-window] table :is(th, td), [data-col-window] table :is(th, td) *", print)).toEqual(["white-space: normal", "overflow-wrap: anywhere"]);
  });
});
