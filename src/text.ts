// Text measuring and line wrapping, shared by the canvas and SVG export so both look the same.

export const FONT_SIZE = 15;
export const LINE_HEIGHT = 20;
export const FONT_WEIGHT = 500;
export const FONT_FAMILY = `-apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Ubuntu, Cantarell, Arial, sans-serif`;
export const LABEL_SIZE = 13;

let ctx: CanvasRenderingContext2D | null | undefined;

function measure(text: string, size: number): number {
  if (ctx === undefined) {
    ctx = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
  }
  if (!ctx) return text.length * size * 0.55; // Estimate when there is no canvas (tests).
  ctx.font = `${FONT_WEIGHT} ${size}px ${FONT_FAMILY}`;
  return ctx.measureText(text).width;
}

/** Splits text into lines that fit maxWidth. Keeps the user's own line breaks. Breaks long words. */
export function wrapText(text: string, maxWidth: number, size = FONT_SIZE): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push("");
      continue;
    }
    let line = "";
    for (let word of words) {
      // Break a single word that is wider than the box.
      while (measure(word, size) > maxWidth && word.length > 1) {
        let cut = word.length - 1;
        while (cut > 1 && measure(word.slice(0, cut), size) > maxWidth) cut--;
        if (line) {
          out.push(line);
          line = "";
        }
        out.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next, size) > maxWidth) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

export function textWidthOf(text: string, size = FONT_SIZE): number {
  return measure(text, size);
}

/** Escapes text for use inside SVG or HTML markup. */
export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
