// Tests for connector routing, side picking and snapping guides.
import { describe, expect, it } from "vitest";
import { anchor, autoSides, edgeGeometry, lineCrossesBox, linesCross, moveRun, nearestOnLine, nearestSide, pointAlong, resizeBox, routeElbow, shapePath, simplify, snapBox, textCenter, textWidth, type Pt } from "../src/geometry";
import { DEFAULT_SIZE, SHAPE_KINDS, SIDES } from "../src/model";
import { wrapText } from "../src/text";

function isOrthogonal(pts: Pt[]): boolean {
  return pts.every((p, i) => i === 0 || Math.abs(p.x - pts[i - 1].x) < 0.01 || Math.abs(p.y - pts[i - 1].y) < 0.01);
}

describe("autoSides", () => {
  it("connects side by side boxes left to right", () => {
    expect(autoSides({ x: 0, y: 0, w: 100, h: 50 }, { x: 300, y: 10, w: 100, h: 50 })).toEqual(["right", "left"]);
  });

  it("connects stacked boxes top to bottom", () => {
    expect(autoSides({ x: 0, y: 200, w: 100, h: 50 }, { x: 20, y: 0, w: 100, h: 50 })).toEqual(["top", "bottom"]);
  });
});

describe("routeElbow", () => {
  it("draws a straight line between level boxes", () => {
    expect(routeElbow({ x: 0, y: 0 }, "right", { x: 200, y: 0 }, "left")).toEqual([
      { x: 0, y: 0 },
      { x: 200, y: 0 },
    ]);
  });

  it("only uses horizontal and vertical runs", () => {
    const cases: [Pt, Pt][] = [
      [{ x: 0, y: 0 }, { x: 200, y: 120 }],
      [{ x: 0, y: 0 }, { x: -200, y: 120 }],
      [{ x: 0, y: 0 }, { x: 20, y: -300 }],
    ];
    const sides = ["top", "right", "bottom", "left"] as const;
    for (const [a, b] of cases) for (const sa of sides) for (const sb of sides) expect(isOrthogonal(routeElbow(a, sa, b, sb))).toBe(true);
  });

  it("leaves each shape straight out from its side", () => {
    const pts = routeElbow({ x: 0, y: 0 }, "bottom", { x: 150, y: 200 }, "top");
    expect(pts[1].x).toBe(0);
    expect(pts[1].y).toBeGreaterThan(0);
    expect(pts[pts.length - 2].x).toBe(150);
  });
});

describe("bent connectors", () => {
  const a = { x: 0, y: 0, w: 100, h: 60 };
  const b = { x: 300, y: 200, w: 100, h: 60 };
  const bends = [{ x: 150, y: 30 }, { x: 150, y: 230 }];

  it("keeps an elbow's run where the user put it when a shape moves", () => {
    const moved = { ...b, y: 320 };
    const g = edgeGeometry(a, "right", moved, "left", "elbow", bends);
    expect(g.route).toEqual([{ x: 100, y: 30 }, { x: 150, y: 30 }, { x: 150, y: 350 }, { x: 300, y: 350 }]);
  });

  it("stays at right angles wherever the shapes are", () => {
    for (const x of [-400, -60, 0, 90, 300]) for (const y of [-300, 0, 40, 300]) {
      const g = edgeGeometry(a, "right", { ...b, x, y }, "left", "elbow", bends);
      expect(isOrthogonal(g.route)).toBe(true);
    }
  });

  it("keeps its start when the bend is behind the shape", () => {
    const g = edgeGeometry(a, "right", b, "left", "elbow", [{ x: -80, y: 30 }, { x: -80, y: 230 }]);
    expect(g.start).toEqual({ x: 100, y: 30 });
    expect(g.route[1].x).toBeGreaterThan(100);
    expect(g.end).toEqual({ x: 300, y: 230 });
  });

  it("makes right angles from free points in a hand-edited file", () => {
    expect(isOrthogonal(edgeGeometry(a, "right", b, "left", "elbow", [{ x: 130, y: 70 }, { x: 180, y: 95 }, { x: 210, y: 10 }]).route)).toBe(true);
  });

  it("bends a level connector by moving its only run, and back again", () => {
    const route = [{ x: 0, y: 0 }, { x: 200, y: 0 }];
    const out = moveRun(route, 0, true, 50);
    expect(simplify(out)).toEqual([{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 24, y: 50 }, { x: 176, y: 50 }, { x: 176, y: 0 }, { x: 200, y: 0 }]);
    expect(simplify(moveRun(route, 0, true, 0))).toEqual(route);
  });

  it("runs curved and straight lines through every bend", () => {
    for (const style of ["curve", "straight"] as const) {
      const p = { x: 200, y: -80 };
      expect(nearestOnLine(edgeGeometry(a, "right", b, "left", style, [p]).line, p).distance).toBeLessThan(0.01);
    }
  });
});

describe("points along a line", () => {
  const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];

  it("finds a point by how far along it is, and back", () => {
    expect(pointAlong(line, 0.75)).toEqual({ x: 100, y: 50 });
    expect(nearestOnLine(line, { x: 130, y: 50 })).toMatchObject({ t: 0.75, run: 1, distance: 30 });
  });

  it("tells when lines and boxes overlap", () => {
    expect(lineCrossesBox(line, { x: 40, y: -10, w: 20, h: 20 })).toBe(true);
    expect(lineCrossesBox(line, { x: 10, y: 20, w: 50, h: 50 })).toBe(false);
    // A connector that only touches a shape's edge does not cover it.
    expect(lineCrossesBox([{ x: 0, y: 0 }, { x: 50, y: 0 }], { x: 50, y: -20, w: 40, h: 40 })).toBe(false);
    expect(linesCross(line, [{ x: 50, y: -20 }, { x: 50, y: 20 }])).toBe(true);
    expect(linesCross(line, [{ x: 0, y: 20 }, { x: 80, y: 20 }])).toBe(false);
  });
});

describe("nearestSide", () => {
  it("picks the side closest to the point", () => {
    const b = { x: 0, y: 0, w: 200, h: 100 };
    expect(nearestSide(b, { x: 190, y: 50 })).toBe("right");
    expect(nearestSide(b, { x: 100, y: 5 })).toBe("top");
  });
});

describe("snapBox", () => {
  it("lines up centres within the threshold and returns a guide", () => {
    const s = snapBox({ x: 103, y: 300, w: 100, h: 50 }, [{ x: 100, y: 0, w: 100, h: 50 }], 6);
    expect(s.dx).toBe(-3);
    expect(s.guides[0].axis).toBe("x");
  });

  it("does not snap beyond the threshold", () => {
    const s = snapBox({ x: 120, y: 300, w: 100, h: 50 }, [{ x: 0, y: 0, w: 50, h: 50 }], 6);
    expect(s).toEqual({ dx: 0, dy: 0, guides: [] });
  });
});

describe("wrapText", () => {
  it("keeps the user's own line breaks", () => {
    expect(wrapText("one\ntwo", 500)).toEqual(["one", "two"]);
  });

  it("wraps long text to the width", () => {
    expect(wrapText("a quick brown fox jumps over the lazy dog", 80).length).toBeGreaterThan(2);
  });
});

describe("resizeBox", () => {
  const o = { x: 0, y: 0, w: 160, h: 80 };
  const min = { w: 40, h: 32 };
  const free = { keepRatio: false, squareSnap: 0 };

  it("moves the dragged corner and keeps the opposite one", () => {
    expect(resizeBox(o, "se", 20, 10, min, free).box).toEqual({ x: 0, y: 0, w: 180, h: 90 });
    expect(resizeBox(o, "nw", 20, 10, min, free).box).toEqual({ x: 20, y: 10, w: 140, h: 70 });
  });

  it("keeps the proportions when asked (Shift)", () => {
    const r = resizeBox(o, "se", 40, 0, min, { keepRatio: true, squareSnap: 0 });
    expect(r.box).toEqual({ x: 0, y: 0, w: 200, h: 100 });
    const nw = resizeBox(o, "nw", -40, 0, min, { keepRatio: true, squareSnap: 0 });
    expect(nw.box).toEqual({ x: -40, y: -20, w: 200, h: 100 });
  });

  it("keeps a square shape square, so a circle stays round", () => {
    const r = resizeBox({ x: 0, y: 0, w: 100, h: 100 }, "se", 37, 5, min, { keepRatio: true, squareSnap: 0 });
    expect(r.box.w).toBe(r.box.h);
    expect(r.square).toBe(true);
  });

  it("snaps to equal sides when they are close", () => {
    const r = resizeBox(o, "se", -75, 0, min, { keepRatio: false, squareSnap: 8 });
    expect(r.box).toEqual({ x: 0, y: 0, w: 85, h: 85 });
    expect(r.square).toBe(true);
    expect(resizeBox(o, "se", -60, 0, min, { keepRatio: false, squareSnap: 8 }).square).toBe(false);
  });

  it("never goes below the smallest size", () => {
    expect(resizeBox(o, "se", -500, -500, min, free).box).toMatchObject({ w: 40, h: 32 });
    expect(resizeBox(o, "se", -500, -500, min, { keepRatio: true, squareSnap: 0 }).box).toMatchObject({ w: 64, h: 32 });
  });
});

describe("shapes", () => {
  /** Corner points of an outline made only of straight lines. */
  const corners = (d: string): Pt[] => [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: +m[1], y: +m[2] }));
  /** Distance from a point to the nearest edge of a closed outline. */
  const gap = (pts: Pt[], p: Pt) => {
    const closed = [...pts, pts[0]];
    const { x, y } = nearestOnLine(closed, p).point;
    return Math.hypot(x - p.x, y - p.y);
  };

  it("attaches connectors to the outline, not to the box around it", () => {
    for (const kind of ["diamond", "triangle", "pentagon", "hexagon", "parallelogram", "trapezoid"] as const)
      for (const size of [DEFAULT_SIZE[kind], { w: 60, h: 200 }, { w: 300, h: 50 }]) {
        const n = { x: 10, y: 20, ...size, kind };
        for (const side of SIDES) for (const at of [0.04, 0.2, 0.5, 0.77, 0.96]) expect(gap(corners(shapePath(n)), anchor(n, side, at)), `${kind} ${side} ${at}`).toBeLessThan(0.1);
      }
  });

  it("gives every kind its own outline, and room for text inside its box", () => {
    const paths = SHAPE_KINDS.filter((k) => k !== "text" && k !== "circle").map((kind) => shapePath({ x: 0, y: 0, w: 160, h: 100, kind }));
    expect(new Set(paths).size).toBe(paths.length);
    for (const kind of SHAPE_KINDS) {
      const n = { x: 0, y: 0, ...DEFAULT_SIZE[kind], kind };
      const c = textCenter(n);
      const half = textWidth(n) / 2;
      expect(half, kind).toBeGreaterThan(25);
      expect(c.x - half >= 0 && c.x + half <= n.w && c.y > 10 && c.y < n.h - 10, kind).toBe(true);
    }
  });
});
