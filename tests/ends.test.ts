// Tests that connector ends stay where the user puts them, and that elbows find a way around the shapes.
import { describe, expect, it } from "vitest";
import { anchor, ARROW_GAP, dist, edgeGeometry, lineCrossesBox, placeOn, type Pt } from "../src/geometry";
import { EDGE_STYLES, makeEdge, makeNode, parse, serialize, SHAPE_KINDS, SIDES, type Diagram } from "../src/model";
import { edgeGeom, pinEnds } from "../src/render";

const byId = (d: Diagram) => new Map(d.nodes.map((n) => [n.id, n]));
const spots: Pt[] = [];
for (const x of [-500, -190, -60, 0, 150, 500]) for (const y of [-400, -110, 0, 90, 400]) if (x || y) spots.push({ x, y });

describe("connector ends", () => {
  it("never move on their shape when the other shape moves", () => {
    for (const style of EDGE_STYLES)
      for (const side of SIDES)
        for (const points of [undefined, [{ x: 150, y: 30 }], [{ x: 150, y: 30 }, { x: 150, y: 230 }], [{ x: 150, y: 0 }, { x: 150, y: 200 }, { x: 260, y: 200 }, { x: 260, y: 90 }]]) {
          const [a, b] = [makeNode("rect", 0, 0), makeNode("diamond", 0, 0)];
          const e = { ...makeEdge(a.id, b.id, side, "top"), style, points };
          e.from.at = 0.3;
          for (const p of spots) {
            Object.assign(b, p);
            const g = edgeGeom(e, byId({ nodes: [a, b], edges: [] }))!;
            expect(g.start).toEqual(anchor(a, side, 0.3));
            expect(g.end).toEqual(anchor(b, "top"));
          }
        }
  });

  it("without a side are fixed where they are drawn, so old files look the same", () => {
    for (const style of EDGE_STYLES)
      for (const points of [undefined, [{ x: -200, y: 0 }, { x: -200, y: 260 }]]) {
        const d: Diagram = { nodes: [makeNode("rect", 0, 0), makeNode("pill", 300, 260)], edges: [] };
        const e = { ...makeEdge(d.nodes[0].id, d.nodes[1].id), style, ...(points ? { points } : {}) };
        const before = edgeGeom(e, byId(d))!;
        pinEnds([e], d.nodes);
        expect(e.from.side && e.to.side).toBeTruthy();
        expect(edgeGeom(e, byId(d))).toEqual(before);
        d.nodes[1].x = -900;
        expect(edgeGeom(e, byId(d))!.start).toEqual(before.start);
      }
  });

  it("are saved with their place, and bad places are ignored", () => {
    const d: Diagram = { nodes: [makeNode("rect", 0, 0), makeNode("rect", 300, 0)], edges: [] };
    const e = makeEdge(d.nodes[0].id, d.nodes[1].id, "top", "left");
    e.from.at = 0.2;
    d.edges.push(e);
    expect(parse(serialize(d))).toEqual(d);
    const bad = JSON.parse(serialize(d));
    bad.edges[0].from.at = 4;
    expect(parse(JSON.stringify(bad)).edges[0].from).toEqual({ node: e.from.node, side: "top" });
  });

  it("can be put anywhere around a shape, and snap to the middle", () => {
    const b = { x: 0, y: 0, w: 200, h: 100 };
    expect(placeOn(b, { x: 40, y: -5 })).toEqual({ side: "top", at: 0.2 });
    expect(placeOn(b, { x: 230, y: 75 })).toEqual({ side: "right", at: 0.75 });
    expect(placeOn(b, { x: 104, y: 120 }, [], 6)).toEqual({ side: "bottom" });
    expect(placeOn(b, { x: -9, y: 22 }, [{ x: -300, y: 20 }], 6)).toEqual({ side: "left", at: 0.2 });
  });

  it("stay inside the box of every shape", () => {
    for (const kind of SHAPE_KINDS) for (const side of SIDES) for (let at = 0.04; at <= 0.96; at += 0.02) {
      const n = { ...makeNode(kind, 100, 100) };
      const p = anchor(n, side, at);
      expect(p.x >= n.x - 0.01 && p.x <= n.x + n.w + 0.01 && p.y >= n.y - 0.01 && p.y <= n.y + n.h + 0.01, `${kind} ${side} ${at}`).toBe(true);
    }
  });
});

describe("elbow routes", () => {
  it("go around both shapes whichever sides they use", () => {
    const a = { x: 0, y: 0, w: 168, h: 72 };
    for (const x of [-400, 0, 400]) for (const y of [-300, 0, 300]) {
      if (!x && !y) continue;
      const b = { ...a, x, y };
      for (const sa of SIDES) for (const sb of SIDES) {
        const { route } = edgeGeometry(a, sa, b, sb, "elbow");
        const where = `${sa} to ${sb} at ${x},${y}`;
        expect(lineCrossesBox(route, a) || lineCrossesBox(route, b), where).toBe(false);
        for (let i = 1; i < route.length; i++) expect(Math.min(Math.abs(route[i].x - route[i - 1].x), Math.abs(route[i].y - route[i - 1].y)), where).toBeLessThan(0.01);
      }
    }
  });
});

describe("arrowheads", () => {
  /** The first and last points of a drawn path. */
  const tips = (d: string): [Pt, Pt] => {
    const n = d.match(/-?[\d.]+/g)!.map(Number);
    return [{ x: n[0], y: n[1] }, { x: n[n.length - 2], y: n[n.length - 1] }];
  };
  const facing = { left: { x: -400, y: 0 }, right: { x: 400, y: 0 }, top: { x: 0, y: -400 }, bottom: { x: 0, y: 400 } };
  const opposite = { left: "right", right: "left", top: "bottom", bottom: "top" } as const;

  it("stop just short of every shape, on every side, in every style", () => {
    for (const kind of SHAPE_KINDS)
      for (const side of SIDES)
        for (const at of [0.25, 0.5, 0.75])
          for (const style of EDGE_STYLES) {
            const b = makeNode(kind, 0, 0);
            const a = { ...makeNode(kind, 0, 0), ...facing[side] };
            const outline = SIDES.flatMap((s) => Array.from({ length: 401 }, (_, i) => anchor(b, s, i / 400)));
            const where = `${kind} ${side} ${at} ${style}`;
            const e = { ...makeEdge(a.id, b.id, opposite[side], side), style };
            e.to.at = at;
            const nodes = new Map([[a.id, a], [b.id, b]]);
            const gap = (p: Pt) => Math.min(...outline.map((o) => dist(o, p)));

            const [start, end] = tips(edgeGeom({ ...e, arrow: "end" }, nodes)!.d);
            expect(gap(end), where).toBeGreaterThan(ARROW_GAP * 0.5);
            expect(gap(end), where).toBeLessThan(ARROW_GAP * 1.3);
            const g = edgeGeom({ ...e, arrow: "none" }, nodes)!;
            expect(dist(start, g.start), `${where}, end without an arrowhead`).toBeLessThan(0.1);
            expect(dist(tips(g.d)[1], g.end), `${where}, no arrowheads`).toBeLessThan(0.1);
            const both = tips(edgeGeom({ ...e, arrow: "both" }, nodes)!.d);
            expect(dist(both[0], g.start), `${where}, both`).toBeGreaterThan(ARROW_GAP * 0.99);
            expect(dist(both[1], end), `${where}, both`).toBeLessThan(0.1);
          }
  });

  it("still fit when the shapes are almost touching", () => {
    const [a, b] = [{ x: 0, y: 0, w: 100, h: 60 }, { x: 106, y: 0, w: 100, h: 60 }];
    for (const style of ["straight", "curve"] as const) {
      const [start, end] = tips(edgeGeometry(a, "right", b, "left", style, [], 0.5, 0.5, 0.5, "both").d);
      expect(end.x, style).toBeGreaterThan(start.x);
    }
  });
});
