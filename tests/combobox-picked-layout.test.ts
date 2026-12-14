import { describe, expect, it } from "vitest";
import { COMBOBOX_PICKED_NAME_COLUMN_CLASS, COMBOBOX_PICKED_ROW_CLASS } from "../ui/SearchCombobox";
import { compileClasses } from "./_tailwind";

// v0.49.3: the chosen card's layout rests on a few utilities. A class Tailwind
// does not know compiles to nothing and fails silently, so each one is checked
// against the real engine for the property it is there to set. Whether the
// result looks right (no paint over Change / Clear in a nowrap cell, the links
// under the name below ~15.5rem, the wide card as before) is a browser's call:
// it was checked in headless Chromium against the compiled theme.
describe("the chosen card's layout classes compile", () => {
  const want: [string, string][] = [
    ["flex-wrap", "flex-wrap"],
    ["gap-x-2", "column-gap"],
    ["gap-y-1", "row-gap"],
    ["min-w-0", "min-width"],
    ["flex-1", "flex"],
    ["basis-40", "flex-basis"],
    ["whitespace-normal", "white-space"],
  ];
  it.each(want)("%s sets %s", async (token, prop) => {
    expect(`${COMBOBOX_PICKED_ROW_CLASS} ${COMBOBOX_PICKED_NAME_COLUMN_CLASS} whitespace-normal`.split(" ")).toContain(token);
    const rules = await compileClasses([token]);
    const hit = rules.find((r) => r.token === token);
    expect(hit?.props).toContain(prop);
  });
});
