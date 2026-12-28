// The mark for a link that answers with a file (an export, an attachment). To
// the top bar (ui/NavProgress) such a link looks like any other link inside the
// hub, but no page change follows, so the bar would run to its fail-safe (about
// 15 seconds) after every download. The bar's click listener starts nothing for
// a plain <a> that carries this attribute with exactly this value:
//
//   <a href="/api/export/list" {...NAV_PROGRESS_OFF}>Download Excel</a>
//
// UnsavedLeaveGuard leaves such a link to the browser too, as it does a download.
//
// Never put `download` on the link for this: a refused download then saves the
// page the person was sent to (the sign-in page) as if it were the file.
//
// No "use client" here, on purpose: a server component can spread this object.
// From a client module it would get a reference, and the spread would add nothing.

export const NAV_PROGRESS_ATTR = "data-nav-progress";

/** Spread on a plain `<a>` whose address answers with a file. */
export const NAV_PROGRESS_OFF = { [NAV_PROGRESS_ATTR]: "off" } as const;
