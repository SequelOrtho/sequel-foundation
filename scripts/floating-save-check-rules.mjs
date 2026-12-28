// The counting rules of scripts/floating-save-browser-check.mjs, apart from the
// browser, so `npm test` can hold them (tests/floating-save-check-rules.test.ts):
// the check must never pass what it did not measure.

/** A measured distance under the row that is inside its rule: a number, and not past the row's top edge. Null (not measured) is never clear. */
export const clear = (v) => typeof v === "number" && v <= 0;

/** Whether a box read from the page is drawn: it is there and has a height. An element that is on the page but not drawn (display: none) has none. */
export const drawn = (rect) => Boolean(rect) && typeof rect.top === "number" && typeof rect.bottom === "number" && rect.bottom - rect.top > 0;

/** How far a box reaches under the row's top edge, in tenths of a px (negative: clear by that much); null when the box is not drawn, which is "not measured". */
export const under = (rect, barTop) => (drawn(rect) && typeof barTop === "number" ? Math.round((rect.bottom - barTop) * 10) / 10 : null);

/**
 * What the page's raw boxes mean. `raw` is what the check reads in the page:
 * `barTop`, the focused control's box (`control`), one box per id its
 * aria-describedby names (`described`: null where the id finds nothing),
 * the caret's line (`caret`) and the box of `<id>-error` (`error`) with
 * whether the control names it (`errorNamed`).
 *
 * `messageUnder` is null, never a number, unless the control names at least
 * one message and EVERY message it names is drawn. `errorDrawn` is true only
 * for an error that is named and drawn.
 */
export function measured(raw) {
  const described = raw.described ?? [];
  const all = described.length > 0 && described.every(drawn);
  return {
    ...raw,
    controlUnder: under(raw.control, raw.barTop),
    controlTop: drawn(raw.control) ? raw.control.top : null,
    messageUnder: all ? Math.max(...described.map((d) => under(d, raw.barTop))) : null,
    caretUnder: under(raw.caret, raw.barTop),
    caretTop: drawn(raw.caret) ? raw.caret.top : null,
    errorDrawn: raw.errorNamed === true && drawn(raw.error),
  };
}

/**
 * The Tab walk's count, from what was read at each stop: `controlUnder`, the
 * ids the control's aria-describedby names (`describedIds`) and
 * `messageUnder`, which is null when any of those ids found nothing on the
 * page. A stop that names a message counts as left under the row unless that
 * message was measured and is clear; `messagesMeasured` is how many were
 * measured at all, for the check to hold to a minimum.
 */
export function walkTally(stops) {
  const tally = { stops: stops.length, controlsUnder: 0, messagesNamed: 0, messagesMeasured: 0, messagesUnder: 0 };
  for (const m of stops) {
    if (!clear(m.controlUnder)) tally.controlsUnder += 1;
    if (!m.describedIds || m.describedIds.length === 0) continue;
    tally.messagesNamed += 1;
    if (typeof m.messageUnder === "number") tally.messagesMeasured += 1;
    if (!clear(m.messageUnder)) tally.messagesUnder += 1;
  }
  return tally;
}

/** The process's exit code: 1 when a gated row is outside its rule or nothing was gated at all, else 0. Rows marked `info` never gate. */
export function exitCode(rows) {
  const gated = rows.filter((r) => !r.info);
  return gated.length === 0 || gated.some((r) => !r.ok) ? 1 : 0;
}
