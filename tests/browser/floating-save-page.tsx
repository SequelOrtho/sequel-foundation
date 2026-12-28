// The page scripts/floating-save-browser-check.mjs drives in Chromium: the
// real FloatingSaveBar, Field and theme, on a form long enough to scroll.
// Not a vitest file (jsdom lays nothing out); `npm run check:browser` runs it.
import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { FloatingSaveBar } from "../../ui/FloatingSaveBar";
import { reserveNoticeRoom } from "../../ui/floating-save";
import { INPUT_CLASS } from "../../ui/input-class";

const LINES = 70;
const NOTES = Array.from({ length: LINES }, (_, i) => `line ${i + 1}`).join("\n");
const BEFORE = Array.from({ length: 14 }, (_, i) => `f${i + 1}`);
const AFTER = Array.from({ length: 6 }, (_, i) => `f${i + 15}`);

declare global {
  interface Window {
    /** Driven by the check: a refused save's message under a field, a taller Save row, a summary above the fields. */
    check: { refuse(id: string): void; barNote(on: boolean): void; summary(on: boolean): void; notice(px: number): void };
  }
}

function Page() {
  const [values, setValues] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState(NOTES);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [barNote, setBarNote] = useState(false);
  const [summary, setSummary] = useState(false);
  const [notice, setNotice] = useState(0);
  const [presses, setPresses] = useState(0);
  const [edited, setEdited] = useState(false);
  const dirty = Object.keys(values).length > 0 || notes !== NOTES || presses > 0 || edited;
  const refused = Object.keys(errors).length > 0 || summary;
  window.check = {
    refuse: (id) => flushSync(() => setErrors((e) => ({ ...e, [id]: "Enter a value the hub accepts." }))),
    barNote: (on) => flushSync(() => setBarNote(on)),
    summary: (on) => flushSync(() => setSummary(on)),
    // A notice docked at the window's foot (a session's last-hour line): the row stands on it.
    notice: (px) => {
      reserveNoticeRoom(px);
      flushSync(() => setNotice(px));
    },
  };
  const text = (id: string) => (
    <Field key={id} id={id} label={`Field ${id}`} hint={`Hint for ${id}.`} error={errors[id]} className="mt-4">
      <input className={INPUT_CLASS} value={values[id] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [id]: e.target.value }))} />
    </Field>
  );
  return (
    <main className="mx-auto max-w-2xl p-4">
      <h1 className="text-xl font-semibold">Edit record</h1>
      <form onSubmit={(e) => e.preventDefault()}>
        {summary && (
          <div id="summary" role="alert" className="mt-4 h-32 rounded-md border border-zinc-300 p-3">
            The hub refused the save.
          </div>
        )}
        {BEFORE.map(text)}
        <Field id="notes" label="Notes" hint="Hint for notes." className="mt-4">
          <textarea className={INPUT_CLASS} rows={LINES} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {AFTER.slice(0, 3).map(text)}
        <p className="mt-4">
          <button id="add" type="button" className="rounded-md border border-zinc-400 px-3 py-2 text-sm" data-presses={presses} onClick={() => setPresses((n) => n + 1)}>
            Add a Row
          </button>
        </p>
        {AFTER.slice(3).map(text)}
        <p id="editor-label" className="mt-4 text-zinc-600">
          Editable region
        </p>
        <div id="editor" role="textbox" aria-multiline="true" aria-labelledby="editor-label" contentEditable suppressContentEditableWarning className="rounded-md border border-zinc-400 p-2 text-sm" onInput={() => setEdited(true)}>
          {Array.from({ length: LINES }, (_, i) => (
            <div key={i}>{`editable line ${i + 1}`}</div>
          ))}
        </div>
        <FloatingSaveBar active={dirty || refused} className="mt-4 flex flex-wrap items-center gap-3">
          <Button id="save" type="submit">
            Save All Changes
          </Button>
          <button id="cancel" type="button" className="text-sm underline">
            Cancel
          </button>
          {barNote && (
            <p id="bar-note" className="h-16 w-full text-sm">
              Not saved.
            </p>
          )}
        </FloatingSaveBar>
      </form>
      <p className="mt-8 h-96">After the form.</p>
      {notice > 0 && (
        <div id="notice" className="fixed inset-x-0 bottom-0 z-20 bg-zinc-200 text-sm" style={{ height: notice }}>
          Your sign-in ends soon.
        </div>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
