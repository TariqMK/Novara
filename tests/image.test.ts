// Tests for the size of exported PNG and JPG images.
import { expect, test } from "vitest";
import { imageSize } from "../src/image";
import { makeNode } from "../src/model";
import { LIGHT } from "../src/palette";
import { diagramSize, exportSvg } from "../src/render";

test("images are twice the diagram's size", () => {
  expect(imageSize(500, 300)).toEqual({ w: 1000, h: 600 });
});

test("a huge diagram is scaled down to fit, in proportion", () => {
  for (const [w, h] of [[20000, 20000], [100000, 500], [500, 100000]]) {
    const s = imageSize(w, h);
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
