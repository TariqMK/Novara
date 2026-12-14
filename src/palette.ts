// Novara's colours for shapes, connectors and the canvas, in light and dark themes.

import type { ColorKey } from "./model";

export interface ShapeColors {
  fill: string;
  stroke: string;
  text: string;
}

export interface Theme {
  name: "light" | "dark";
  canvas: string;
  dots: string;
  edge: string;
  edgeText: string;
  labelBg: string;
  shapes: Record<ColorKey, ShapeColors>;
}

export const LIGHT: Theme = {
  name: "light",
  canvas: "#F7F5F0",
  dots: "#DAD5CA",
  edge: "#7A8194",
  edgeText: "#3A4152",
  labelBg: "#F7F5F0",
  shapes: {
    paper: { fill: "#FFFFFF", stroke: "#D8D2C6", text: "#232A3B" },
    coral: { fill: "#FFE4D8", stroke: "#F29672", text: "#5A2614" },
    amber: { fill: "#FFF0C9", stroke: "#E2B34A", text: "#563D05" },
    mint: { fill: "#DDF3E5", stroke: "#68BD92", text: "#164A30" },
    sky: { fill: "#DDEBFA", stroke: "#6EA4DC", text: "#173F69" },
    lilac: { fill: "#EAE4FA", stroke: "#9A86DC", text: "#35266E" },
    rose: { fill: "#FBE1E9", stroke: "#E087A5", text: "#661D38" },
    ink: { fill: "#2A3247", stroke: "#2A3247", text: "#FFFFFF" },
  },
};

export const DARK: Theme = {
  name: "dark",
  canvas: "#16191F",
  dots: "#2C313B",
  edge: "#8A91A3",
  edgeText: "#D9DCE3",
  labelBg: "#16191F",
  shapes: {
    paper: { fill: "#262B35", stroke: "#434B5C", text: "#EEEBE4" },
    coral: { fill: "#42291F", stroke: "#E0805C", text: "#FFD9C9" },
    amber: { fill: "#3E3219", stroke: "#CFA03E", text: "#FCE7B2" },
    mint: { fill: "#1D3A2B", stroke: "#58A97F", text: "#CDEFDB" },
    sky: { fill: "#1D3047", stroke: "#5D91C8", text: "#D2E5FA" },
    lilac: { fill: "#2D2747", stroke: "#8875C9", text: "#E2DBFA" },
    rose: { fill: "#43232F", stroke: "#CB7693", text: "#FAD7E3" },
    ink: { fill: "#EEEBE4", stroke: "#EEEBE4", text: "#1B2030" },
  },
};

/** Short names for colour swatch tooltips. */
export const COLOR_NAMES: Record<ColorKey, string> = {
  paper: "White",
  coral: "Coral",
  amber: "Amber",
  mint: "Mint",
  sky: "Sky",
  lilac: "Lilac",
  rose: "Rose",
  ink: "Ink",
};
