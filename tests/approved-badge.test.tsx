// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { act } from "react";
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

  // v0.53.0 (DESIGN-CONVENTIONS §4 "Two kinds of date"; owner, Mike,
  // 2026-12-19, "I will take your recommendations on all 16", item 13). The
  // date was `toLocaleDateString()`: the server's UTC day, then the device's.
  describe("its date", () => {
    const realTz = process.env.TZ;
    afterEach(() => {
      cleanup();
      if (realTz === undefined) delete process.env.TZ;
      else process.env.TZ = realTz;
    });
    const text = (el: React.ReactElement) => (render(el).container.textContent ?? "").replace("✓", "");
    const ZONES = ["UTC", "America/Chicago", "Pacific/Auckland"];

    it.each(ZONES)("is the approval's Central day with the machine in %s", (tz) => {
      process.env.TZ = tz;
      // 6:30 p.m. Central on 31 December: 1 January in UTC and in Auckland.
      expect(text(<ApprovedBadge approvedAt="2027-01-01T00:30:00Z" />)).toBe("Approved · 12/31/2026");
      expect(text(<ApprovedBadge approvedAt={new Date("2027-01-01T05:59:59Z")} />)).toBe("Approved · 12/31/2026");
      expect(text(<ApprovedBadge approvedAt={new Date("2027-01-01T06:00:00Z").getTime()} />)).toBe("Approved · 1/1/2027");
      expect(text(<ApprovedBadge approvedAt="2027-07-01T04:59:00Z" />)).toBe("Approved · 6/30/2027"); // daylight time
      expect(text(<ApprovedBadge approvedAt="2027-07-01T05:00:00Z" />)).toBe("Approved · 7/1/2027");
      expect(text(<ApprovedBadge approvedAt="2026-10-21T12:00:00Z" label="Recorded" />)).toBe("Recorded · 10/21/2026");
    });

    it.each(ZONES)("follows the zone it is handed, with the machine in %s", (tz) => {
      process.env.TZ = tz;
      expect(text(<ApprovedBadge approvedAt="2027-01-01T00:30:00Z" timeZone="Pacific/Auckland" />)).toBe("Approved · 1/1/2027");
      expect(text(<ApprovedBadge approvedAt="2027-01-01T07:30:00Z" timeZone="America/Los_Angeles" />)).toBe("Approved · 12/31/2026");
      expect(text(<ApprovedBadge approvedAt="2027-01-01T00:30:00Z" timeZone="Not/AZone" />)).toBe("Approved · 12/31/2026"); // Central
    });

    it.each(ZONES)("shows a picked day as written, through no zone, with the machine in %s", (tz) => {
      process.env.TZ = tz;
      expect(text(<ApprovedBadge approvedAt="2026-10-20" />)).toBe("Approved · 10/20/2026");
      expect(text(<ApprovedBadge approvedAt="2027-01-01" timeZone="America/Los_Angeles" />)).toBe("Approved · 1/1/2027");
    });

    // Independent review of v0.53.0, F1: a picked day is shown as written
    // however it arrives. Scheduler's time-off badge passed `${day}T12:00:00`
    // (no zone: the server's noon in UTC, the 16th for a browser in Auckland)
    // and the template's showcase `new Date("2026-07-14")` (UTC midnight: the
    // 13th in Central).
    it.each(ZONES)("shows a picked day written as a date-time with no zone as that day, with the machine in %s", (tz) => {
      process.env.TZ = tz;
      expect(text(<ApprovedBadge approvedAt="2026-12-17T12:00:00" />)).toBe("Approved · 12/17/2026");
      expect(text(<ApprovedBadge approvedAt="2026-12-17T12:00" />)).toBe("Approved · 12/17/2026");
      expect(text(<ApprovedBadge approvedAt="2026-12-17T00:00:00.000" />)).toBe("Approved · 12/17/2026");
      expect(text(<ApprovedBadge approvedAt="2026-12-17T23:30:00" timeZone="Pacific/Auckland" />)).toBe("Approved · 12/17/2026");
      expect(text(<ApprovedBadge approvedAt="2026-02-31T12:00:00" />)).toBe("Approved"); // not a day: the word alone
    });

    it.each(ZONES)("shows a picked day kept at exactly UTC midnight as that day, with the machine in %s", (tz) => {
      process.env.TZ = tz;
      expect(text(<ApprovedBadge approvedAt={new Date("2026-07-14")} />)).toBe("Approved · 7/14/2026");
      expect(text(<ApprovedBadge approvedAt={Date.UTC(2026, 6, 14)} />)).toBe("Approved · 7/14/2026");
      expect(text(<ApprovedBadge approvedAt="2026-07-14T00:00:00.000Z" />)).toBe("Approved · 7/14/2026"); // the same Date, sent as JSON
      expect(text(<ApprovedBadge approvedAt={new Date("2026-07-14")} timeZone="America/Los_Angeles" />)).toBe("Approved · 7/14/2026");
    });

    it.each(ZONES)("still reads text with a Z or an offset as an instant in the zone, with the machine in %s", (tz) => {
      process.env.TZ = tz;
      expect(text(<ApprovedBadge approvedAt="2026-12-18T02:15:00Z" />)).toBe("Approved · 12/17/2026");
      expect(text(<ApprovedBadge approvedAt="2026-12-17T20:15:00-06:00" />)).toBe("Approved · 12/17/2026");
      expect(text(<ApprovedBadge approvedAt="2026-12-18T02:15:00+00:00" timeZone="Pacific/Auckland" />)).toBe("Approved · 12/18/2026");
      expect(text(<ApprovedBadge approvedAt="2026-12-17T12:00:00+13:00" />)).toBe("Approved · 12/16/2026"); // noon in Auckland is the evening before in Central
    });

    const drawnAlike = async (badge: React.ReactElement, wanted: string) => {
      process.env.TZ = "UTC"; // the server
      const html = renderToString(badge);
      expect(html).toContain(wanted);
      process.env.TZ = "Pacific/Auckland"; // the browser
      const host = document.createElement("div");
      host.innerHTML = html;
      document.body.appendChild(host);
      const errors: unknown[] = [];
      const realError = console.error;
      console.error = (...args: unknown[]) => errors.push(args);
      try {
        const root = await act(async () => hydrateRoot(host, badge, { onRecoverableError: (e) => errors.push(e) }));
        expect(errors).toEqual([]);
        expect(host.textContent).toContain(`Approved · ${wanted}`);
        await act(async () => root.unmount());
      } finally {
        console.error = realError;
        host.remove();
      }
    };

    it("the server and a browser in another zone draw the same text: no hydration mismatch", async () => {
      await drawnAlike(<ApprovedBadge approvedAt="2027-01-01T00:30:00Z" />, "12/31/2026");
    });

    it("a date-time with no zone, drawn in UTC and hydrated in Auckland, is the same day with no hydration warning", async () => {
      await drawnAlike(<ApprovedBadge approvedAt="2026-12-17T12:00:00" />, "12/17/2026");
    });

    it("a Date at UTC midnight, drawn in UTC and hydrated in Auckland, is the same day with no hydration warning", async () => {
      await drawnAlike(<ApprovedBadge approvedAt={new Date("2026-07-14")} />, "7/14/2026");
    });

    it("a date that cannot be read shows the word alone, never \"Invalid Date\"", () => {
      expect(text(<ApprovedBadge approvedAt="not a date" />)).toBe("Approved");
    });
  });
});
