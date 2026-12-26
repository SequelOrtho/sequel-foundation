// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { FITS, fitsItsBox } from "../testing/fit.mjs";

// The limits of testing/fit that testing-fit.test.ts runs through without
// holding: each test here fails when its limit is moved by one. jsdom lays
// nothing out, so each element is told where its right edge is; the box's own is 600.

function box(html: string, rights: Record<string, number>, scrollWidth = 600) {
  document.body.innerHTML = `<div id="box">${html}</div>`;
  const el = document.getElementById("box")!;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const right = this === el ? 600 : (rights[this.id] ?? 600);
    return { right, left: 0, top: 0, bottom: 0, width: right, height: 0, x: 0, y: 0, toJSON: () => ({}) };
  });
  Object.defineProperty(el, "scrollWidth", { value: scrollWidth, configurable: true });
  Object.defineProperty(el, "clientWidth", { value: 600, configurable: true });
  Object.defineProperty(document.documentElement, "scrollWidth", { value: 1024, configurable: true });
  Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true });
  return el;
}

afterEach(() => vi.restoreAllMocks());

describe("fitsItsBox: its limits", () => {
  it("a pixel past the box's right edge is rounding and fits; anything more is drawn past it", () => {
    expect(fitsItsBox(box(`<p id="a">x</p>`, { a: 601 }))).toEqual(FITS);
    expect(fitsItsBox(box(`<p id="a">x</p>`, { a: 601.5 }))).toMatchObject({ inside: false, overflowing: ["p"] });
  });

  it("a box whose content is a pixel wider than it is rounding and does not scroll; two pixels do", () => {
    expect(fitsItsBox(box("", {}, 601))).toEqual(FITS);
    expect(fitsItsBox(box("", {}, 602))).toEqual({ ...FITS, box: false });
  });

  it("an element is named by its tag and its first three classes", () => {
    const r = fitsItsBox(box(`<p id="a" class="  one two  three four five ">x</p>`, { a: 700 }));
    expect(r.overflowing).toEqual(["p.one.two.three"]);
  });

  it("an element whose class is no text, as a drawing's is, is named by its tag", () => {
    const r = fitsItsBox(box(`<svg id="a" class="chart wide"><path id="b" /></svg>`, { a: 700, b: 700 }));
    expect(r.overflowing).toEqual(["svg", "path"]);
  });

  it("names the first five of them and no more", () => {
    const html = Array.from({ length: 7 }, (_, i) => `<p id="p${i}" class="c${i}">x</p>`).join("");
    const rights = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`p${i}`, 700]));
    const r = fitsItsBox(box(html, rights));
    expect(r.inside).toBe(false);
    expect(r.overflowing).toEqual(["p.c0", "p.c1", "p.c2", "p.c3", "p.c4"]);
  });
});
