"use client";

import { useSyncExternalStore } from "react";
import { NAV_PROGRESS_ATTR, NAV_PROGRESS_OFF } from "./nav-progress-off";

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
// Whether the bar that is crawling was started by Next's router hook
// (onRouterTransitionStart). Only such a bar is ended by a later transition that
// leaves nowhere: a bar a hub started beside a fetch is waiting on that fetch.
let startedByRouter = false;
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
  startedByRouter = false;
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
  startedByRouter = false;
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
  /** The anchor's data-nav-progress attribute, if any: "off" (NAV_PROGRESS_OFF) says its answer is an attachment. */
  navProgressAttr?: string | null;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  /** window.location.href at click time. */
  currentHref: string;
};

// The page an address shows, as the router tells one from another: the path
// with no closing slash, and the query as the router spells it ("a+b" and
// "a%20b" are one query). The hash is left out. The bar ends when the rendered
// route changes, so "another page" at the start has to mean the same thing, or
// a bar starts for a navigation that changes nothing and nothing ends it.
function pageOf(url: URL): string {
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") || "/" : url.pathname;
  return `${path}?${new URLSearchParams(url.search).toString()}`;
}

/**
 * Whether two addresses show the same page, as the router tells pages apart
 * (the path's closing slash, the query's spelling and the hash aside). Either
 * may be a path. False when one cannot be read.
 */
export function samePage(a: string, b: string, base: string): boolean {
  try {
    return pageOf(new URL(a, base)) === pageOf(new URL(b, base));
  } catch {
    return false;
  }
}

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
  // Marked as answering with an attachment: no page change follows to end the bar.
  if (info.navProgressAttr === NAV_PROGRESS_OFF[NAV_PROGRESS_ATTR]) return false;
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
  if (pageOf(dest) === pageOf(current)) return false;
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
  return pageOf(dest) !== pageOf(current);
}

/**
 * Ends a bar the navigation owns, and no other: for Back or Forward landing on
 * the page still drawn while a slow page was pending (v0.58.3). Next drops the
 * pending page, the route does not change, and nothing else would end the bar
 * before the fail-safe. A bar a hub started beside its own fetch is left.
 */
export function endRouterNavProgress(): void {
  if (snapshot.phase === "active" && startedByRouter) endNavProgress();
}

/**
 * Next's router-transition hook (Next 15.3 and later): called when the router
 * begins a navigation, and not when a handler cancelled the click. A hub exports
 * it from the file Next reads at its root, `instrumentation-client.ts`:
 *
 *   export { onRouterTransitionStart } from "@sequel/foundation/nav-progress";
 *
 * Without that file the bar shows for plain `<a>` links, back and forward, and
 * `startNavProgress()` calls only.
 *
 * What starts the bar: a `<Link>` press, `router.push()` and `router.replace()`
 * to another page of the hub, a new query alone included (a filter or a search
 * box that replaces the address), and a redirect from a server action, once the
 * redirect begins. What does not: `router.refresh()`, a prefetch, a server
 * action with no redirect, revalidation. (The second list, and the redirect, are
 * from the independent review's runs on Next 16.)
 *
 * A bar that is already crawling is left to crawl: a fetch-then-push flow
 * started it beside its fetch. And a transition that leaves nowhere (the page
 * already shown, or only a hash) ends a bar this hook started: Next has dropped
 * the navigation that bar was for, the route will not change, and nothing else
 * would end it before the fail-safe. A bar a hub started itself is not ended
 * that way: it waits on the hub's own fetch, which a same-page replace says
 * nothing about. Once a push or replace to another page has followed the
 * hub's start, the bar is that navigation's, and is ended like the hook's own.
 */
export function onRouterTransitionStart(url: string, navigationType: string): void {
  if (typeof window === "undefined") return;
  if (navigationType !== "push" && navigationType !== "replace") return;
  const leaves = transitionStartsNavigation({ url, navigationType, currentHref: window.location.href });
  if (snapshot.phase === "active") {
    if (!leaves && startedByRouter) endNavProgress();
    // A push or replace to another page has followed the bar's start, so the
    // bar is counted as that navigation's, whoever started it (whether a hub's
    // own fetch has ended cannot be known here). Not restarted, only marked,
    // so a later transition that leaves nowhere can end it.
    if (leaves) startedByRouter = true;
    return;
  }
  if (!leaves) return;
  startNavProgress();
  startedByRouter = true;
}
