import { Children, cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from "react";

// Labeled form-control wrapper. Standardizes the label / required-marker / hint
// / error stack so dense editors stop re-implementing it inline. The control
// itself is passed as children — Field is layout + labeling, not an <input>, so
// it works for text inputs, selects, textareas, and grouped controls alike.
//
// The <label> holds the label text only; hint and error sit after it and are
// tied to the control with aria-describedby, so they never become part of the
// control's name ("Password First time here?…") or get read twice (UX audit
// 2026-10-21, FND-10). When the child is one plain element (<input>, <select>,
// <textarea>) Field gives it an id if it has none and adds the hint / error
// ids to its aria-describedby itself. A component child (AdaptiveSelect, a
// grouped control) keeps a wrapping label for the association; point its
// control's aria-describedby at `fieldHintId(id)` / `fieldErrorId(id)`.
// A component child with no `id` has nothing to point at, so its hint and
// error stay inside the wrapping label (read as part of the name, as before).
//
// Label geometry is the hubs' native-field idiom, shared with AdaptiveSelect and
// SearchCombobox: a block wrapper, an INLINE label span (it sits in the
// container's inherited line box exactly like a hand-rolled
// `<label class="block"><span>…</span><input class="mt-0.5">`), and the control
// carrying `mt-0.5`; hint / error follow with `mt-1`. Field used to be a flex
// column with `gap-1`, which made its label a 16px line box (text-xs) next to
// ~21px inherited line boxes on the neighbouring pickers, so controls in one
// grid row landed ~5px apart (Project Hub, Onboard a Resource, 2026-09-10).
//
// Required-field convention (DESIGN-CONVENTIONS §3 "Required fields"): the
// label carries <RequiredMark/> (a red asterisk, aria-hidden), the
// control itself carries `required` / aria-required so assistive tech announces
// it, and the form opens with <RequiredLegend/> explaining the asterisk.
// Errors appear on save under the field (<FieldError/>, role="alert") — never
// on the first keystroke.
//
// The red of the error words and of both asterisks is the theme's red for
// words, `--ryg-red-text` (v0.53.3), not `--brand-danger`: the danger token is
// a colour for fills, borders and icons, and as 12px words it was under 4.5:1
// on almost every light ground but white (4.49:1 on zinc-50, 4.41:1 on the
// Sequel and OrthoNebraska surface, 4.24:1 on Fox Valley's). One class and no `dark:` twin: the token
// carries its own dark value, and it is not a raw palette step, so the
// dark-mode contrast rescue leaves it alone (tests/field-error-contrast.test.ts).

const LABELABLE = new Set(["input", "select", "textarea"]);

export const REQUIRED_LEGEND_TEXT = "Required field";
export const ALL_REQUIRED_LEGEND_TEXT = "All fields are required";

/** The asterisk that marks a required label. Decorative for AT — the control's
 *  `required` / aria-required is what gets announced. */
export function RequiredMark({ className = "" }: { className?: string }) {
  return (
    <span className={`text-ryg-red-text ${className}`.trim()} aria-hidden="true">
      {" *"}
    </span>
  );
}

/** The one-line legend every form with a required field opens with. */
export function RequiredLegend({
  allRequired = false,
  className = "",
}: {
  allRequired?: boolean;
  className?: string;
}) {
  return (
    <p className={`text-xs text-brand-muted ${className}`.trim()}>
      {allRequired ? (
        ALL_REQUIRED_LEGEND_TEXT
      ) : (
        <>
          <span className="text-ryg-red-text" aria-hidden="true">
            *
          </span>{" "}
          {REQUIRED_LEGEND_TEXT}
        </>
      )}
    </p>
  );
}

export function fieldErrorId(id: string): string {
  return `${id}-error`;
}

export function fieldHintId(id: string): string {
  return `${id}-hint`;
}

/** Inline validation message under a control. Give it the id from
 *  fieldErrorId(controlId) and point the control's aria-describedby at it.
 *  `className` is for layout only (`mt-1 block`): a second text colour passed
 *  there does not reliably win (Tailwind v4 has no class-order precedence). */
export function FieldError({
  id,
  children,
  className = "",
}: {
  id?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span id={id} role="alert" className={`text-xs text-ryg-red-text ${className}`.trim()}>
      {children}
    </span>
  );
}

export function Field({
  label,
  hint,
  error,
  required = false,
  id,
  className = "",
  labelClassName,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  /** The wrapped control's id — enables htmlFor and a stable error id. */
  id?: string;
  className?: string;
  /** Replaces the default label classes so a host form's label typography
   *  (uppercase, navy, …) carries through. */
  labelClassName?: string;
  children: ReactNode;
}) {
  const autoId = useId();
  const only = Children.count(children) === 1 && isValidElement(children) ? children : null;
  // A labelable form element can take an id and aria-describedby from us. A
  // wrapper (<div>, <fieldset>) is not labelable, so it keeps the wrapping label.
  const plain =
    only && typeof only.type === "string" && LABELABLE.has(only.type)
      ? (only as ReactElement<Record<string, unknown>>)
      : null;
  const controlId = id ?? (plain ? ((plain.props.id as string | undefined) ?? autoId) : undefined);
  const hintId = hint && controlId ? fieldHintId(controlId) : undefined;
  const errorId = error && controlId ? fieldErrorId(controlId) : undefined;
  const labelText = (
    <>
      {label}
      {required && <RequiredMark />}
    </>
  );
  const labelCls = labelClassName ?? "text-zinc-600 dark:text-zinc-400";
  const after = (
    <>
      {hint && (
        <span id={hintId} className="mt-1 block text-xs text-brand-muted">
          {hint}
        </span>
      )}
      {error && (
        <FieldError id={errorId} className="mt-1 block">
          {error}
        </FieldError>
      )}
    </>
  );

  if (plain && controlId) {
    const own = ((plain.props["aria-describedby"] as string | undefined) ?? "").split(/\s+/);
    const describedBy = [...new Set([...own, hintId, errorId].filter(Boolean))].join(" ") || undefined;
    return (
      <div className={`block ${className}`.trim()}>
        <label htmlFor={controlId} className={labelCls}>
          {labelText}
        </label>
        <span className="mt-0.5 block">
          {cloneElement(plain, { id: controlId, "aria-describedby": describedBy })}
        </span>
        {after}
      </div>
    );
  }

  // A wrapper or component child with no `id`: nothing outside the label can
  // point at the control, so hint and error stay inside the wrapping label,
  // where they reach assistive tech as part of the name (the pre-v0.28 path).
  // Pass `id` (and wire aria-describedby to fieldHintId(id)) to keep them out.
  if (!controlId) {
    return (
      <div className={`block ${className}`.trim()}>
        <label className="block">
          <span className={labelCls}>{labelText}</span>
          <span className="mt-0.5 block">{children}</span>
          {after}
        </label>
      </div>
    );
  }

  return (
    <div className={`block ${className}`.trim()}>
      <label htmlFor={id} className="block">
        <span className={labelCls}>{labelText}</span>
        <span className="mt-0.5 block">{children}</span>
      </label>
      {after}
    </div>
  );
}
