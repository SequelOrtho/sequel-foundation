// The numbers and the arithmetic behind "No table scrolls sideways"
// (DESIGN-CONVENTIONS §3, v0.51.0). Pure, so a server component, the client
// controls and the tests share one definition; the CSS half is generated from
// the same numbers by scripts/table-css.mjs (tests/table-css.test.ts holds the
// two together).

/**
 * The widths a stacking table can switch at, in rem of its BOX (the
 * `<TableBox>`), not of the window: under the width, one card per row; from
 * it, a table. In the family page box (`max-w-7xl px-4 sm:px-6`) 45 is "a
 * table from a 768px window" (720px of content), 61 "from 1024" (976px) and
 * 76 "from 1280" (1232px, 1217px beside a classic scrollbar).
 */
export const STACK_SIZES = [30, 40, 45, 61, 76] as const;
export type StackSize = (typeof STACK_SIZES)[number];

/**
 * Cards in columns (v0.52.0): a stacking table marked `data-card-columns`
 * lays each card's cells out `across` to a line while its box is at least
 * `from` rem wide and still under the table's stack width. A table whose
 * stack width is `from` or less is never drawn that way: by `from` it is
 * already a table.
 */
export const CARD_COLUMNS = { from: 36, across: 3 } as const;

/**
 * Column-window presets, in rem. `column` is the least width a windowed
 * column is given; `held` the room kept for the columns that always show (the
 * row header, a pinned total) unless the box passes its own; `bands` the
 * largest column count the theme writes a band for. An axis of up to
 * `bands + 1` columns shows whole where it fits (from `(bands + 1) * column`
 * of windowed share no band hides anything); a longer axis always windows,
 * at `bands` columns in any wider box, so it can never overflow one.
 */
export const COLUMN_PRESETS = {
  /** Day columns that hold chips or controls. */
  wide: { column: 8, held: 11, bands: 9 },
  /** A number, a short code, one button or one small select per cell. */
  narrow: { column: 4, held: 12, bands: 19 },
} as const;
export type ColumnPreset = keyof typeof COLUMN_PRESETS;

/** A count as tally marks: 3 is "|||", 0 is "". The theme's `[attr*="|||"]` reads "3 or more". */
export function columnTally(n: number): string {
  return "|".repeat(Math.max(0, Math.floor(n)));
}

/** A start index that names a real column: 0 … count − 1 (0 for an empty axis). */
export function clampStart(count: number, start: number): number {
  if (!(count > 0) || !Number.isFinite(start)) return 0;
  return Math.min(Math.max(0, Math.floor(start)), count - 1);
}

/**
 * The first column drawn when `visible` columns fit: the start, pulled back
 * so the window is full at the end of the axis (the theme does the same with
 * `data-col-tail` and `data-col-rest`, with no script).
 */
export function effectiveStart(count: number, start: number, visible: number): number {
  const k = Math.max(1, Math.floor(visible));
  return Math.min(clampStart(count, start), Math.max(0, count - k));
}

/** The start after Previous (−1) or Next (+1): one window's worth, held at both ends. */
export function stepStart(count: number, start: number, visible: number, direction: -1 | 1): number {
  const k = Math.max(1, Math.floor(visible));
  const from = effectiveStart(count, start, k);
  return Math.min(Math.max(0, from + direction * k), Math.max(0, count - k));
}

export type ColumnBoxAttrs = { "data-col-count": string; "data-col-tail": string };
export type ColumnCellAttrs = { "data-col-offset": string; "data-col-rest": string };

/**
 * The attributes the theme reads. `box` goes on the window's box
 * (`<ColumnWindowBox>` writes it), `col(i)` on EVERY cell of column `i`, in
 * the header rows, the body and the foot. A cell with neither attribute (the
 * row header, a pinned total, a band row that spans the table) always shows.
 */
export function columnWindowAttrs(count: number, start: number): { box: ColumnBoxAttrs; col: (index: number) => ColumnCellAttrs } {
  const n = Math.max(0, Math.floor(count));
  const s = clampStart(n, start);
  return {
    box: { "data-col-count": columnTally(n), "data-col-tail": columnTally(n - s) },
    col: (index) => ({
      "data-col-offset": index < s ? "-" : columnTally(index - s),
      "data-col-rest": columnTally(n - 1 - index),
    }),
  };
}

/** The count the theme says is showing (`--col-visible`), or null when every column is. */
export function readVisibleColumns(raw: string | null | undefined): number | null {
  const n = Number.parseInt((raw ?? "").trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** "Showing Wed 16 to Thu 17 of 7 days"; one column reads "Showing Wed 16 of 7 days". */
export function columnWindowStatus(labels: readonly string[], start: number, visible: number, axis: string): string {
  const count = labels.length;
  if (count === 0) return `No ${axis}`;
  const from = effectiveStart(count, start, visible);
  const to = Math.min(count, from + Math.max(1, Math.floor(visible))) - 1;
  const range = to > from ? `${labels[from]} to ${labels[to]}` : labels[from];
  return `Showing ${range} of ${count} ${axis}`;
}

/**
 * A sentence for the console when an axis is too long for its preset ever to
 * show whole (`bands + 2` columns or more), else null. Nothing overflows: the
 * grid windows at every width. It is said so a 14-column `wide` grid that was
 * meant to be whole at desktop is noticed while it is built.
 */
export function columnCeilingNote(preset: ColumnPreset, count: number): string | null {
  const { bands } = COLUMN_PRESETS[preset];
  if (!(count >= bands + 2)) return null;
  return `ColumnWindowBox: a "${preset}" axis of ${count} columns never shows whole (at most ${bands + 1} columns do, where they fit; a longer axis shows ${bands} at once); it windows at every width.`;
}
