// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LANDING_BAND_GROUND_CLASS, LANDING_BAND_INK_CLASS, LANDING_MARK_MAX, LANDING_STAT_MAX, Landing, LandingBand, LandingCard, LandingCardGrid, type LandingCardProps } from "../ui/LandingPage";
import { isTextColourClass } from "../ui/status-tone";

afterEach(cleanup);

// The landing band and cards, lifted from the Scheduler Hub's chooser. They
// draw what they are handed: every optional part is checked on and off.

const tokens = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

const FULL: LandingCardProps = {
  icon: "calendar",
  title: "Provider & Room Scheduling",
  href: "/provider-home",
  description: "Clinic, OR and call schedules for providers and rooms.",
  stats: [
    { label: "Open requests", value: 12 },
    { label: "Uncovered sessions", value: 3, alert: true },
  ],
  weekLabel: "Nov 30 – Dec 6",
  waiting: { count: 4, href: "/approvals" },
  shortcuts: [
    { href: "/master", label: "Master Schedule" },
    { href: "/me", label: "My Schedule" },
    { href: "/approvals", label: "Approvals" },
  ],
  mark: { label: "Your Current Role", explained: "The role you have in focus belongs to this scheduler" },
};
const BARE: LandingCardProps = { icon: "users", title: "Team Scheduling", href: "/team", description: "Shifts for clinic and hospital teams." };

const page = (cards: LandingCardProps[] = [FULL, BARE]) => (
  <Landing>
    <LandingBand hubName="Sequel Scheduler Hub" greeting="Good Morning, Dana" heading="Choose a Scheduler" dateLine="Sunday, December 6, 2026" sentence="Choose where you want to work." />
    <LandingCardGrid>
      {cards.map((c) => (
        <LandingCard key={c.title} {...c} />
      ))}
    </LandingCardGrid>
  </Landing>
);
const card = (name: string) => screen.getByRole("region", { name });

describe("LandingBand", () => {
  it("shows the hub's name, the greeting, the heading, the date and the sentence", () => {
    render(page());
    const band = document.querySelector("[data-landing-band]")!;
    expect([...band.querySelectorAll("p, h1")].map((el) => el.textContent)).toEqual([
      "Sequel Scheduler Hub",
      "Good Morning, Dana",
      "Choose a Scheduler",
      "Sunday, December 6, 2026",
      "Choose where you want to work.",
    ]);
    expect(band.querySelector("[data-landing-greeting]")?.textContent).toBe("Good Morning, Dana");
  });

  it("greets Welcome when no greeting is given, and leaves the date and the sentence out when there are none", () => {
    render(<LandingBand hubName="Audit Hub" heading="Where to Next" />);
    const band = document.querySelector("[data-landing-band]")!;
    expect([...band.querySelectorAll("p, h1")].map((el) => el.textContent)).toEqual(["Audit Hub", "Welcome", "Where to Next"]);
    cleanup();
    render(<LandingBand hubName="Audit Hub" heading="Where to Next" dateLine="" sentence="" />);
    expect(document.querySelectorAll("[data-landing-band] p")).toHaveLength(2);
  });

  it("a sentence that came out false (a condition && words) leaves no empty paragraph", () => {
    const show = false as boolean;
    render(<LandingBand hubName="Audit Hub" heading="Where to Next" sentence={show && "Choose where you want to work."} />);
    expect(document.querySelectorAll("[data-landing-band] p")).toHaveLength(2);
  });

  it("the page has one h1, the band's heading; card titles are h2", () => {
    render(page());
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Choose a Scheduler"]);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([FULL.title, BARE.title]);
  });

  it("holds nothing to click or tab to", () => {
    render(page());
    expect(document.querySelector("[data-landing-band]")!.querySelectorAll("a, button, [tabindex]")).toHaveLength(0);
  });

  it("its ground is the entity's navy running to its brand colour, with a solid navy under it", () => {
    render(page());
    const cls = tokens(document.querySelector("[data-landing-band]"));
    expect(LANDING_BAND_GROUND_CLASS).toBe("bg-brand-navy bg-linear-to-br from-brand-navy to-brand-600");
    for (const t of LANDING_BAND_GROUND_CLASS.split(" ")) expect(cls).toContain(t);
  });

  it("every line of words carries the band's ink and its dark twin, and no other text colour", () => {
    render(page());
    expect(LANDING_BAND_INK_CLASS).toBe("text-white dark:text-zinc-900");
    const band = document.querySelector("[data-landing-band]")!;
    for (const el of [band, ...band.querySelectorAll("p, h1")]) {
      expect(tokens(el).filter(isTextColourClass), el.textContent ?? "").toEqual(["text-white", "dark:text-zinc-900"]);
    }
    // The ring is decoration, hidden from readers, and never under a pointer.
    const ring = band.querySelector("span[aria-hidden='true']")!;
    expect(tokens(ring)).toEqual(expect.arrayContaining(["pointer-events-none", "hidden", "lg:block", "border-white/10", "dark:border-zinc-900/10"]));
  });

  it("takes no className: a caller's colour could lose to the stylesheet's order without a word", () => {
    // @ts-expect-error className is not a prop of the band
    render(<LandingBand hubName="Hub" heading="Home" className="bg-red-500" />);
    expect(tokens(document.querySelector("[data-landing-band]"))).not.toContain("bg-red-500");
  });
});

describe("LandingCard", () => {
  it("is a region named by its title, with an icon the title speaks for", () => {
    render(page());
    for (const c of [FULL, BARE]) {
      const region = card(c.title);
      expect(region.tagName).toBe("SECTION");
      const svg = region.querySelector("svg")!;
      expect(svg.getAttribute("data-tile-icon")).toBe(c.icon);
      expect(svg.getAttribute("aria-hidden")).toBe("true");
      expect(svg.parentElement?.getAttribute("aria-hidden")).toBe("true");
    }
    // Two cards never share a title id.
    const ids = screen.getAllByRole("heading", { level: 2 }).map((h) => h.id);
    expect(new Set(ids).size).toBe(2);
  });

  it("with every part: each link has the href it was given, in reading order", () => {
    render(page([FULL]));
    const links = within(card(FULL.title)).getAllByRole("link").map((a) => [a.textContent?.replace(/\s*→$/, "").trim(), a.getAttribute("href")]);
    expect(links).toEqual([
      [FULL.title, "/provider-home"],
      ["44 items waiting for you", "/approvals"], // the badge's "4", hidden from readers, then the words
      ["Master Schedule", "/master"],
      ["My Schedule", "/me"],
      ["Approvals", "/approvals"],
      [`Open ${FULL.title}`, "/provider-home"],
    ]);
    expect(screen.getByRole("link", { name: FULL.title }).getAttribute("href")).toBe("/provider-home");
    expect(screen.getByRole("link", { name: "4 items waiting for you" }).getAttribute("href")).toBe("/approvals");
    expect(screen.getByRole("link", { name: `Open ${FULL.title}` }).getAttribute("href")).toBe("/provider-home");
    expect(screen.getByRole("navigation", { name: `${FULL.title} shortcuts` })).toBeTruthy();
    // No interactive element sits inside another.
    expect(document.querySelector("a a, a button, button a")).toBeNull();
  });

  it("with only what is required: a title link, a description and the Open button, nothing else", () => {
    render(page([BARE]));
    const region = card(BARE.title);
    expect(within(region).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      [BARE.title, "/team"],
      [`Open ${BARE.title}`, "/team"],
    ]);
    expect(region.textContent).toContain("Shifts for clinic and hospital teams.");
    expect(region.querySelector("[data-landing-stats], [data-landing-waiting], [data-landing-mark], nav, h3, dl")).toBeNull();
  });

  it.each([null, undefined, []] as const)("stats, waiting, shortcuts and mark given as %s are simply not there", (none) => {
    render(page([{ ...BARE, stats: none, shortcuts: none, waiting: none === undefined ? undefined : null, mark: none === undefined ? undefined : null }]));
    expect(card(BARE.title).querySelector("[data-landing-stats], [data-landing-waiting], [data-landing-mark], nav")).toBeNull();
  });

  describe("the numbers", () => {
    const stats = () => [...document.querySelectorAll("[data-landing-stats] dl > div")].map((d) => [d.querySelector("dt")!.textContent, d.querySelector("dd")!.textContent]);

    it("show under This week and the week's dates, each a label and a value", () => {
      render(page([FULL]));
      expect(within(card(FULL.title)).getByRole("heading", { level: 3, name: "This week · Nov 30 – Dec 6" })).toBeTruthy();
      expect(stats()).toEqual([
        ["Open requests", "12"],
        ["⚠ Uncovered sessions, needs attention", "3"],
      ]);
    });

    it("the heading stands without a week label, and takes other words", () => {
      render(page([{ ...FULL, weekLabel: undefined }]));
      expect(screen.getByRole("heading", { level: 3, name: "This week" })).toBeTruthy();
      cleanup();
      render(page([{ ...FULL, statsTitle: "Today", weekLabel: undefined }]));
      expect(screen.getByRole("heading", { level: 3, name: "Today" })).toBeTruthy();
    });

    it("a number that could not be read is left out, and its neighbours stay", () => {
      render(page([{ ...FULL, stats: [{ label: "Open requests", value: null }, { label: "Shifts", value: 0 }, { label: "Swaps" }, { label: "Bad", value: Number.NaN }, { label: "Negative", value: -1 }] }]));
      expect(stats()).toEqual([["Shifts", "0"]]);
    });

    it("no readable number at all: the card shows without the block, heading included", () => {
      render(page([{ ...FULL, stats: [{ label: "Open requests", value: null }, { label: "Swaps" }] }]));
      const region = card(FULL.title);
      expect(region.querySelector("[data-landing-stats]")).toBeNull();
      expect(within(region).queryByText(/This week/)).toBeNull();
      // The rest of the card is whole.
      expect(within(region).getByRole("link", { name: `Open ${FULL.title}` })).toBeTruthy();
      expect(within(region).getByRole("navigation")).toBeTruthy();
    });

    it("three at most, the first three readable", () => {
      expect(LANDING_STAT_MAX).toBe(3);
      render(page([{ ...FULL, stats: [{ label: "A", value: 1 }, { label: "B", value: null }, { label: "C", value: 3 }, { label: "D", value: 4 }, { label: "E", value: 5 }] }]));
      expect(stats()).toEqual([
        ["A", "1"],
        ["C", "3"],
        ["D", "4"],
      ]);
    });

    it("are set in tabular figures, with thousands grouped", () => {
      render(page([{ ...FULL, stats: [{ label: "Visits", value: 12345 }], waiting: { count: 1200, href: "/q" } }]));
      const dd = document.querySelector("[data-landing-stats] dd")!;
      expect(dd.textContent).toBe("12,345");
      expect(tokens(dd)).toContain("tabular-nums");
      const badge = document.querySelector("[data-landing-waiting] span")!;
      expect(badge.textContent).toBe("1,200");
      expect(tokens(badge)).toContain("tabular-nums");
    });

    // Owner, 2026-12-09: "Group thousands in the shared card's default waiting
    // words for every hub". The badge already grouped; the words beside it did not.
    it("the default waiting words group thousands as the badge does, in the single line and in a list", () => {
      const { unmount } = render(page([{ ...FULL, waiting: { count: 1500, href: "/q" } }]));
      const single = document.querySelector<HTMLAnchorElement>("[data-landing-waiting]")!;
      expect(single.querySelector("span")!.textContent).toBe("1,500");
      expect(single.textContent).toBe("1,5001,500 items waiting for you");
      expect(screen.getByRole("link", { name: "1,500 items waiting for you" }).getAttribute("href")).toBe("/q");
      unmount();
      render(page([{ ...FULL, waiting: [{ count: 1500, href: "/a" }, { count: 2400, href: "/b", label: "decisions waiting for you" }] }]));
      expect(screen.getByRole("link", { name: "1,500 items waiting for you" }).getAttribute("href")).toBe("/a");
      // A hub's own words are the hub's: only the number put in front of them is grouped, as before.
      expect(screen.getByRole("link", { name: "2,400 decisions waiting for you" }).getAttribute("href")).toBe("/b");
    });

    it("a hub's own label on the single line is left exactly as given, whatever the count", () => {
      render(page([{ ...FULL, waiting: { count: 1500, href: "/q", label: "1500 requests to decide" } }]));
      expect(screen.getByRole("link", { name: "1500 requests to decide" }).getAttribute("href")).toBe("/q");
    });

    it("an alert number has a glyph hidden from readers beside its label, and one colour of each kind", () => {
      render(page([FULL]));
      const [plain, alert] = [...document.querySelectorAll("[data-landing-stats] dl > div")];
      expect(alert.querySelector("dt span")?.getAttribute("aria-hidden")).toBe("true");
      expect(plain.querySelector("dt span")).toBeNull();
      // Never colour and a hidden glyph alone: the state is in the label's words for a screen reader.
      expect(alert.querySelector("dt .sr-only")?.textContent).toBe(", needs attention");
      expect(alert.querySelector("dt")?.textContent).toBe("⚠ Uncovered sessions, needs attention");
      expect(plain.querySelector("dt .sr-only")).toBeNull();
      // Replaced, never appended: one light and one dark colour per element.
      for (const box of [plain, alert]) {
        for (const el of [box.querySelector("dt")!, box.querySelector("dd")!]) {
          const colours = tokens(el).filter(isTextColourClass);
          expect(colours.filter((c) => !c.startsWith("dark:")).length, el.className).toBe(1);
          expect(colours.filter((c) => c.startsWith("dark:")).length, el.className).toBeLessThanOrEqual(1);
        }
        expect(tokens(box).filter((c) => /^border-(zinc|red)-/.test(c))).toHaveLength(1);
      }
    });
  });

  describe("the waiting line", () => {
    it.each([0, -1, 1.5, Number.NaN])("is hidden at %s", (count) => {
      render(page([{ ...FULL, waiting: { count, href: "/approvals" } }]));
      expect(document.querySelector("[data-landing-waiting]")).toBeNull();
      expect(screen.queryByText(/waiting for you/)).toBeNull();
    });

    it("says one item, links to the queue, and hides the badge's copy of the number from readers", () => {
      render(page([{ ...FULL, waiting: { count: 1, href: "/team/requests" } }]));
      const link = screen.getByRole("link", { name: "1 item waiting for you" });
      expect(link.getAttribute("href")).toBe("/team/requests");
      expect(link.querySelector("span")?.getAttribute("aria-hidden")).toBe("true");
    });

    it("takes the hub's own words", () => {
      render(page([{ ...FULL, waiting: { count: 2, href: "/approvals", label: "2 requests to approve" } }]));
      expect(screen.getByRole("link", { name: "2 requests to approve" }).getAttribute("href")).toBe("/approvals");
    });
  });

  // v0.47.0: one line or a list, and a line of words for a count that cannot be shown.
  describe("the waiting line, one or a list", () => {
    const BADGE = "inline-flex min-w-6 shrink-0 items-center justify-center rounded-full bg-brand-danger px-1.5 text-xs font-bold tabular-nums text-white dark:text-zinc-900";
    const LINK = "rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand inline-flex min-h-6 items-center gap-2 text-sm font-medium text-brand-navy hover:underline";

    it("a single line is the markup of v0.46.4: a bare paragraph, one link, no list and no aria-label", () => {
      render(page([FULL]));
      const link = document.querySelector("[data-landing-waiting]")!;
      expect(link.parentElement!.outerHTML).toBe(`<p><a data-landing-waiting="true" class="${LINK}" href="/approvals"><span aria-hidden="true" class="${BADGE}">4</span>4 items waiting for you</a></p>`);
      expect(card(FULL.title).querySelector("[data-landing-waiting-lines], ul:not(nav ul)")).toBeNull();
    });

    it("a list of two draws two links, each to its own queue with its own number", () => {
      render(
        page([
          {
            ...FULL,
            waiting: [
              { count: 3, href: "/team/requests?mine=1", label: "decisions waiting for you" },
              { count: 12, href: "/team/swaps" },
            ],
          },
        ]),
      );
      const list = card(FULL.title).querySelector("[data-landing-waiting-lines]")!;
      expect(list.tagName).toBe("UL");
      const links = [...list.querySelectorAll<HTMLAnchorElement>("li > a[data-landing-waiting]")];
      expect(links.map((a) => a.getAttribute("href"))).toEqual(["/team/requests?mine=1", "/team/swaps"]);
      // The badge is hidden from readers; with the hub's own words the name is "count + label".
      expect(links.map((a) => a.querySelector("span")!.textContent)).toEqual(["3", "12"]);
      for (const a of links) expect(a.querySelector("span")!.getAttribute("aria-hidden")).toBe("true");
      expect(screen.getByRole("link", { name: "3 decisions waiting for you" }).getAttribute("href")).toBe("/team/requests?mine=1");
      // Without its own words the line is waitingWords, which already carries the number: said once.
      expect(screen.getByRole("link", { name: "12 items waiting for you" }).getAttribute("href")).toBe("/team/swaps");
      expect(links[1].hasAttribute("aria-label")).toBe(false);
      // The single-line paragraph is not drawn as well.
      expect(card(FULL.title).querySelectorAll("[data-landing-waiting]")).toHaveLength(2);
      // The lines come after the numbers and before the shortcuts.
      const order = [...card(FULL.title).children].map((el) => (el.hasAttribute("data-landing-stats") ? "stats" : el.hasAttribute("data-landing-waiting-lines") ? "lines" : el.tagName === "NAV" ? "nav" : ""));
      expect(order.filter(Boolean)).toEqual(["stats", "lines", "nav"]);
    });

    it("a count that cannot be shown (null) with the hub's words: a ? badge hidden from readers, the words, and no number", () => {
      render(
        page([
          {
            ...FULL,
            waiting: [
              { count: 2, href: "/team/requests", label: "decisions waiting for you" },
              { count: null, href: "/team/swaps", label: "Swaps may be waiting for you" },
            ],
          },
        ]),
      );
      const link = screen.getByRole("link", { name: "Swaps may be waiting for you" });
      expect(link.getAttribute("href")).toBe("/team/swaps");
      const badge = link.querySelector("span")!;
      expect(badge.textContent).toBe("?");
      expect(badge.getAttribute("aria-hidden")).toBe("true");
      expect(badge.hasAttribute("data-landing-waiting-unknown")).toBe(true);
      // Outlined, not the red fill: one border colour and its dark twin, no danger ground.
      expect(tokens(badge)).toEqual(expect.arrayContaining(["border", "border-zinc-500", "text-zinc-700", "dark:text-zinc-200"]));
      // One border colour, the same in both themes (zinc-400 on white was 2.6:1).
      expect(tokens(badge).filter((t) => /border-zinc-/.test(t))).toEqual(["border-zinc-500"]);
      expect(tokens(badge)).not.toContain("bg-brand-danger");
      expect(link.textContent).toBe("?Swaps may be waiting for you");
      expect(link.textContent).not.toMatch(/\d/);
      expect(link.hasAttribute("aria-label")).toBe(false);
    });

    it("the single form takes the words-only line too, in its bare paragraph", () => {
      render(page([{ ...FULL, waiting: { count: null, href: "/approvals", label: "Requests may be waiting for you" } }]));
      const link = screen.getByRole("link", { name: "Requests may be waiting for you" });
      expect(link.parentElement!.tagName).toBe("P");
      expect(link.querySelector("span")!.textContent).toBe("?");
      expect(card(FULL.title).querySelector("[data-landing-waiting-lines]")).toBeNull();
    });

    it("nothing to say draws nothing: a null count without words, zero, an unreadable number, an empty list", () => {
      const none: LandingCardProps["waiting"][] = [
        { count: null, href: "/q" },
        { count: null, href: "/q", label: "  " },
        [],
        [
          { count: 0, href: "/a", label: "decisions waiting for you" },
          { count: null, href: "/b" },
          { count: Number.NaN, href: "/c" },
          { count: -2, href: "/d", label: "swaps" },
        ],
      ];
      for (const waiting of none) {
        render(page([{ ...FULL, waiting }]));
        expect(document.querySelector("[data-landing-waiting], [data-landing-waiting-lines], [data-landing-waiting-unknown]")).toBeNull();
        expect(screen.queryByText("?")).toBeNull();
        cleanup();
      }
    });

    it.each(["", "   ", "\n\t"])("a list line whose label is blank (%j) reads waitingWords: its link is never without a name", (label) => {
      render(page([{ ...FULL, waiting: [{ count: 3, href: "/a", label }, { count: null, href: "/b", label }] }]));
      const links = [...document.querySelectorAll<HTMLAnchorElement>("[data-landing-waiting-lines] a")];
      // The numbered line falls back to the default words; the null-count line has nothing to say and is not drawn.
      expect(links.map((a) => a.getAttribute("href"))).toEqual(["/a"]);
      expect(screen.getByRole("link", { name: "3 items waiting for you" })).toBe(links[0]);
      expect(links[0].textContent).toBe("33 items waiting for you"); // the hidden badge's "3", then the words
      expect(links[0].hasAttribute("aria-label")).toBe(false);
      for (const a of within(card(FULL.title)).getAllByRole("link")) expect((a.getAttribute("aria-label") ?? a.textContent ?? "").trim()).not.toMatch(/^\d*$/);
    });

    it("the single form with a blank label is left as v0.46.4 drew it", () => {
      // Engineering choice: this path's markup stays byte-for-byte main's for every input a caller can pass today.
      render(page([{ ...FULL, waiting: { count: 3, href: "/a", label: "" } }]));
      const link = document.querySelector("[data-landing-waiting]")!;
      expect(link.parentElement!.outerHTML).toBe(`<p><a data-landing-waiting="true" class="${LINK}" href="/a"><span aria-hidden="true" class="${BADGE}">3</span></a></p>`);
    });

    it("a list keeps its readable lines and drops the rest; a list of one is still a list", () => {
      render(
        page([
          {
            ...FULL,
            waiting: [
              { count: 0, href: "/a", label: "decisions waiting for you" },
              { count: 1200, href: "/b", label: "swaps waiting for you" },
            ],
          },
        ]),
      );
      const links = document.querySelectorAll("[data-landing-waiting-lines] a");
      expect(links).toHaveLength(1);
      expect(screen.getByRole("link", { name: "1,200 swaps waiting for you" }).getAttribute("href")).toBe("/b"); // grouped, as the badge is
    });
  });

  describe("shortcuts", () => {
    it("are capped at three, in the order given", () => {
      render(page([{ ...FULL, shortcuts: [...FULL.shortcuts!, { href: "/reports", label: "Reports" }, { href: "/admin", label: "Administration" }] }]));
      const nav = screen.getByRole("navigation", { name: `${FULL.title} shortcuts` });
      expect(within(nav).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/master", "/me", "/approvals"]);
      expect(screen.queryByText("Reports")).toBeNull();
      expect(within(nav).getByRole("heading", { level: 3, name: "Go straight to" })).toBeTruthy();
    });

    it("the arrow is decoration: a link is named by its label alone", () => {
      render(page([FULL]));
      expect(screen.getByRole("link", { name: "Master Schedule" }).getAttribute("href")).toBe("/master");
      expect(screen.getByRole("link", { name: "Master Schedule" }).querySelector("span")?.getAttribute("aria-hidden")).toBe("true");
    });
  });

  describe("the Open button", () => {
    it("is a link styled as the primary Button, named Open and the title", () => {
      render(page([BARE]));
      const open = screen.getByRole("link", { name: "Open Team Scheduling" });
      expect(open.getAttribute("href")).toBe("/team");
      expect(tokens(open)).toEqual(expect.arrayContaining(["bg-brand-button", "hover:bg-brand-button-hover", "text-white", "dark:text-zinc-900", "min-h-11", "focus-visible:ring-2"]));
    });

    it("takes its own label and destination", () => {
      render(page([{ ...BARE, open: { label: "Go to Team Home", href: "/team/home" } }]));
      expect(screen.getByRole("link", { name: "Go to Team Home" }).getAttribute("href")).toBe("/team/home");
      expect(screen.getByRole("link", { name: BARE.title }).getAttribute("href")).toBe("/team");
    });
  });

  describe("the mark", () => {
    it("the check is hidden from readers and the words carry the meaning", () => {
      render(page([FULL, BARE]));
      const marks = document.querySelectorAll("[data-landing-mark]");
      expect(marks).toHaveLength(1);
      const mark = marks[0];
      expect(card(FULL.title).contains(mark)).toBe(true);
      const check = mark.querySelector("span")!;
      expect(check.textContent).toBe("✓");
      expect(check.getAttribute("aria-hidden")).toBe("true");
      expect(mark.textContent).toContain("Your Current Role");
      expect(mark.getAttribute("title")).toBe(FULL.mark!.explained);
      expect(mark.querySelector(".sr-only")?.textContent).toBe(`. ${FULL.mark!.explained}.`);
      expect(tokens(mark)).toContain("whitespace-nowrap");
    });

    it("has no words of its own: the hub says what its data can back", () => {
      render(page([{ ...FULL, mark: { label: "Last Opened Dec 5" } }]));
      const mark = document.querySelector("[data-landing-mark]")!;
      expect(mark.textContent).toBe("✓ Last Opened Dec 5");
      expect(mark.hasAttribute("title")).toBe(false);
      expect(mark.querySelector(".sr-only")).toBeNull();
      expect(readFileSync("ui/LandingPage.tsx", "utf8").replace(/^\s*\/\/.*$/gm, "")).not.toMatch(/were here|last visit/i);
    });
  });

  // v0.47.0. Owner (Mike, 2026-12-08), asked whether the shared card should
  // take a second mark so the Scheduler's chooser can move onto it: "D2-Yes".
  describe("two marks", () => {
    const CURRENT = { label: "Your Current Role", explained: "The role you have in focus belongs to this scheduler" };
    const LAST = { label: "Opened Last", explained: "The scheduler you opened last from this page", glyph: "return" as const };
    const marksOf = (title = FULL.title) => [...card(title).querySelectorAll("[data-landing-mark]")];

    it("two marks show in the order given, the second with a return arrow, each with its words, title and spoken sentence", () => {
      render(page([{ ...FULL, mark: undefined, marks: [CURRENT, LAST] }]));
      const marks = marksOf();
      expect(marks.map((m) => m.textContent)).toEqual([`✓ ${CURRENT.label}. ${CURRENT.explained}.`, `↩ ${LAST.label}. ${LAST.explained}.`]);
      for (const [i, m] of marks.entries()) {
        const glyph = m.querySelector("span")!;
        expect(glyph.textContent).toBe(["✓", "↩"][i]);
        expect(glyph.getAttribute("aria-hidden")).toBe("true");
        expect(m.getAttribute("title")).toBe([CURRENT, LAST][i].explained);
        expect(m.querySelector(".sr-only")!.textContent).toBe(`. ${[CURRENT, LAST][i].explained}.`);
        expect(tokens(m)).toContain("whitespace-nowrap");
      }
      // The same neutral pill twice: no colour says which is which.
      expect(marks[1].className).toBe(marks[0].className);
      // One wrapper that lets them wrap, before the title, inside the region the title names.
      const wrap = card(FULL.title).querySelector("[data-landing-marks]")!;
      expect(tokens(wrap)).toEqual(["flex", "flex-wrap", "gap-x-2"]);
      expect([...wrap.children]).toEqual(marks);
      expect(wrap.nextElementSibling?.tagName).toBe("H2");
      expect(card(FULL.title).querySelectorAll("[data-landing-marks]")).toHaveLength(1);
    });

    it("one mark through marks, with the return arrow", () => {
      render(page([{ ...FULL, mark: null, marks: [LAST] }]));
      expect(marksOf().map((m) => m.querySelector("span")!.textContent)).toEqual(["↩"]);
      expect(marksOf()[0].textContent).toContain("Opened Last");
    });

    it("mark comes first, then marks, and two is the most a card shows", () => {
      expect(LANDING_MARK_MAX).toBe(2);
      render(page([{ ...FULL, mark: CURRENT, marks: [LAST, { label: "Third" }] }]));
      expect(marksOf().map((m) => m.textContent)).toEqual([`✓ ${CURRENT.label}. ${CURRENT.explained}.`, `↩ ${LAST.label}. ${LAST.explained}.`]);
      expect(screen.queryByText(/Third/)).toBeNull();
      cleanup();
      render(page([{ ...FULL, mark: undefined, marks: [{ label: "One" }, { label: "Two" }, { label: "Three" }] }]));
      expect(marksOf().map((m) => m.textContent)).toEqual(["✓ One", "✓ Two"]);
    });

    it("a mark with no words is never an empty pill, and does not use up a place", () => {
      render(page([{ ...FULL, mark: { label: "" } }]));
      expect(document.querySelector("[data-landing-mark], [data-landing-marks]")).toBeNull();
      cleanup();
      render(page([{ ...FULL, mark: { label: "   " }, marks: [{ label: "" }, CURRENT, LAST] }]));
      expect(marksOf().map((m) => m.getAttribute("title"))).toEqual([CURRENT.explained, LAST.explained]);
    });

    it.each([null, undefined, []] as const)("marks given as %s with no mark: no wrapper and no pill", (none) => {
      render(page([{ ...BARE, marks: none }]));
      expect(card(BARE.title).querySelector("[data-landing-mark], [data-landing-marks]")).toBeNull();
      expect(card(BARE.title).firstElementChild!.children[1].firstElementChild!.tagName).toBe("H2");
    });

    it("one mark through mark is the pill of v0.46.4: a check, the words, the sentence", () => {
      render(page([FULL]));
      const [mark] = marksOf();
      expect(mark.outerHTML).toBe(
        `<p data-landing-mark="true" title="${FULL.mark!.explained}" class="relative mb-1.5 inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-zinc-300 bg-brand-surface px-2 py-0.5 text-xs font-medium text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"><span aria-hidden="true">✓</span> Your Current Role<span class="sr-only">. ${FULL.mark!.explained}.</span></p>`,
      );
    });

    it.each(["__proto__", "toString", "constructor", "hasOwnProperty", "★", "", 7, {}, null])("a glyph from untyped data (%j) is the check, and never fails the render", (glyph) => {
      render(page([{ ...FULL, mark: { label: "Starred", glyph: glyph as never } }]));
      const span = card(FULL.title).querySelector("[data-landing-mark] span")!;
      expect(span.textContent).toBe("✓");
      expect(card(FULL.title).querySelector("[data-landing-mark]")!.textContent).toBe("✓ Starred");
    });

    it("the glyph is one of the named set, and the card ships no mark words of its own", () => {
      // @ts-expect-error a glyph outside the set is not accepted: a hub cannot put any character in the pill
      render(page([{ ...FULL, mark: { label: "Starred", glyph: "★" } }]));
      const source = readFileSync("ui/LandingPage.tsx", "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(source).not.toMatch(/Opened Last|Your Current Role|were here|last visit/i);
    });

    it("two marks, an alert number and two waiting lines all show on one card, in reading order", () => {
      render(
        page([
          {
            ...FULL,
            mark: undefined,
            marks: [CURRENT, LAST],
            waiting: [
              { count: 3, href: "/team/requests", label: "decisions waiting for you" },
              { count: null, href: "/team/swaps", label: "Swaps may be waiting for you" },
            ],
          },
        ]),
      );
      const region = card(FULL.title);
      expect(marksOf()).toHaveLength(2);
      expect(region.querySelector("dt .sr-only")?.textContent).toBe(", needs attention");
      expect(within(region).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/provider-home", "/team/requests", "/team/swaps", "/master", "/me", "/approvals", "/provider-home"]);
      expect(document.querySelector("a a, a button, button a")).toBeNull();
    });
  });

  it("a hub's data attributes and handlers reach the card and the grid; the class and the name stay the card's own", () => {
    render(
      <LandingCardGrid data-module-chooser="" columns={3}>
        {/* @ts-expect-error className is not a prop of a card */}
        <LandingCard {...BARE} data-module="team" className="bg-red-500" />
      </LandingCardGrid>,
    );
    const region = card(BARE.title);
    expect(region.getAttribute("data-module")).toBe("team");
    expect(tokens(region)).not.toContain("bg-red-500");
    expect(region.getAttribute("aria-labelledby")).toBe(region.querySelector("h2")!.id);
    const grid = document.querySelector("[data-landing-cards]")!;
    expect(grid.hasAttribute("data-module-chooser")).toBe(true);
    expect(tokens(grid)).toEqual(["grid", "gap-6", "md:grid-cols-2", "xl:grid-cols-3"]);
  });
});

describe("the page at 390px", () => {
  it("cards stack in one column until the screen is wide, and nothing forces a width", () => {
    render(page());
    expect(tokens(document.querySelector("[data-landing-cards]"))).toEqual(["grid", "gap-6", "md:grid-cols-2"]);
    const all = [...document.querySelectorAll("[data-landing-band], [data-landing-band] *, [data-landing-card], [data-landing-card] *")];
    // No unprefixed fixed width or minimum beyond a control's own size.
    const forced = all.flatMap((el) => tokens(el).filter((t) => /^(?:w|min-w)-(?:\d{3,}|\[|screen|max)/.test(t) || t === "flex-nowrap" || t === "overflow-x-auto"));
    expect(forced).toEqual([]);
    // Long words break inside the heading and the titles; rows of links wrap.
    expect(tokens(document.querySelector("h1"))).toContain("wrap-break-word");
    for (const h2 of document.querySelectorAll("h2")) expect(tokens(h2)).toContain("wrap-break-word");
    expect(tokens(document.querySelector("nav ul"))).toContain("flex-wrap");
    // The text column beside the icon may shrink; the icon may not.
    const head = card(FULL.title).firstElementChild!;
    expect(tokens(head.children[0])).toContain("shrink-0");
    expect(tokens(head.children[1])).toContain("min-w-0");
    // The Open button fills the card on a phone.
    expect(tokens(screen.getByRole("link", { name: `Open ${FULL.title}` }))).toEqual(expect.arrayContaining(["w-full", "sm:w-auto"]));
    // Two numbers share a row; three do only where the card itself is wide.
    expect(tokens(document.querySelector("dl"))).toContain("grid-cols-2");
  });
});

describe("keyboard and motion", () => {
  it("every link is a real link with a visible focus style, and the cards move only when motion is welcome", () => {
    render(page());
    for (const a of screen.getAllByRole("link")) {
      expect(a.getAttribute("href")).toBeTruthy();
      expect(a.getAttribute("tabindex")).toBeNull();
      expect(tokens(a).some((t) => t === "focus-visible:outline-2" || t === "focus-visible:ring-2"), a.textContent ?? "").toBe(true);
    }
    for (const region of screen.getAllByRole("region")) {
      const moving = tokens(region).filter((t) => /transition|translate|duration/.test(t));
      expect(moving.length).toBeGreaterThan(0);
      for (const t of moving) expect(t.startsWith("motion-safe:"), t).toBe(true);
    }
  });
});

describe("no state, so it renders on the server", () => {
  it("the same markup from a server render, and no client directive", () => {
    const html = renderToStaticMarkup(page());
    expect(html).toContain("<h1");
    expect(html.match(/<h2/g)).toHaveLength(2);
    const source = readFileSync("ui/LandingPage.tsx", "utf8");
    expect(source).not.toMatch(/^"use client"/m);
    expect(source).not.toMatch(/useState|useEffect|new Date\(|Date\.now|fetch\(/);
  });

  it("hydrates over the server's markup with two marks and a mixed list: no error, and not a character changed", async () => {
    const ui = page([
      {
        ...FULL,
        marks: [{ label: "Opened Last", explained: "The scheduler you opened last from this page", glyph: "return" }],
        waiting: [
          { count: 3, href: "/a", label: "decisions waiting for you" },
          { count: 12, href: "/b" },
          { count: null, href: "/c", label: "Swaps may be waiting for you" },
          { count: 0, href: "/d", label: "never shown" },
        ],
      },
      BARE,
    ]);
    const root = document.createElement("div");
    document.body.appendChild(root);
    root.innerHTML = renderToString(ui);
    const fromServer = root.innerHTML;
    expect(root.querySelectorAll("[data-landing-mark]")).toHaveLength(2);
    expect(root.querySelectorAll("[data-landing-waiting-lines] a")).toHaveLength(3);
    const recoverable: unknown[] = [];
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    let unmount = () => {};
    try {
      await act(async () => {
        const r = hydrateRoot(root, ui, { onRecoverableError: (e) => recoverable.push(e) });
        unmount = () => r.unmount();
      });
      expect(recoverable).toEqual([]);
      expect(consoleError.mock.calls).toEqual([]);
      expect(root.innerHTML).toBe(fromServer);
    } finally {
      consoleError.mockRestore();
      act(() => unmount());
      root.remove();
    }
  });

  it("two marks and a list of waiting lines: a browser render and a static server render give the same markup, ids aside", () => {
    // Two marks and a list of waiting lines: the server's markup is the browser's.
    const full = page([
      {
        ...FULL,
        marks: [{ label: "Opened Last", glyph: "return" }],
        waiting: [
          { count: 3, href: "/a", label: "decisions waiting for you" },
          { count: null, href: "/b", label: "Swaps may be waiting for you" },
        ],
      },
    ]);
    const { container } = render(full);
    // Read back through the parser, so entities are spelled one way; the ids React makes differ by render and are set aside.
    const server = document.createElement("div");
    server.innerHTML = renderToStaticMarkup(full);
    const sameIds = (markup: string) => markup.replace(/(id|aria-labelledby)="[^"]*"/g, '$1=""');
    expect(sameIds(container.innerHTML)).toBe(sameIds(server.innerHTML));
    expect(server.querySelectorAll("[data-landing-mark]")).toHaveLength(2);
    expect(server.querySelectorAll("[data-landing-waiting-lines] a")).toHaveLength(2);
  });
});
