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
}: {
  approvedAt: string | number | Date;
  label?: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-emerald-600 bg-emerald-100 px-2 py-px text-[11px] dark:border-emerald-500 dark:bg-emerald-900/40 font-medium text-emerald-800 dark:text-emerald-300">
      <CheckCircle />
      {label} · {new Date(approvedAt).toLocaleDateString()}
    </span>
  );
}
