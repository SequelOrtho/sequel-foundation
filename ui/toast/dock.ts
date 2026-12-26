"use client";

import { useSyncExternalStore } from "react";

// The place at the foot of the toast stack for a notice that stays: the line in
// a session's last hour (../../session/SessionEndWarning). In the stack, it can
// cover neither a toast nor a floating Save row. The viewport hands the element
// over once React has it, never found by a query, so nothing is put into server
// markup React has yet to take over. Package-internal, not on the `ui` barrel.

/**
 * Where the stack sits: bottom right, above a floating Save bar. It does not add
 * `--seq-notice-room` as other things fixed to the foot do: the notice is in it,
 * at its foot, and that room is measured from this stack's own height.
 */
export const TOAST_STACK_CLASS =
  "fixed bottom-[calc(1rem+var(--seq-floating-save-h,0px))] right-4 z-50 flex max-w-[calc(100vw-2rem)] flex-col items-end gap-2";

let dock: HTMLElement | null = null;
const listeners = new Set<() => void>();

function set(next: HTMLElement | null) {
  dock = next;
  for (const l of listeners) l();
}

/** The dock's ref. */
export function toastDockRef(el: HTMLElement | null): (() => void) | undefined {
  if (!el) return;
  set(el);
  return () => {
    if (dock === el) set(null);
  };
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** The dock, or null on a page with no ToastViewport. */
export function useToastDock(): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => dock, () => null);
}
