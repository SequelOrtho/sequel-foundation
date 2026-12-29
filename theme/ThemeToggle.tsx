"use client";

import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import {
  DEFAULT_THEME_STORAGE_KEY,
  THEME_STAMP_HOLD_ATTRIBUTE,
  THEME_MODE_HINT,
  THEME_MODE_LABEL,
  isThemeMode,
  nextThemeMode,
  resolveTheme,
  type ThemeMode,
} from "./theme";

// The Light / Dark / Browser switcher. Click cycles the mode; the stored mode
// is the source of truth and the <html data-theme> attribute is the resolved
// projection (kept live against browser-appearance changes while in system
// mode). Icon + label, never icon alone.
//
// Pass the app's storageKey (must match the key given to themeInitScript in
// the root layout) — e.g. "pi.theme" / "hub.theme" for the existing hubs.

function readMode(storageKey: string): ThemeMode {
  if (typeof window === "undefined") return "system";
  const raw = window.localStorage.getItem(storageKey);
  return isThemeMode(raw) ? raw : "system";
}

let listeners: (() => void)[] = [];
const emit = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.push(listener);
  return () => {
    listeners = listeners.filter((l) => l !== listener);
  };
}

function resolved(mode: ThemeMode): "light" | "dark" {
  return resolveTheme(mode, window.matchMedia("(prefers-color-scheme: dark)").matches);
}

function apply(mode: ThemeMode) {
  document.documentElement.dataset.theme = resolved(mode);
}

// Transitions held off for one stamp (v0.61.0). <html> takes
// THEME_STAMP_HOLD_ATTRIBUTE, which brand/theme.css answers with
// `transition: none`, and loses it at the start of the second frame after: the
// first frame is drawn in the stamped theme with the hold on, so taking the
// hold off changes no colour and starts no fade. (Taken off in the first
// frame's callback, that frame's style pass could meet the new theme with
// transitions back on. That was not seen on the check's page; two frames is
// the order that does not depend on it.) The release is the module's, not a
// component's: it runs whether or not the toggle is still mounted, so an
// unmount leaves nothing behind, and React strict mode's second run of the
// effect finds the theme already right and neither sets nor clears anything.
// In a tab that is not shown no frame comes, and the attribute waits for one.
// Each hold releases itself; when two overlap, the later one's release is the
// one that takes the attribute off.
let lastHold = 0;
function holdTransitionsForThisStamp() {
  const root = document.documentElement;
  const mine = (lastHold += 1);
  root.setAttribute(THEME_STAMP_HOLD_ATTRIBUTE, "");
  const nextFrame: (cb: () => void) => unknown =
    typeof window.requestAnimationFrame === "function" ? (cb) => window.requestAnimationFrame(cb) : (cb) => window.setTimeout(cb, 16);
  nextFrame(() =>
    nextFrame(() => {
      if (mine === lastHold) root.removeAttribute(THEME_STAMP_HOLD_ATTRIBUTE);
    }),
  );
}

const ICON: Record<ThemeMode, string> = { light: "☀️", dark: "🌙", system: "🖥️" };

// `compact`: "phone" (the default) shows the icon alone below the `sm`
// breakpoint, where the word pushed crowded headers past the screen (UX audit
// 2026-10-21, FND-17); `true` always icon-only, `false` always the word. The
// accessible name and tooltip always carry the mode.
//
// Wherever the word shows, the button is one fixed width (`w-24`, sized for
// "Browser", the longest word). Sized to its word, the button grew on Browser
// and a wrapping header re-flowed on that mode alone (owner report
// 2026-11-19: "when you go to Browser, the top layout changes"). Icon-only
// renderings keep the square `min-w-8` box.
export function themeToggleWidthClass(compact: boolean | "phone"): string {
  return compact === true ? "" : compact === "phone" ? "sm:w-24" : "w-24";
}

export function ThemeToggle({
  storageKey = DEFAULT_THEME_STORAGE_KEY,
  compact = "phone",
}: {
  storageKey?: string;
  compact?: boolean | "phone";
}) {
  const mode = useSyncExternalStore(
    subscribe,
    () => readMode(storageKey),
    () => "system" as ThemeMode,
  );

  // Stamp the resolved theme on mount. The inline pre-hydration script
  // normally does this first, but a page Next renders in the browser — a
  // `forbidden()` / `notFound()` thrown by a page with no loading.tsx arrives
  // as an empty shell — never runs that script, and the 403/404 page then
  // drew light components on a dark ground (v0.26.1).
  //
  // In a layout effect, so the stamp lands before the browser paints what
  // React has just put in the page; as a passive effect it could come after
  // that paint, and in dark mode the page's buttons were then drawn light and
  // faded to dark over their 0.15 s colour transition (v0.61.0). When the
  // stamp moves the page into dark or out of it, transitions are held off for
  // this one stamp. When the script did run the value is already right: the
  // same value is written again, nothing is held and no attribute is added.
  // Light stamped on a page with no theme changes no `dark:` style, so
  // nothing is held there either. An effect never runs on the server.
  useLayoutEffect(() => {
    const mode = readMode(storageKey);
    const wasDark = document.documentElement.dataset.theme === "dark";
    if (wasDark !== (resolved(mode) === "dark")) holdTransitionsForThisStamp();
    apply(mode);
  }, [storageKey]);

  // While in system mode, follow live browser-appearance changes. Like a
  // click on the toggle, such a change keeps its fade.
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      if (readMode(storageKey) === "system") apply("system");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [storageKey]);

  const cycle = () => {
    const next = nextThemeMode(mode);
    window.localStorage.setItem(storageKey, next);
    apply(next);
    emit();
  };

  return (
    <button
      type="button"
      onClick={cycle}
      title={`Theme: ${THEME_MODE_LABEL[mode]} (${THEME_MODE_HINT[mode]}) — click to switch`}
      aria-label={`Theme: ${THEME_MODE_LABEL[mode]}. ${THEME_MODE_HINT[mode]}. Activate to switch.`}
      className={`flex min-h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-zinc-200 px-2 py-1 text-xs font-medium text-zinc-600 hover:border-brand hover:text-brand dark:border-zinc-700 dark:text-zinc-300 ${themeToggleWidthClass(compact)}`.trimEnd()}
    >
      <span aria-hidden>{ICON[mode]}</span>
      <span aria-hidden className={compact === true ? "sr-only" : compact === "phone" ? "sr-only sm:not-sr-only" : undefined}>
        {THEME_MODE_LABEL[mode]}
      </span>
    </button>
  );
}
