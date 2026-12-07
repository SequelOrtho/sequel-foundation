// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchCombobox } from "../ui/SearchCombobox";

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
});
