// Builds SVG markup for shapes and connectors. The canvas and SVG export both use it,
// so an exported diagram looks the same as it does on screen.

import { boundsOf, edgeGeometry, resolveSides, shapePath, textWidth, f, type EdgeGeometry } from "./geometry";
import type { Diagram, DiagramEdge, DiagramNode } from "./model";
import type { Theme } from "./palette";
import { esc, FONT_FAMILY, FONT_SIZE, FONT_WEIGHT, LABEL_SIZE, LINE_HEIGHT, textWidthOf, wrapText } from "./text";

export interface RenderOptions {
  /** Node or edge whose text is being edited; its SVG text is hidden under the text box. */
  editingId?: string | null;
  selected?: Set<string>;
  accent?: string;
}

/** Shared <defs>: arrowheads and the soft shadow under shapes. */
export function defs(theme: Theme, accent = "#E8603C"): string {
  const arrow = (id: string, color: string) =>
    `<marker id="${id}" viewBox="0 0 12 12" refX="10.5" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse">` +
    `<path d="M1.5 1.5 L10.5 6 L1.5 10.5 Q3.2 6 1.5 1.5 Z" fill="${color}" stroke="${color}" stroke-width="1" stroke-linejoin="round"/></marker>`;
  const shadowOpacity = theme.name === "dark" ? 0.35 : 0.07;
  return (
    `<defs>${arrow("nv-arrow", theme.edge)}${arrow("nv-arrow-sel", accent)}` +
    `<filter id="nv-shadow" x="-20%" y="-20%" width="140%" height="160%">` +
    `<feDropShadow dx="0" dy="1.5" stdDeviation="2" flood-color="#141821" flood-opacity="${shadowOpacity}"/></filter></defs>`
  );
}

export function nodeMarkup(n: DiagramNode, theme: Theme, opts: RenderOptions = {}): string {
  const c = theme.shapes[n.color];
  const isText = n.kind === "text";
  const outline = isText
    ? `<path d="${shapePath({ ...n, kind: "rect" })}" fill="transparent" stroke="none"/>`
    : `<path d="${shapePath(n)}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.5" filter="url(#nv-shadow)"/>`;
  const textColor = isText ? theme.edgeText : c.text;
  const text = opts.editingId === n.id ? "" : textMarkup(n.text, n.x + n.w / 2, n.y + n.h / 2, textWidth(n), textColor, FONT_SIZE);
  return `<g class="node" data-id="${esc(n.id)}">${outline}${text}</g>`;
}

function textMarkup(text: string, cx: number, cy: number, maxW: number, color: string, size: number): string {
  if (!text) return "";
  const lines = wrapText(text, maxW, size);
  const lh = size === FONT_SIZE ? LINE_HEIGHT : Math.round(size * 1.35);
  const top = cy - ((lines.length - 1) * lh) / 2;
  const spans = lines
    .map((l, i) => `<tspan x="${f(cx)}" y="${f(top + i * lh)}">${esc(l) || " "}</tspan>`)
    .join("");
  return (
    `<text text-anchor="middle" dominant-baseline="central" font-family='${FONT_FAMILY}' font-size="${size}" ` +
    `font-weight="${FONT_WEIGHT}" fill="${color}">${spans}</text>`
  );
}

export function edgeGeom(e: DiagramEdge, byId: Map<string, DiagramNode>): EdgeGeometry | null {
  const a = byId.get(e.from.node);
  const b = byId.get(e.to.node);
  if (!a || !b) return null;
  const [sa, sb] = resolveSides(a, e.from.side, b, e.to.side);
  return edgeGeometry(a, sa, b, sb, e.style);
}

export function edgeMarkup(e: DiagramEdge, byId: Map<string, DiagramNode>, theme: Theme, opts: RenderOptions = {}): string {
  const g = edgeGeom(e, byId);
  if (!g) return "";
  const sel = opts.selected?.has(e.id) ?? false;
  const color = sel ? opts.accent ?? theme.edge : theme.edge;
  const marker = sel ? "url(#nv-arrow-sel)" : "url(#nv-arrow)";
  const ends =
    (e.arrow !== "none" ? ` marker-end="${marker}"` : "") + (e.arrow === "both" ? ` marker-start="${marker}"` : "");
  let label = "";
  if (e.label && opts.editingId !== e.id) {
    const lines = wrapText(e.label, 180, LABEL_SIZE);
    const lh = Math.round(LABEL_SIZE * 1.35);
    const w = Math.max(...lines.map((l) => textWidthOf(l, LABEL_SIZE))) + 14;
    const h = lines.length * lh + 6;
    label =
      `<rect x="${f(g.mid.x - w / 2)}" y="${f(g.mid.y - h / 2)}" width="${f(w)}" height="${f(h)}" rx="6" fill="${theme.labelBg}"/>` +
      textMarkup(e.label, g.mid.x, g.mid.y, 180, theme.edgeText, LABEL_SIZE);
  }
  return (
    `<g class="edge" data-id="${esc(e.id)}">` +
    `<path class="edge-hit" d="${g.d}" fill="none" stroke="transparent" stroke-width="16"/>` +
    `<path d="${g.d}" fill="none" stroke="${color}" stroke-width="${sel ? 2.25 : 1.75}" stroke-linecap="round" stroke-linejoin="round"${ends}/>` +
    `${label}</g>`
  );
}

/** A complete standalone SVG file of the diagram, cropped to its content with a margin. */
export function exportSvg(d: Diagram, theme: Theme): string {
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const b = boundsOf(d.nodes) ?? { x: 0, y: 0, w: 200, h: 120 };
  const pad = 40;
  const x = b.x - pad;
  const y = b.y - pad;
  const w = b.w + pad * 2;
  const h = b.h + pad * 2;
  const edges = d.edges.map((e) => edgeMarkup(e, byId, theme)).join("");
  const nodes = d.nodes.map((n) => nodeMarkup(n, theme)).join("");
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(x)} ${f(y)} ${f(w)} ${f(h)}" width="${f(w)}" height="${f(h)}">` +
    `${defs(theme)}<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${theme.canvas}"/>` +
    `<g>${edges}</g><g>${nodes}</g></svg>\n`
  );
}
