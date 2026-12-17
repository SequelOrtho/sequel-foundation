"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  clampStart,
  columnWindowAttrs,
  columnWindowStatus,
  effectiveStart,
  readVisibleColumns,
  stepStart,
  type ColumnBoxAttrs,
  type ColumnCellAttrs,
} from "./column-window";

// The one piece of script in a windowed grid (DESIGN-CONVENTIONS §3 "No table
// scrolls sideways", v0.51.0): which column the window starts on. How many
// columns show is the theme's decision (a band per box width), so nothing is
// measured for the first paint and nothing moves after it; the controls read
// that count back from `--col-visible` when Previous or Next is pressed.
//
//   const days = useColumnWindow({ count: 7, defaultStart: todayIndex });
//   <ColumnWindowBox preset="wide" window={days}>
//     <ColumnWindowControls window={days} axis="days" labels={dayLabels} />
//     <table>… <th {...days.col(i)}>{dayLabels[i]}</th> …</table>
//   </ColumnWindowBox>

export type ColumnWindow = {
  count: number;
  /** The column the window starts on (0 … count − 1). */
  start: number;
  setStart: (start: number) => void;
  /** For the box, when it is not a `<ColumnWindowBox>`. */
  box: ColumnBoxAttrs;
  /** Spread on every cell of column `index`: header rows, body and foot. */
  col: (index: number) => ColumnCellAttrs;
  /** Spread on a cell that always shows beside the row header (a total). Its room goes in the box's `held`. */
  pinned: { "data-col-pinned": "" };
};

const PINNED = { "data-col-pinned": "" } as const;

/**
 * Holds the window's start. Uncontrolled with `defaultStart` (today's column,
 * the newest period), or controlled with `start` + `onStartChange`, which is
 * how a grid remembers it: `const [start, setStart] =
 * useRememberedState("week-2026-12-14.day", todayIndex)`.
 */
export function useColumnWindow(options: { count: number; start?: number; defaultStart?: number; onStartChange?: (start: number) => void }): ColumnWindow {
  const { count, start: controlled, defaultStart = 0, onStartChange } = options;
  const [own, setOwn] = useState(defaultStart);
  const start = clampStart(count, controlled ?? own);
  const isControlled = controlled !== undefined;
  const setStart = useCallback(
    (next: number) => {
      const s = clampStart(count, next);
      if (!isControlled) setOwn(s);
      onStartChange?.(s);
    },
    [count, isControlled, onStartChange],
  );
  return useMemo(() => ({ count, start, setStart, ...columnWindowAttrs(count, start), pinned: PINNED }), [count, start, setStart]);
}

// The outline Button at its small size, spelled out: Button.tsx imports
// next/link, and this file must also load in a page with no Next in it (a
// playbook bundled into one offline file). tests/column-window.test.tsx holds
// the string to `buttonClasses({ variant: "outline", size: "sm" })`.
// `aria-disabled` takes the disabled Button's colours.
export const COLUMN_STEP_BUTTON_CLASS =
  "inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50 focus-visible:ring-offset-2 min-h-9 px-3 py-1.5 text-sm border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800";
export const COLUMN_STEP_OFF_CLASS =
  "aria-disabled:cursor-not-allowed aria-disabled:border-zinc-200 aria-disabled:bg-zinc-100 aria-disabled:text-zinc-500 dark:aria-disabled:border-zinc-700 dark:aria-disabled:bg-zinc-900 dark:aria-disabled:text-zinc-500 dark:aria-disabled:outline-1 dark:aria-disabled:-outline-offset-1 dark:aria-disabled:outline-zinc-700";

/**
 * Previous / Next for a windowed grid, inside its `<ColumnWindowBox>`. The
 * theme draws it only while some column is hidden. `axis` is the plural the
 * buttons and the status name ("days", "periods", "roles"); `labels` has one
 * entry per column, as its header reads.
 *
 * A button at the end of the axis is `aria-disabled`, not `disabled`, so the
 * keyboard focus that just pressed it stays where it is.
 */
export function ColumnWindowControls({ window: win, axis, labels, className }: { window: ColumnWindow; axis: string; labels: readonly string[]; className?: string }) {
  const root = useRef<HTMLDivElement>(null);
  // null: not read yet, or every column shows (the theme then hides this row).
  const [visible, setVisible] = useState<number | null>(null);
  const [said, setSaid] = useState("");

  const read = useCallback(() => (root.current ? readVisibleColumns(getComputedStyle(root.current).getPropertyValue("--col-visible")) : null), []);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => setVisible(read());
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watched = new ResizeObserver(measure);
    watched.observe(el.closest("[data-col-window]") ?? el);
    return () => watched.disconnect();
  }, [read]);

  const { count, start, setStart } = win;
  const from = visible === null ? clampStart(count, start) : effectiveStart(count, start, visible);
  const atStart = from === 0;
  const atEnd = visible !== null && from + visible >= count;

  const step = (direction: -1 | 1) => {
    const k = read() ?? count;
    const next = stepStart(count, start, k, direction);
    if (next === effectiveStart(count, start, k)) return;
    setStart(next);
    setSaid(columnWindowStatus(labels, next, k, axis));
  };

  const button = `${COLUMN_STEP_BUTTON_CLASS} ${COLUMN_STEP_OFF_CLASS}`;
  return (
    <div ref={root} data-col-controls="" className={`relative items-center justify-between gap-2 pb-2 text-sm ${className ?? ""}`}>
      <button type="button" data-col-step="previous" aria-label={`Previous ${axis}`} aria-disabled={atStart || undefined} onClick={() => step(-1)} className={button}>
        Previous
      </button>
      <p data-col-status="" className="min-w-0 text-center text-brand-muted">
        {visible === null ? `${count} ${axis}` : columnWindowStatus(labels, start, visible, axis)}
      </p>
      <button type="button" data-col-step="next" aria-label={`Next ${axis}`} aria-disabled={atEnd || undefined} onClick={() => step(1)} className={button}>
        Next
      </button>
      <span className="sr-only" aria-live="polite">
        {said}
      </span>
    </div>
  );
}
