import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ENTITY_KEYS, type EntityKey } from "../brand/entities";
import { brandColors, type ThemeName } from "../brand/palette";
import { COMBOBOX_ACTIVE_SUBLABEL_INK_CLASS, COMBOBOX_SUBLABEL_INK_CLASS } from "../ui/SearchCombobox";
import { ZINC, contrast } from "./_contrast";

// An option's second line (its sublabel) meets 4.5:1 on the row it is drawn
// on, for every entity in both themes. v0.47.1: a browser accessibility check
// with an arrow key on a row with a sublabel reported `color-contrast`, the
// muted gray on the active row's tint at 4.32:1 (Sequel, light theme).

const THEMES: ThemeName[] = ["light", "dark"];
const THEME_CSS = readFileSync(resolve(__dirname, "../brand/theme.css"), "utf8");

/** The active row's tint in light: bg-blue-50, which the theme maps to the entity's --brand-ramp-50. */
function ramp50(entity: EntityKey): string {
  const selector = entity === "SEQ" ? ":root {" : `:root[data-entity="${entity}"] {`;
  const start = THEME_CSS.indexOf(`\n${selector}`);
  if (start < 0) throw new Error(`no theme block for ${entity}`);
  const block = THEME_CSS.slice(start, THEME_CSS.indexOf("\n}", start));
  const hit = /--brand-ramp-50:\s*(#[0-9a-f]{6})/i.exec(block);
  if (!hit) throw new Error(`no --brand-ramp-50 for ${entity}`);
  return hit[1].toLowerCase();
}

// The grounds, from the classes in ui/SearchCombobox.tsx: the list is
// bg-white / dark:bg-zinc-900, the active row bg-blue-50 / dark:bg-zinc-800.
const ground = (row: "active" | "inactive", theme: ThemeName, entity: EntityKey): string =>
  row === "inactive" ? (theme === "light" ? "#ffffff" : ZINC[900]) : theme === "light" ? ramp50(entity) : ZINC[800];

/** What a class string paints its text in, per theme. Knows the tokens this control uses and no others. */
function ink(classes: string, theme: ThemeName, entity: EntityKey): string {
  const colour = (token: string): string => {
    if (token === "text-brand-muted") return brandColors(theme, entity).muted;
    if (token === "text-zinc-600") return ZINC[600];
    throw new Error(`combobox-contrast: unknown ink token "${token}"`);
  };
  const tokens = classes.split(" ");
  const dark = tokens.filter((t) => t.startsWith("dark:")).map((t) => t.slice(5));
  const light = tokens.filter((t) => !t.includes(":"));
  expect(light, classes).toHaveLength(1);
  expect(dark.length, classes).toBeLessThanOrEqual(1);
  return colour(theme === "dark" && dark.length ? dark[0] : light[0]);
}

describe("the theme facts the checks below stand on", () => {
  it("each entity has its own active tint, and Sequel's is the one the browser measured", () => {
    expect(ramp50("SEQ")).toBe("#e6f6fc");
    expect(new Set(ENTITY_KEYS.map(ramp50)).size).toBe(ENTITY_KEYS.length);
  });
  it("the muted gray alone is under 4.5:1 on Sequel's active tint: why the active row has an ink of its own", () => {
    const was = contrast(brandColors("light", "SEQ").muted, ramp50("SEQ"));
    expect(was.toFixed(2)).toBe("4.32");
  });
});

describe("an option's sublabel meets 4.5:1 on its row", () => {
  for (const entity of ENTITY_KEYS) {
    for (const theme of THEMES) {
      it(`${entity} ${theme}: the active row`, () => {
        const ratio = contrast(ink(COMBOBOX_ACTIVE_SUBLABEL_INK_CLASS, theme, entity), ground("active", theme, entity));
        expect(ratio, `${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      });
      it(`${entity} ${theme}: any other row`, () => {
        const ratio = contrast(ink(COMBOBOX_SUBLABEL_INK_CLASS, theme, entity), ground("inactive", theme, entity));
        expect(ratio, `${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

describe("the active row's ink in the dark theme", () => {
  it("is the muted gray it always was, through a dark: twin that also keeps the contrast rescue off the raw zinc", () => {
    expect(COMBOBOX_ACTIVE_SUBLABEL_INK_CLASS.split(" ")).toContain("dark:text-brand-muted");
    for (const entity of ENTITY_KEYS) expect(ink(COMBOBOX_ACTIVE_SUBLABEL_INK_CLASS, "dark", entity)).toBe(ink(COMBOBOX_SUBLABEL_INK_CLASS, "dark", entity));
  });
});
