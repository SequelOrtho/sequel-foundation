// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { ApprovedBadge } from "../ui/StatusBadges";
import { isBorderColourClass } from "../ui/status-tone";

// DESIGN-CONVENTIONS §2 "A status pill is outlined in its colour and carries an
// icon" (owner, Mike, 2026-12-06: "yes" to outlining already-coloured pills).
describe("ApprovedBadge", () => {
  const chip = () => {
    const { container } = render(<ApprovedBadge approvedAt="2026-10-21T12:00:00Z" />);
    return container.firstElementChild as HTMLElement;
  };
  const tokens = (el: Element) => el.className.split(/\s+/).filter(Boolean);

  it("is outlined in its own green: one light and one dark border colour, and no ring", () => {
    const t = tokens(chip());
    expect(t).toContain("border");
    expect(t.filter(isBorderColourClass)).toEqual(["border-emerald-600", "dark:border-emerald-500"]);
    expect(t.some((c) => /(^|:)ring-/.test(c))).toBe(false);
  });

  it("keeps its ground and its words, and gives the border's pixel back from the padding", () => {
    const t = tokens(chip());
    for (const c of ["bg-emerald-100", "dark:bg-emerald-900/40", "text-emerald-800", "dark:text-emerald-300", "whitespace-nowrap", "py-px"]) expect(t).toContain(c);
    expect(t).not.toContain("py-0.5");
  });

  it("carries its icon hidden from a screen reader, and its word", () => {
    const el = chip();
    expect(el.querySelector('[aria-hidden]')?.textContent).toBe("✓");
    expect(el.textContent).toContain("Approved");
  });
});
