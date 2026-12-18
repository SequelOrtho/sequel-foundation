/** The container widths, in rem, below which a `data-stack` table draws one card per row. */
export declare const STACK_SIZES: number[];
/** Cards in columns: from this box width in rem, this many cells to a line. */
export declare const CARD_COLUMNS: { from: number; across: number };
/** Column-window presets, in rem: least column width, room held for the columns that always show, bands written. */
export declare const COLUMN_PRESETS: Record<string, { column: number; held: number; bands: number }>;
/** A count as tally marks. */
export declare function tally(n: number): string;
export declare const TABLE_CSS_START: string;
export declare const TABLE_CSS_END: string;
/** The whole generated block of brand/theme.css, markers included. */
export declare function tableCss(): string;
/** `css` with the generated block put between its markers. */
export declare function withTableCss(css: string): string;
