"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { rankComboOptions, type ComboOption } from "./combo-match";
import { FieldError, RequiredMark } from "./Field";
import { INPUT_CLASS } from "./input-class";
import { useFitInViewport } from "./useFitInViewport";

// Searchable single-select combobox (W3C APG editable-combobox-with-list
// pattern). Built for option lists that outgrew a flat <select>: type-to-filter
// with fuzzy, ranked token-AND matching (prefix > substring > subsequence >
// one-typo — see combo-match.ts), full list browsable on focus, optional group
// headers, capped render with a "keep typing" hint, live result count.
// Family rule (DESIGN-CONVENTIONS §3): any dropdown over 12 choices renders as
// this control — AdaptiveSelect picks native vs. searchable for you.
//
// Screen readers follow the arrow keys through aria-activedescendant (focus
// stays in the input; each option has an id). The active row is a visible
// ring, the chosen option carries a check mark, and both survive Windows High
// Contrast (UX audit 2026-10-21, FND-3 / FND-4).
//
// Long names are read whole (Project Hub, 2026-11-04 — "When we have
// dropdowns, I can't expand it out to read the full text … Can you make the
// display window wider"): the list opens at least 24rem wide (never wider
// than the window), and every label and sublabel wraps instead of being cut
// off with "…" — in the list and on the chosen card alike.
//
// A listbox holds options and nothing else (v0.47.1; Project Hub's browser
// accessibility check, on the idea form's sponsor box: axe
// `aria-required-children` and `listitem`). With nothing to list there is no
// listbox: the input says it is not expanded and a plain note takes the
// list's place and describes the input, with the polite count line still
// saying "No results". Expanded is true only while a list is drawn. The
// "N more" note under a capped list is a presentational row, not a list item.

const BORDER = "border border-zinc-300 dark:border-zinc-700";
// An option's second line. On the active row it sits on the row's tint
// (bg-blue-50, the entity's lightest brand step), where the muted gray is
// 4.32:1 for Sequel: under 4.5:1. The token is replaced there, never appended
// (Tailwind v4 has no class-order precedence), and its `dark:` twin keeps the
// dark theme on the muted gray it always had (and keeps the dark-mode contrast
// rescue off a raw zinc). tests/combobox-contrast.test.ts measures the pairs.
export const COMBOBOX_SUBLABEL_INK_CLASS = "text-brand-muted";
export const COMBOBOX_ACTIVE_SUBLABEL_INK_CLASS = "text-zinc-600 dark:text-brand-muted";
// The chosen card's row and its name column (v0.49.3; Project Hub, the
// sponsor and Project Manager pickers in a table cell). The row wraps, and the
// name column's basis is its min-content width (its longest word, or the
// sublabel's), growing into the rest of the row: the links drop under the name
// only when that longest word and the links do not fit side by side, which is
// exactly when a one-row card would break a word mid-way. Every other card is
// drawn as before, shrink-to-fit cards included. A fixed basis (10rem was the
// first try) wrapped short names that had room. A browser without intrinsic
// flex-basis drops the declaration and keeps flex-1's 0% basis: one row, the
// wrapped lines still clear of the links.
export const COMBOBOX_PICKED_ROW_CLASS = "flex flex-wrap items-center justify-between gap-x-2 gap-y-1";
export const COMBOBOX_PICKED_NAME_COLUMN_CLASS = "min-w-0 flex-1 basis-[min-content]";
const optionId = (listboxId: string, index: number) => `${listboxId}-opt-${index}`;

export function SearchCombobox({
  options, value, onChange, label,
  placeholder = "Type to search…", disabled = false, help, maxVisible = 50,
  hideLabel = false, name, clearable = true, required = false, className = "",
  labelClassName, error, id,
}: {
  options: ComboOption[]; value: number | string | null;
  onChange: (id: number | string | null) => void;
  label: string; placeholder?: string; disabled?: boolean;
  help?: string; maxVisible?: number;
  // Render the label for screen readers only — for filter bars whose sibling
  // controls are unlabeled, where a visible label breaks row alignment.
  hideLabel?: boolean;
  // Form-post support: when set, a hidden <input name> carries the selected id
  // (empty string when nothing is selected) so server actions / uncontrolled
  // <form> submits read it like a native <select>.
  name?: string;
  // Hide the Clear affordance for fields that must always hold a value.
  clearable?: boolean;
  // Marks the hidden form input required (native validity) and the label.
  required?: boolean;
  // Extra classes on the outer wrapper (e.g. min-w-* in a filter row).
  className?: string;
  // Replaces the default visible-label classes (`text-xs text-brand-muted`)
  // so a host form with its own label typography (uppercase, navy, …) can
  // keep converted fields visually consistent. Ignored when hideLabel is set.
  labelClassName?: string;
  // Save-time validation message under the control (role="alert"); marks the
  // input aria-invalid.
  error?: string;
  // The id a host form focuses after a refused save. It sits on the one
  // control that takes focus in the state drawn: the text input while the box
  // is empty or open for typing, the Change button once a value is chosen (the
  // chosen card itself when disabled, which has no button). Only one of those
  // is ever on the page, so the id is never on two elements.
  id?: string;
}) {
  const listboxId = useId();
  const errorId = `${listboxId}-error`;
  const helpId = `${listboxId}-help`;
  const changeTextId = `${listboxId}-change`;
  // The help line and the error are read with the control (help first, as on
  // the page), in both states: the input, and the Change button of a chosen
  // value, which is the control a screen reader lands on then.
  const describedBy = [help ? helpId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const selected = value != null ? (options.find((o) => o.id === value) ?? null) : null;
  const filtered = useMemo(() => rankComboOptions(options, query), [options, query]);
  const visible = filtered.slice(0, maxVisible);
  const overflow = filtered.length - visible.length;
  // Open is the box's own state (focus, typing, the arrow keys); the list is
  // on the page only while it has an option to show.
  const showing = open && !disabled;
  const hasOptions = visible.length > 0;
  // The list is min 24rem wide (or the window, less its gutters), so a narrow
  // field near the window edge would otherwise open past it. The note that
  // stands in for an empty list has the same box, so it is fitted the same way.
  const listRef = useFitInViewport<HTMLUListElement>(showing && hasOptions);
  const emptyRef = useFitInViewport<HTMLDivElement>(showing && !hasOptions);
  // While the note stands in for the list the input is described by it (after
  // the help line and the error), so someone who tabs into an empty box hears
  // why nothing opened: a live region drawn with its words already in it is
  // often not announced.
  const emptyId = `${listboxId}-empty`;
  const inputDescribedBy = showing && !hasOptions ? [describedBy, emptyId].filter(Boolean).join(" ") : describedBy;

  // Group only when any option declares a group; render order follows options.
  const groups = useMemo(() => {
    const byGroup = new Map<string, ComboOption[]>();
    for (const o of visible) byGroup.set(o.group ?? "", [...(byGroup.get(o.group ?? "") ?? []), o]);
    return [...byGroup.entries()];
  }, [visible]);

  const activeId = open && !disabled && visible[activeIndex] ? optionId(listboxId, activeIndex) : undefined;
  // Keep the active row in view as the arrow keys move past the list's edge.
  // Keyboard moves only: scrolling on hover would slide the next row under a
  // resting pointer, which hovers it, which scrolls again.
  const keyMove = useRef(false);
  useEffect(() => {
    if (activeId && keyMove.current) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
    keyMove.current = false;
  }, [activeId]);

  function choose(o: ComboOption) { onChange(o.id); setQuery(""); setOpen(false); }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!open && (e.key === "ArrowDown" || e.key === "Enter")) {
      setOpen(true); setActiveIndex(0); e.preventDefault(); return;
    }
    if (!open) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") keyMove.current = true;
    if (e.key === "ArrowDown") { setActiveIndex((i) => Math.min(i + 1, visible.length - 1)); e.preventDefault(); }
    else if (e.key === "ArrowUp") { setActiveIndex((i) => Math.max(i - 1, 0)); e.preventDefault(); }
    else if (e.key === "Enter") { if (visible[activeIndex]) choose(visible[activeIndex]); e.preventDefault(); }
    else if (e.key === "Escape") { setOpen(false); e.preventDefault(); }
  }

  return (
    <div className={`relative ${className}`.trim()}>
      {name != null && (
        <input type="hidden" name={name} value={value == null ? "" : String(value)} required={required} />
      )}
      {/* Label geometry replicates the hubs' native fields exactly — an
          INLINE span (so it centers in the container's inherited line box
          the same way sibling labels do) with the field carrying mt-0.5.
          A block label with its own margin can never line up with those
          neighbors across contexts. */}
      <span className={hideLabel ? "sr-only" : (labelClassName ?? "text-xs text-brand-muted")}>
        {label}
        {required && !hideLabel && <RequiredMark />}
      </span>
      {selected && !open ? (
        // The chosen card (v0.49.3). Its two lines wrap at spaces even inside a
        // `whitespace-nowrap` table cell (`whitespace-normal`: white-space is
        // inherited, and a nowrap name painted across Change and Clear). The
        // row wraps too: the links drop under the name only when the name's
        // longest word and the links do not fit side by side.
        <div id={disabled ? id : undefined} data-combobox-picked=""
          className={`${hideLabel ? "" : "mt-0.5 "}${COMBOBOX_PICKED_ROW_CLASS} rounded-md ${BORDER} bg-brand-surface px-2 py-1.5`}>
          <div className={COMBOBOX_PICKED_NAME_COLUMN_CLASS}>
            <div className="whitespace-normal break-words text-sm font-medium text-brand-navy">{selected.label}</div>
            {selected.sublabel && <div className="whitespace-normal break-words text-xs text-brand-muted">{selected.sublabel}</div>}
          </div>
          {!disabled && (
            <div className="flex shrink-0 items-center gap-2 text-xs">
              {/* Named by its own text, never by a label: a button is labelable,
                  so a <label for> pointing at the picker's id (Field with an
                  id, or a hub's own label) would otherwise rename it with the
                  label's whole text. aria-labelledby outranks an associated
                  label in the name. A click on such a label still presses
                  Change, as a click on it focuses the input when empty. */}
              <button type="button" id={id} className="font-medium text-brand hover:underline"
                aria-labelledby={changeTextId}
                aria-describedby={describedBy}
                onClick={() => { setOpen(true); setQuery(""); setActiveIndex(0); setTimeout(() => inputRef.current?.focus(), 0); }}>
                <span id={changeTextId}>Change</span>
              </button>
              {clearable && (
                <button type="button" className="text-brand-muted hover:underline" onClick={() => onChange(null)}>
                  Clear
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <input
          ref={inputRef} id={id} type="text" role="combobox"
          aria-expanded={showing && hasOptions} aria-controls={listboxId} aria-autocomplete="list" aria-label={label}
          aria-activedescendant={activeId}
          aria-required={required || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={inputDescribedBy}
          disabled={disabled} value={query} placeholder={placeholder}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); setActiveIndex(0); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKeyDown}
          className={`${hideLabel ? "" : "mt-0.5 "}${INPUT_CLASS}`}
        />
      )}
      {help && <span id={helpId} className="mt-1 block text-xs text-brand-muted">{help}</span>}
      {error && <FieldError id={errorId} className="mt-1 block">{error}</FieldError>}
      {open && !disabled && (
        <span aria-live="polite" className="sr-only">
          {filtered.length === 0 ? "No results" : `${filtered.length} results`}
        </span>
      )}
      {showing && !hasOptions && (
        // Not a listbox and not a live region: the count line above has
        // already said "No results", and saying it twice helps nobody. The
        // input is described by it instead.
        <div ref={emptyRef} id={emptyId} data-combobox-empty=""
          className={`absolute z-20 mt-1 w-full min-w-[min(24rem,calc(100vw-1rem))] whitespace-normal rounded-md ${BORDER} bg-white p-1 shadow-lg dark:bg-zinc-900`}>
          <p className="px-2 py-2 text-sm text-brand-muted">
            {query.trim() ? `No matches for “${query}”.` : "No options to choose from."}
          </p>
        </div>
      )}
      {showing && hasOptions && (
        <ul ref={listRef} id={listboxId} role="listbox" aria-label={`${label} options`}
          className={`absolute z-20 mt-1 max-h-72 w-full min-w-[min(24rem,calc(100vw-1rem))] overflow-y-auto whitespace-normal rounded-md ${BORDER} bg-white p-1 shadow-lg dark:bg-zinc-900`}>
          {groups.map(([groupName, opts], gi) => (
            <li key={groupName || "_"} role={groupName ? "group" : "presentation"}
              aria-labelledby={groupName ? `${listboxId}-group-${gi}` : undefined}>
              {groupName && (
                <div id={`${listboxId}-group-${gi}`} role="presentation"
                  className="px-2 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-brand-muted">
                  {groupName}
                </div>
              )}
              <ul role="presentation">
                {opts.map((o) => {
                  const flatIndex = visible.indexOf(o);
                  const active = flatIndex === activeIndex;
                  const chosen = o.id === value;
                  return (
                    <li key={o.id} id={optionId(listboxId, flatIndex)} role="option" aria-selected={chosen}
                      data-active={active || undefined}
                      className={`flex cursor-pointer items-start gap-1.5 rounded px-2 py-1.5 ${
                        active
                          ? "bg-blue-50 ring-2 ring-inset ring-brand dark:bg-zinc-800 forced-colors:outline forced-colors:outline-2 forced-colors:outline-[Highlight]"
                          : ""
                      }`}
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onMouseDown={(e) => { e.preventDefault(); choose(o); }}>
                      <span aria-hidden className="w-4 shrink-0 text-sm text-brand">{chosen ? "✓" : ""}</span>
                      <span className="min-w-0">
                        <span className={`block break-words text-sm text-zinc-900 dark:text-zinc-100 ${chosen ? "font-semibold" : ""}`}>{o.label}</span>
                        {o.sublabel && <span className={`block break-words text-xs ${active ? COMBOBOX_ACTIVE_SUBLABEL_INK_CLASS : COMBOBOX_SUBLABEL_INK_CLASS}`}>{o.sublabel}</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
          {overflow > 0 && (
            <li role="presentation" className="px-2 py-1.5 text-xs text-brand-muted">
              {overflow} more — keep typing to narrow.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
