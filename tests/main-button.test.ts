import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ENTITY_KEYS } from "../brand/entities";
import { brandColors, type ThemeName } from "../brand/palette";
import { buttonClasses } from "../ui/Button";
import { contrast } from "./_contrast";
import { compileClasses } from "./_tailwind";

// The main (primary) Button's colour is a token of its own, so one app can
// turn every main button, the ones the foundation draws itself included, into
// the entity's dark blue with <html data-main-button="navy"> (v0.48.0).

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
/** The declarations of the block with exactly this selector that sets the brand tokens. */
function block(css: string, selector: string): string {
  const at = strip(css)
    .split("}")
    .find((b) => (b.split("{")[0].split(";").pop() ?? "").trim() === selector && b.includes("--brand-"));
  if (!at) throw new Error(`no ${selector} block`);
  return at.split("{")[1];
}

for (const file of ["brand/theme.css", "brand/tokens.css"]) {
  describe(`${file}: the main button tokens`, () => {
    const css = readFileSync(file, "utf8");

    it("default to the entity's primary and its hover shade", () => {
      const root = block(css, ":root");
      expect(root).toMatch(/--brand-button:\s*var\(--brand-primary\);/);
      expect(root).toMatch(/--brand-button-hover:\s*var\(--brand-primary-600\);/);
    });

    it("turn navy only under data-main-button", () => {
      const on = block(css, ':root[data-main-button="navy"]');
      expect(on).toMatch(/--brand-button:\s*var\(--brand-navy\);/);
      expect(on).toMatch(/--brand-button-hover:\s*var\(--brand-navy-muted\);/);
      // Nothing else in that block: the switch changes two tokens.
      expect(on.split(";").filter((d) => d.trim()).length).toBe(2);
    });

    // An entity or dark block that restated them would tie with the switch
    // (equal specificity) and win or lose by source order.
    it("are declared in those two blocks and nowhere else", () => {
      expect(strip(css).match(/--brand-button:/g)).toHaveLength(2);
      expect(strip(css).match(/--brand-button-hover:/g)).toHaveLength(2);
    });
  });
}

describe("the primary Button", () => {
  it("is drawn from the tokens, and the engine emits both utilities", async () => {
    const classes = buttonClasses({ variant: "primary" }).split(" ");
    expect(classes).toContain("bg-brand-button");
    expect(classes).toContain("hover:bg-brand-button-hover");
    expect(classes).not.toContain("bg-brand");
    const rules = await compileClasses(["bg-brand-button", "hover:bg-brand-button-hover"]);
    for (const token of ["bg-brand-button", "hover:bg-brand-button-hover"]) {
      expect(rules.find((r) => r.token === token)?.props, token).toContain("background-color");
    }
  });

  for (const entity of ENTITY_KEYS) {
    for (const theme of ["light", "dark"] as ThemeName[]) {
      it(`${entity} ${theme}: its label reads at 4.5:1 on the navy fill and hover`, () => {
        const c = brandColors(theme, entity);
        const label = theme === "light" ? "#ffffff" : "#18181b";
        expect(contrast(c.navy, label)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.navyMuted, label)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  // A second spelling of the main button's look would not follow the switch.
  it("has no hand-rolled copy: no source pairs bg-brand with a white label", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) {
          if (!["node_modules", "tests", ".git", "docs"].includes(e.name)) walk(p);
        } else if (/\.tsx?$/.test(p)) {
          readFileSync(p, "utf8").split("\n").forEach((line, i) => {
            if (/(^|[\s"'`])bg-brand(?=[\s"'`])/.test(line) && /\btext-white\b/.test(line)) hits.push(`${p}:${i + 1}`);
          });
        }
      }
    };
    walk(".");
    expect(hits).toEqual([]);
  });
});
