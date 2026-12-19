// Approved-state indicators. Pattern per design-system research (Carbon /
// Polaris / Atlassian / GOV.UK): a checkmark icon inside a filled green circle
// (the stepper completed-step idiom) plus a tinted chip with a past-tense text
// label — icon + label together, never color alone. Greens chosen for WCAG
// contrast: emerald-800 text on emerald-100 ≥ 4.5:1; the icon circle is
// decorative reinforcement (aria-hidden).
//
// The chip is outlined in its own colour (DESIGN-CONVENTIONS §2 "A status pill
// is outlined in its colour and carries an icon"; owner, Mike, 2026-12-06,
// asked "Should already-coloured pills also get a coloured outline?": "yes").
// The border's pixel comes out of the vertical padding (py-0.5 -> py-px), so
// the chip is the height it was. v0.45.1: it shipped unbordered until a hub's
// review found it beside pills that had taken the outline (Scheduler Hub).
//
// Decoupled from any domain type: pass the approval timestamp directly.
//
// The date is the approval's day in Central time, in US figures ("10/21/2026"),
// the same text on the server and on every device (v0.53.0; DESIGN-CONVENTIONS
// §4 "Two kinds of date"). Until then it was `toLocaleDateString()`: the
// server drew the UTC day and the browser then redrew its own zone's, so an
// evening approval showed tomorrow's date for a moment on first paint (a
// hydration mismatch), and two people in two zones read two dates. Pass
// `timeZone` to show another zone's day (a hub whose owner ruled that moments
// follow the viewer's zone); hand it a value the server and the browser agree
// on. A picked day is a calendar date and is shown as written, through no zone,
// however it arrives (`pickedDayKey`, the date module's one rule): its own
// text, "YYYY-MM-DD"; a date-time with no "Z" and no offset
// ("2026-12-17T12:00:00": its date part, never parsed in the machine's zone,
// which gave the server one day and a far-east browser another); or a value
// at exactly UTC midnight (`new Date("2026-07-14")`). Anything else is an
// instant.

import { calendarShortDate, pickedDayKey, shortDate } from "./dates";

export function CheckCircle() {
  return (
    <span
      aria-hidden
      className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-emerald-600 text-white text-[9px] font-bold leading-none"
    >
      ✓
    </span>
  );
}

export function ApprovedBadge({
  approvedAt,
  label = "Approved",
  timeZone,
}: {
  /** The moment of approval (a Date, an ISO timestamp with its zone, epoch ms), or a picked day: "YYYY-MM-DD", a date-time with no zone, or a value at exactly UTC midnight. */
  approvedAt: string | number | Date;
  label?: string;
  /** IANA zone the moment's day is read in. Default Central (America/Chicago). */
  timeZone?: string;
}) {
  const picked = pickedDayKey(approvedAt);
  const day = picked ? calendarShortDate(picked) : shortDate(approvedAt, timeZone);
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-emerald-600 bg-emerald-100 px-2 py-px text-[11px] dark:border-emerald-500 dark:bg-emerald-900/40 font-medium text-emerald-800 dark:text-emerald-300">
      <CheckCircle />
      {day ? `${label} · ${day}` : label}
    </span>
  );
}
