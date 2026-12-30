import { describe, expect, it } from "vitest";
import { COMBOBOX_PICKED_NAME_COLUMN_CLASS, COMBOBOX_PICKED_ROW_CLASS } from "../ui/SearchCombobox";
import { compileClasses } from "./_tailwind";

// v0.49.3: the chosen card's layout rests on a few utilities. A class Tailwind
// does not know compiles to nothing and fails silently, so each one is checked
// against the real engine for the declaration it is there to make.
//
// What the layout looks like is a browser's call, and vitest has none (jsdom
// draws nothing; the foundation does not depend on Playwright). The browser
// measurements are recorded in docs/claude/lessons-learned-2026-2.md, "Lessons learned (Dec 2026, the
// chosen card in a table cell: v0.49.3)". The one geometric rule a class
// string can carry is pinned here: the name column's basis is its min-content
// width, never a fixed length. A fixed basis (the PR's first `basis-40`) made
// every short name cost 10rem when the browser decided whether Change and
// Clear fit beside it, so "Zed" dropped the links under itself in any box up
// to 272px and in every shrink-to-fit box.
describe("the chosen card's layout classes compile", () => {
  const want: [string, string][] = [
    ["flex-wrap", "flex-wrap: wrap"],
    ["gap-x-2", "column-gap: calc(var(--spacing) * 2)"],
    ["gap-y-1", "row-gap: var(--spacing)"],
    ["min-w-0", "min-width: 0"],
    ["flex-1", "flex: 1"],
    ["basis-[min-content]", "flex-basis: min-content"],
    ["whitespace-normal", "white-space: normal"],
  ];
  it.each(want)("%s compiles to %s", async (token, decl) => {
    expect(`${COMBOBOX_PICKED_ROW_CLASS} ${COMBOBOX_PICKED_NAME_COLUMN_CLASS} whitespace-normal`.split(" ")).toContain(token);
    const rules = await compileClasses([token]);
    const hit = rules.find((r) => r.token === token);
    expect(hit?.decls.map((d) => d.replace(/\s+/g, " "))).toContain(decl);
  });
  it("the name column's basis is intrinsic, not a length", () => {
    const basis = COMBOBOX_PICKED_NAME_COLUMN_CLASS.split(" ").filter((t) => t.startsWith("basis-"));
    expect(basis).toEqual(["basis-[min-content]"]);
  });
});
