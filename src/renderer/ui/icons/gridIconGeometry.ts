/**
 * Turns glyph shapes plus the style into stroked paths and solid dots. Pure, so
 * the studio, the in-app icons and any export all draw the same thing.
 */
import { GRID_ICONS, type GridIconName, type GridPoint, type GridShape } from "./gridIconGlyphs";
import type { GridIconStyle } from "./gridIconStyle";

export const GRID_SIZE = 16;

export interface IconDot {
  cx: number;
  cy: number;
  r: number;
}

export interface BuiltIcon {
  paths: string[];
  dots: IconDot[];
  strokeWidth: number;
}

function arcPoints(cx: number, cy: number, r: number, from: number, to: number): GridPoint[] {
  const sweep = to - from;
  const steps = Math.max(4, Math.ceil((Math.abs(sweep) / 360) * 48));
  const pts: GridPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = ((from + (sweep * i) / steps) * Math.PI) / 180;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

function rectPoints(shape: Extract<GridShape, { t: "rect" }>, roundness: number): GridPoint[] {
  const { x, y, w, h } = shape;
  const r = Math.min((shape.r ?? 1.5) * roundness, w / 2, h / 2);
  if (r < 0.05) return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  return [
    ...arcPoints(x + w - r, y + r, r, -90, 0),
    ...arcPoints(x + w - r, y + h - r, r, 0, 90),
    ...arcPoints(x + r, y + h - r, r, 90, 180),
    ...arcPoints(x + r, y + r, r, 180, 270),
  ];
}

function cupPoints(shape: Extract<GridShape, { t: "cup" }>, roundness: number): GridPoint[] {
  const { x, y, w, h } = shape;
  const bottom = y + h;
  const r = Math.min(shape.r * roundness + shape.grow, w / 2, h);
  if (r < 0.05) return [[x, y], [x, bottom], [x + w, bottom], [x + w, y]];
  return [
    [x, y],
    ...arcPoints(x + r, bottom - r, r, 180, 90),
    ...arcPoints(x + w - r, bottom - r, r, 90, 0),
    [x + w, y],
  ];
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);

function pathData(pts: GridPoint[], closed: boolean): string {
  const body = pts.map(([x, y], i) => `${i ? "L" : "M"}${fmt(x)} ${fmt(y)}`).join("");
  return closed ? `${body}Z` : body;
}

export function buildGridIcon(name: GridIconName, style: GridIconStyle): BuiltIcon {
  const paths: string[] = [];
  const dots: IconDot[] = [];
  for (const shape of GRID_ICONS[name] as GridShape[]) {
    switch (shape.t) {
      case "line":
        paths.push(pathData(shape.pts, Boolean(shape.close)));
        break;
      case "rect":
        paths.push(pathData(rectPoints(shape, style.roundness), true));
        break;
      case "cup":
        paths.push(pathData(cupPoints(shape, style.roundness), false));
        break;
      case "circle": {
        const pts = arcPoints(shape.cx, shape.cy, shape.r, 0, 360);
        pts.pop();
        paths.push(pathData(pts, true));
        break;
      }
      case "arc":
        paths.push(pathData(arcPoints(shape.cx, shape.cy, shape.r, shape.from, shape.to), false));
        break;
      case "dot":
        dots.push({ cx: shape.cx, cy: shape.cy, r: shape.r ?? Math.max(style.weight * 0.6, 0.75) });
        break;
    }
  }
  return { paths, dots, strokeWidth: style.weight };
}

/** All dots as one filled path of circles, so overlapping dots paint once. */
export function dotsPathData(dots: IconDot[]): string {
  return dots
    .map(({ cx, cy, r }) => `M${fmt(cx - r)} ${fmt(cy)}a${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(r * 2)} 0a${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(-r * 2)} 0Z`)
    .join("");
}

/** Standalone SVG markup, for exports outside React. */
export function gridIconSvg(name: GridIconName, style: GridIconStyle, opts: { size?: number; color?: string } = {}): string {
  const { size = 24, color = "currentColor" } = opts;
  const icon = buildGridIcon(name, style);
  const join = style.caps === "round" ? "round" : "miter";
  const parts = [
    icon.paths.length ? `<path d="${icon.paths.join("")}"/>` : "",
    icon.dots.length ? `<path d="${dotsPathData(icon.dots)}" fill="${color}" stroke="none"/>` : "",
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="${color}" stroke-width="${icon.strokeWidth}" stroke-linecap="${style.caps}" stroke-linejoin="${join}">${parts.join("")}</svg>`;
}
