// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { useFormDirty } from "../ui/SectionSave";
import { isListEvent } from "../ui/form-dirty";

// A browser sends a list's `input` event and then its `change` event. These
// tests send them as two events, as a real pick does: `fireEvent.change` sends
// one, which is why the lost pick was never seen in a unit test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ named = true }: { named?: boolean }) {
  const d = useFormDirty();
  const [type, setType] = useState("Sprint");
  const [owner, setOwner] = useState("a");
  return (
    <form ref={d.attach} onInput={d.recheck} onChange={d.recheck}>
      <input name="title" defaultValue="Plan" />
      <select name={named ? "type" : undefined} data-testid="type" value={type} onChange={(e) => setType(e.target.value)}>
        <option value="Sprint">Sprint</option>
        <option value="JDI">JDI</option>
      </select>
      <select name={named ? "owner" : undefined} data-testid="owner" value={owner} onChange={(e) => setOwner(e.target.value)}>
        <option value="a">A</option>
        <option value="b">B</option>
      </select>
      <output data-testid="dirty">{String(d.dirty)}</output>
      <output data-testid="state">{type}</output>
    </form>
  );
}

async function mount(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 5));
  });
  const q = <T extends HTMLElement>(id: string) => host.querySelector<T>(`[data-testid="${id}"]`)!;
  return { host, q, unmount: () => act(async () => root.unmount()) };
}

/** A real pick: set the value, then `input` and `change` as two separate events. */
async function pick(select: HTMLSelectElement, value: string) {
  select.value = value;
  await act(async () => {
    select.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  set.call(input, value);
  await act(async () => {
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("useFormDirty with a controlled list (input, then change)", () => {
  it("keeps the first pick on a clean form, and turns Save on", async () => {
    const { q, unmount } = await mount(<Probe />);
    expect(q("dirty").textContent).toBe("false");
    await pick(q<HTMLSelectElement>("type"), "JDI");
    expect(q<HTMLSelectElement>("type").value).toBe("JDI");
    expect(q("state").textContent).toBe("JDI");
    expect(q("dirty").textContent).toBe("true");
    await unmount();
  });

  // The next two cases reach their starting state WITHOUT relying on an earlier
  // list pick surviving: with the title changed, `dirty` does not flip on a
  // list's `input` event, so the first pick is kept even without the guard.
  it("keeps a pick that returns a dirty form to what the server sent, and turns Save off", async () => {
    const { host, q, unmount } = await mount(<Probe />);
    const title = host.querySelector<HTMLInputElement>('[name="title"]')!;
    await type(title, "Plan B");
    await pick(q<HTMLSelectElement>("type"), "JDI");
    expect(q("state").textContent).toBe("JDI");
    await type(title, "Plan");
    expect(q("dirty").textContent).toBe("true"); // dirty from the list alone
    await pick(q<HTMLSelectElement>("type"), "Sprint");
    expect(q<HTMLSelectElement>("type").value).toBe("Sprint");
    expect(q("state").textContent).toBe("Sprint");
    expect(q("dirty").textContent).toBe("false");
    await unmount();
  });

  it("keeps a pick on a second list that returns the form to clean while the first is unchanged", async () => {
    const { host, q, unmount } = await mount(<Probe />);
    const title = host.querySelector<HTMLInputElement>('[name="title"]')!;
    await type(title, "Plan B");
    await pick(q<HTMLSelectElement>("owner"), "b");
    await type(title, "Plan");
    await pick(q<HTMLSelectElement>("owner"), "a");
    expect(q<HTMLSelectElement>("owner").value).toBe("a");
    expect(q<HTMLSelectElement>("type").value).toBe("Sprint");
    expect(q("dirty").textContent).toBe("false");
    await unmount();
  });

  it("keeps the first pick on a controlled multi-select", async () => {
    function Multi() {
      const d = useFormDirty();
      const [tags, setTags] = useState<string[]>(["x"]);
      return (
        <form ref={d.attach} onInput={d.recheck} onChange={d.recheck}>
          <select
            multiple
            name="tags"
            data-testid="tags"
            value={tags}
            onChange={(e) => setTags(Array.from(e.target.selectedOptions, (o) => o.value))}
          >
            <option value="x">X</option>
            <option value="y">Y</option>
          </select>
          <output data-testid="dirty">{String(d.dirty)}</output>
          <output data-testid="state">{tags.join(",")}</output>
        </form>
      );
    }
    const { q, unmount } = await mount(<Multi />);
    expect(q("dirty").textContent).toBe("false");
    const select = q<HTMLSelectElement>("tags");
    select.options[1].selected = true;
    await act(async () => {
      select.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(q("state").textContent).toBe("x,y");
    expect(select.options[1].selected).toBe(true);
    expect(q("dirty").textContent).toBe("true");
    await unmount();
  });

  it("must not: typing is still compared on every input event", async () => {
    const { host, q, unmount } = await mount(<Probe />);
    const title = host.querySelector<HTMLInputElement>('[name="title"]')!;
    await type(title, "Plan B");
    expect(q("dirty").textContent).toBe("true");
    await type(title, "Plan");
    expect(q("dirty").textContent).toBe("false");
    await unmount();
  });

  it("must not: recheck() with no argument compares as before", async () => {
    let api: ReturnType<typeof useFormDirty> | null = null;
    function Bare() {
      const d = useFormDirty();
      api = d;
      return (
        <form ref={d.attach}>
          <select name="type" defaultValue="Sprint" data-testid="type">
            <option value="Sprint">Sprint</option>
            <option value="JDI">JDI</option>
          </select>
          <output data-testid="dirty">{String(d.dirty)}</output>
        </form>
      );
    }
    const { q, unmount } = await mount(<Bare />);
    q<HTMLSelectElement>("type").value = "JDI";
    await act(async () => {
      api!.recheck();
    });
    expect(q("dirty").textContent).toBe("true");
    await unmount();
  });
});

describe("isListEvent", () => {
  it("is true only for an event whose target is a list", () => {
    const select = document.createElement("select");
    const input = document.createElement("input");
    const area = document.createElement("textarea");
    expect(isListEvent({ target: select })).toBe(true);
    expect(isListEvent({ target: input })).toBe(false);
    expect(isListEvent({ target: area })).toBe(false);
    expect(isListEvent({ target: null })).toBe(false);
    expect(isListEvent(null)).toBe(false);
    expect(isListEvent(undefined)).toBe(false);
  });
});
