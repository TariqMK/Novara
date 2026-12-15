// Turns a diagram into a PNG or JPG image, by drawing the exported SVG onto a canvas.

import type { Diagram } from "./model";
import type { Theme } from "./palette";
import { diagramSize, exportSvg } from "./render";

export type ImageFormat = "png" | "jpg";

const MIME: Record<ImageFormat, string> = { png: "image/png", jpg: "image/jpeg" };
const JPG_QUALITY = 0.92;
/** Image sizes to choose from, as multiples of the diagram's size. */
export const IMAGE_SCALES = [1, 2, 3, 4] as const;
export type ImageScale = (typeof IMAGE_SCALES)[number];
/** Limits every system's web view can draw. A bigger diagram is scaled down to fit them. */
const MAX_SIDE = 16000;
const MAX_PIXELS = 64_000_000;

/** The image size in pixels for a diagram at a scale, keeping its proportions. "limited" means it had to be made smaller. */
export function imageSize(w: number, h: number, scale: ImageScale): { w: number; h: number; limited: boolean } {
  const k = Math.min(scale, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_PIXELS / (w * h)));
  return { w: Math.max(1, Math.floor(w * k)), h: Math.max(1, Math.floor(h * k)), limited: k < scale };
}

/** Draws the diagram as an image and returns the file's contents in base64. */
export async function exportImage(d: Diagram, theme: Theme, format: ImageFormat, scale: ImageScale): Promise<string> {
  const full = diagramSize(d);
  const size = imageSize(full.w, full.h, scale);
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
