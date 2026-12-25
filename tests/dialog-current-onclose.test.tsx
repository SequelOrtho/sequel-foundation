// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { useEffect, useLayoutEffect, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Dialog } from "../ui";

// A press must run the onClose of the render that is on the page, not the one
// before it (v0.54.1). A browser can deliver a press after React has changed the
// page and before it runs that render's passive effects. Testing Library runs
// those effects before `render` and `fireEvent` return, so a press made after
// them can never land in between. Here the press is made from the host's layout
// effect: React always runs that after the page has changed and before any
// passive effect, so nothing rests on timing, and `log` proves the order.

afterEach(cleanup);

const dialogEl = () => document.querySelector("dialog")!;
const send = (el: Element, type: string) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));

const WAYS: [name: string, press: () => void][] = [
  ["✕", () => send(document.querySelector('button[aria-label="Close"]')!, "click")],
  ["Escape (the native cancel event)", () => dialogEl().dispatchEvent(new Event("cancel", { cancelable: true }))],
  [
    "a backdrop click",
    () => {
      send(dialogEl(), "pointerdown");
      send(dialogEl(), "click");
    },
  ],
  [
    "the browser closing it by itself",
    () => {
      dialogEl().removeAttribute("open"); // what a native close leaves behind
      dialogEl().dispatchEvent(new Event("close"));
    },
  ],
];

/** A box that refuses to close while busy. With `press`, it is pressed as that render lands. */
function BusyHost({ busy, log, press }: { busy: boolean; log: string[]; press?: () => void }) {
  const [open, setOpen] = useState(true);
  useLayoutEffect(() => {
    if (!press) return;
    log.push("press");
    press();
  }, [press, log]);
  useEffect(() => {
    if (press) log.push("passive effects");
  }, [press, log]);
  return (
    <Dialog
      open={open}
      title="New Item"
      onClose={() => {
        log.push(busy ? "refused" : "closed");
        if (!busy) setOpen(false);
      }}
    >
      {busy ? "Creating…" : "Ready"}
    </Dialog>
  );
}

describe("Dialog runs the onClose of the render on the page", () => {
  it.each(WAYS)("closes on the first press after busy ends: %s", (_name, press) => {
    const log: string[] = [];
    const { rerender } = render(<BusyHost busy log={log} />);
    rerender(<BusyHost busy={false} log={log} press={press} />);
    expect(log).toEqual(["press", "closed", "passive effects"]);
    expect(document.querySelector("dialog")).toBeNull();
  });

  it.each(WAYS)("refuses the first press after busy starts: %s", (_name, press) => {
    const log: string[] = [];
    const { rerender } = render(<BusyHost busy={false} log={log} />);
    rerender(<BusyHost busy log={log} press={press} />);
    expect(log).toEqual(["press", "refused", "passive effects"]);
    expect(document.querySelector("dialog")).not.toBeNull();
  });
});
