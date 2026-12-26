"use client";

import { useSyncExternalStore } from "react";

// Module-level navigation-progress store (same shape as ui/toast/store.ts):
// plain imperative functions so any code — the global click listener in
// <NavProgress/>, or a fetch-then-router.push flow — can start/finish the bar
// without threading a context, and the single <NavProgress/> subscribes via
// useSyncExternalStore.
//
// Phases: idle → active (bar crawling) → done (full-width fade-out) → idle.
// A navigation that completes faster than SHOW_DELAY_MS skips the done flash
// entirely — sub-perceptible waits must never flicker (NN/g response-time
// limits: feedback is for the >1s band).

export type NavProgressPhase = "idle" | "active" | "done";
export type NavProgressSnapshot = { phase: NavProgressPhase; generation: number };

// Keep in sync with the 6%-of-8s opacity hold in theme.css seq-nav-progress.
const SHOW_DELAY_MS = 250;
const DONE_MS = 300;
// A start with no route change (aborted nav, hash-only popstate) self-clears.
const FAIL_SAFE_MS = 15_000;

let snapshot: NavProgressSnapshot = { phase: "idle", generation: 0 };
let startedAt = 0;
let doneTimer: ReturnType<typeof setTimeout> | null = null;
let failSafeTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function setPhase(phase: NavProgressPhase, bumpGeneration = false) {
  snapshot = {
    phase,
    generation: bumpGeneration ? snapshot.generation + 1 : snapshot.generation,
  };
  emit();
}

function clearTimers() {
  if (doneTimer) {
    clearTimeout(doneTimer);
    doneTimer = null;
  }
  if (failSafeTimer) {
    clearTimeout(failSafeTimer);
    failSafeTimer = null;
  }
}

export function startNavProgress() {
  clearTimers();
  startedAt = Date.now();
  failSafeTimer = setTimeout(() => {
    failSafeTimer = null;
    setPhase("idle");
  }, FAIL_SAFE_MS);
  // Bump the generation even when already active so the CSS crawl restarts
  // (the component keys the bar element on it).
  setPhase("active", true);
}

export function endNavProgress() {
  if (snapshot.phase !== "active") return;
  clearTimers();
  if (Date.now() - startedAt < SHOW_DELAY_MS) {
    // The bar never became visible — finish silently.
    setPhase("idle");
    return;
  }
  setPhase("done");
  doneTimer = setTimeout(() => {
    doneTimer = null;
    if (snapshot.phase === "done") setPhase("idle");
  }, DONE_MS);
}

// Test-only: reset module state between cases.
export function resetNavProgress() {
  clearTimers();
  snapshot = { phase: "idle", generation: 0 };
  startedAt = 0;
  emit();
}

export function getNavProgress(): NavProgressSnapshot {
  return snapshot;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
function getSnapshot() {
  return snapshot;
}

export function useNavProgress(): NavProgressSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

// Pure predicate for the document-level click listener: does this click start
// a same-origin route navigation the bar should track? Plain-values signature
// so it unit-tests in the node environment.
export type NavClickInfo = {
  /** The anchor's href attribute (may be relative); null when absent. */
  href: string | null;
  /** The anchor's target attribute, if any. */
  targetAttr: string | null;
  /** Whether the anchor carries a download attribute. */
  hasDownload: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  /** window.location.href at click time. */
  currentHref: string;
};

// A prevented click starts nothing here, and that is right for both things it
// can mean. A handler cancelled it (a guard answered "No", a menu toggle in an
// <a>): nothing is going to happen. Or Next's <Link> prevented it because it is
// doing the navigation itself: the bar then starts from onRouterTransitionStart
// below, when Next says the navigation began. The two look the same to a click
// listener (v0.58.2: measured in Chromium on Next 14, 15 and 16; the listener
// runs after React's, so every <Link> press had been discarded here, and the
// bar never showed for one).
export function clickStartsNavigation(info: NavClickInfo): boolean {
  if (info.defaultPrevented) return false;
  // Modified/middle clicks open new tabs — the current view never leaves.
  if (info.button !== 0 || info.metaKey || info.ctrlKey || info.shiftKey || info.altKey) {
    return false;
  }
  if (info.hasDownload) return false;
  if (info.targetAttr && info.targetAttr !== "_self") return false;
  if (!info.href) return false;
  let current: URL;
  let dest: URL;
  try {
    current = new URL(info.currentHref);
    dest = new URL(info.href, current);
  } catch {
    return false;
  }
  // Cross-origin (and mailto:/tel:, whose origin is "null") leaves the app.
  if (dest.origin !== current.origin) return false;
  // Same path + search covers both hash-only jumps and re-clicking the
  // current page — neither blocks on server work.
  if (dest.pathname + dest.search === current.pathname + current.search) return false;
  return true;
}

// Pure half of onRouterTransitionStart: does this router transition leave the
// page being shown? `url` is what Next hands the hook: a path, a hash, or a
// whole address.
export type RouterTransitionInfo = {
  url: string;
  /** "push" | "replace" | "traverse", as Next names them. */
  navigationType: string;
  /** window.location.href when the transition starts. */
  currentHref: string;
};

export function transitionStartsNavigation({ url, navigationType, currentHref }: RouterTransitionInfo): boolean {
  // Back and forward: the popstate listener in <NavProgress/> has it, and knows
  // the route that was rendered, which this does not.
  if (navigationType !== "push" && navigationType !== "replace") return false;
  let current: URL;
  let dest: URL;
  try {
    current = new URL(currentHref);
    dest = new URL(url, current);
  } catch {
    return false;
  }
  if (dest.origin !== current.origin) return false;
  // As for a click: a hash-only jump and the page already shown wait on nothing.
  return dest.pathname + dest.search !== current.pathname + current.search;
}

/**
 * Next's router-transition hook (Next 15.3 and later): called when the router
 * begins a navigation, from a `<Link>` press or a `router.push()`, and not when
 * a handler cancelled the click. A hub exports it from the file Next reads at
 * its root, `instrumentation-client.ts`:
 *
 *   export { onRouterTransitionStart } from "@sequel/foundation/nav-progress";
 *
 * Without that file the bar shows for plain `<a>` links, back and forward, and
 * `startNavProgress()` calls only. A bar that is already crawling is left to
 * crawl (a fetch-then-push flow started it next to its fetch).
 */
export function onRouterTransitionStart(url: string, navigationType: string): void {
  if (typeof window === "undefined" || snapshot.phase === "active") return;
  if (transitionStartsNavigation({ url, navigationType, currentHref: window.location.href })) startNavProgress();
}
