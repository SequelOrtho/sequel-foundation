import { describe, expect, it } from "vitest";
import { clear, drawn, exitCode, measured, under, walkTally } from "../scripts/floating-save-check-rules.mjs";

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
  it("drawn: a box with a height; not a missing one, and not one that is on the page but not drawn", () => {
    expect(drawn({ top: 700, bottom: 716 })).toBe(true);
    expect(drawn(null)).toBe(false);
    expect(drawn(undefined)).toBe(false);
    expect(drawn({ top: 0, bottom: 0 })).toBe(false); // display: none
    expect(under({ top: 700, bottom: 716 }, 740)).toBe(-24);
    expect(under({ top: 0, bottom: 0 }, 740)).toBeNull();
    expect(under(null, 740)).toBeNull();
  });
  describe("measured: what was read is a measurement only if it was drawn", () => {
    const raw = { barTop: 740, control: { top: 660, bottom: 700 }, caret: null, error: null, errorNamed: false };
    const hint = { top: 704, bottom: 716 };
    it("a hint and an error that are drawn: the lower of the two", () => {
      const m = measured({ ...raw, described: [hint, { top: 720, bottom: 760 }], error: { top: 720, bottom: 760 }, errorNamed: true });
      expect(m.messageUnder).toBe(20);
      expect(m.controlUnder).toBe(-40);
      expect(m.errorDrawn).toBe(true);
    });
    it("a zero-height message (on the page, not drawn) gives null, though it would read as clear by the row's whole top", () => {
      const m = measured({ ...raw, described: [hint, { top: 0, bottom: 0 }], error: { top: 0, bottom: 0 }, errorNamed: true });
      expect(m.messageUnder).toBeNull();
      expect(clear(m.messageUnder)).toBe(false);
      expect(m.errorDrawn).toBe(false);
      expect(measured({ ...raw, described: [{ top: 0, bottom: 0 }] }).messageUnder).toBeNull();
    });
    it("a named message that is not on the page gives null; a control that names none has no message", () => {
      expect(measured({ ...raw, described: [hint, null] }).messageUnder).toBeNull();
      expect(measured({ ...raw, described: [] }).messageUnder).toBeNull();
    });
    it("an error that is drawn but not named by the control is not the control's error", () => {
      expect(measured({ ...raw, described: [hint], error: { top: 720, bottom: 732 }, errorNamed: false }).errorDrawn).toBe(false);
    });
    it("a control or a caret that is not drawn is not measured", () => {
      const m = measured({ ...raw, control: { top: 0, bottom: 0 }, described: [hint] });
      expect(m.controlUnder).toBeNull();
      expect(m.controlTop).toBeNull();
      expect(m.caretUnder).toBeNull();
      expect(m.caretTop).toBeNull();
      expect(measured({ ...raw, described: [hint], caret: { top: 750, bottom: 770 } }).caretUnder).toBe(30);
    });
    it("the Tab walk, fed from it, counts a hidden hint as named, not measured, and left under", () => {
      const stop = measured({ ...raw, described: [{ top: 0, bottom: 0 }] });
      expect(walkTally([{ ...stop, describedIds: ["x-hint"] }])).toEqual({ stops: 1, controlsUnder: 0, messagesNamed: 1, messagesMeasured: 0, messagesUnder: 1 });
    });
  });
  it("the exit code: 1 for a row outside its rule, 1 when nothing was gated, 0 otherwise; a reported row never gates", () => {
    expect(exitCode([])).toBe(1);
    expect(exitCode([{ ok: true, info: true }])).toBe(1);
    expect(exitCode([{ ok: true }, { ok: false }])).toBe(1);
    expect(exitCode([{ ok: true }, { ok: true, info: true }])).toBe(0);
  });
});
