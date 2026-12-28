// The counting rules of scripts/floating-save-browser-check.mjs, apart from the
// browser, so `npm test` can hold them (tests/floating-save-check-rules.test.ts):
// the check must never pass what it did not measure.

/** A measured distance under the row that is inside its rule: a number, and not past the row's top edge. Null (not measured) is never clear. */
export const clear = (v) => typeof v === "number" && v <= 0;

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
