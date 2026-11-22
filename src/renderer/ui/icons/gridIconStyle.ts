/** The one icon style, Blueprint, plus the few knobs the studio can still nudge. */

export type GridIconCaps = "round" | "square" | "butt";

export interface GridIconStyle {
  /** Stroke width in grid units (1 unit = 1px at 16px). */
  weight: number;
  caps: GridIconCaps;
  /** Scales every rect corner radius; 0 is sharp. */
  roundness: number;
}

/** Blueprint: square caps, sharp joins, half-scale corners, nothing extra. */
export const DEFAULT_GRID_ICON_STYLE: GridIconStyle = {
  weight: 1.25,
  caps: "square",
  roundness: 0.5,
};

export interface GridIconRange {
  key: "weight" | "roundness";
  label: string;
  min: number;
  max: number;
  step: number;
}

export const GRID_ICON_RANGES: GridIconRange[] = [
  { key: "weight", label: "Weight", min: 0.75, max: 2, step: 0.05 },
  { key: "roundness", label: "Corners", min: 0, max: 1.5, step: 0.05 },
];

/** Fills any missing or mistyped field from the default so stored styles survive schema changes. */
export function normalizeGridIconStyle(raw: unknown): GridIconStyle {
  const out = { ...DEFAULT_GRID_ICON_STYLE };
  if (!raw || typeof raw !== "object") return out;
  const src = raw as Record<string, unknown>;
  if (typeof src.weight === "number" && Number.isFinite(src.weight)) out.weight = src.weight;
  if (typeof src.roundness === "number" && Number.isFinite(src.roundness)) out.roundness = src.roundness;
  if (src.caps === "round" || src.caps === "square" || src.caps === "butt") out.caps = src.caps;
  return out;
}
