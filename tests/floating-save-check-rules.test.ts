import { describe, expect, it } from "vitest";
import { clear, exitCode, walkTally } from "../scripts/floating-save-check-rules.mjs";

// The browser check (`npm run check:browser`, not part of `npm test`) must not
// pass what it did not measure. Its counting is here so that `npm test` holds
// that rule.
describe("the browser check's counting", () => {
  it("clear: a number at or above the row's top edge; never what was not measured", () => {
    expect(clear(-8)).toBe(true);
    expect(clear(0)).toBe(true);
    expect(clear(0.5)).toBe(false);
    expect(clear(null)).toBe(false);
    expect(clear(undefined)).toBe(false);
  });
  it("the Tab walk counts a named message that is not on the page as left under the row, and not as measured", () => {
    const stops = [
      { controlUnder: -48, describedIds: ["a-hint"], messageUnder: -8 },
      { controlUnder: -48, describedIds: ["b-hint", "missing"], messageUnder: null },
      { controlUnder: -8, describedIds: ["c-hint"], messageUnder: 12 },
      { controlUnder: -20, describedIds: [], messageUnder: null },
      { controlUnder: 4, describedIds: [], messageUnder: null },
    ];
    expect(walkTally(stops)).toEqual({ stops: 5, controlsUnder: 1, messagesNamed: 3, messagesMeasured: 2, messagesUnder: 2 });
  });
  it("a walk with every message measured and clear leaves none under", () => {
    const stops = Array.from({ length: 4 }, () => ({ controlUnder: -30, describedIds: ["x"], messageUnder: -8 }));
    expect(walkTally(stops)).toEqual({ stops: 4, controlsUnder: 0, messagesNamed: 4, messagesMeasured: 4, messagesUnder: 0 });
  });
  it("a control that was not measured counts as under the row", () => {
    expect(walkTally([{ controlUnder: null, describedIds: [], messageUnder: null }]).controlsUnder).toBe(1);
  });
  it("the exit code: 1 for a row outside its rule, 1 when nothing was gated, 0 otherwise; a reported row never gates", () => {
    expect(exitCode([])).toBe(1);
    expect(exitCode([{ ok: true, info: true }])).toBe(1);
    expect(exitCode([{ ok: true }, { ok: false }])).toBe(1);
    expect(exitCode([{ ok: true }, { ok: true, info: true }])).toBe(0);
  });
});
