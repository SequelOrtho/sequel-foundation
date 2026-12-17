/** The widths a fitted table is checked at: a phone, a tablet, and both sides of `lg`. */
export declare const FIT_WIDTHS: readonly number[];
/** Two narrower windows worth a look: 320 (a 1280px window at 400% zoom) and 360 (a small phone). Not part of FIT_WIDTHS. */
export declare const FIT_WIDTHS_NARROW: readonly number[];
export interface FitResult {
    /** Nothing in the box is drawn past its right edge. */
    inside: boolean;
    /** The box itself does not scroll sideways. */
    box: boolean;
    /** The page does not scroll sideways. */
    page: boolean;
    /** Up to five elements drawn past the box's right edge (`tag.class.class`). */
    overflowing: string[];
}
/** What fitsItsBox answers for a box that fits. */
export declare const FITS: FitResult;
/**
 * The no-sideways-scroll check (DESIGN-CONVENTIONS §3 "No table scrolls
 * sideways"). Run in the page, on the box that holds the table; with
 * Playwright:
 *
 *   expect(await page.getByTestId("proposals-table").evaluate(fitsItsBox)).toEqual(FITS);
 *
 * It is sent to the page as source text, so it reads nothing outside its own body.
 */
export declare function fitsItsBox(el: Element): FitResult;
