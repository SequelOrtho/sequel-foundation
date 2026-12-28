// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import * as ui from "../ui";
import { resetUnsavedGuard } from "../ui/unsaved-guard";

// allowNextUnload is on the ui barrel since v0.58.7 (an engineering choice,
// not an owner ruling): a hub that draws its own session-ended screen over a
// form registered with useUnsavedGuard had no public path to it. The other
// names the session components use stay off the barrel.

afterEach(() => {
  cleanup();
  resetUnsavedGuard();
});

function Editor() {
  ui.useUnsavedGuard("barrel-test", true);
  return null;
}

/** Would the browser ask "Leave site?" if the page were unloaded now? */
function browserAsks(): boolean {
  const e = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

describe("the unsaved guard's names on the ui barrel", () => {
  it("has allowNextUnload, and it skips the browser's question for one unload only", () => {
    expect(typeof ui.allowNextUnload).toBe("function");
    render(<Editor />);
    expect(browserAsks()).toBe(true);
    ui.allowNextUnload();
    expect(browserAsks()).toBe(false);
    expect(browserAsks()).toBe(true);
  });

  it("keeps the session components' other names off the barrel", () => {
    for (const name of ["holdLeaveAgreed", "withdrawLeaveAgreement", "resetUnsavedGuard", "unsavedState", "DISCARD_LINK_ATTR"]) {
      expect(name in ui, name).toBe(false);
    }
  });
});
