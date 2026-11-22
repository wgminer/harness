/**
 * Turns glyph shapes plus a style into drawable parts: stroked paths and dots
 * for the stroke render, or lit grid cells for the pixel render. Pure, so the
 * studio, the in-app icon and the mood-board export all draw the same thing.
 */
import { GRID_ICONS, type GridIconName, type GridPoint, type GridShape } from "./gridIconGlyphs";
import type { GridIconStyle } from "./gridIconStyle";

export const GRID_SIZE = 16;
const CENTER = GRID_SIZE / 2;

export interface IconPath {
  d: string;
  accent: boolean;
  /** Tint fill opacity; 0 means stroke only. */
  fill: number;
}

export interface IconDot {
  cx: number;
  cy: number;
  r: number;
  accent: boolean;
}

export interface IconCell {
  x: number;
  y: number;
  size: number;
  rx: number;
  accent: boolean;
  /** 1 for a stroke cell, the tint for an interior fill cell. */
  opacity: number;
}

export interface BuiltIcon {
  paths: IconPath[];
  dots: IconDot[];
  cells: IconCell[];
  strokeWidth: number;
}

interface Polyline {
  pts: GridPoint[];
  closed: boolean;
  accent: boolean;
  fill: boolean;
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Seeded value in [-1, 1]. */
function seeded(seed: number, salt: number): number {
  const x = Math.sin(seed * 0.0001 + salt * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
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

function toPolylines(shapes: GridShape[], style: GridIconStyle): { lines: Polyline[]; dots: IconDot[] } {
  const lines: Polyline[] = [];
  const dots: IconDot[] = [];
  for (const shape of shapes) {
    if (shape.garnish && !style.garnish) continue;
    const accent = Boolean(shape.accent && style.accent) || Boolean(shape.garnish && style.accent);
    const fill = Boolean(shape.fill);
    switch (shape.t) {
      case "line":
        lines.push({ pts: shape.pts, closed: Boolean(shape.close), accent, fill });
        break;
      case "rect":
        lines.push({ pts: rectPoints(shape, style.roundness), closed: true, accent, fill });
        break;
      case "cup":
        lines.push({ pts: cupPoints(shape, style.roundness), closed: false, accent, fill: false });
        break;
      case "circle": {
        const pts = arcPoints(shape.cx, shape.cy, shape.r, 0, 360);
        pts.pop();
        lines.push({ pts, closed: true, accent, fill });
        break;
      }
      case "arc":
        lines.push({ pts: arcPoints(shape.cx, shape.cy, shape.r, shape.from, shape.to), closed: false, accent, fill: false });
        break;
      case "dot":
        dots.push({ cx: shape.cx, cy: shape.cy, r: shape.r ?? Math.max(style.weight * 0.6, 0.75), accent });
        break;
    }
  }
  return { lines, dots };
}

function resample(pts: GridPoint[], closed: boolean, step: number): GridPoint[] {
  const src = closed ? [...pts, pts[0]] : pts;
  const out: GridPoint[] = [src[0]];
  for (let i = 1; i < src.length; i++) {
    const [ax, ay] = src[i - 1];
    const [bx, by] = src[i];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
  }
  if (closed) out.pop();
  return out;
}

function wobblePoints(pts: GridPoint[], closed: boolean, amount: number, seed: number): GridPoint[] {
  const dense = resample(pts, closed, 0.5);
  const p1 = seeded(seed, 1) * Math.PI;
  const p2 = seeded(seed, 2) * Math.PI;
  let travelled = 0;
  return dense.map((pt, i) => {
    const prev = dense[i - 1] ?? (closed ? dense[dense.length - 1] : pt);
    const next = dense[i + 1] ?? (closed ? dense[0] : pt);
    if (i > 0) travelled += Math.hypot(pt[0] - prev[0], pt[1] - prev[1]);
    const tx = next[0] - prev[0];
    const ty = next[1] - prev[1];
    const len = Math.hypot(tx, ty) || 1;
    const n = Math.sin(travelled * 0.9 + p1) * 0.6 + Math.sin(travelled * 2.3 + p2) * 0.4;
    const off = n * amount * 0.55;
    return [pt[0] - (ty / len) * off, pt[1] + (tx / len) * off];
  });
}

function extend(from: GridPoint, to: GridPoint, by: number): GridPoint {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy) || 1;
  return [to[0] + (dx / len) * by, to[1] + (dy / len) * by];
}

/** Runs strokes past their ends; a closed shape opens and overlaps its own start. */
function overshootPoints(line: Polyline, by: number): Polyline {
  const { pts } = line;
  if (by <= 0 || pts.length < 2) return line;
  if (line.closed) {
    const [a, b] = pts;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const t = Math.min(by, len) / len;
    const past: GridPoint = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    return { ...line, closed: false, pts: [...pts, a, past] };
  }
  const start = extend(pts[1], pts[0], by);
  const end = extend(pts[pts.length - 2], pts[pts.length - 1], by);
  return { ...line, pts: [start, ...pts.slice(1, -1), end] };
}

function rotate(pt: GridPoint, deg: number): GridPoint {
  if (!deg) return pt;
  const a = (deg * Math.PI) / 180;
  const dx = pt[0] - CENTER;
  const dy = pt[1] - CENTER;
  return [CENTER + dx * Math.cos(a) - dy * Math.sin(a), CENTER + dx * Math.sin(a) + dy * Math.cos(a)];
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);

function pathData(pts: GridPoint[], closed: boolean): string {
  const body = pts.map(([x, y], i) => `${i ? "L" : "M"}${fmt(x)} ${fmt(y)}`).join("");
  return closed ? `${body}Z` : body;
}

function segmentDistance(p: GridPoint, a: GridPoint, b: GridPoint): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  const t = lenSq ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq)) : 0;
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
}

function insidePolygon(p: GridPoint, pts: GridPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function rasterize(lines: Polyline[], dots: IconDot[], style: GridIconStyle): IconCell[] {
  const count = Math.round(style.cells);
  const size = GRID_SIZE / count;
  const half = Math.max(style.weight / 2, size * 0.5);
  const inset = (size * style.cellGap) / 2;
  const drawn = size - inset * 2;
  const rx = (drawn / 2) * style.cellRound;
  const cells: IconCell[] = [];
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      const c: GridPoint = [(col + 0.5) * size, (row + 0.5) * size];
      let hit: { accent: boolean; opacity: number } | null = null;
      for (const line of lines) {
        const pts = line.closed ? [...line.pts, line.pts[0]] : line.pts;
        for (let i = 1; i < pts.length && !hit; i++) {
          if (segmentDistance(c, pts[i - 1], pts[i]) <= half) hit = { accent: line.accent, opacity: 1 };
        }
        if (hit) break;
      }
      if (!hit) {
        const dot = dots.find((d) => Math.hypot(c[0] - d.cx, c[1] - d.cy) <= Math.max(d.r, size * 0.5));
        if (dot) hit = { accent: dot.accent, opacity: 1 };
      }
      if (!hit && style.tint > 0) {
        const filled = lines.find((l) => l.fill && l.closed && insidePolygon(c, l.pts));
        if (filled) hit = { accent: filled.accent, opacity: style.tint };
      }
      if (hit) cells.push({ x: col * size + inset, y: row * size + inset, size: drawn, rx, ...hit });
    }
  }
  return cells;
}

export function buildGridIcon(name: GridIconName, style: GridIconStyle): BuiltIcon {
  const seed = hash(name);
  const angle = style.tilt + seeded(seed, 3) * style.jaunt;
  const { lines: raw, dots: rawDots } = toPolylines(GRID_ICONS[name], style);

  const lines = raw.map((line, index) => {
    let next = line;
    if (style.render === "stroke" && style.wobble > 0) {
      next = { ...next, pts: wobblePoints(next.pts, next.closed, style.wobble, seed + index * 7919) };
    }
    if (style.render === "stroke" && style.overshoot > 0) next = overshootPoints(next, style.overshoot);
    return { ...next, pts: next.pts.map((pt) => rotate(pt, angle)) };
  });
  const dots = rawDots.map((dot) => {
    const [cx, cy] = rotate([dot.cx, dot.cy], angle);
    return { ...dot, cx, cy };
  });

  if (style.render === "pixel") {
    return { paths: [], dots: [], cells: rasterize(lines, dots, style), strokeWidth: 0 };
  }

  const paths = lines.map((line) => ({
    d: pathData(line.pts, line.closed),
    accent: line.accent,
    fill: line.fill && line.closed ? style.tint : 0,
  }));
  return { paths, dots, cells: [], strokeWidth: style.weight };
}

/** Standalone SVG markup, for exports outside React. */
export function gridIconSvg(
  name: GridIconName,
  style: GridIconStyle,
  opts: { size?: number; color?: string; accentColor?: string } = {},
): string {
  const { size = 24, color = "currentColor", accentColor = color } = opts;
  const icon = buildGridIcon(name, style);
  const ink = (accent: boolean) => (accent ? accentColor : color);
  const join = style.caps === "round" ? "round" : "miter";
  const parts = [
    ...icon.paths.map(
      (p) =>
        `<path d="${p.d}" stroke="${ink(p.accent)}" fill="${p.fill ? ink(p.accent) : "none"}" fill-opacity="${p.fill}"/>`,
    ),
    ...icon.dots.map((d) => `<circle cx="${fmt(d.cx)}" cy="${fmt(d.cy)}" r="${fmt(d.r)}" fill="${ink(d.accent)}"/>`),
    ...icon.cells.map(
      (c) =>
        `<rect x="${fmt(c.x)}" y="${fmt(c.y)}" width="${fmt(c.size)}" height="${fmt(c.size)}" rx="${fmt(c.rx)}" fill="${ink(c.accent)}" opacity="${c.opacity}"/>`,
    ),
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16" overflow="visible" stroke-width="${icon.strokeWidth}" stroke-linecap="${style.caps}" stroke-linejoin="${join}">${parts.join("")}</svg>`;
}
