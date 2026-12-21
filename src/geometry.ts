// Geometry for shapes and connectors: anchor points, automatic sides, elbow routing,
// rounded paths and the snapping guides used while dragging.

import type { ArrowMode, DiagramNode, EdgeStyle, Side } from "./model";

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
/** Space between the tip of an arrowhead and the outline it points at. */
export const ARROW_GAP = 5;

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

/** A point on a shape's outline where a connector attaches: a fraction of the way along one side. */
export function anchor(b: Shape, side: Side, at = 0.5): Pt {
  const inset = sideInset(b, side, at);
  const x = b.x + b.w * at;
  // The sides of a document end where its wave starts.
  const y = b.y + Math.min(b.h * at, b.kind === "document" ? b.h - wave(b) : b.h);
  switch (side) {
    case "top":
      return { x, y: b.y + inset };
    case "right":
      return { x: b.x + b.w - inset, y };
    case "bottom":
      return { x, y: b.y + b.h - inset };
    case "left":
      return { x: b.x + inset, y };
  }
}

/** How far the outline lies inside the box, at a fraction of the way along a side. */
function sideInset(b: Shape, side: Side, at: number): number {
  const across = side === "left" || side === "right";
  const length = across ? b.h : b.w;
  const depth = across ? b.w : b.h;
  const pts = polygonPoints(b);
  if (pts) return polygonInset(b, pts, side, at);
  /** Inset of a quarter ellipse, d of the way (0 to 1) from where it starts to where it is level. */
  const round = (d: number) => 1 - Math.sqrt(Math.max(0, 1 - (1 - Math.min(1, d)) ** 2));
  const fromEnd = Math.min(at, 1 - at);
  switch (b.kind) {
    case "circle":
    case "ellipse":
      return (depth / 2) * round(fromEnd * 2);
    case "cylinder":
      return across ? (depth / 2) * round((fromEnd * length) / cap(b)) : cap(b) * round(fromEnd * 2);
    case "document": {
      if (side !== "bottom") return 0;
      const s = fromEnd * 2;
      return wave(b) * (1 + (at < 0.5 ? -4 : 4) * s * (1 - s));
    }
    default: {
      const r = cornerRadius(b);
      return r * round((fromEnd * length) / r);
    }
  }
}

/** Where a straight line into the box, at a fraction of the way along a side, first meets a polygon. */
function polygonInset(b: Box, pts: Pt[], side: Side, at: number): number {
  const [k, m] = side === "left" || side === "right" ? (["y", "x"] as const) : (["x", "y"] as const);
  const v = b[k] + (k === "x" ? b.w : b.h) * at;
  const hits: number[] = [];
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    const t = (v - p[k]) / (q[k] - p[k]);
    if (t >= -1e-9 && t <= 1 + 1e-9) hits.push(p[m] + (q[m] - p[m]) * t);
  });
  if (!hits.length) return 0;
  return side === "top" || side === "left" ? Math.min(...hits) - b[m] : b[m] + (m === "x" ? b.w : b.h) - Math.max(...hits);
}

/** The place on a shape's outline nearest to a pointer, as a side and a fraction along it. Lines up with any of the given points within reach. */
export function placeOn(b: Shape, p: Pt, align: Pt[] = [], reach = 0): { side: Side; at?: number } {
  const side = nearestSide(b, p);
  const k = side === "left" || side === "right" ? "y" : "x";
  const length = k === "x" ? b.w : b.h;
  const middle = center(b)[k];
  const v = [middle, ...align.map((q) => q[k])].find((o) => Math.abs(o - p[k]) <= reach) ?? p[k];
  const at = Math.round(Math.max(0.04, Math.min(0.96, (v - b[k]) / length)) * 1000) / 1000;
  return at === 0.5 ? { side } : { side, at };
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
 * at most two bends, or goes around the two boxes if that would cut through them.
 * Returns the corner points, with straight runs merged.
 */
export function routeElbow(p1: Pt, sa: Side, p2: Pt, sb: Side, boxA?: Box, boxB?: Box): Pt[] {
  const a = stubEnd(p1, sa, boxA);
  const b = stubEnd(p2, sb, boxB);
  let mid = joinStubs(a, sa, b, sb);
  const boxes = [boxA, boxB].filter((q) => !!q);
  if (boxes.length) mid = goAround(a, sa, b, sb, boxes, mid);
  return simplify([p1, a, ...mid, b, p2]);
}

/** Where the short straight piece that leaves a shape ends, clear of the shape's box. */
function stubEnd(p: Pt, side: Side, box?: Box): Pt {
  switch (side) {
    case "top":
      return { x: p.x, y: (box ? box.y : p.y) - STUB };
    case "right":
      return { x: (box ? box.x + box.w : p.x) + STUB, y: p.y };
    case "bottom":
      return { x: p.x, y: (box ? box.y + box.h : p.y) + STUB };
    case "left":
      return { x: (box ? box.x : p.x) - STUB, y: p.y };
  }
}

/** Corners that join two stubs with at most two bends, whatever is in the way. */
function joinStubs(a: Pt, sa: Side, b: Pt, sb: Side): Pt[] {
  const da = DIR[sa];
  const db = DIR[sb];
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
  return mid;
}

/** Keeps the given corners if they stay clear of both boxes. Otherwise finds the simplest, then shortest, way around. */
function goAround(a: Pt, sa: Side, b: Pt, sb: Side, boxes: Box[], plain: Pt[]): Pt[] {
  const back = (from: Pt, to: Pt, side: Side) => (to.x - from.x) * DIR[side].x + (to.y - from.y) * DIR[side].y < -0.01;
  /** How often a route cuts through a box or turns straight back into its own shape. */
  const faults = (mid: Pt[]) => {
    const pts = [a, ...mid, b];
    let n = 0;
    for (let i = 1; i < pts.length; i++) for (const q of boxes) if (lineCrossesBox([pts[i - 1], pts[i]], q)) n++;
    return n + Number(back(a, pts[1], sa)) + Number(back(b, pts[pts.length - 2], sb));
  };
  let least = faults(plain);
  if (!least) return plain;

  // Lanes to try: level with each stub, between the two boxes, and just outside both.
  const lanes = (k: "x" | "y", size: "w" | "h") => {
    const lo = boxes.map((q) => q[k]);
    const hi = boxes.map((q) => q[k] + q[size]);
    return [(Math.min(...hi) + Math.max(...lo)) / 2, a[k], b[k], Math.min(...lo) - STUB, Math.max(...hi) + STUB];
  };
  const xs = lanes("x", "w");
  const ys = lanes("y", "h");
  const routes: Pt[][] = [[{ x: a.x, y: b.y }], [{ x: b.x, y: a.y }]];
  for (const x of xs) routes.push([{ x, y: a.y }, { x, y: b.y }]);
  for (const y of ys) routes.push([{ x: a.x, y }, { x: b.x, y }]);
  for (const x of xs) for (const y of ys) routes.push([{ x, y: a.y }, { x, y }, { x: b.x, y }], [{ x: a.x, y }, { x, y }, { x, y: b.y }]);

  let best = plain;
  let cost = Infinity;
  for (const r of routes) {
    const n = faults(r);
    if (n > least || (n === least && cost === Infinity)) continue;
    const pts = [a, ...r, b];
    const c = simplify(pts).length * 1e5 + lineLength(pts);
    if (n < least || c < cost) [best, cost, least] = [r, c, n];
  }
  return best;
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
  /** The drawn path. It stops just short of a shape where it has an arrowhead. */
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
 * bends if there are any, with the label a given fraction of the way along. The ends stay where they are put:
 * on the given side of each shape, a given fraction of the way along it. Only the drawn path leaves a gap at arrowheads.
 */
export function edgeGeometry(a: Shape, sa: Side, b: Shape, sb: Side, style: EdgeStyle, points: Pt[] = [], labelAt = 0.5, atA = 0.5, atB = 0.5, arrow: ArrowMode = "none"): EdgeGeometry {
  const p1 = anchor(a, sa, atA);
  const p2 = anchor(b, sb, atB);
  /** The route with each end that has an arrowhead pulled back from its shape. */
  const drawn = (route: Pt[]): Pt[] => {
    const pts = [...route];
    const n = pts.length - 1;
    if (arrow !== "none") pts[n] = pullBack(b, sb, atB, p2, route[n - 1]);
    if (arrow === "both") pts[0] = pullBack(a, sa, atA, p1, route[1]);
    return pts;
  };
  if (style === "elbow") {
    const auto = () => routeElbow(p1, sa, p2, sb, a, b);
    const route = points.length ? routeBends(p1, sa, p2, sb, points) ?? auto() : auto();
    return finish(roundedPath(drawn(route)), route, route, labelAt);
  }
  const route = [p1, ...points, p2];
  if (style === "straight") return finish(roundedPath(drawn(route)), route, route, labelAt);

  const spans = curveSpans(route, DIR[sa], DIR[sb]);
  const line = [route[0]];
  for (const [p0, c1, c2, p3] of spans) for (let i = 1; i <= CURVE_STEPS; i++) line.push(cubicAt(p0, c1, c2, p3, i / CURVE_STEPS));
  // A curve meets a shape straight on, so its end and the control point next to it move out together.
  const out = (p: Pt, side: Side, by: number): Pt => ({ x: p.x + DIR[side].x * by, y: p.y + DIR[side].y * by });
  const ends = drawn([p1, out(p1, sa, dist(p1, route[1])), out(p2, sb, dist(p2, route[route.length - 2])), p2]);
  const first = spans[0];
  const last = spans[spans.length - 1];
  first[1] = out(first[1], sa, dist(p1, ends[0]));
  last[2] = out(last[2], sb, dist(p2, ends[3]));
  first[0] = ends[0];
  last[3] = ends[3];
  let d = `M${f(first[0].x)} ${f(first[0].y)}`;
  for (const [, c1, c2, p3] of spans) d += ` C${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(p3.x)} ${f(p3.y)}`;
  return finish(d, route, line, labelAt);
}

/**
 * Where an arrowhead's tip goes: back along its line from the point p on a shape. It goes further back when the line
 * meets the outline at a slant, so the gap looks the same, but never takes up more than a third of the run.
 */
function pullBack(b: Shape, side: Side, at: number, p: Pt, from: Pt): Pt {
  const run = dist(p, from);
  const [q, r] = [anchor(b, side, Math.max(0, at - 0.02)), anchor(b, side, Math.min(1, at + 0.02))];
  const slant = Math.abs((r.x - q.x) * (from.y - p.y) - (r.y - q.y) * (from.x - p.x)) / (dist(q, r) * run || 1);
  return toward(p, from, Math.min(ARROW_GAP / Math.max(slant, 0.3), run / 3));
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

/** The side a connector without a fixed one leaves from: the given one, unless its bends lead away from another side. */
export function sideTowards(b: Shape, side: Side, style: EdgeStyle, bend: Pt, next?: Pt): Side {
  if (style === "elbow") {
    if (!next) return side;
    // The run between the first two bends is at right angles to the run that leaves the shape.
    const c = center(b);
    return isUpright(bend, next) ? (bend.x >= c.x ? "right" : "left") : bend.y >= c.y ? "bottom" : "top";
  }
  const p = anchor(b, side);
  const ahead = (bend.x - p.x) * DIR[side].x + (bend.y - p.y) * DIR[side].y;
  return ahead < 0 ? nearestSide(b, bend) : side;
}

const isUpright = (p: Pt, q: Pt) => Math.abs(p.x - q.x) <= Math.abs(p.y - q.y);

/** Shortest run between a shape and the first bend, so the arrowhead always fits. */
const MIN_RUN = 14;

/**
 * Elbow route through the user's own bends. The ends never move. The bends stay where they were put, except
 * that a run in front of a shape is pushed along when the shape gets too close to it.
 * Returns null when no such route fits, so the automatic one is used until there is room again.
 */
function routeBends(p1: Pt, sa: Side, p2: Pt, sb: Side, points: Pt[]): Pt[] | null {
  const level = (s: Side) => DIR[s].x !== 0;
  let pts = points.map((p) => ({ ...p }));
  if (pts.length === 1) {
    const [p] = pts;
    if (level(sa) !== level(sb)) return null;
    pts = level(sa) ? [{ x: p.x, y: p1.y }, { x: p.x, y: p2.y }] : [{ x: p1.x, y: p.y }, { x: p2.x, y: p.y }];
    if (dist(pts[0], pts[1]) < 0.01) return null;
  }
  // When an end was moved to a side the bends do not suit, it gets a short piece of its own first.
  const suit = (list: Pt[], p: Pt, side: Side): Pt[] => {
    if (isUpright(list[0], list[1]) === level(side)) return list;
    const s = stubEnd(p, side);
    return [s, level(side) ? { x: s.x, y: list[0].y } : { x: list[0].x, y: s.y }, ...list.slice(1)];
  };
  pts = suit(pts, p1, sa);
  pts = suit(pts.reverse(), p2, sb).reverse();
  const n = pts.length;

  const room = (p: Pt, side: Side, bend: Pt) => (bend.x - p.x) * DIR[side].x + (bend.y - p.y) * DIR[side].y >= MIN_RUN - 0.01;
  const attach = (p: Pt, side: Side, bend: Pt, next: Pt) => {
    const [m, k] = level(side) ? (["x", "y"] as const) : (["y", "x"] as const);
    if (!room(p, side, bend)) bend[m] = next[m] = p[m] + DIR[side][m] * MIN_RUN;
    bend[k] = p[k];
  };
  attach(p1, sa, pts[0], pts[1]);
  attach(p2, sb, pts[n - 1], pts[n - 2]);
  // With a single run between the shapes, making room at one end can take it from the other.
  if (!room(p1, sa, pts[0])) return null;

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
  const pts = polygonPoints(n);
  if (pts) return `M${pts.map((p) => `${f(p.x)} ${f(p.y)}`).join(" L")} Z`;
  switch (n.kind) {
    case "circle":
    case "ellipse": {
      const rx = w / 2;
      const ry = h / 2;
      return `M${f(x)} ${f(y + ry)} A${f(rx)} ${f(ry)} 0 1 0 ${f(x + w)} ${f(y + ry)} A${f(rx)} ${f(ry)} 0 1 0 ${f(x)} ${f(y + ry)} Z`;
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
      return roundRect(x, y, w, h, cornerRadius(n));
  }
}

/** The corners of the shapes made of straight lines, or null for the others. */
function polygonPoints(n: Shape): Pt[] | null {
  const { x, y, w, h } = n;
  const at = (...pts: [number, number][]) => pts.map(([px, py]) => ({ x: x + px, y: y + py }));
  switch (n.kind) {
    case "diamond":
      return at([w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]);
    case "triangle":
      return at([w / 2, 0], [w, h], [0, h]);
    case "pentagon": {
      const arm = h * PENTAGON.arm;
      const foot = w * PENTAGON.foot;
      return at([w / 2, 0], [w, arm], [w - foot, h], [foot, h], [0, arm]);
    }
    case "hexagon": {
      const c = hexCut(n);
      return at([c, 0], [w - c, 0], [w, h / 2], [w - c, h], [c, h], [0, h / 2]);
    }
    case "parallelogram": {
      const s = slant(n);
      return at([s, 0], [w, 0], [w - s, h], [0, h]);
    }
    case "trapezoid": {
      const s = slant(n);
      return at([s, 0], [w - s, 0], [w, h], [0, h]);
    }
    default:
      return null;
  }
}

/** Corner radius of rectangles and pills. */
const cornerRadius = (n: Shape) => Math.min(n.kind === "pill" ? Infinity : 12, n.h / 2, n.w / 2);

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
