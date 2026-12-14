// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdaptiveSelect } from "../ui/AdaptiveSelect";
import { Field } from "../ui/Field";

afterEach(cleanup);

const few = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, label: `Option ${i + 1}` }));
const many = Array.from({ length: 13 }, (_, i) => ({ id: i + 1, label: `Person ${i + 1}` }));

describe("AdaptiveSelect", () => {
  it("renders a native <select> for 12 or fewer options", () => {
    const onChange = vi.fn();
    render(<AdaptiveSelect options={few} value={null} onChange={onChange} label="Status" name="status" />);
    const select = screen.getByRole("combobox", { name: "Status" }) as HTMLSelectElement;
    expect(select.tagName).toBe("SELECT");
    expect(select.name).toBe("status");
    fireEvent.change(select, { target: { value: "3" } });
    expect(onChange).toHaveBeenCalledWith(3); // id type preserved (number, not "3")
  });
  it("ties help and error to the native select, help first", () => {
    const textOf = (el: Element) =>
      (el.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent);
    const { rerender } = render(<AdaptiveSelect options={few} value={null} onChange={() => {}} label="Status" help="Pick one." />);
    expect(textOf(screen.getByRole("combobox", { name: "Status" }))).toEqual(["Pick one."]);
    rerender(<AdaptiveSelect options={few} value={null} onChange={() => {}} label="Status" help="Pick one." error="Choose a status." />);
    expect(textOf(screen.getByRole("combobox", { name: "Status" }))).toEqual(["Pick one.", "Choose a status."]);
    rerender(<AdaptiveSelect options={few} value={null} onChange={() => {}} label="Status" />);
    expect(screen.getByRole("combobox", { name: "Status" }).hasAttribute("aria-describedby")).toBe(false);
  });
  it("passes help through to the searchable box, tied to its input", () => {
    render(<AdaptiveSelect options={many} value={null} onChange={() => {}} label="Owner" help="Type a name." />);
    const input = screen.getByRole("combobox", { name: "Owner" });
    expect(document.getElementById(input.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Type a name.");
  });
  it("renders the fuzzy SearchCombobox past 12 options, with a hidden form input", () => {
    const onChange = vi.fn();
    const { container } = render(
      <AdaptiveSelect options={many} value={null} onChange={onChange} label="Owner" name="owner" />,
    );
    const input = screen.getByRole("combobox", { name: "Owner" }) as HTMLInputElement;
    expect(input.tagName).toBe("INPUT");
    fireEvent.change(input, { target: { value: "persn 13" } }); // typo-tolerant
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(13);
    const hidden = container.querySelector('input[type="hidden"][name="owner"]') as HTMLInputElement;
    expect(hidden).toBeTruthy();
  });
  // v0.47.1: the searchable rendering has no listbox when nothing matches.
  it("searchable mode with nothing to list shows a note, not an empty listbox", () => {
    render(<AdaptiveSelect options={many} value={null} onChange={() => {}} label="Owner" />);
    const input = screen.getByRole("combobox", { name: "Owner" });
    fireEvent.focus(input);
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.change(input, { target: { value: "qqqq" } });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("[data-combobox-empty]")!.textContent).toBe("No matches for “qqqq”.");
    expect(document.querySelectorAll('[role="listbox"] li:not([role])')).toHaveLength(0);
  });
  it("hidden form input carries the selected id in searchable mode", () => {
    const { container } = render(<AdaptiveSelect options={many} value={7} label="Owner" name="owner" />);
    const hidden = container.querySelector('input[type="hidden"][name="owner"]') as HTMLInputElement;
    expect(hidden.value).toBe("7");
    expect(screen.getByText("Person 7")).toBeTruthy();
  });
  it("works uncontrolled via defaultValue in both modes", () => {
    const { container, unmount } = render(<AdaptiveSelect options={few} defaultValue={2} label="Status" name="s" />);
    const select = container.querySelector("select") as HTMLSelectElement;
    expect(select.value).toBe("2");
    fireEvent.change(select, { target: { value: "5" } });
    expect(select.value).toBe("5");
    unmount();
    const r2 = render(<AdaptiveSelect options={many} defaultValue={4} label="Owner" name="o" />);
    expect((r2.container.querySelector('input[name="o"]') as HTMLInputElement).value).toBe("4");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect((r2.container.querySelector('input[name="o"]') as HTMLInputElement).value).toBe("");
  });
  it("honors an explicit threshold override and clearable=false", () => {
    render(
      <AdaptiveSelect options={few} value={1} label="Site" searchableThreshold={5} clearable={false} required />,
    );
    // Searchable rendering with a value shows the summary card (Change, no Clear).
    expect(screen.getByText("Option 1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull(); // no native <select> for 12 items at threshold 5
  });
  it("native mode groups options into <optgroup>s", () => {
    const grouped = [
      { id: "a", label: "Alpha", group: "Active" },
      { id: "b", label: "Beta", group: "Active" },
      { id: "c", label: "Gamma", group: "Retired" },
    ];
    const { container } = render(<AdaptiveSelect options={grouped} value={null} label="Site" />);
    expect(container.querySelectorAll("optgroup")).toHaveLength(2);
    expect(container.querySelectorAll("option")).toHaveLength(4); // 3 + placeholder
  });
  it("labelClassName replaces the default label classes in both renderings", () => {
    const { container, unmount } = render(
      <AdaptiveSelect options={few} value={null} label="Owner" labelClassName="text-[11px] uppercase text-brand-navy" />,
    );
    const nativeLabel = container.querySelector("label") as HTMLLabelElement;
    expect(nativeLabel.className).toBe("text-[11px] uppercase text-brand-navy");
    expect(nativeLabel.className).not.toContain("text-brand-muted");
    unmount();
    render(
      <AdaptiveSelect options={many} value={null} label="Owner" labelClassName="text-[11px] uppercase text-brand-navy" />,
    );
    const comboLabel = screen.getByText("Owner");
    expect(comboLabel.className).toBe("text-[11px] uppercase text-brand-navy");
  });
  it("hideLabel wins over labelClassName", () => {
    const { container } = render(
      <AdaptiveSelect options={few} value={null} label="Owner" hideLabel labelClassName="uppercase" />,
    );
    expect((container.querySelector("label") as HTMLLabelElement).className).toBe("sr-only");
  });
  // v0.49.3: a hub focuses a picker by the id it passed (Project Hub, after a
  // refused save). Past 12 options that id used to land on nothing.
  it("the id lands on the focusable control in both renderings", () => {
    const first = render(<AdaptiveSelect id="owner" options={few} value={null} label="Owner" />);
    expect(document.getElementById("owner")!.tagName).toBe("SELECT");
    first.unmount();
    const second = render(<AdaptiveSelect id="owner" options={many} value={null} onChange={() => {}} label="Owner" />);
    expect(document.getElementById("owner")).toBe(screen.getByRole("combobox", { name: "Owner" }));
    second.unmount();
    render(<AdaptiveSelect id="owner" options={many} value={3} onChange={() => {}} label="Owner" />);
    expect(document.querySelectorAll("#owner")).toHaveLength(1);
    const change = screen.getByRole("button", { name: "Change" });
    expect(document.getElementById("owner")).toBe(change);
    document.getElementById("owner")!.focus();
    expect(document.activeElement).toBe(change);
  });
  it("wrapped in a Field with the same id, the chosen card's Change keeps its name and holds the id", () => {
    render(
      <Field label="Owner" id="owner">
        <AdaptiveSelect id="owner" options={many} value={3} onChange={() => {}} label="Owner" hideLabel />
      </Field>,
    );
    expect(document.getElementById("owner")).toBe(screen.getByRole("button", { name: "Change" }));
  });
});
