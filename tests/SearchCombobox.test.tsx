// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Field } from "../ui/Field";
import { COMBOBOX_PICKED_NAME_COLUMN_CLASS, COMBOBOX_PICKED_ROW_CLASS, SearchCombobox } from "../ui/SearchCombobox";

afterEach(cleanup);

const options = [
  { id: 1, label: "Nguyen, Amy", keywords: "Amy Nguyen" },
  { id: 2, label: "Smith, Bob", keywords: "Bob Smith" },
  { id: 3, label: "Zed", keywords: "Zed" },
];

describe("SearchCombobox", () => {
  it("filters as the user types and selects on click", () => {
    const onChange = vi.fn();
    render(<SearchCombobox options={options} value={null} onChange={onChange} label="Resource" />);
    const input = screen.getByRole("combobox", { name: "Resource" });
    fireEvent.change(input, { target: { value: "amy" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.mouseDown(screen.getByRole("option", { name: /Nguyen, Amy/ }));
    expect(onChange).toHaveBeenCalledWith(1);
  });
  it("Enter selects the active option", () => {
    const onChange = vi.fn();
    render(<SearchCombobox options={options} value={null} onChange={onChange} label="Resource" />);
    const input = screen.getByRole("combobox", { name: "Resource" });
    fireEvent.change(input, { target: { value: "smith" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(2);
  });
  it("hideLabel keeps the label for screen readers only", () => {
    render(
      <SearchCombobox options={options} value={null} onChange={() => {}} label="Sponsor" hideLabel />,
    );
    // Still reachable by accessible name…
    expect(screen.getByRole("combobox", { name: "Sponsor" })).toBeTruthy();
    // …but the visible label span is sr-only.
    expect(screen.getByText("Sponsor").className).toContain("sr-only");
  });
  it("caps rendering at maxVisible with an overflow hint", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: i, label: `Person ${i}` }));
    render(<SearchCombobox options={many} value={null} onChange={() => {}} label="Resource" maxVisible={50} />);
    fireEvent.focus(screen.getByRole("combobox", { name: "Resource" }));
    expect(screen.getAllByRole("option")).toHaveLength(50);
    expect(screen.getByText(/10 more — keep typing/)).toBeTruthy();
  });
  it("shows a selected summary card with Change/Clear", () => {
    const onChange = vi.fn();
    render(<SearchCombobox options={options} value={2} onChange={onChange} label="Resource" />);
    expect(screen.getByText("Smith, Bob")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onChange).toHaveBeenCalledWith(null);
  });
  // Missed Punch Hub, 2026-12-07: the help line under the box was on the page
  // but not tied to the input, so a screen reader never read it.
  describe("help and error are read with the control", () => {
    const textOf = (el: Element) =>
      (el.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent);

    it("ties the help line to the input", () => {
      render(<SearchCombobox options={options} value={null} onChange={() => {}} label="Resource" help="Type a name, or scroll." />);
      expect(textOf(screen.getByRole("combobox", { name: "Resource" }))).toEqual(["Type a name, or scroll."]);
    });
    it("reads help first, then the error", () => {
      render(<SearchCombobox options={options} value={null} onChange={() => {}} label="Resource" help="Type a name, or scroll." error="Choose a resource." />);
      expect(textOf(screen.getByRole("combobox", { name: "Resource" }))).toEqual(["Type a name, or scroll.", "Choose a resource."]);
    });
    it("keeps the error alone when there is no help, and nothing when there is neither", () => {
      const { rerender } = render(<SearchCombobox options={options} value={null} onChange={() => {}} label="Resource" error="Choose a resource." />);
      expect(textOf(screen.getByRole("combobox", { name: "Resource" }))).toEqual(["Choose a resource."]);
      rerender(<SearchCombobox options={options} value={null} onChange={() => {}} label="Resource" />);
      expect(screen.getByRole("combobox", { name: "Resource" }).hasAttribute("aria-describedby")).toBe(false);
    });
    it("ties them to Change once a value is chosen, and leaves the button's name alone", () => {
      render(<SearchCombobox options={options} value={2} onChange={() => {}} label="Resource" help="Type a name, or scroll." />);
      expect(textOf(screen.getByRole("button", { name: "Change" }))).toEqual(["Type a name, or scroll."]);
    });
    it("gives two boxes on one page their own help", () => {
      render(<>
        <SearchCombobox options={options} value={null} onChange={() => {}} label="First" help="Help one." />
        <SearchCombobox options={options} value={null} onChange={() => {}} label="Second" help="Help two." />
      </>);
      expect(textOf(screen.getByRole("combobox", { name: "First" }))).toEqual(["Help one."]);
      expect(textOf(screen.getByRole("combobox", { name: "Second" }))).toEqual(["Help two."]);
    });
  });
  // UX audit 2026-10-21, FND-3 / FND-4.
  it("tells screen readers which option the arrow keys are on", () => {
    render(<SearchCombobox options={options} value={null} onChange={() => {}} label="Resource" />);
    const input = screen.getByRole("combobox", { name: "Resource" });
    fireEvent.focus(input);
    const first = input.getAttribute("aria-activedescendant");
    expect(first).toBeTruthy();
    expect(document.getElementById(first!)?.textContent).toContain("Nguyen, Amy");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const second = input.getAttribute("aria-activedescendant")!;
    expect(document.getElementById(second)?.getAttribute("role")).toBe("option");
    expect(document.getElementById(second)?.textContent).toContain("Smith, Bob");
    expect(document.getElementById(second)?.getAttribute("data-active")).toBe("true");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
  });
  it("scrolls the active row into view on arrow keys, never on hover", () => {
    const spy = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = spy;
    try {
      render(<SearchCombobox options={options} value={null} onChange={() => {}} label="Resource" />);
      const input = screen.getByRole("combobox", { name: "Resource" });
      fireEvent.focus(input);
      spy.mockClear();
      fireEvent.mouseEnter(screen.getAllByRole("option")[1]);
      expect(spy).not.toHaveBeenCalled();
      fireEvent.keyDown(input, { key: "ArrowDown" });
      expect(spy).toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
  it("marks the chosen option with a check and aria-selected", () => {
    render(<SearchCombobox options={options} value={2} onChange={() => {}} label="Resource" />);
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    const chosen = screen.getByRole("option", { name: /Smith, Bob/ });
    expect(chosen.getAttribute("aria-selected")).toBe("true");
    expect(chosen.textContent).toContain("✓");
    expect(screen.getByRole("option", { name: /Zed/ }).textContent).not.toContain("✓");
  });

  // Owner, 2026-12-09: "Fix the searchable dropdown's accessibility failure
  // when opened empty". Project Hub's browser check, on the idea form's sponsor
  // box: axe `aria-required-children` (a listbox with a child that is not an
  // option) and `listitem` (an <li> whose parent is not a list). jsdom has no
  // axe here, so these pin the markup the browser run was checked against.
  describe("a listbox holds options and nothing else", () => {
    // What axe's two rules look at: a bare <li> under a listbox, and a listbox
    // that owns no option.
    const strays = () => [...document.querySelectorAll('[role="listbox"] li:not([role])')];
    const emptyListboxes = () => [...document.querySelectorAll('[role="listbox"]')].filter((l) => !l.querySelector('[role="option"]'));
    const note = () => document.querySelector("[data-combobox-empty]");

    it("opened with no options: no listbox, not expanded, a plain note in its place", () => {
      render(<SearchCombobox options={[]} value={null} onChange={() => {}} label="Sponsor" />);
      const input = screen.getByRole("combobox", { name: "Sponsor" });
      fireEvent.focus(input);
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(screen.queryAllByRole("listitem")).toHaveLength(0);
      expect(input.getAttribute("aria-expanded")).toBe("false");
      expect(input.hasAttribute("aria-activedescendant")).toBe(false);
      // Nothing was typed, so the note does not quote an empty search.
      expect(note()!.textContent).toBe("No options to choose from.");
      // The note is not a second announcement: the count line is the one live region.
      expect(note()!.closest("[aria-live], [role=status], [role=alert]")).toBeNull();
      expect(note()!.querySelector("[aria-live], [role]")).toBeNull();
      const live = [...document.querySelectorAll('[aria-live="polite"]')];
      expect(live.map((el) => el.textContent)).toEqual(["No results"]);
    });

    it("typed text that matches nothing: the list goes, the note quotes the text, and the list comes back", () => {
      render(<SearchCombobox options={options} value={null} onChange={() => {}} label="Resource" />);
      const input = screen.getByRole("combobox", { name: "Resource" });
      fireEvent.focus(input);
      expect(input.getAttribute("aria-expanded")).toBe("true");
      expect(note()).toBeNull();
      fireEvent.change(input, { target: { value: "qqqq" } });
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(input.getAttribute("aria-expanded")).toBe("false");
      expect(input.hasAttribute("aria-activedescendant")).toBe(false);
      expect(note()!.textContent).toBe("No matches for “qqqq”.");
      fireEvent.change(input, { target: { value: "amy" } });
      expect(note()).toBeNull();
      expect(input.getAttribute("aria-expanded")).toBe("true");
      expect(screen.getAllByRole("option")).toHaveLength(1);
      expect(document.getElementById(input.getAttribute("aria-activedescendant")!)?.textContent).toContain("Nguyen, Amy");
    });

    it("the note has the list's box, so it sits and fits where the list would", () => {
      render(<SearchCombobox options={options} value={null} onChange={() => {}} label="Resource" />);
      const input = screen.getByRole("combobox", { name: "Resource" });
      fireEvent.focus(input);
      const listClasses = screen.getByRole("listbox").className.split(" ");
      fireEvent.change(input, { target: { value: "qqqq" } });
      const noteClasses = note()!.className.split(" ");
      // Everything but the list's own scrolling.
      expect(noteClasses).toEqual(listClasses.filter((c) => c !== "max-h-72" && c !== "overflow-y-auto"));
    });

    it("the keys do in the empty state what they did before", () => {
      const onChange = vi.fn();
      render(<SearchCombobox options={options} value={null} onChange={onChange} label="Resource" />);
      const input = screen.getByRole("combobox", { name: "Resource" }) as HTMLInputElement;
      fireEvent.change(input, { target: { value: "qqqq" } });
      // Enter picks nothing and does not submit the form around the box.
      expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
      expect(onChange).not.toHaveBeenCalled();
      expect(note()).toBeTruthy();
      // The arrows move nothing and leave the note up.
      fireEvent.keyDown(input, { key: "ArrowDown" });
      fireEvent.keyDown(input, { key: "ArrowUp" });
      expect(note()).toBeTruthy();
      expect(input.hasAttribute("aria-activedescendant")).toBe(false);
      // Escape closes it, text kept; ArrowDown opens it again.
      fireEvent.keyDown(input, { key: "Escape" });
      expect(note()).toBeNull();
      expect(input.value).toBe("qqqq");
      fireEvent.keyDown(input, { key: "ArrowDown" });
      expect(note()).toBeTruthy();
      // Typing a match brings the list back, first option active, and Enter picks it.
      fireEvent.change(input, { target: { value: "smith" } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(onChange).toHaveBeenCalledWith(2);
    });

    // Independent read of the release pull request: tabbing into an empty box
    // said "collapsed" and nothing else, since a live region drawn with its
    // words already in it is often not announced.
    it("the input is described by the note while the note is shown, after the help line and the error", () => {
      const ids = (el: Element) => (el.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
      const words = (el: Element) => ids(el).map((id) => document.getElementById(id)?.textContent);
      const { rerender } = render(<SearchCombobox options={options} value={null} onChange={() => {}} label="Resource" />);
      const input = screen.getByRole("combobox", { name: "Resource" });
      expect(input.hasAttribute("aria-describedby")).toBe(false);
      fireEvent.focus(input);
      // A list with options: nothing added.
      expect(input.hasAttribute("aria-describedby")).toBe(false);
      fireEvent.change(input, { target: { value: "qqqq" } });
      expect(words(input)).toEqual(["No matches for “qqqq”."]);
      expect(ids(input)).toEqual([note()!.id]);
      // Help first, then the error, then the note.
      rerender(<SearchCombobox options={options} value={null} onChange={() => {}} label="Resource" help="Pick one." error="Choose a resource." />);
      expect(words(input)).toEqual(["Pick one.", "Choose a resource.", "No matches for “qqqq”."]);
      // Gone with the note: a match, and Escape.
      fireEvent.change(input, { target: { value: "amy" } });
      expect(words(input)).toEqual(["Pick one.", "Choose a resource."]);
      fireEvent.change(input, { target: { value: "qqqq" } });
      fireEvent.keyDown(input, { key: "Escape" });
      expect(words(input)).toEqual(["Pick one.", "Choose a resource."]);
      rerender(<SearchCombobox options={options} value={null} onChange={() => {}} label="Resource" />);
      expect(input.hasAttribute("aria-describedby")).toBe(false);
    });

    it("opened with no options, the note describes the input; two boxes on a page keep their own notes", () => {
      render(
        <>
          <SearchCombobox options={[]} value={null} onChange={() => {}} label="First" />
          <SearchCombobox options={options} value={null} onChange={() => {}} label="Second" />
        </>,
      );
      const first = screen.getByRole("combobox", { name: "First" });
      const second = screen.getByRole("combobox", { name: "Second" });
      fireEvent.focus(first);
      fireEvent.change(second, { target: { value: "zzzz" } });
      expect(document.getElementById(first.getAttribute("aria-describedby")!)?.textContent).toBe("No options to choose from.");
      expect(document.getElementById(second.getAttribute("aria-describedby")!)?.textContent).toBe("No matches for “zzzz”.");
      expect(new Set([...document.querySelectorAll("[id]")].map((el) => el.id)).size).toBe(document.querySelectorAll("[id]").length);
    });

    // Independent read: a form that disables its pickers while saving left an
    // open box saying aria-expanded="true" with no list on the page.
    it("a box disabled while open says it is not expanded, with options or without", () => {
      for (const opts of [options, []]) {
        const { rerender, unmount } = render(<SearchCombobox options={opts} value={null} onChange={() => {}} label="Resource" help="Pick one." />);
        const input = screen.getByRole("combobox", { name: "Resource" });
        fireEvent.focus(input);
        expect(input.getAttribute("aria-expanded")).toBe(String(opts.length > 0));
        rerender(<SearchCombobox options={opts} value={null} onChange={() => {}} label="Resource" help="Pick one." disabled />);
        expect(screen.queryByRole("listbox")).toBeNull();
        expect(note()).toBeNull();
        expect(input.getAttribute("aria-expanded")).toBe("false");
        expect(input.hasAttribute("aria-activedescendant")).toBe(false);
        // Described by its help alone: no id of a note that is not on the page.
        const described = (input.getAttribute("aria-describedby") ?? "").split(" ");
        expect(described.map((id) => document.getElementById(id)?.textContent)).toEqual(["Pick one."]);
        unmount();
      }
    });

    it("a disabled box with no options shows no note", () => {
      render(<SearchCombobox options={[]} value={null} onChange={() => {}} label="Sponsor" disabled />);
      fireEvent.focus(screen.getByRole("combobox", { name: "Sponsor" }));
      expect(note()).toBeNull();
      expect(screen.queryByRole("listbox")).toBeNull();
    });

    // Scheduler Hub's browser check scans two forms with the list closed
    // because of this line ("the foundation's to fix").
    it("the 'N more' line under a capped list is a presentational row, not a list item", () => {
      const many = Array.from({ length: 60 }, (_, i) => ({ id: i, label: `Person ${i}` }));
      render(<SearchCombobox options={many} value={null} onChange={() => {}} label="Resource" maxVisible={50} />);
      fireEvent.focus(screen.getByRole("combobox", { name: "Resource" }));
      const more = screen.getByText(/10 more — keep typing/);
      expect(more.getAttribute("role")).toBe("presentation");
      // A presentational role is dropped by a browser when a global ARIA attribute sits beside it.
      expect([...more.attributes].filter((a) => a.name.startsWith("aria-"))).toEqual([]);
      expect(screen.getByRole("listbox").contains(more)).toBe(true);
      expect(strays()).toEqual([]);
    });

    it("in every state, no listbox is empty and none holds a bare list item", () => {
      const many = Array.from({ length: 60 }, (_, i) => ({ id: i, label: `Person ${i}`, group: i % 3 ? "East" : undefined }));
      for (const opts of [[], options, many]) {
        for (const typed of [null, "", "  ", "a", "person 1", "qqqq"]) {
          const { unmount } = render(<SearchCombobox options={opts} value={null} onChange={() => {}} label="Resource" />);
          const input = screen.getByRole("combobox", { name: "Resource" });
          fireEvent.focus(input);
          if (typed !== null) fireEvent.change(input, { target: { value: typed } });
          const where = `${opts.length} options, typed ${JSON.stringify(typed)}`;
          expect(strays(), where).toEqual([]);
          expect(emptyListboxes(), where).toEqual([]);
          const listed = screen.queryAllByRole("option").length;
          // Expanded says whether a list is there, and the box points at an option only when one is.
          expect(input.getAttribute("aria-expanded"), where).toBe(String(listed > 0));
          expect(!!screen.queryByRole("listbox"), where).toBe(listed > 0);
          expect(!!note(), where).toBe(listed === 0);
          const described = (input.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
          expect(described, where).toEqual(listed === 0 ? [note()!.id] : []);
          const active = input.getAttribute("aria-activedescendant");
          expect(active === null ? null : document.getElementById(active)?.getAttribute("role"), where).toBe(listed > 0 ? "option" : null);
          unmount();
        }
      }
    });
  });

  // v0.47.1: axe `color-contrast` with an arrow key on a row with a sublabel
  // (the muted gray on the active tint, 4.32:1 in the light theme).
  it("the active row's sublabel swaps the muted ink for a darker one; other rows keep theirs", () => {
    const withSub = [
      { id: 1, label: "Nguyen, Amy", sublabel: "Clinic" },
      { id: 2, label: "Smith, Bob", sublabel: "Finance" },
    ];
    render(<SearchCombobox options={withSub} value={null} onChange={() => {}} label="Resource" />);
    const input = screen.getByRole("combobox", { name: "Resource" });
    fireEvent.focus(input);
    const classes = (text: string) => screen.getByText(text).className.split(" ");
    const base = ["block", "break-words", "text-xs"];
    expect(classes("Clinic")).toEqual([...base, "text-zinc-600", "dark:text-brand-muted"]);
    expect(classes("Finance")).toEqual([...base, "text-brand-muted"]);
    // Replaced, not appended: Tailwind v4 has no class-order precedence.
    expect(classes("Clinic")).not.toContain("text-brand-muted");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(classes("Clinic")).toEqual([...base, "text-brand-muted"]);
    expect(classes("Finance")).toEqual([...base, "text-zinc-600", "dark:text-brand-muted"]);
    // The pointer makes a row active the same way.
    fireEvent.mouseEnter(screen.getAllByRole("option")[0]);
    expect(classes("Clinic")).toContain("text-zinc-600");
    expect(classes("Finance")).toEqual([...base, "text-brand-muted"]);
  });

  it("draws the listbox with its border classes", () => {
    render(<SearchCombobox options={options} value={null} onChange={() => {}} label="Resource" />);
    fireEvent.focus(screen.getByRole("combobox", { name: "Resource" }));
    const cls = screen.getByRole("listbox").className;
    expect(cls).toContain("border-zinc-300");
    expect(cls).not.toContain("${");
  });

  // Project Hub, 2026-11-04: long Key Initiative and project names were cut
  // off with "…" in a list as narrow as its box.
  it("opens a list wider than a narrow box and wraps long names instead of cutting them off", () => {
    const long = [
      { id: 1, label: "Physician & APP Onboarding and Credentialing Acceleration", sublabel: "Grow Core Provider Base Organically · $1.2M" },
      { id: 2, label: "Zed" },
    ];
    const first = render(<SearchCombobox options={long} value={null} onChange={() => {}} label="Key Initiative" />);
    fireEvent.focus(screen.getByRole("combobox", { name: "Key Initiative" }));
    const list = screen.getByRole("listbox");
    expect(list.className).toContain("min-w-[min(24rem,calc(100vw-1rem))]");
    expect(list.innerHTML).not.toContain("truncate");
    expect(screen.getByRole("option", { name: /Onboarding and Credentialing Acceleration/ }).textContent).toContain(
      "Physician & APP Onboarding and Credentialing Acceleration",
    );
    // Every name line wraps: never cut off, never held to one line.
    const wraps = (el: HTMLElement) => {
      expect(el.className).toContain("break-words");
      expect(el.className).not.toMatch(/truncate|whitespace-nowrap|text-ellipsis/);
    };
    wraps(within(list).getByText("Physician & APP Onboarding and Credentialing Acceleration"));
    wraps(within(list).getByText("Grow Core Provider Base Organically · $1.2M"));
    // The chosen card wraps too.
    first.unmount();
    render(<SearchCombobox options={long} value={1} onChange={() => {}} label="Key Initiative" />);
    expect(screen.queryByRole("listbox")).toBeNull();
    const card = screen.getByText("Physician & APP Onboarding and Credentialing Acceleration");
    wraps(card);
    wraps(screen.getByText("Grow Core Provider Base Organically · $1.2M"));
  });

  // v0.49.3; Project Hub, Missing Assignments, the sponsor picker in a table
  // cell: "the "Change  Clear" wording overlaps on top of the sponsor name".
  // jsdom draws nothing, so these pin the classes; the layout itself (no paint
  // over the links in a nowrap cell, the links under the name below ~15.5rem,
  // the wide card unchanged) was checked in headless Chromium against the
  // compiled theme, and tests/combobox-picked-layout.test.ts checks that each
  // class compiles to the rule it is there for.
  describe("the chosen card in a narrow or no-wrap cell", () => {
    const sub = [
      { id: 1, label: "Alexandria Montgomery-Pemberton Whitfield", sublabel: "Director of Clinical Operations, North Region" },
      { id: 2, label: "Zed" },
    ];
    const inNowrapCell = (ui: React.ReactElement) =>
      render(<table><tbody><tr><td className="whitespace-nowrap"><div style={{ width: 176 }}>{ui}</div></td></tr></tbody></table>);
    const tokens = (el: Element) => el.className.split(/\s+/);

    it("both lines wrap at spaces of their own, whatever white-space the cell sets", () => {
      inNowrapCell(<SearchCombobox options={sub} value={1} onChange={() => {}} label="Sponsor" hideLabel />);
      for (const text of ["Alexandria Montgomery-Pemberton Whitfield", "Director of Clinical Operations, North Region"]) {
        const line = screen.getByText(text);
        expect(tokens(line)).toEqual(expect.arrayContaining(["whitespace-normal", "break-words"]));
        expect(line.className).not.toMatch(/truncate|whitespace-nowrap|text-ellipsis/);
      }
    });
    it("the row wraps, the name column's basis is its longest word and it grows, and the links keep their width", () => {
      inNowrapCell(<SearchCombobox options={sub} value={1} onChange={() => {}} label="Sponsor" hideLabel />);
      const card = document.querySelector("[data-combobox-picked]")!;
      expect(tokens(card)).toEqual(expect.arrayContaining(COMBOBOX_PICKED_ROW_CLASS.split(" ")));
      expect(COMBOBOX_PICKED_ROW_CLASS.split(" ")).toEqual(expect.arrayContaining(["flex", "flex-wrap", "gap-x-2", "gap-y-1"]));
      const nameColumn = screen.getByText("Alexandria Montgomery-Pemberton Whitfield").parentElement!;
      expect(nameColumn.className).toBe(COMBOBOX_PICKED_NAME_COLUMN_CLASS);
      expect(COMBOBOX_PICKED_NAME_COLUMN_CLASS.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "flex-1", "basis-[min-content]"]));
      const links = screen.getByRole("button", { name: "Change" }).parentElement!;
      expect(tokens(links)).toContain("shrink-0");
      expect(links.contains(screen.getByRole("button", { name: "Clear" }))).toBe(true);
    });
    it("the open list and the empty note wrap too, inside a nowrap cell", () => {
      inNowrapCell(<SearchCombobox options={sub} value={null} onChange={() => {}} label="Sponsor" hideLabel />);
      const input = screen.getByRole("combobox", { name: "Sponsor" });
      fireEvent.focus(input);
      expect(tokens(screen.getByRole("listbox"))).toContain("whitespace-normal");
      fireEvent.change(input, { target: { value: "zzzz" } });
      expect(tokens(document.querySelector("[data-combobox-empty]")!)).toContain("whitespace-normal");
    });
  });

  // v0.49.3: a host form focuses the box by the id it passed after a refused
  // save. The id follows the control that takes focus in the state drawn.
  describe("id", () => {
    const withId = () => document.querySelectorAll("#owner-picker");
    it("is on the input while the box is empty", () => {
      render(<SearchCombobox id="owner-picker" options={options} value={null} onChange={() => {}} label="Owner" />);
      expect(withId()).toHaveLength(1);
      expect(document.getElementById("owner-picker")).toBe(screen.getByRole("combobox", { name: "Owner" }));
    });
    it("is on Change once a value is chosen, moves to the input on Change, and is never on two elements", async () => {
      render(<SearchCombobox id="owner-picker" options={options} value={2} onChange={() => {}} label="Owner" />);
      const change = screen.getByRole("button", { name: "Change" });
      expect(withId()).toHaveLength(1);
      expect(document.getElementById("owner-picker")).toBe(change);
      document.getElementById("owner-picker")!.focus();
      expect(document.activeElement).toBe(change);
      fireEvent.click(change);
      const input = screen.getByRole("combobox", { name: "Owner" });
      expect(withId()).toHaveLength(1);
      expect(document.getElementById("owner-picker")).toBe(input);
      await waitFor(() => expect(document.activeElement).toBe(input));
    });
    it("is on the chosen card when disabled, which has no button", () => {
      render(<SearchCombobox id="owner-picker" options={options} value={2} onChange={() => {}} label="Owner" disabled />);
      expect(screen.queryByRole("button")).toBeNull();
      expect(withId()).toHaveLength(1);
      expect(document.getElementById("owner-picker")).toBe(document.querySelector("[data-combobox-picked]"));
    });
    it("leaves the label, the list and the help wiring as they were", () => {
      render(<SearchCombobox id="owner-picker" options={options} value={null} onChange={() => {}} label="Owner" help="Pick one." error="Owner is required — choose one" />);
      const input = screen.getByRole("combobox", { name: "Owner" });
      expect(input.getAttribute("aria-label")).toBe("Owner");
      fireEvent.focus(input);
      expect(input.getAttribute("aria-controls")).toBe(screen.getByRole("listbox").id);
      expect(input.getAttribute("aria-controls")).not.toBe("owner-picker");
      const described = (input.getAttribute("aria-describedby") ?? "").split(" ").map((d) => document.getElementById(d)?.textContent);
      expect(described).toEqual(["Pick one.", "Owner is required — choose one"]);
    });
    // A button is labelable: a <label for> pointing at the id (Field with an
    // id, a hub's own label) would rename Change with the label's whole text.
    // Change is named by its own text through aria-labelledby, which outranks
    // an associated label. A click on such a label presses Change, as it
    // focuses the input in the empty state (checked in Chromium too).
    it("Change keeps its name when a Field with the id wraps the box", async () => {
      render(
        <Field label="Field sponsor" id="owner-picker">
          <SearchCombobox id="owner-picker" options={options} value={2} onChange={() => {}} label="Owner" hideLabel help="Pick one." />
        </Field>,
      );
      const change = screen.getByRole("button", { name: "Change" });
      expect(document.getElementById("owner-picker")).toBe(change);
      expect((change.getAttribute("aria-describedby") ?? "").split(" ").map((d) => document.getElementById(d)?.textContent)).toEqual(["Pick one."]);
      expect(screen.getByRole("button", { name: "Clear" })).toBeTruthy();
      fireEvent.click(screen.getByText("Field sponsor"));
      const input = screen.getByRole("combobox", { name: "Owner" });
      expect(input.id).toBe("owner-picker");
      await waitFor(() => expect(document.activeElement).toBe(input));
    });
    it("Change keeps its name when a hub's own label points at the id", () => {
      render(<>
        <label htmlFor="owner-picker">Ext owner</label>
        <SearchCombobox id="owner-picker" options={options} value={2} onChange={() => {}} label="Owner" hideLabel />
      </>);
      expect(document.getElementById("owner-picker")).toBe(screen.getByRole("button", { name: "Change" }));
      expect(screen.queryByRole("button", { name: /Ext owner/ })).toBeNull();
    });
    it("puts no id on the input or Change when none is passed", () => {
      const first = render(<SearchCombobox options={options} value={null} onChange={() => {}} label="Owner" />);
      expect(screen.getByRole("combobox", { name: "Owner" }).hasAttribute("id")).toBe(false);
      first.unmount();
      render(<SearchCombobox options={options} value={2} onChange={() => {}} label="Owner" />);
      expect(screen.getByRole("button", { name: "Change" }).hasAttribute("id")).toBe(false);
      expect(document.querySelector("[data-combobox-picked]")!.hasAttribute("id")).toBe(false);
    });
  });
});
