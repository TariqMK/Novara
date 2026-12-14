// Geometry for shapes and connectors: anchor points, automatic sides, elbow routing,
// rounded paths and the snapping guides used while dragging.

import type { DiagramNode, EdgeStyle, Side } from "./model";

export interface Pt {
  x: number;
  y: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const STUB = 24;
const CORNER = 12;

export const DIR: Record<Side, Pt> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

export function center(b: Box): Pt {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

export function anchor(b: Box, side: Side): Pt {
  switch (side) {
    case "top":
      return { x: b.x + b.w / 2, y: b.y };
    case "right":
      return { x: b.x + b.w, y: b.y + b.h / 2 };
    case "bottom":
      return { x: b.x + b.w / 2, y: b.y + b.h };
    case "left":
      return { x: b.x, y: b.y + b.h / 2 };
  }
}

/** Picks the sides that face each other, based on where the two boxes are. */
export function autoSides(a: Box, b: Box): [Side, Side] {
  const ca = center(a);
  const cb = center(b);
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  // Compare gaps between edges, not centres, so wide boxes stacked vertically connect top to bottom.
  const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
  const gapY = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
  const horizontal = gapX > gapY || (gapX === gapY && Math.abs(dx) >= Math.abs(dy));
  if (horizontal) return dx >= 0 ? ["right", "left"] : ["left", "right"];
  return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
}

/** The side of a box nearest to a point, used when a connector is dropped on a node. */
export function nearestSide(b: Box, p: Pt): Side {
  const c = center(b);
  const dx = (p.x - c.x) / (b.w / 2 || 1);
  const dy = (p.y - c.y) / (b.h / 2 || 1);
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? "right" : "left";
  return dy > 0 ? "bottom" : "top";
}

export function resolveSides(a: DiagramNode, sa: Side | null, b: DiagramNode, sb: Side | null): [Side, Side] {
  const [autoA, autoB] = autoSides(a, b);
  return [sa ?? autoA, sb ?? autoB];
}

/**
 * Routes an orthogonal connector from side sa of a point p1 to side sb of p2.
 * Leaves each node straight out for a short stub, then joins the stubs with
 * at most two bends. Returns the corner points, with straight runs merged.
 */
export function routeElbow(p1: Pt, sa: Side, p2: Pt, sb: Side): Pt[] {
  const da = DIR[sa];
  const db = DIR[sb];
  const a = { x: p1.x + da.x * STUB, y: p1.y + da.y * STUB };
  const b = { x: p2.x + db.x * STUB, y: p2.y + db.y * STUB };
  const aH = da.x !== 0;
  const bH = db.x !== 0;
  let mid: Pt[];

  if (aH && bH) {
    const mx = (a.x + b.x) / 2;
    // Bend in the middle if both stubs head towards that x; otherwise go round via the middle y.
    if ((mx - a.x) * da.x >= 0 && (mx - b.x) * db.x >= 0) mid = [{ x: mx, y: a.y }, { x: mx, y: b.y }];
    else {
      const my = (a.y + b.y) / 2;
      mid = [{ x: a.x, y: my }, { x: b.x, y: my }];
    }
  } else if (!aH && !bH) {
    const my = (a.y + b.y) / 2;
    if ((my - a.y) * da.y >= 0 && (my - b.y) * db.y >= 0) mid = [{ x: a.x, y: my }, { x: b.x, y: my }];
    else {
      const mx = (a.x + b.x) / 2;
      mid = [{ x: mx, y: a.y }, { x: mx, y: b.y }];
    }
  } else if (aH) {
    // a leaves horizontally, b leaves vertically: one corner at (b.x, a.y) when both runs go forward.
    const c = { x: b.x, y: a.y };
    if ((c.x - a.x) * da.x >= 0 && (c.y - b.y) * db.y >= 0) mid = [c];
    else mid = [{ x: a.x, y: b.y }];
  } else {
    const c = { x: a.x, y: b.y };
    if ((c.y - a.y) * da.y >= 0 && (c.x - b.x) * db.x >= 0) mid = [c];
    else mid = [{ x: b.x, y: a.y }];
  }
  return simplify([p1, a, ...mid, b, p2]);
}

/** Removes repeated points and points in the middle of a straight run. */
export function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
    out.push(p);
  }
  for (let i = out.length - 2; i >= 1; i--) {
    const a = out[i - 1];
    const b = out[i];
    const c = out[i + 1];
    const collinear = (Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - c.x) < 0.01) || (Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - c.y) < 0.01);
    if (collinear) out.splice(i, 1);
  }
  return out;
}

/** SVG path data for a polyline with rounded corners. */
export function roundedPath(pts: Pt[], radius = CORNER): string {
  if (pts.length < 2) return "";
  let d = `M${f(pts[0].x)} ${f(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const prev = pts[i - 1];
    const next = pts[i + 1];
    const r = Math.min(radius, dist(prev, p) / 2, dist(p, next) / 2);
    const a = toward(p, prev, r);
    const b = toward(p, next, r);
    d += ` L${f(a.x)} ${f(a.y)} Q${f(p.x)} ${f(p.y)} ${f(b.x)} ${f(b.y)}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L${f(last.x)} ${f(last.y)}`;
}

export interface EdgeGeometry {
  d: string;
  /** Point halfway along the connector, for its label. */
  mid: Pt;
  start: Pt;
  end: Pt;
}

/** Full geometry of a connector between two nodes in a given style. */
export function edgeGeometry(a: Box, sa: Side, b: Box, sb: Side, style: EdgeStyle): EdgeGeometry {
  const p1 = anchor(a, sa);
  const p2 = anchor(b, sb);
  if (style === "straight") {
    return { d: `M${f(p1.x)} ${f(p1.y)} L${f(p2.x)} ${f(p2.y)}`, mid: lerp(p1, p2, 0.5), start: p1, end: p2 };
  }
  if (style === "curve") {
    const k = Math.max(40, Math.min(160, dist(p1, p2) * 0.45));
    const c1 = { x: p1.x + DIR[sa].x * k, y: p1.y + DIR[sa].y * k };
    const c2 = { x: p2.x + DIR[sb].x * k, y: p2.y + DIR[sb].y * k };
    const mid = cubicAt(p1, c1, c2, p2, 0.5);
    return {
      d: `M${f(p1.x)} ${f(p1.y)} C${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(p2.x)} ${f(p2.y)}`,
      mid,
      start: p1,
      end: p2,
    };
  }
  const pts = routeElbow(p1, sa, p2, sb);
  return { d: roundedPath(pts), mid: polylineMid(pts), start: p1, end: p2 };
}

/** The point halfway along a polyline, measured by length. */
export function polylineMid(pts: Pt[]): Pt {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i]);
  let half = total / 2;
  for (let i = 1; i < pts.length; i++) {
    const seg = dist(pts[i - 1], pts[i]);
    if (half <= seg) return lerp(pts[i - 1], pts[i], seg ? half / seg : 0);
    half -= seg;
  }
  return pts[pts.length - 1];
}

/** SVG path data for a node's outline. */
export function shapePath(n: Box & { kind: string }): string {
  const { x, y, w, h } = n;
  switch (n.kind) {
    case "diamond":
      return `M${f(x + w / 2)} ${f(y)} L${f(x + w)} ${f(y + h / 2)} L${f(x + w / 2)} ${f(y + h)} L${f(x)} ${f(y + h / 2)} Z`;
    case "ellipse": {
      const rx = w / 2;
      const ry = h / 2;
      return `M${f(x)} ${f(y + ry)} A${f(rx)} ${f(ry)} 0 1 0 ${f(x + w)} ${f(y + ry)} A${f(rx)} ${f(ry)} 0 1 0 ${f(x)} ${f(y + ry)} Z`;
    }
    case "pill":
      return roundRect(x, y, w, h, h / 2);
    default:
      return roundRect(x, y, w, h, Math.min(12, h / 2, w / 2));
  }
}

function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  r = Math.min(r, w / 2, h / 2);
  return (
    `M${f(x + r)} ${f(y)} H${f(x + w - r)} A${f(r)} ${f(r)} 0 0 1 ${f(x + w)} ${f(y + r)} ` +
    `V${f(y + h - r)} A${f(r)} ${f(r)} 0 0 1 ${f(x + w - r)} ${f(y + h)} H${f(x + r)} ` +
    `A${f(r)} ${f(r)} 0 0 1 ${f(x)} ${f(y + h - r)} V${f(y + r)} A${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(y)} Z`
  );
}

/** The width available for text inside a shape (diamonds and ellipses are narrower inside). */
export function textWidth(n: Box & { kind: string }): number {
  const pad = 16;
  if (n.kind === "diamond") return Math.max(20, n.w * 0.58 - pad);
  if (n.kind === "ellipse") return Math.max(20, n.w * 0.74 - pad);
  if (n.kind === "pill") return Math.max(20, n.w - n.h * 0.6 - pad);
  return Math.max(20, n.w - pad * 2 + 8);
}

/** Smallest height that fits a number of text lines in a shape. */
export function heightForLines(kind: string, lines: number, lineHeight: number): number {
  const textH = lines * lineHeight;
  if (kind === "diamond") return textH / 0.5 + 16;
  if (kind === "ellipse") return textH / 0.72 + 16;
  return textH + 32;
}

export function boundsOf(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const b of boxes) {
    x1 = Math.min(x1, b.x);
    y1 = Math.min(y1, b.y);
    x2 = Math.max(x2, b.x + b.w);
    y2 = Math.max(y2, b.y + b.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export interface Guide {
  axis: "x" | "y";
  /** Position of the guide line on its axis. */
  at: number;
  from: number;
  to: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: Guide[];
}

/**
 * Finds the small shift that lines up a moving box's edges or centre with
 * another box's edges or centre, within a threshold. Returns the shift and
 * the guide lines to draw.
 */
export function snapBox(moving: Box, others: Box[], threshold: number): SnapResult {
  const xs = [moving.x, moving.x + moving.w / 2, moving.x + moving.w];
  const ys = [moving.y, moving.y + moving.h / 2, moving.y + moving.h];
  let bestX: { d: number; at: number } | null = null;
  let bestY: { d: number; at: number } | null = null;

  for (const o of others) {
    const oxs = [o.x, o.x + o.w / 2, o.x + o.w];
    const oys = [o.y, o.y + o.h / 2, o.y + o.h];
    for (let i = 0; i < 3; i++) {
      for (const ox of oxs) {
        const d = ox - xs[i];
        if (Math.abs(d) <= threshold && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, at: ox };
      }
      for (const oy of oys) {
        const d = oy - ys[i];
        if (Math.abs(d) <= threshold && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, at: oy };
      }
    }
  }

  const dx = bestX ? bestX.d : 0;
  const dy = bestY ? bestY.d : 0;
  const snapped = { x: moving.x + dx, y: moving.y + dy, w: moving.w, h: moving.h };
  const guides: Guide[] = [];
  if (bestX) guides.push(guideFor("x", bestX.at, snapped, others));
  if (bestY) guides.push(guideFor("y", bestY.at, snapped, others));
  return { dx, dy, guides };
}

function guideFor(axis: "x" | "y", at: number, moving: Box, others: Box[]): Guide {
  const near = (v: number) => Math.abs(v - at) < 0.5;
  let from = axis === "x" ? moving.y : moving.x;
  let to = axis === "x" ? moving.y + moving.h : moving.x + moving.w;
  for (const o of others) {
    const lines = axis === "x" ? [o.x, o.x + o.w / 2, o.x + o.w] : [o.y, o.y + o.h / 2, o.y + o.h];
    if (!lines.some(near)) continue;
    from = Math.min(from, axis === "x" ? o.y : o.x);
    to = Math.max(to, axis === "x" ? o.y + o.h : o.x + o.w);
  }
  return { axis, at, from, to };
}

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function lerp(a: Pt, b: Pt, t: number): Pt {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function toward(from: Pt, to: Pt, len: number): Pt {
  const d = dist(from, to) || 1;
  return { x: from.x + ((to.x - from.x) / d) * len, y: from.y + ((to.y - from.y) / d) * len };
}

function cubicAt(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

/** Formats a number for SVG path data with at most one decimal place. */
export function f(v: number): string {
  return String(Math.round(v * 10) / 10);
}

export type Corner = "nw" | "ne" | "se" | "sw";

export interface ResizeOptions {
  /** Keep the original width-to-height proportions (Shift held). */
  keepRatio: boolean;
  /** Snap to equal width and height when they differ by at most this much. 0 turns it off. */
  squareSnap: number;
}

/**
 * New box for a shape when one corner is dragged by (dx, dy). The opposite corner stays put.
 * Returns the box and whether its width and height are equal, for the square guide.
 */
export function resizeBox(o: Box, corner: Corner, dx: number, dy: number, min: { w: number; h: number }, opts: ResizeOptions): { box: Box; square: boolean } {
  const west = corner.includes("w");
  const north = corner.includes("n");
  const ax = west ? o.x + o.w : o.x;
  const ay = north ? o.y + o.h : o.y;
  const px = (west ? o.x : o.x + o.w) + dx;
  const py = (north ? o.y : o.y + o.h) + dy;
  let w = Math.max(min.w, (px - ax) * (west ? -1 : 1));
  let h = Math.max(min.h, (py - ay) * (north ? -1 : 1));
  if (opts.keepRatio) {
    const s = Math.max(w / o.w, h / o.h, min.w / o.w, min.h / o.h);
    w = o.w * s;
    h = o.h * s;
  } else if (opts.squareSnap > 0 && Math.abs(w - h) <= opts.squareSnap) {
    w = h = Math.max(w, h);
  }
  w = Math.round(w);
  h = Math.round(h);
  const x = west ? ax - w : ax;
  const y = north ? ay - h : ay;
  return { box: { x: Math.round(x), y: Math.round(y), w, h }, square: w === h };
}
