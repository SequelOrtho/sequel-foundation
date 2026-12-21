"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "./Button";
import { SaveStateIndicator } from "./SaveState";
import { FloatingSaveBar } from "./FloatingSaveBar";
import { floatingSaveActive } from "./floating-save";
import { useUnsavedGuard } from "./unsaved-guard";
import { formSnapshot, isListEvent, serverSnapshot, snapshotEqual, type FormSnapshot } from "./form-dirty";

// Save-surface kit (DESIGN-CONVENTIONS §3, the save conventions):
//   1. Saving keeps you in place — confirm with a toast + the SaveState chip;
//      never navigate away on success. Navigation is the user's move.
//   2. Save is disabled until something actually changed (dirty-aware), with
//      the reason on the disabled control's title.
//   3. The Save row follows you while there is something to save (v0.50.0):
//      `float` keeps the bar at the bottom of the window while its form or
//      section is dirty, saving or showing a refused save, and it settles
//      back in its own place at the end of that box. Both are dirty-aware.
// useSaveRunner holds the async lifecycle; SectionSaveBar is the standard
// affordance (button + SaveStateIndicator + inline error); useFormDirty wires
// dirty detection onto an uncontrolled <form>: the server's form as baseline,
// compared with the live one.

export type DraftSave = {
  /** True when the draft differs from the last committed baseline. */
  dirty: boolean;
  runner: SaveRunner;
};

export type SaveRunner = {
  saving: boolean;
  savedAt: number | null;
  error: string | null;
  /** Run the save; resolves true on success. Errors land in `error`. */
  run: () => Promise<boolean>;
};

/**
 * Async save lifecycle for one save surface (a section or a whole form).
 * `onSave` returning `false` (or throwing) marks failure; anything else marks
 * success and stamps `savedAt`. Fire the confirmation toast inside `onSave` —
 * messages are the app's voice, the runner only tracks state.
 */
export function useSaveRunner(onSave: () => Promise<boolean | void>): SaveRunner {
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await onSave();
      const ok = result !== false;
      if (ok) setSavedAt(Date.now());
      else setError("Save failed.");
      return ok;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
      return false;
    } finally {
      setSaving(false);
    }
  }, [onSave]);
  return { saving, savedAt, error, run };
}

const subscribeToNothing = () => () => {};

/**
 * Dirty detection for an uncontrolled form (or one form SECTION): the baseline
 * is the form as the server sent it, recompared on every input/change event.
 *
 *   const d = useFormDirty();
 *   <form ref={d.attach} onInput={d.recheck} onChange={d.recheck}>…</form>
 *   // after a successful save: d.markClean()
 *
 * The baseline is `serverSnapshot`, never the live form: a value picked while
 * the page's script was still loading, or put back by the browser after a
 * reload or Back, is in the form before this hook runs. It counts as a change
 * from the start (`dirty` is true once the form attaches), so Save is on and
 * the save sends it.
 *
 * A CONTROLLED field inside the form (`value={state}`) is the form's own to
 * reconcile: React puts its state back over an early pick without an event.
 * Read the control's value when the form attaches and adopt it into state, or
 * the pick is lost on screen (it is never saved wrongly). The hook rechecks
 * just after mount, so a pick React has put back does not leave Save on.
 *
 * Wire it exactly as above, `onChange` included: `recheck` skips a list's
 * `input` event and compares on its `change` event instead (v0.46.3). A browser
 * sends the two in turn, and state set in between makes React put a controlled
 * list back before its own `onChange` runs, so the pick was lost and Save
 * stayed off. A form with its own recheck uses `isListEvent` the same way.
 */
function isInputEventFromList(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const ev = e as { type?: unknown; target?: EventTarget | null };
  return ev.type === "input" && isListEvent({ target: ev.target ?? null });
}

export function useFormDirty() {
  const formRef = useRef<HTMLFormElement | null>(null);
  const baseline = useRef<FormSnapshot | null>(null);
  const [dirty, setDirty] = useState(false);
  const recheck = useCallback((e?: unknown) => {
    // A list's `input` event is left to its `change` event (see `isListEvent`):
    // setting state between the two puts a controlled list back and loses the pick.
    if (isInputEventFromList(e)) return;
    const el = formRef.current;
    if (!el || baseline.current === null) return;
    setDirty(!snapshotEqual(baseline.current, formSnapshot(el)));
  }, []);
  // True only while React is hydrating server HTML: the one moment a form can
  // already hold a value its script never saw. `attach` changes identity when
  // it turns false; the baseline is taken once, so the second call is a no-op.
  const hydrating = useSyncExternalStore(
    subscribeToNothing,
    () => false,
    () => true,
  );
  const attach = useCallback(
    (el: HTMLFormElement | null) => {
      formRef.current = el;
      if (el && baseline.current === null) {
        baseline.current = serverSnapshot(el, { hydrating });
        if (!snapshotEqual(baseline.current, formSnapshot(el))) setDirty(true);
      }
    },
    [hydrating],
  );
  // React puts a controlled field's state back over an early pick without an
  // event, and does it after this effect has run, so look again a tick later.
  useEffect(() => {
    recheck();
    const later = setTimeout(recheck, 0);
    return () => clearTimeout(later);
  }, [recheck]);
  const markClean = useCallback(() => {
    const el = formRef.current;
    if (el) baseline.current = formSnapshot(el);
    setDirty(false);
  }, []);
  return { attach, recheck, markClean, dirty };
}

/**
 * The standard save affordance: dirty-disabled Save + SaveState chip + inline
 * error. Use size "sm" inside sections, "md" for the bottom Save-all.
 */
/**
 * Dirty-aware save for a CONTROLLED draft — the object/array form of
 * `useFormDirty`, which only covers uncontrolled <form> elements. Dirty is a
 * JSON snapshot of `draftDeps` compared against the last committed baseline,
 * and the tab-close guard is wired for free.
 *
 * Pass EVERY piece of state the `persist` body reads as `draftDeps`, or Save
 * will not light up when that state changes.
 *
 *   const save = useDraftSave("pilot", [draft], async () => {
 *     await patch({ pilot: draft });
 *   });
 *   <SectionSaveBar dirty={save.dirty} runner={save.runner} />
 *
 * The snapshot is deliberately NOT memoized. It looks like it should be — it
 * re-serializes on renders where the draft did not change — but that was
 * measured on the worst real draft in the fleet (a 10-clinic, 241-question
 * diligence questionnaire, ~80KB) at 0.17ms, about 1% of a frame and far below
 * the cost of the re-render that triggered it. Memoizing needs a
 * caller-supplied dependency list, which the React Compiler's
 * `react-hooks/use-memo` rule rejects for not being a literal. Not worth a
 * suppression or a contract change; revisit only with a measurement showing
 * otherwise.
 */
export function useDraftSave(
  guardKey: string,
  draftDeps: unknown[],
  persist: () => Promise<void>,
): DraftSave {
  const snap = JSON.stringify(draftDeps) ?? "";
  const [baseline, setBaseline] = useState(snap);
  const dirty = snap !== baseline;
  const runner = useSaveRunner(async () => {
    // Capture before the await: this closure belongs to the render the user is
    // looking at, so the baseline moves to exactly what was saved even if they
    // keep typing during the request.
    const committed = snap;
    await persist();
    setBaseline(committed);
  });
  useUnsavedGuard(`draft:${guardKey}`, dirty);
  return { dirty, runner };
}

export function SectionSaveBar({
  dirty,
  runner,
  label = "Save",
  busyLabel = "Saving…",
  size = "sm",
  disabled = false,
  className = "",
  float = false,
  ground,
}: {
  dirty: boolean;
  runner: SaveRunner;
  label?: string;
  busyLabel?: string;
  size?: "sm" | "md";
  disabled?: boolean;
  className?: string;
  /**
   * Ride at the bottom of the window while dirty, saving or showing a refused
   * save (`FloatingSaveBar`, v0.50.0). The bar must be the last child of the
   * box it follows (its form or section). Off by default: the row is in flow.
   */
  float?: boolean;
  /** With `float`: the bar's opaque ground, to match a tinted card (default white / zinc-900). */
  ground?: string;
}) {
  const row = `flex flex-wrap items-center gap-3 ${className}`.trim();
  const contents = (
    <>
      {/* busy (not disabled) while saving: Button's busy prop sets aria-busy and
          swaps the label, which a bare `disabled` drops — and this is the most
          reliably async control in the kit, so it is the one that most needs to
          announce itself. */}
      <Button
        type="button"
        size={size}
        disabled={disabled || !dirty}
        busy={runner.saving}
        busyLabel={busyLabel}
        title={!dirty && !runner.saving ? "No changes to save" : undefined}
        onClick={() => void runner.run()}
      >
        {label}
      </Button>
      <SaveStateIndicator saving={runner.saving} dirty={dirty && !runner.saving} savedAt={runner.savedAt} />
      {/* Error words read the theme's red for words (v0.53.3; DESIGN-CONVENTIONS §3
          "Required fields"): one token, no `dark:` twin, as ui/Field.tsx explains. */}
      {runner.error && (
        <span role="alert" className="text-xs text-ryg-red-text">
          {runner.error}
        </span>
      )}
    </>
  );
  if (float) {
    return (
      <FloatingSaveBar active={floatingSaveActive({ dirty, saving: runner.saving, error: runner.error })} ground={ground} className={row}>
        {contents}
      </FloatingSaveBar>
    );
  }
  return (
    <div className={row} data-no-print>
      {contents}
    </div>
  );
}
