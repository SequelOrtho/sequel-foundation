import type { CSSProperties, HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { clampStart, columnCeilingNote, columnWindowAttrs, type ColumnPreset, type StackSize } from "./column-window";

// The markup half of "No table scrolls sideways" (DESIGN-CONVENTIONS §3,
// v0.51.0); the rules are in brand/theme.css. No hook and no "use client":
// every piece here renders in a server component, in a stored-node renderer
// and in a file opened from disk.
//
// A record table that stacks:
//
//   <TableBox>
//     <table data-stack={stackSize(45)} className="w-full text-sm">
//       <thead>…</thead>
//       <tbody>
//         <tr>
//           <StackCell kind="headline">{user.name}</StackCell>
//           <StackCell label="Email" wrap>{user.email}</StackCell>
//           <StackCell kind="actions">…</StackCell>
//         </tr>
//       </tbody>
//     </table>
//   </TableBox>
//
// From 45rem of BOX width it is the table it always was (the label spans are
// not drawn); under it the header row is not drawn and each row is a card
// whose cells show their label, then their value. One DOM in both.
//
// Two opt-ins per table (v0.52.0), both still CSS over the one DOM:
//
//   <TableBox print="table">                       on paper: a table at any page width
//   <table {...stackAttrs(61, { cardColumns: true })}>   cards: cells three across from 36rem of box
//     … <StackCell label="Reason / note" span>      a cell that takes the whole card

/** `data-stack`'s value for a stack width (a typed way to write the attribute). */
export function stackSize(size: StackSize): string {
  return String(size);
}

export type StackAttrs = { "data-stack": string; "data-card-columns"?: "" };

/**
 * The attributes of a stacking `<table>`, to spread on it:
 * `<table {...stackAttrs(61, { cardColumns: true })}>`. `cardColumns` marks
 * the table `data-card-columns`: while it is drawn as cards and its box is
 * 36rem or wider, each card's cells sit three across, with the headline cell
 * and any `<StackCell span>` across the whole card. It does nothing for a
 * stack width of 36 or less. Writing the two attributes by hand is the same.
 */
export function stackAttrs(size: StackSize, opts?: { cardColumns?: boolean }): StackAttrs {
  return { "data-stack": String(size), ...(opts?.cardColumns ? { "data-card-columns": "" as const } : {}) };
}

type TableBoxProps = HTMLAttributes<HTMLDivElement> & {
  /**
   * "table": on paper the box's stacking table is drawn as a table at any
   * page width (header row, no card labels, cells in columns), where it
   * would otherwise follow the page's width like the screen and print as
   * cards on a portrait page. The screen is unchanged. Renders
   * `data-print="table"`. The table has to fit the page as a table: give its
   * free-text cells `wrap` and its columns only the floors they need.
   */
  print?: "table";
};

/**
 * The box a stacking table measures itself against (a size container). It
 * takes its width from its parent, never from its table: put it where a
 * block fills the row, not in a shrink-to-fit place (an `inline-flex`, a flex
 * child with no `flex-1`), where it would collapse. It never scrolls.
 */
export function TableBox({ children, print, ...rest }: TableBoxProps) {
  return (
    <div {...rest} {...(print ? { "data-print": print } : {})} data-table-box="">
      {children}
    </div>
  );
}

type StackCellOwn = {
  /** The column's label, drawn in the cell while the table is stacked. Real text, not generated content. */
  label?: ReactNode;
  /** "headline": the row's name, no label, heavier. "actions": the row's actions, no label, they wrap. */
  kind?: "headline" | "actions";
  /** Free text that may break anywhere (an email, an id, a path), in both modes. */
  wrap?: boolean;
  /**
   * In a table marked for card columns (`stackAttrs(size, { cardColumns: true })`):
   * this cell takes the whole width of the card (a note, a long description).
   * Renders `data-card-span`; it does nothing anywhere else.
   */
  span?: boolean;
  children?: ReactNode;
};
type StackCellProps =
  | (StackCellOwn & { as?: "td" } & Omit<TdHTMLAttributes<HTMLTableCellElement>, "children">)
  | (StackCellOwn & { as: "th" } & Omit<ThHTMLAttributes<HTMLTableCellElement>, "children">);

/**
 * A body cell of a stacking table: a `<td>`, or with `as="th"` the row's
 * header cell (`scope="row"` unless given). Everything else it is passed
 * lands on the cell, so a cell keeps its own classes.
 */
export function StackCell({ as = "td", label, kind, wrap, span, children, ...rest }: StackCellProps) {
  const marks = { "data-stack-cell": kind ?? "", ...(wrap ? { "data-stack-wrap": "" } : {}), ...(span ? { "data-card-span": "" } : {}) };
  const body = (
    <>
      {label != null && label !== false && <span data-cell-label="">{label}</span>}
      {children}
    </>
  );
  if (as === "th") {
    return (
      <th scope="row" {...(rest as ThHTMLAttributes<HTMLTableCellElement>)} {...marks}>
        {body}
      </th>
    );
  }
  return (
    <td {...(rest as TdHTMLAttributes<HTMLTableCellElement>)} {...marks}>
      {body}
    </td>
  );
}

type ColumnWindowBoxProps = Omit<HTMLAttributes<HTMLDivElement>, "style"> & {
  /** How wide a windowed column is at least: `wide` (8rem, chips or controls by day) or `narrow` (4rem). */
  preset: ColumnPreset;
  /** The axis: how many columns it has and which one the window starts on (`useColumnWindow`'s answer, or the page's own numbers). */
  window: { count: number; start: number };
  /**
   * The room of the columns that always show (the row header, plus any pinned
   * column), as a CSS length. Default: the preset's (11rem / 12rem).
   */
  held?: string;
  style?: CSSProperties;
};

/**
 * The box a windowed grid measures itself against (a size container), with
 * the axis written on it for the theme. Holds the grid and its
 * `<ColumnWindowControls>`; never scrolls. Like `TableBox`, it takes its
 * width from its parent.
 */
const noted = new Set<string>();

export function ColumnWindowBox({ preset, window, held, style, children, ...rest }: ColumnWindowBoxProps) {
  // Outside production, once per preset and count: an axis the preset can
  // never show whole still windows (nothing overflows), but it is worth a line.
  // `process` is read behind a typeof: a page bundled with no Next and no
  // define (a playbook opened from disk) has no such global.
  const production = typeof process !== "undefined" && process.env?.NODE_ENV === "production";
  if (!production) {
    const note = columnCeilingNote(preset, window.count);
    if (note && !noted.has(note)) {
      noted.add(note);
      console.warn(note);
    }
  }
  const { box } = columnWindowAttrs(window.count, clampStart(window.count, window.start));
  const css = held ? ({ ...style, "--col-held": held } as CSSProperties) : style;
  return (
    <div {...rest} {...box} data-col-window={preset} style={css}>
      {children}
    </div>
  );
}
