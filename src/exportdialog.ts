// The Export dialog: asks for the image format, light or dark, and the size.

import { showDialog } from "./dialog";
import { IMAGE_SCALES, imageSize, type ImageFormat, type ImageScale } from "./image";
import type { Theme } from "./palette";

export interface ExportChoice {
  format: ImageFormat | "svg";
  theme: Theme["name"];
  scale: ImageScale;
}

/** The last choice, kept until the app closes so a repeat export needs no setting up. */
let last: ExportChoice = { format: "png", theme: "light", scale: 2 };

/** Asks how to export a diagram of the given size. Returns null if the user cancels. */
export async function askExport(size: { w: number; h: number }): Promise<ExportChoice | null> {
  const body = document.createElement("form");
  body.className = "export-form";
  const row = (title: string, name: keyof ExportChoice, options: [value: string | number, label: string][]) =>
    `<fieldset aria-label="${title}"><div class="export-row"><span>${title}</span><div class="segments">` +
    options
      .map(([v, label]) => `<label><input type="radio" name="${name}" value="${v}"${last[name] === v ? " checked" : ""}><span>${label}</span></label>`)
      .join("") +
    `</div></div></fieldset>`;
  body.innerHTML =
    row("Format", "format", [["png", "PNG"], ["jpg", "JPG"], ["svg", "SVG"]]) +
    row("Appearance", "theme", [["light", "Light"], ["dark", "Dark"]]) +
    row("Size", "scale", IMAGE_SCALES.map((s) => [s, `${s}x`])) +
    `<p class="muted" aria-live="polite"></p>`;

  const read = (): ExportChoice => {
    const data = new FormData(body);
    return { format: data.get("format"), theme: data.get("theme"), scale: Number(data.get("scale")) } as ExportChoice;
  };
  const sizeRow = body.querySelectorAll("fieldset")[2];
  const note = body.querySelector("p")!;
  const update = () => {
    // A disabled fieldset is left out of the form's data, so the size is read before it is turned off.
    sizeRow.disabled = false;
    const { format, scale } = read();
    sizeRow.disabled = format === "svg";
    const px = imageSize(size.w, size.h, scale);
    note.textContent =
      format === "svg"
        ? "SVG stays sharp at any size."
        : `${px.w} × ${px.h} pixels${px.limited ? ", the largest Novara can make for this diagram" : ""}`;
  };
  body.addEventListener("change", update);
  body.addEventListener("submit", (e) => e.preventDefault());
  update();

  const answer = await showDialog({
    title: "Export diagram",
    body,
    buttons: [
      { label: "Cancel", value: "close" },
      { label: "Export…", value: "export", primary: true },
    ],
  });
  if (answer !== "export") return null;
  sizeRow.disabled = false;
  last = read();
  return last;
}
