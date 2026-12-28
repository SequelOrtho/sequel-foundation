// The mark for a link whose answer is sent as an attachment
// (Content-Disposition: attachment): an export, a file to save. To the top bar
// (ui/NavProgress) such a link looks like any other link inside the
// hub, but no page change follows, so the bar would run to its fail-safe (about
// 15 seconds) after every download. The bar's click listener starts nothing for
// a plain <a> that carries this attribute with exactly this value:
//
//   <a href="/api/export/list" {...NAV_PROGRESS_OFF}>Download Excel</a>
//
// UnsavedLeaveGuard leaves such a link to the browser too, as it does a
// download: the page stays only when the answer is an attachment.
//
// Never on a file the browser shows in the tab (an inline PDF or image): open
// that one in a new tab with target="_blank".
// Never on a <Link> or on a link to a page: it does not stop the bar there, and it does turn off the unsaved-edits question.
//
// Never put `download` on the link for this: a refused download then saves the
// page the person was sent to (the sign-in page) as if it were the file.
//
// No "use client" here, on purpose: a server component can spread this object.
// From a client module it would get a reference, and the spread would add nothing.

export const NAV_PROGRESS_ATTR = "data-nav-progress";

/** Spread on a plain `<a>` whose answer is sent as an attachment (Content-Disposition: attachment), and on no other link. */
export const NAV_PROGRESS_OFF = { [NAV_PROGRESS_ATTR]: "off" } as const;
