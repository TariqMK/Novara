// Turns a diagram into a PNG or JPG image, by drawing the exported SVG onto a canvas.

import type { Diagram } from "./model";
import type { Theme } from "./palette";
import { diagramSize, exportSvg } from "./render";

export type ImageFormat = "png" | "jpg";

const MIME: Record<ImageFormat, string> = { png: "image/png", jpg: "image/jpeg" };
const JPG_QUALITY = 0.92;
/** Images are made at twice the diagram's size, so text stays sharp on high-resolution screens. */
const SCALE = 2;
/** Limits every system's web view can draw. A bigger diagram is scaled down to fit them. */
const MAX_SIDE = 16000;
const MAX_PIXELS = 64_000_000;

/** The image size in pixels for a diagram of the given size, keeping its proportions. */
export function imageSize(w: number, h: number): { w: number; h: number } {
  const k = Math.min(SCALE, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_PIXELS / (w * h)));
  return { w: Math.max(1, Math.floor(w * k)), h: Math.max(1, Math.floor(h * k)) };
}

/** Draws the diagram as an image and returns the file's contents in base64. */
export async function exportImage(d: Diagram, theme: Theme, format: ImageFormat): Promise<string> {
  const full = diagramSize(d);
  const size = imageSize(full.w, full.h);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(exportSvg(d, theme, size))}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Novara could not make the image.");
  // JPG has no transparency, so cover any part-filled pixels at the edges.
  ctx.fillStyle = theme.canvas;
  ctx.fillRect(0, 0, size.w, size.h);
  ctx.drawImage(img, 0, 0, size.w, size.h);
  const [head, data] = canvas.toDataURL(MIME[format], JPG_QUALITY).split(",");
  if (!data || !head.includes(MIME[format])) throw new Error("Novara could not make the image.");
  return data;
}
