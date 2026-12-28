// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MultiSelectFilter } from "../ui/MultiSelectFilter";

afterEach(cleanup);

const types = [
  { id: "Sprint", label: "Sprint" },
  { id: "JDI", label: "JDI" },
  { id: "MGP", label: "MGP" },
];

function Harness({ options = types }: { options?: { id: string; label: string }[] }) {
  const [value, setValue] = useState<string[]>([]);
  return (
    <>
      <MultiSelectFilter label="Filter by type" allLabel="All types" noun="types" options={options} value={value} onChange={setValue} />
      <output data-testid="value">{value.join("|")}</output>
    </>
  );
}

const button = () => screen.getByRole("button", { name: /^Filter by type:/ });

describe("MultiSelectFilter", () => {
  it("reads 'All' closed, ticks several values, and clears", () => {
    render(<Harness />);
    expect(button().getAttribute("aria-label")).toBe("Filter by type: All types");
    fireEvent.click(button());
    const panel = screen.getByRole("group", { name: "Filter by type" });
    fireEvent.click(within(panel).getByLabelText("MGP"));
    fireEvent.click(within(panel).getByLabelText("Sprint"));
    expect(screen.getByTestId("value").textContent).toBe("Sprint|MGP");
    expect(button().getAttribute("aria-label")).toBe("Filter by type: Sprint, MGP");
    fireEvent.click(within(panel).getByRole("button", { name: "Clear" }));
    expect(screen.getByTestId("value").textContent).toBe("");
  });

  it("keeps focus in the open panel after Clear removes itself", () => {
    render(<Harness />);
    fireEvent.click(button());
    const panel = screen.getByRole("group", { name: "Filter by type" });
    fireEvent.click(within(panel).getByLabelText("JDI"));
    const clear = within(panel).getByRole("button", { name: "Clear" });
    clear.focus();
    fireEvent.click(clear);
    expect(within(panel).queryByRole("button", { name: "Clear" })).toBeNull();
    expect(document.activeElement).toBe(within(panel).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("group", { name: "Filter by type" })).not.toBeNull();
  });

  it("closes on Escape and returns focus to the button", () => {
    render(<Harness />);
    fireEvent.click(button());
    expect(button().getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(screen.getByRole("group", { name: "Filter by type" }), { key: "Escape" });
    expect(button().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button());
  });

  it("adds a type-to-filter box past the searchable threshold", () => {
    const many = Array.from({ length: 13 }, (_, i) => ({ id: `p${i}`, label: `Person ${i}` }));
    render(<Harness options={many} />);
    fireEvent.click(button());
    fireEvent.change(screen.getByRole("searchbox", { name: "Search types" }), { target: { value: "Person 12" } });
    const panel = screen.getByRole("group", { name: "Filter by type" });
    expect(within(panel).getAllByRole("checkbox")[0].parentElement?.textContent).toBe("Person 12");
  });

  it("closes when focus moves outside, but not on a blur to nowhere (UX audit FND-14)", () => {
    render(
      <>
        <Harness />
        <button type="button">Elsewhere</button>
      </>,
    );
    fireEvent.click(button());
    const panel = screen.getByRole("group", { name: "Filter by type" });
    const box = within(panel).getByLabelText("JDI");
    // A click on label text or padding drops focus to <body>: relatedTarget null.
    fireEvent.blur(box, { relatedTarget: null });
    expect(screen.queryByRole("group", { name: "Filter by type" })).not.toBeNull();
    // Focus moving within the panel keeps it open.
    fireEvent.blur(box, { relatedTarget: within(panel).getByLabelText("MGP") });
    expect(screen.queryByRole("group", { name: "Filter by type" })).not.toBeNull();
    // Tabbing to something outside closes it.
    fireEvent.blur(box, { relatedTarget: screen.getByRole("button", { name: "Elsewhere" }) });
    expect(screen.queryByRole("group", { name: "Filter by type" })).toBeNull();
  });
  // v0.58.7. A form that uses the picker as a field had nothing to tie its
  // error line to: the button took no aria-describedby.
  it("passes aria-describedby on to its button, open and closed, and has none without it", () => {
    render(
      <>
        <MultiSelectFilter
          label="Linked teams"
          allLabel="No teams"
          noun="teams"
          options={types}
          value={[]}
          onChange={() => {}}
          aria-describedby="teams-error"
        />
        <p id="teams-error">Pick at least one team.</p>
        <Harness />
      </>,
    );
    const described = screen.getByRole("button", { name: /^Linked teams:/ });
    expect(described.getAttribute("aria-describedby")).toBe("teams-error");
    expect(document.getElementById(described.getAttribute("aria-describedby")!)?.textContent).toBe("Pick at least one team.");
    fireEvent.click(described);
    expect(described.getAttribute("aria-describedby")).toBe("teams-error");
    expect(button().hasAttribute("aria-describedby")).toBe(false);
  });
});
