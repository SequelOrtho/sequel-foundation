// @vitest-environment jsdom
import { useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { UnsavedLeaveGuard } from "../ui/UnsavedLeaveGuard";

// A link pressed just after a save ends, with the form still unsaved, is held
// (v0.58.7). The guard takes its link listener off while a save is under way
// and puts it back when the save ends. It used to put it back in a passive
// effect, which React runs in a later task than the commit: the Save button
// already read idle on screen while a click on a link still reached the
// router, and the edits were lost with no question. The listener now goes on
// in a layout effect, inside the commit.
//
// No act() here, on purpose: act() runs passive effects at once, which a
// browser does not, and so hides the gap. The click is sent from a layout
// effect of the same commit, the earliest moment the new screen exists.

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let actBefore: boolean | undefined;
beforeAll(() => {
  actBefore = flags.IS_REACT_ACT_ENVIRONMENT;
  flags.IS_REACT_ACT_ENVIRONMENT = false;
});
afterAll(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = actBefore;
});

const navigate = vi.fn();
let setBusy: (b: boolean) => void = () => {};
let setDirty: (d: boolean) => void = () => {};
/** Run once in the next commit's layout phase: the screen shows the new state, passive effects have not run. */
let atCommit: (() => void) | null = null;

function Editor({ startDirty, startBusy }: { startDirty: boolean; startBusy: boolean }) {
  const [busy, sb] = useState(startBusy);
  const [dirty, sd] = useState(startDirty);
  setBusy = sb;
  setDirty = sd;
  useLayoutEffect(() => {
    const f = atCommit;
    atCommit = null;
    f?.();
  });
  return (
    <>
      <a href="/elsewhere">Elsewhere</a>
      <span data-testid="state">{busy ? "saving" : "idle"}</span>
      <UnsavedLeaveGuard
        dirty={dirty}
        busy={busy}
        what="this record"
        changes={[]}
        saveLabel="Save and Leave"
        saving={busy}
        onSave={async () => {}}
        navigate={navigate}
      />
    </>
  );
}

/** A plain click on the link. Held = it was stopped before the router (a listener on the link) saw it. */
function clickLink(): { held: boolean } {
  const a = document.querySelector<HTMLAnchorElement>('a[href="/elsewhere"]')!;
  let routerSaw = false;
  const router = (e: Event) => {
    routerSaw = true;
    e.preventDefault(); // jsdom: no real navigation
  };
  a.addEventListener("click", router);
  a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  a.removeEventListener("click", router);
  return { held: !routerSaw };
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
let root: ReturnType<typeof createRoot> | null = null;
function mount(startDirty: boolean, startBusy: boolean) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  flushSync(() => root!.render(<Editor startDirty={startDirty} startBusy={startBusy} />));
}
afterEach(async () => {
  root?.unmount();
  root = null;
  document.body.innerHTML = "";
  await tick(20); // the guard's own late timers end before the next test
});

describe("UnsavedLeaveGuard: a link pressed the moment the guard comes on", () => {
  it("holds a link once the form has been unsaved and idle for a while (the ordinary case)", async () => {
    mount(true, false);
    await tick(50);
    expect(clickLink().held).toBe(true);
  });

  it("does not hold a link while the save is under way (unchanged)", async () => {
    mount(true, true);
    await tick(50);
    expect(clickLink().held).toBe(false);
  });

  it("holds a link pressed in the very commit in which a save ended with the form still unsaved", async () => {
    mount(true, true);
    await tick(50);
    let result: { held: boolean } | null = null as { held: boolean } | null;
    atCommit = () => {
      // The screen already reads idle: the Save button is no longer busy.
      expect(document.querySelector('[data-testid="state"]')!.textContent).toBe("idle");
      result = clickLink();
    };
    // As a save's answer arrives: from a promise, outside any event handler.
    await Promise.resolve().then(() => setBusy(false));
    await tick(50);
    expect(result).not.toBeNull();
    expect(result!.held).toBe(true);
  });

  it("holds a link pressed in the very commit of a first edit made outside an event handler", async () => {
    mount(false, false);
    await tick(50);
    let result: { held: boolean } | null = null as { held: boolean } | null;
    atCommit = () => (result = clickLink());
    await Promise.resolve().then(() => setDirty(true));
    await tick(50);
    expect(result).not.toBeNull();
    expect(result!.held).toBe(true);
  });
});
