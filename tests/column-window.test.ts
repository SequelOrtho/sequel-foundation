import { describe, expect, it } from "vitest";
import {
  COLUMN_PRESETS,
  STACK_SIZES,
  CARD_COLUMNS,
  clampStart,
  columnCeilingNote,
  columnTally,
  columnWindowAttrs,
  columnWindowStatus,
  effectiveStart,
  readVisibleColumns,
  stepStart,
} from "../ui/column-window";
import * as generator from "../scripts/table-css.mjs";

// The arithmetic of a windowed grid (DESIGN-CONVENTIONS §3 "No table scrolls
// sideways"). The theme decides how many columns show; these decide which.

describe("column tallies", () => {
  it("a count is that many marks, so the theme's substring match reads 'at least'", () => {
    expect([0, 1, 3].map(columnTally)).toEqual(["", "|", "|||"]);
    expect(columnTally(-2)).toBe("");
    expect(columnTally(5).includes(columnTally(3))).toBe(true);
    expect(columnTally(2).includes(columnTally(3))).toBe(false);
  });
});

describe("the window's start", () => {
  it("is always a real column", () => {
    expect(clampStart(7, -3)).toBe(0);
    expect(clampStart(7, 99)).toBe(6);
    expect(clampStart(7, 2.9)).toBe(2);
    expect(clampStart(0, 4)).toBe(0);
    expect(clampStart(7, Number.NaN)).toBe(0);
  });

  it("is pulled back so the window is full at the end of the axis", () => {
    expect(effectiveStart(7, 6, 4)).toBe(3);
    expect(effectiveStart(7, 2, 4)).toBe(2);
    expect(effectiveStart(7, 5, 9)).toBe(0);
    expect(effectiveStart(7, 3, 0)).toBe(3);
  });

  it("steps by what is showing and holds at both ends", () => {
    expect(stepStart(7, 0, 3, 1)).toBe(3);
    expect(stepStart(7, 3, 3, 1)).toBe(4);
    expect(stepStart(7, 4, 3, 1)).toBe(4);
    expect(stepStart(7, 4, 3, -1)).toBe(1);
    expect(stepStart(7, 1, 3, -1)).toBe(0);
    expect(stepStart(7, 0, 3, -1)).toBe(0);
    // a start past the last full window steps from where the window is drawn
    expect(stepStart(7, 6, 4, -1)).toBe(0);
    expect(stepStart(7, 3, 7, 1)).toBe(0);
  });
});

describe("columnWindowAttrs", () => {
  it("writes each cell's distance from the start and from the last column", () => {
    const { box, col } = columnWindowAttrs(7, 3);
    expect(box).toEqual({ "data-col-count": "|||||||", "data-col-tail": "||||" });
    expect(col(2)).toEqual({ "data-col-offset": "-", "data-col-rest": "||||" });
    expect(col(3)).toEqual({ "data-col-offset": "", "data-col-rest": "|||" });
    expect(col(6)).toEqual({ "data-col-offset": "|||", "data-col-rest": "" });
  });

  it("holds a start outside the axis to it", () => {
    expect(columnWindowAttrs(4, 9).box["data-col-tail"]).toBe("|");
    expect(columnWindowAttrs(4, -1).col(0)["data-col-offset"]).toBe("");
  });

  // The theme's two rules for a band of k columns, spelled out: with k or more
  // columns left from the start, the cells from the start; with fewer, the
  // last k. The same columns effectiveStart names, for every start and count.
  it("the marks the theme reads name exactly the window effectiveStart names", () => {
    for (let count = 1; count <= 16; count++) {
      for (let start = 0; start < count; start++) {
        const { box, col } = columnWindowAttrs(count, start);
        for (let k = 1; k <= 18; k++) {
          const reach = columnTally(k);
          const fromStart = box["data-col-tail"].includes(reach);
          const shown: number[] = [];
          for (let i = 0; i < count; i++) {
            const c = col(i);
            const hidden = fromStart ? c["data-col-offset"] === "-" || c["data-col-offset"].includes(reach) : c["data-col-rest"].includes(reach);
            if (!hidden) shown.push(i);
          }
          const first = effectiveStart(count, start, k);
          const want = Array.from({ length: Math.min(k, count) }, (_, i) => first + i);
          expect(shown, `count ${count} start ${start} k ${k}`).toEqual(want);
          // Previous / Next are drawn only while something is hidden
          expect(box["data-col-count"].includes(columnTally(k + 1))).toBe(count > k);
        }
      }
    }
  });
});

describe("what the controls read and say", () => {
  it("reads the count showing from the theme's custom property", () => {
    expect(readVisibleColumns(" 4")).toBe(4);
    expect(readVisibleColumns("")).toBeNull();
    expect(readVisibleColumns(undefined)).toBeNull();
    expect(readVisibleColumns("0")).toBeNull();
  });

  it("says which columns are showing, of how many", () => {
    const days = ["Mon 14", "Tue 15", "Wed 16", "Thu 17", "Fri 18", "Sat 19", "Sun 20"];
    expect(columnWindowStatus(days, 2, 2, "days")).toBe("Showing Wed 16 to Thu 17 of 7 days");
    expect(columnWindowStatus(days, 2, 1, "days")).toBe("Showing Wed 16 of 7 days");
    expect(columnWindowStatus(days, 6, 3, "days")).toBe("Showing Fri 18 to Sun 20 of 7 days");
    expect(columnWindowStatus(days, 0, 12, "days")).toBe("Showing Mon 14 to Sun 20 of 7 days");
    expect(columnWindowStatus([], 0, 3, "days")).toBe("No days");
  });
});

describe("an axis too long for its preset ever to show whole", () => {
  it("is named from bands + 2 columns; up to bands + 1 shows whole where it fits and is not", () => {
    expect(columnCeilingNote("wide", 9)).toBeNull();
    expect(columnCeilingNote("wide", 10)).toBeNull();
    expect(columnCeilingNote("narrow", 20)).toBeNull();
    expect(columnCeilingNote("wide", 11)).toBe(
      'ColumnWindowBox: a "wide" axis of 11 columns never shows whole (at most 10 columns do, where they fit; a longer axis shows 9 at once); it windows at every width.',
    );
    expect(columnCeilingNote("wide", 14)).toContain("axis of 14 columns never shows whole");
    expect(columnCeilingNote("narrow", 21)).toContain("at most 20 columns do");
  });
});

describe("one set of numbers", () => {
  it("the generated theme rules and the components use the same sizes and presets", () => {
    expect(generator.STACK_SIZES).toEqual([...STACK_SIZES]);
    expect(generator.COLUMN_PRESETS).toEqual(COLUMN_PRESETS);
    expect(generator.CARD_COLUMNS).toEqual(CARD_COLUMNS);
    expect(generator.tally(4)).toBe(columnTally(4));
  });

  it("the family page box's three widths each have a stack size at or under them", () => {
    // max-w-7xl px-4 sm:px-6: 720px at a 768 window, 976 at 1024, 1232 at 1280 (1217 beside a classic scrollbar)
    expect(STACK_SIZES.filter((s) => s * 16 <= 720).at(-1)).toBe(45);
    expect(STACK_SIZES.filter((s) => s * 16 <= 976).at(-1)).toBe(61);
    expect(STACK_SIZES.filter((s) => s * 16 <= 1217).at(-1)).toBe(76);
  });
});
