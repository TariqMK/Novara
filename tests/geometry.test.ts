// Tests for connector routing, side picking and snapping guides.
import { describe, expect, it } from "vitest";
import { autoSides, nearestSide, resizeBox, routeElbow, snapBox, type Pt } from "../src/geometry";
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
