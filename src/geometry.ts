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

/** A box that may be a shape, whose outline can lie inside the box. */
export type Shape = Box & { kind?: string };

/** The point in the middle of a side where connectors attach, on the shape's own outline. */
export function anchor(b: Shape, side: Side): Pt {
  const c = center(b);
  const inset = sideInset(b, side);
  switch (side) {
    case "top":
      return { x: c.x, y: b.y + inset };
    case "right":
      return { x: b.x + b.w - inset, y: c.y };
    case "bottom":
      return { x: c.x, y: b.y + b.h - inset };
    case "left":
      return { x: b.x + inset, y: c.y };
  }
}

/** How far the outline lies inside the box at the middle of a side. */
function sideInset(b: Shape, side: Side): number {
  const across = side === "left" || side === "right";
  switch (b.kind) {
    case "triangle":
      return across ? b.w / 4 : 0;
    case "pentagon":
      return across ? b.w * PENTAGON.foot * ((0.5 - PENTAGON.arm) / (1 - PENTAGON.arm)) : 0;
    case "parallelogram":
    case "trapezoid":
      return across ? slant(b) / 2 : 0;
    case "document":
      return side === "bottom" ? wave(b) : 0;
    default:
      return 0;
  }
}

// Proportions of the shapes below, shared by their outline, text area and connector points.
/** Regular pentagon: how far down its side corners are, and how far in its bottom corners are. */
const PENTAGON = { arm: 0.382, foot: 0.191 };
const slant = (b: Box) => Math.min(b.h * 0.35, b.w * 0.25);
const hexCut = (b: Box) => Math.min(b.h * 0.35, b.w * 0.25);
/** Height of half the ellipse at each end of a cylinder. */
const cap = (b: Box) => Math.min(b.h * 0.16, b.w * 0.16, 16);
/** Height of the wave along the bottom of a document, above and below its middle. */
const wave = (b: Box) => Math.min(b.h * 0.1, 12);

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
  /** The point on the connector where its label sits. */
  mid: Pt;
  start: Pt;
  end: Pt;
  /** The start, every bend and the end. */
  route: Pt[];
  /** The drawn line as short straight runs, for finding points along it. */
  line: Pt[];
}

/** Straight runs each curved span is split into for `line`. */
export const CURVE_STEPS = 24;

/**
 * Full geometry of a connector between two nodes in a given style, through the user's own
 * bends if there are any, with the label a given fraction of the way along.
 */
export function edgeGeometry(a: Shape, sa: Side, b: Shape, sb: Side, style: EdgeStyle, points: Pt[] = [], labelAt = 0.5): EdgeGeometry {
  if (style === "elbow") {
    const route = points.length ? routeBends(a, sa, b, sb, points) : routeElbow(anchor(a, sa), sa, anchor(b, sb), sb);
    return finish(roundedPath(route), route, route, labelAt);
  }
  const route = [anchor(a, sa), ...points, anchor(b, sb)];
  if (style === "straight") return finish(roundedPath(route), route, route, labelAt);

  const spans = curveSpans(route, DIR[sa], DIR[sb]);
  const line = [route[0]];
  let d = `M${f(route[0].x)} ${f(route[0].y)}`;
  for (const [p0, c1, c2, p3] of spans) {
    d += ` C${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(p3.x)} ${f(p3.y)}`;
    for (let i = 1; i <= CURVE_STEPS; i++) line.push(cubicAt(p0, c1, c2, p3, i / CURVE_STEPS));
  }
  return finish(d, route, line, labelAt);
}

function finish(d: string, route: Pt[], line: Pt[], labelAt: number): EdgeGeometry {
  return { d, route, line, mid: pointAlong(line, labelAt), start: route[0], end: route[route.length - 1] };
}

/** Smooth curve through every point: one cubic per span, leaving and arriving straight out from the shapes. */
function curveSpans(pts: Pt[], da: Pt, db: Pt): [Pt, Pt, Pt, Pt][] {
  const last = pts.length - 1;
  const plain = last === 1;
  return pts.slice(1).map((p3, i) => {
    const p0 = pts[i];
    const len = dist(p0, p3);
    const endReach = plain ? Math.max(40, Math.min(160, len * 0.45)) : Math.min(160, len * 0.45);
    // At a bend the curve runs parallel to the line between the points on either side of it.
    const along = (j: number): Pt => toward({ x: 0, y: 0 }, { x: pts[j + 1].x - pts[j - 1].x, y: pts[j + 1].y - pts[j - 1].y }, len * 0.36);
    const out = i === 0 ? { x: da.x * endReach, y: da.y * endReach } : along(i);
    const into = i + 1 === last ? { x: -db.x * endReach, y: -db.y * endReach } : along(i + 1);
    return [p0, { x: p0.x + out.x, y: p0.y + out.y }, { x: p3.x - into.x, y: p3.y - into.y }, p3];
  });
}

/** The side a connector leaves from: the given one, unless its first bend lies behind that side. */
export function sideTowards(b: Shape, side: Side, bend: Pt): Side {
  const p = anchor(b, side);
  const ahead = (bend.x - p.x) * DIR[side].x + (bend.y - p.y) * DIR[side].y;
  return ahead < 0 ? nearestSide(b, bend) : side;
}

/** Shortest run between a shape and the first bend, so the arrowhead always fits. */
const MIN_RUN = 14;

/**
 * Elbow route through the user's own bends. The bends stay where they were put; the runs that touch
 * the shapes slide with them, and leave from the other side when a bend ends up behind the shape.
 */
function routeBends(a: Shape, sa: Side, b: Shape, sb: Side, points: Pt[]): Pt[] {
  const pts = points.map((p) => ({ ...p }));
  const n = pts.length;
  // The run between the first two bends is at right angles to the run that leaves the shape.
  const across = (p: Pt, q: Pt) => Math.abs(p.x - q.x) <= Math.abs(p.y - q.y);
  const aH = n > 1 ? across(pts[0], pts[1]) : DIR[sa].x !== 0;
  const bH = n > 1 ? across(pts[n - 1], pts[n - 2]) : DIR[sb].x !== 0;

  const attach = (box: Shape, horizontal: boolean, bend: Pt, next: Pt | undefined): Pt => {
    const c = center(box);
    const axis = horizontal ? "x" : "y";
    const half = (horizontal ? box.w : box.h) / 2;
    const dir = bend[axis] >= c[axis] ? 1 : -1;
    if (next && (bend[axis] - c[axis]) * dir < half + MIN_RUN) bend[axis] = next[axis] = c[axis] + dir * (half + MIN_RUN);
    const p = anchor(box, horizontal ? (dir > 0 ? "right" : "left") : dir > 0 ? "bottom" : "top");
    if (horizontal) bend.y = p.y;
    else bend.x = p.x;
    return p;
  };
  // Twice, because making room at one end can take room from the other.
  let p1 = pts[0];
  let p2 = pts[n - 1];
  for (let i = 0; i < 2; i++) {
    p1 = attach(a, aH, pts[0], pts[1]);
    p2 = attach(b, bH, pts[n - 1], pts[n - 2]);
  }

  // Bends from a hand-edited file may not line up: add a corner wherever two do not.
  const out: Pt[] = [p1];
  for (const p of [...pts, p2]) {
    const prev = out[out.length - 1];
    if (Math.abs(prev.x - p.x) > 0.01 && Math.abs(prev.y - p.y) > 0.01) out.push({ x: p.x, y: prev.y });
    out.push(p);
  }
  return simplify(out);
}

/**
 * Elbow route with one run moved sideways to a new position (its y when horizontal, its x when vertical).
 * Runs that touch a shape stay attached to it, with a short piece left behind.
 */
export function moveRun(route: Pt[], i: number, horizontal: boolean, to: number): Pt[] {
  const pts = route.map((p) => ({ ...p }));
  const stub = Math.min(STUB, dist(pts[i], pts[i + 1]) / 3);
  const start = pts[i];
  const end = pts[i + 1];
  if (i + 1 === route.length - 1) {
    const s = toward(end, start, stub);
    pts.splice(i + 1, 0, { ...s }, s);
  }
  if (i === 0) {
    const s = toward(start, end, stub);
    pts.splice(1, 0, s, { ...s });
    i = 2;
  }
  const axis = horizontal ? "y" : "x";
  pts[i][axis] = pts[i + 1][axis] = to;
  return pts;
}

export function isHorizontal(a: Pt, b: Pt): boolean {
  return Math.abs(a.y - b.y) < Math.abs(a.x - b.x);
}

/** The point a fraction of the way along a line, measured by length. */
export function pointAlong(pts: Pt[], t: number): Pt {
  let left = lineLength(pts) * t;
  for (let i = 1; i < pts.length; i++) {
    const seg = dist(pts[i - 1], pts[i]);
    if (left <= seg) return lerp(pts[i - 1], pts[i], seg ? left / seg : 0);
    left -= seg;
  }
  return pts[pts.length - 1];
}

export function lineLength(pts: Pt[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i]);
  return total;
}

/** The point on a line nearest to p, the run it is on, and how far along the whole line it is (0 to 1). */
export function nearestOnLine(pts: Pt[], p: Pt): { point: Pt; run: number; t: number; distance: number } {
  let best = { point: pts[0], run: 0, t: 0, distance: Infinity };
  let before = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const seg = dist(a, b);
    const k = seg ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (seg * seg))) : 0;
    const point = lerp(a, b, k);
    const distance = dist(point, p);
    if (distance < best.distance) best = { point, run: i - 1, t: before + seg * k, distance };
    before += seg;
  }
  return { ...best, t: before ? best.t / before : 0 };
}

/** True when a line passes through the inside of a box. */
export function lineCrossesBox(pts: Pt[], b: Box): boolean {
  return pts.slice(1).some((q, i) => {
    const p = pts[i];
    // Clip the run to the box, one axis at a time.
    let lo = 0;
    let hi = 1;
    for (const [from, delta, min, max] of [
      [p.x, q.x - p.x, b.x + 1, b.x + b.w - 1],
      [p.y, q.y - p.y, b.y + 1, b.y + b.h - 1],
    ]) {
      if (Math.abs(delta) < 1e-9) {
        if (from < min || from > max) return false;
        continue;
      }
      const t1 = (min - from) / delta;
      const t2 = (max - from) / delta;
      lo = Math.max(lo, Math.min(t1, t2));
      hi = Math.min(hi, Math.max(t1, t2));
    }
    return lo < hi;
  });
}

/** True when two lines cross or touch. */
export function linesCross(a: Pt[], b: Pt[]): boolean {
  const turn = (p: Pt, q: Pt, r: Pt) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  for (let i = 1; i < a.length; i++)
    for (let j = 1; j < b.length; j++) {
      const [p, q, r, s] = [a[i - 1], a[i], b[j - 1], b[j]];
      const apart =
        Math.max(p.x, q.x) < Math.min(r.x, s.x) || Math.max(r.x, s.x) < Math.min(p.x, q.x) || Math.max(p.y, q.y) < Math.min(r.y, s.y) || Math.max(r.y, s.y) < Math.min(p.y, q.y);
      if (!apart && turn(p, q, r) * turn(p, q, s) <= 0 && turn(r, s, p) * turn(r, s, q) <= 0) return true;
    }
  return false;
}

/** SVG path data for a node's outline. */
export function shapePath(n: Box & { kind: string }): string {
  const { x, y, w, h } = n;
  switch (n.kind) {
    case "diamond":
      return `M${f(x + w / 2)} ${f(y)} L${f(x + w)} ${f(y + h / 2)} L${f(x + w / 2)} ${f(y + h)} L${f(x)} ${f(y + h / 2)} Z`;
    case "circle":
    case "ellipse": {
      const rx = w / 2;
      const ry = h / 2;
      return `M${f(x)} ${f(y + ry)} A${f(rx)} ${f(ry)} 0 1 0 ${f(x + w)} ${f(y + ry)} A${f(rx)} ${f(ry)} 0 1 0 ${f(x)} ${f(y + ry)} Z`;
    }
    case "pill":
      return roundRect(x, y, w, h, h / 2);
    case "triangle":
      return polygon([[x + w / 2, y], [x + w, y + h], [x, y + h]]);
    case "pentagon": {
      const arm = y + h * PENTAGON.arm;
      const foot = w * PENTAGON.foot;
      return polygon([[x + w / 2, y], [x + w, arm], [x + w - foot, y + h], [x + foot, y + h], [x, arm]]);
    }
    case "hexagon": {
      const c = hexCut(n);
      return polygon([[x + c, y], [x + w - c, y], [x + w, y + h / 2], [x + w - c, y + h], [x + c, y + h], [x, y + h / 2]]);
    }
    case "parallelogram": {
      const s = slant(n);
      return polygon([[x + s, y], [x + w, y], [x + w - s, y + h], [x, y + h]]);
    }
    case "trapezoid": {
      const s = slant(n);
      return polygon([[x + s, y], [x + w - s, y], [x + w, y + h], [x, y + h]]);
    }
    case "cylinder": {
      const r = cap(n);
      const arc = `A${f(w / 2)} ${f(r)} 0 0 1`;
      // The second part is the front rim. It runs the same way round as the body, so it does not cut a hole in the fill.
      return (
        `M${f(x)} ${f(y + r)} ${arc} ${f(x + w)} ${f(y + r)} V${f(y + h - r)} ${arc} ${f(x)} ${f(y + h - r)} Z ` +
        `M${f(x + w)} ${f(y + r)} ${arc} ${f(x)} ${f(y + r)}`
      );
    }
    case "document": {
      const a = wave(n);
      const base = y + h - a;
      return (
        `M${f(x)} ${f(y)} H${f(x + w)} V${f(base)} Q${f(x + w * 0.75)} ${f(base - a * 2)} ${f(x + w / 2)} ${f(base)} ` +
        `Q${f(x + w * 0.25)} ${f(base + a * 2)} ${f(x)} ${f(base)} Z`
      );
    }
    default:
      return roundRect(x, y, w, h, Math.min(12, h / 2, w / 2));
  }
}

function polygon(pts: [number, number][]): string {
  return `M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join(" L")} Z`;
}

function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  r = Math.min(r, w / 2, h / 2);
  return (
    `M${f(x + r)} ${f(y)} H${f(x + w - r)} A${f(r)} ${f(r)} 0 0 1 ${f(x + w)} ${f(y + r)} ` +
    `V${f(y + h - r)} A${f(r)} ${f(r)} 0 0 1 ${f(x + w - r)} ${f(y + h)} H${f(x + r)} ` +
    `A${f(r)} ${f(r)} 0 0 1 ${f(x)} ${f(y + h - r)} V${f(y + r)} A${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(y)} Z`
  );
}

/** Where the middle of a shape's text goes: the centre of the part with the most room. */
export function textCenter(n: Shape): Pt {
  const c = center(n);
  if (n.kind === "triangle") c.y = n.y + n.h * 0.66;
  if (n.kind === "pentagon") c.y = n.y + n.h * 0.54;
  if (n.kind === "cylinder") c.y += cap(n);
  if (n.kind === "document") c.y -= wave(n);
  return c;
}

/** The width available for text inside a shape (many are narrower inside). */
export function textWidth(n: Box & { kind: string }): number {
  const pad = 16;
  if (n.kind === "diamond") return Math.max(20, n.w * 0.58 - pad);
  if (n.kind === "ellipse" || n.kind === "circle") return Math.max(20, n.w * 0.74 - pad);
  if (n.kind === "triangle") return Math.max(20, n.w * 0.54 - pad / 2);
  if (n.kind === "pentagon") return Math.max(20, n.w * 0.84 - pad);
  if (n.kind === "hexagon") return Math.max(20, n.w - hexCut(n) - pad);
  if (n.kind === "parallelogram" || n.kind === "trapezoid") return Math.max(20, n.w - slant(n) * 1.5 - pad);
  if (n.kind === "pill") return Math.max(20, n.w - n.h * 0.6 - pad);
  return Math.max(20, n.w - pad * 2 + 8);
}

/** Smallest height that fits a number of text lines in a shape. */
export function heightForLines(kind: string, lines: number, lineHeight: number): number {
  const textH = lines * lineHeight;
  if (kind === "diamond") return textH / 0.5 + 16;
  if (kind === "ellipse" || kind === "circle") return textH / 0.72 + 16;
  if (kind === "triangle") return textH / 0.36 + 10;
  if (kind === "pentagon") return textH / 0.6 + 16;
  if (kind === "cylinder") return textH + 72; // Room for both ends at their tallest.
  if (kind === "document") return textH + 48;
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
