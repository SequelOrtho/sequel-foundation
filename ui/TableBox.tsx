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

/** `data-stack`'s value for a stack width (a typed way to write the attribute). */
export function stackSize(size: StackSize): string {
  return String(size);
}

/**
 * The box a stacking table measures itself against (a size container). It
 * takes its width from its parent, never from its table: put it where a
 * block fills the row, not in a shrink-to-fit place (an `inline-flex`, a flex
 * child with no `flex-1`), where it would collapse. It never scrolls.
 */
export function TableBox({ children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} data-table-box="">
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
export function StackCell({ as = "td", label, kind, wrap, children, ...rest }: StackCellProps) {
  const marks = { "data-stack-cell": kind ?? "", ...(wrap ? { "data-stack-wrap": "" } : {}) };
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
