// Tests for the size of exported PNG and JPG images.
import { expect, test } from "vitest";
import { imageSize } from "../src/image";
import { makeEdge, makeNode } from "../src/model";
import { DARK, LIGHT } from "../src/palette";
import { diagramSize, exportSvg } from "../src/render";

test("images are the chosen multiple of the diagram's size", () => {
  expect(imageSize(500, 300, 1)).toEqual({ w: 500, h: 300, limited: false });
  expect(imageSize(500, 300, 2)).toEqual({ w: 1000, h: 600, limited: false });
  expect(imageSize(500, 300, 4)).toEqual({ w: 2000, h: 1200, limited: false });
});

test("a huge diagram is scaled down to fit, in proportion", () => {
  for (const [w, h] of [[20000, 20000], [100000, 500], [500, 100000]]) {
    const s = imageSize(w, h, 2);
    expect(s.limited).toBe(true);
    expect(Math.max(s.w, s.h)).toBeLessThanOrEqual(16000);
    expect(s.w * s.h).toBeLessThanOrEqual(64_000_000);
    expect(s.w / s.h / (w / h)).toBeCloseTo(1, 1);
  }
});

test("a set size changes the SVG's size but not the area it shows", () => {
  const d = { nodes: [makeNode("rect", 0, 0, "mint")], edges: [] };
  const { w, h } = diagramSize(d);
  const view = (svg: string) => svg.match(/viewBox="[^"]+"/)![0];
  const big = exportSvg(d, LIGHT, { w: w * 2, h: h * 2 });
  expect(big).toContain(`width="${w * 2}" height="${h * 2}"`);
  expect(view(big)).toBe(view(exportSvg(d, LIGHT)));
});

test("a coloured connector is exported with an arrowhead in the same colour", () => {
  const [a, b] = [makeNode("rect", 0, 0), makeNode("rect", 400, 0)];
  const e = makeEdge(a.id, b.id);
  e.color = "sky";
  const svg = exportSvg({ nodes: [a, b], edges: [e] }, LIGHT);
  const { stroke } = LIGHT.shapes.sky;
  expect(svg).toMatch(new RegExp(`<marker id="nv-arrow-sky".*?fill="${stroke}"`));
  expect(svg).toMatch(new RegExp(`stroke="${stroke}" stroke-width="1.75"[^>]*marker-end="url\\(#nv-arrow-sky\\)"`));
});

test("a dark export uses the dark canvas and shape colours", () => {
  const svg = exportSvg({ nodes: [makeNode("rect", 0, 0, "mint")], edges: [] }, DARK);
  expect(svg).toContain(`fill="${DARK.canvas}"`);
  expect(svg).toContain(DARK.shapes.mint.fill);
  expect(svg).not.toContain(LIGHT.canvas);
});
