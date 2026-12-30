// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUTTON_DISABLED_CLASS, buttonClasses } from "../ui/Button";
import { COLUMN_STEP_BUTTON_CLASS, COLUMN_STEP_OFF_CLASS, ColumnWindowControls, useColumnWindow } from "../ui/ColumnWindow";
import { ShowMoreTbody } from "../ui/ShowMore";
import { ColumnWindowBox, StackCell, TableBox, stackAttrs, stackSize } from "../ui/TableBox";
import { STACK_SIZES } from "../ui/column-window";

// The markup of "No table scrolls sideways" (DESIGN-CONVENTIONS §3, v0.51.0).
// jsdom lays nothing out and reads no container query, so these pin what the
// theme's rules select and what the controls do with the count the theme
// reports; the layout itself was checked in a browser (docs/claude/lessons-learned-2026-2.md).

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("TableBox and StackCell", () => {
  it("draw one table, with a real label element in each labelled cell", () => {
    const { container } = render(
      <TableBox className="mt-4" data-testid="box">
        <table data-stack={stackSize(45)}>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <StackCell kind="headline" className="px-3">
                Jordan Avery
              </StackCell>
              <StackCell label="Email" wrap className="px-3">
                jordan.avery@sequelortho.com
              </StackCell>
              <StackCell kind="actions">
                <button type="button">Edit</button>
              </StackCell>
            </tr>
          </tbody>
        </table>
      </TableBox>,
    );
    const box = screen.getByTestId("box");
    expect(box.getAttribute("data-table-box")).toBe("");
    expect(box.className).toBe("mt-4");
    expect(container.querySelectorAll("table")).toHaveLength(1);
    expect(container.querySelector("table")!.getAttribute("data-stack")).toBe("45");

    const [name, email, actions] = [...container.querySelectorAll("tbody td")];
    expect(name.getAttribute("data-stack-cell")).toBe("headline");
    expect(name.querySelector("[data-cell-label]")).toBeNull();
    expect(name.className).toBe("px-3");
    // the label is text in the DOM, not CSS generated content
    const label = email.querySelector("span[data-cell-label]")!;
    expect(label.textContent).toBe("Email");
    expect(email.firstElementChild).toBe(label);
    expect(email.getAttribute("data-stack-cell")).toBe("");
    expect(email.hasAttribute("data-stack-wrap")).toBe(true);
    expect(email.textContent).toBe("Emailjordan.avery@sequelortho.com");
    expect(actions.getAttribute("data-stack-cell")).toBe("actions");
    expect(actions.querySelector("[data-cell-label]")).toBeNull();
    expect(name.hasAttribute("data-stack-wrap")).toBe(false);
  });

  it("a cell can be the row's header, and a cell with no label has no label element", () => {
    const { container } = render(
      <table>
        <tbody>
          <tr>
            <StackCell as="th" kind="headline">
              Room 101
            </StackCell>
            <StackCell as="th" scope="col" label="Site">
              Oakview
            </StackCell>
            <StackCell>
              <input type="checkbox" aria-label="Select Room 101" />
            </StackCell>
          </tr>
        </tbody>
      </table>,
    );
    const [head, site] = [...container.querySelectorAll("th")];
    expect(head.getAttribute("scope")).toBe("row");
    expect(site.getAttribute("scope")).toBe("col");
    expect(site.querySelector("[data-cell-label]")!.textContent).toBe("Site");
    expect(container.querySelector("td")!.querySelector("[data-cell-label]")).toBeNull();
  });

  it("stackSize writes one of the documented widths", () => {
    expect(STACK_SIZES.map(stackSize)).toEqual(["30", "40", "45", "61", "76"]);
  });

  it("print=\"table\" marks the box for the theme's print rule, and an unmarked box carries nothing", () => {
    expect(renderToStaticMarkup(<TableBox print="table" className="mt-2" />)).toBe('<div class="mt-2" data-print="table" data-table-box=""></div>');
    expect(renderToStaticMarkup(<TableBox />)).toBe('<div data-table-box=""></div>');
    // the attribute written by hand (the Missed Punch Hub's markup before the prop) is the same mark
    expect(renderToStaticMarkup(<TableBox data-print="table" />)).toBe('<div data-print="table" data-table-box=""></div>');
  });

  it("stackAttrs writes the table's marks, and span marks a cell that takes the whole card", () => {
    expect(stackAttrs(61)).toEqual({ "data-stack": "61" });
    expect(stackAttrs(61, { cardColumns: false })).toEqual({ "data-stack": "61" });
    expect(stackAttrs(61, { cardColumns: true })).toEqual({ "data-stack": "61", "data-card-columns": "" });
    const html = renderToStaticMarkup(
      <table {...stackAttrs(45, { cardColumns: true })}>
        <tbody>
          <tr>
            <StackCell label="Note" span>
              Late
            </StackCell>
            <StackCell label="Site">Oakview</StackCell>
          </tr>
        </tbody>
      </table>,
    );
    expect(html).toBe(
      '<table data-stack="45" data-card-columns=""><tbody><tr><td data-stack-cell="" data-card-span=""><span data-cell-label="">Note</span>Late</td><td data-stack-cell=""><span data-cell-label="">Site</span>Oakview</td></tr></tbody></table>',
    );
  });

  it("are server-safe: no hook, no client marker, and they render to a string", () => {
    const source = readFileSync(join(__dirname, "../ui/TableBox.tsx"), "utf8");
    expect(source).not.toMatch(/^\s*["']use client["']/m);
    expect(source).not.toMatch(/\buse[A-Z]\w*\(/);
    const html = renderToStaticMarkup(
      <TableBox>
        <table data-stack="61">
          <tbody>
            <tr>
              <StackCell label="Owner">CFO</StackCell>
            </tr>
          </tbody>
        </table>
      </TableBox>,
    );
    expect(html).toBe('<div data-table-box=""><table data-stack="61"><tbody><tr><td data-stack-cell=""><span data-cell-label="">Owner</span>CFO</td></tr></tbody></table></div>');
  });

  it("ShowMoreTbody marks its control row as a plain full-width row, with no label in it", () => {
    const rows = Array.from({ length: 4 }, (_, i) => (
      <tr key={i}>
        <StackCell label="N">{i}</StackCell>
      </tr>
    ));
    const { container } = render(
      <table data-stack="45">
        <ShowMoreTbody rows={rows} colSpan={1} initial={2} />
      </table>,
    );
    const trs = [...container.querySelectorAll("tbody > tr")];
    expect(trs).toHaveLength(3);
    const control = trs[2];
    expect(control.getAttribute("data-stack-row")).toBe("plain");
    expect(control.querySelector("[data-cell-label]")).toBeNull();
    expect(control.querySelector("td")!.getAttribute("colspan")).toBe("1");
    expect(trs[0].hasAttribute("data-stack-row")).toBe(false);
    // what callers could already query is as it was
    expect(control.className).toBe("border-t border-zinc-100 dark:border-zinc-800");
    expect(container.querySelector("tbody")!.getAttribute("data-showmore")).toBe("");
  });
});

const DAYS = ["Mon 14", "Tue 15", "Wed 16", "Thu 17", "Fri 18", "Sat 19", "Sun 20"];

function Week(props: { defaultStart?: number; start?: number; onStartChange?: (n: number) => void; held?: string }) {
  const win = useColumnWindow({ count: DAYS.length, defaultStart: props.defaultStart, start: props.start, onStartChange: props.onStartChange });
  return (
    <ColumnWindowBox preset="wide" window={win} held={props.held} data-testid="box" className="mt-2">
      <ColumnWindowControls window={win} axis="days" labels={DAYS} />
      <table>
        <thead>
          <tr>
            <th>Provider</th>
            {DAYS.map((d, i) => (
              <th key={d} {...win.col(i)}>
                {d}
              </th>
            ))}
            <th {...win.pinned}>Hours</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Dr. Lee</th>
            {DAYS.map((d, i) => (
              <td key={d} {...win.col(i)}>
                x
              </td>
            ))}
            <td {...win.pinned}>36</td>
          </tr>
        </tbody>
      </table>
    </ColumnWindowBox>
  );
}

/** What the theme would report for the band the box is in (jsdom reads no container query). */
function themeShows(k: number | null) {
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element, pseudo?: string | null) => {
    const style = real(el, pseudo);
    if (!(el as HTMLElement).hasAttribute?.("data-col-controls")) return style;
    return new Proxy(style, {
      get: (target, prop) => (prop === "getPropertyValue" ? (name: string) => (name === "--col-visible" ? (k === null ? "" : ` ${k}`) : target.getPropertyValue(name)) : Reflect.get(target, prop)),
    });
  });
}
const offsets = () => [...document.querySelectorAll("thead th[data-col-offset]")].map((th) => th.getAttribute("data-col-offset"));
const button = (name: string) => screen.getByRole("button", { name });

describe("a windowed grid", () => {
  it("keeps every column in the DOM and writes the axis for the theme, before any script runs", () => {
    const html = renderToStaticMarkup(<Week defaultStart={3} />);
    document.body.innerHTML = html;
    const box = document.querySelector("[data-col-window]")!;
    expect(box.getAttribute("data-col-window")).toBe("wide");
    expect(box.getAttribute("data-col-count")).toBe("|||||||");
    expect(box.getAttribute("data-col-tail")).toBe("||||");
    expect(offsets()).toEqual(["-", "-", "-", "", "|", "||", "|||"]);
    expect([...document.querySelectorAll("tbody td[data-col-rest]")].map((td) => td.getAttribute("data-col-rest"))).toEqual(["||||||", "|||||", "||||", "|||", "||", "|", ""]);
    // the row header and a pinned column carry no window mark: they always show
    expect(document.querySelector("tbody th")!.hasAttribute("data-col-offset")).toBe(false);
    expect(document.querySelector("tbody td[data-col-pinned]")!.hasAttribute("data-col-offset")).toBe(false);
    document.body.innerHTML = "";
  });

  it("the box passes its own room for the held columns to the theme, and keeps the caller's attributes", () => {
    render(<Week held="17rem" />);
    const box = screen.getByTestId("box");
    expect(box.style.getPropertyValue("--col-held")).toBe("17rem");
    expect(box.className).toBe("mt-2");
    cleanup();
    render(<Week />);
    expect(screen.getByTestId("box").style.getPropertyValue("--col-held")).toBe("");
  });

  it("Previous and Next say the axis, and Next moves by what the theme says is showing", () => {
    themeShows(3);
    render(<Week />);
    expect(button("Previous days").textContent).toBe("Previous");
    expect(button("Next days").textContent).toBe("Next");
    expect(document.querySelector("[data-col-status]")!.textContent).toBe("Showing Mon 14 to Wed 16 of 7 days");
    expect(button("Previous days").getAttribute("aria-disabled")).toBe("true");
    expect(button("Next days").hasAttribute("aria-disabled")).toBe(false);

    fireEvent.click(button("Next days"));
    expect(offsets()).toEqual(["-", "-", "-", "", "|", "||", "|||"]);
    expect(document.querySelector("[data-col-status]")!.textContent).toBe("Showing Thu 17 to Sat 19 of 7 days");
    // said once, politely, after a press
    expect(document.querySelector("[aria-live='polite']")!.textContent).toBe("Showing Thu 17 to Sat 19 of 7 days");

    fireEvent.click(button("Next days"));
    // held at the end: the last full window, not a window of one
    expect(offsets()).toEqual(["-", "-", "-", "-", "", "|", "||"]);
    expect(button("Next days").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button("Next days"));
    expect(offsets()).toEqual(["-", "-", "-", "-", "", "|", "||"]);

    fireEvent.click(button("Previous days"));
    expect(offsets()).toEqual(["-", "", "|", "||", "|||", "||||", "|||||"]);
    fireEvent.click(button("Previous days"));
    expect(offsets()).toEqual(["", "|", "||", "|||", "||||", "|||||", "||||||"]);
    expect(button("Previous days").getAttribute("aria-disabled")).toBe("true");
  });

  it("a button at the end of the axis stays focusable (aria-disabled, never disabled)", () => {
    themeShows(4);
    render(<Week defaultStart={6} />);
    const next = button("Next days") as HTMLButtonElement;
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(next.disabled).toBe(false);
    next.focus();
    fireEvent.click(next);
    expect(document.activeElement).toBe(next);
    // a start past the last full window steps back from where the window is drawn (Wed to Sun)
    fireEvent.click(button("Previous days"));
    expect(offsets()[0]).toBe("");
  });

  it("when every column shows (the theme then hides the controls) it names the axis and a press moves nothing", () => {
    themeShows(null);
    render(<Week defaultStart={2} />);
    expect(document.querySelector("[data-col-status]")!.textContent).toBe("7 days");
    fireEvent.click(button("Next days"));
    fireEvent.click(button("Previous days"));
    expect(offsets()).toEqual(["-", "-", "", "|", "||", "|||", "||||"]);
    expect(document.querySelector("[aria-live='polite']")!.textContent).toBe("");
  });

  it("can be controlled, which is how a grid remembers its place", () => {
    themeShows(2);
    const seen: number[] = [];
    function Remembered() {
      const [start, setStart] = [seen.at(-1) ?? 4, (n: number) => void seen.push(n)];
      return <Week start={start} onStartChange={setStart} />;
    }
    const { rerender } = render(<Remembered />);
    expect(offsets()).toEqual(["-", "-", "-", "-", "", "|", "||"]);
    fireEvent.click(button("Previous days"));
    expect(seen).toEqual([2]);
    // nothing moves until the owner of the value passes it back
    expect(offsets()[4]).toBe("");
    rerender(<Remembered />);
    expect(offsets()).toEqual(["-", "-", "", "|", "||", "|||", "||||"]);
  });

  it("follows the box when it changes width", () => {
    let fire: () => void = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          fire = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    themeShows(1);
    render(<Week defaultStart={2} />);
    expect(document.querySelector("[data-col-status]")!.textContent).toBe("Showing Wed 16 of 7 days");
    vi.restoreAllMocks();
    themeShows(4);
    act(() => fire());
    expect(document.querySelector("[data-col-status]")!.textContent).toBe("Showing Wed 16 to Sat 19 of 7 days");
    vi.unstubAllGlobals();
  });

  it("outside production, says once when an axis is longer than its preset ever shows whole; never in production", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const Box = ({ count }: { count: number }) => <ColumnWindowBox preset="wide" window={{ count, start: 0 }} />;
    render(<Box count={7} />);
    render(<Box count={10} />);
    expect(warn).not.toHaveBeenCalled();
    render(<Box count={15} />);
    render(<Box count={15} />);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('a "wide" axis of 15 columns never shows whole');
    vi.stubEnv("NODE_ENV", "production");
    render(<Box count={16} />);
    expect(warn).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });

  // A page bundled with no Next and no define (the Continuity Hub's offline
  // file) has no `process` global: nothing here may read it bare.
  it("draws the same marks in a page with no `process` global, and nothing throws", () => {
    const withProcess = renderToStaticMarkup(
      <>
        <Week defaultStart={3} />
        <TableBox>
          <table data-stack="45">
            <tbody>
              <tr>
                <StackCell label="Owner">CFO</StackCell>
              </tr>
            </tbody>
          </table>
        </TableBox>
        <ColumnWindowBox preset="narrow" window={{ count: 30, start: 2 }} />
      </>,
    );
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const real = globalThis.process;
    let bare = "";
    let mounted = "";
    try {
      // @ts-expect-error the global is removed for the render, as in a plain browser bundle
      delete globalThis.process;
      expect(typeof process).toBe("undefined");
      bare = renderToStaticMarkup(
        <>
          <Week defaultStart={3} />
          <TableBox>
            <table data-stack="45">
              <tbody>
                <tr>
                  <StackCell label="Owner">CFO</StackCell>
                </tr>
              </tbody>
            </table>
          </TableBox>
          <ColumnWindowBox preset="narrow" window={{ count: 30, start: 2 }} />
        </>,
      );
      // and mounted, effects and a press included
      themeShows(3);
      const { container } = render(<Week defaultStart={3} />);
      fireEvent.click(button("Next days"));
      mounted = container.querySelector("[data-col-window]")!.getAttribute("data-col-tail")!;
    } finally {
      globalThis.process = real;
    }
    expect(bare).toBe(withProcess);
    expect(bare).toContain('data-col-window="wide"');
    expect(bare).toContain('data-col-window="narrow"');
    expect(bare).toContain("data-cell-label");
    expect(mounted).toBe("|||");
  });

  it("its buttons are the small outline Button, spelled out so the file needs no next/link", () => {
    expect(buttonClasses({ variant: "outline", size: "sm" }).startsWith(`${COLUMN_STEP_BUTTON_CLASS} `)).toBe(true);
    // and off, they take the disabled Button's colours, under aria-disabled
    expect(COLUMN_STEP_OFF_CLASS).toBe(BUTTON_DISABLED_CLASS.replaceAll("disabled:not-aria-busy:", "aria-disabled:"));
    const source = readFileSync(join(__dirname, "../ui/ColumnWindow.tsx"), "utf8");
    expect(source).not.toMatch(/^import .* from "(\.\/Button|next\/[^"]*)"/m);
    expect(readFileSync(join(__dirname, "../ui/TableBox.tsx"), "utf8")).not.toMatch(/^import .* from "(\.\/Button|next\/[^"]*)"/m);
  });
});
