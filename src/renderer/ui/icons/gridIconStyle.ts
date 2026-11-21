/** Style knobs for the grid icons, plus the named directions the studio offers. */

export type GridIconRender = "stroke" | "pixel";
export type GridIconCaps = "round" | "square" | "butt";

export interface GridIconStyle {
  render: GridIconRender;
  /** Stroke width in grid units (1 unit = 1px at 16px). */
  weight: number;
  caps: GridIconCaps;
  /** Scales every rect corner radius; 0 is sharp. */
  roundness: number;
  /** Hand-drawn jitter, 0..1. */
  wobble: number;
  /** Strokes run past their ends by this many units, like a quick sketch. */
  overshoot: number;
  /** Tilts every glyph by the same angle, in degrees. */
  tilt: number;
  /** Tilts each glyph by its own seeded angle, up to this many degrees. */
  jaunt: number;
  /** Opacity of the soft fill inside closed shapes, 0 is none. */
  tint: number;
  accent: boolean;
  garnish: boolean;
  /** Pixel render: cells across the 16-unit box. */
  cells: number;
  /** Pixel render: gap between cells, as a share of a cell. */
  cellGap: number;
  /** Pixel render: 0 square cells, 1 round dots. */
  cellRound: number;
}

export interface GridIconDirection {
  id: string;
  name: string;
  vibe: string;
  style: GridIconStyle;
}

const BASE: GridIconStyle = {
  render: "stroke",
  weight: 1.5,
  caps: "round",
  roundness: 1,
  wobble: 0,
  overshoot: 0,
  tilt: 0,
  jaunt: 0,
  tint: 0,
  accent: false,
  garnish: false,
  cells: 16,
  cellGap: 0,
  cellRound: 0,
};

export const GRID_ICON_DIRECTIONS: GridIconDirection[] = [
  {
    id: "blueprint",
    name: "Blueprint",
    vibe: "Square caps, sharp joins, nothing extra. The quiet baseline.",
    style: { ...BASE, weight: 1.25, caps: "square", roundness: 0.5 },
  },
  {
    id: "soft",
    name: "Soft",
    vibe: "Round ends, a faint fill, accent only where it means something.",
    style: { ...BASE, weight: 1.5, tint: 0.14, accent: true },
  },
  {
    id: "doodle",
    name: "Doodle",
    vibe: "Felt pen on a napkin. Lines wander and run past their corners.",
    style: { ...BASE, weight: 1.4, wobble: 0.55, overshoot: 0.9, jaunt: 4, accent: true, garnish: true },
  },
  {
    id: "chunky",
    name: "Chunky",
    vibe: "Fat marker, big rounds, duotone fills. Toy-like.",
    style: { ...BASE, weight: 2.25, roundness: 1.4, tint: 0.3, accent: true, garnish: true },
  },
  {
    id: "jaunty",
    name: "Jaunty",
    vibe: "Each icon leans its own way, like magnets on a fridge.",
    style: { ...BASE, weight: 1.6, wobble: 0.15, jaunt: 9, tint: 0.18, accent: true, garnish: true },
  },
  {
    id: "pixel",
    name: "Pixel",
    vibe: "One cell per pixel at 16px. Crisp, a little arcade.",
    style: { ...BASE, render: "pixel", weight: 1.1, accent: true, garnish: true, tint: 0.25 },
  },
  {
    id: "stitch",
    name: "Stitch",
    vibe: "Round dots on the grid, like cross-stitch or a Lite-Brite.",
    style: { ...BASE, render: "pixel", weight: 1.2, cellGap: 0.3, cellRound: 1, accent: true },
  },
];

export const DEFAULT_GRID_ICON_STYLE: GridIconStyle = GRID_ICON_DIRECTIONS[1].style;

export interface GridIconRange {
  key: "weight" | "roundness" | "wobble" | "overshoot" | "tilt" | "jaunt" | "tint" | "cells" | "cellGap" | "cellRound";
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
  render?: GridIconRender;
}

export const GRID_ICON_RANGES: GridIconRange[] = [
  { key: "weight", label: "Weight", min: 0.5, max: 3, step: 0.05 },
  { key: "roundness", label: "Corners", min: 0, max: 1.5, step: 0.05, render: "stroke" },
  { key: "wobble", label: "Wobble", min: 0, max: 1, step: 0.05, render: "stroke" },
  { key: "overshoot", label: "Overshoot", min: 0, max: 2, step: 0.05, render: "stroke" },
  { key: "tilt", label: "Tilt", min: -12, max: 12, step: 0.5, unit: "°" },
  { key: "jaunt", label: "Jaunt", min: 0, max: 15, step: 0.5, unit: "°" },
  { key: "tint", label: "Fill", min: 0, max: 0.5, step: 0.01 },
  { key: "cells", label: "Cells", min: 8, max: 32, step: 1, render: "pixel" },
  { key: "cellGap", label: "Cell gap", min: 0, max: 0.5, step: 0.01, render: "pixel" },
  { key: "cellRound", label: "Cell round", min: 0, max: 1, step: 0.05, render: "pixel" },
];

/** Fills any missing or mistyped field from the default so stored styles survive schema changes. */
export function normalizeGridIconStyle(raw: unknown): GridIconStyle {
  const out = { ...DEFAULT_GRID_ICON_STYLE };
  if (!raw || typeof raw !== "object") return out;
  const src = raw as Record<string, unknown>;
  for (const key of Object.keys(out) as (keyof GridIconStyle)[]) {
    const value = src[key];
    if (typeof value === typeof out[key]) (out as Record<string, unknown>)[key] = value;
  }
  if (out.render !== "stroke" && out.render !== "pixel") out.render = DEFAULT_GRID_ICON_STYLE.render;
  if (!["round", "square", "butt"].includes(out.caps)) out.caps = DEFAULT_GRID_ICON_STYLE.caps;
  return out;
}
