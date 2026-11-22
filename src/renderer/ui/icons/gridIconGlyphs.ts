/**
 * Harness grid icons. Every glyph is drawn on a 16 x 16 unit grid (one unit is
 * one pixel at 16px), mostly inside the 2..14 keyline. Shapes are geometry
 * only; weight, corners, wobble and the rest come from the studio style.
 *
 * - `accent` shapes take the accent color when the style turns accent on.
 * - `garnish` shapes are the whimsy: small extras (glints, sound waves,
 *   sparkles) that only draw when the style turns garnish on.
 * - `fill` closed shapes get a soft tint when the style has tint > 0.
 *
 * Arc angles are degrees, 0 = right, 90 = down (SVG y grows downward).
 */

export type GridPoint = [number, number];

interface ShapeFlags {
  accent?: boolean;
  garnish?: boolean;
  fill?: boolean;
}

export type GridShape =
  | ({ t: "line"; pts: GridPoint[]; close?: boolean } & ShapeFlags)
  | ({ t: "rect"; x: number; y: number; w: number; h: number; r?: number } & ShapeFlags)
  /**
   * Open-topped U: down the left side, across the bottom, up the right. Its
   * corner radius is `r` scaled by the style's corners plus `grow`, so a cup
   * drawn `grow` units outside a rect of radius `r` stays a true offset of it.
   */
  | ({ t: "cup"; x: number; y: number; w: number; h: number; r: number; grow: number } & ShapeFlags)
  | ({ t: "circle"; cx: number; cy: number; r: number } & ShapeFlags)
  | ({ t: "arc"; cx: number; cy: number; r: number; from: number; to: number } & ShapeFlags)
  | ({ t: "dot"; cx: number; cy: number; r?: number } & ShapeFlags);

const line = (pts: GridPoint[], flags: ShapeFlags & { close?: boolean } = {}): GridShape => ({
  t: "line",
  pts,
  ...flags,
});

export const GRID_ICONS = {
  plus: [line([[8, 3], [8, 13]]), line([[3, 8], [13, 8]]), { t: "dot", cx: 12.5, cy: 3.5, r: 0.8, garnish: true }],
  chat: [
    { t: "rect", x: 2, y: 2.5, w: 12, h: 8.5, r: 3, fill: true },
    line([[5, 11], [4, 14], [8, 11]]),
    { t: "dot", cx: 5.5, cy: 6.75, r: 0.7, garnish: true },
    { t: "dot", cx: 8, cy: 6.75, r: 0.7, garnish: true },
    { t: "dot", cx: 10.5, cy: 6.75, r: 0.7, garnish: true },
  ],
  note: [
    line([[3, 2], [10, 2], [13, 5], [13, 14], [3, 14]], { close: true, fill: true }),
    line([[10, 2], [10, 5], [13, 5]]),
    line([[5.5, 8], [10.5, 8]]),
    line([[5.5, 11], [8.5, 11]]),
    line([[10, 11.5], [10.75, 10.5], [11.5, 11.5]], { garnish: true }),
  ],
  image: [
    { t: "rect", x: 2, y: 3, w: 12, h: 10, r: 1.5, fill: true },
    line([[2.5, 12], [6, 8], [9, 11], [10.5, 9.5], [13.5, 12.5]]),
    { t: "circle", cx: 10.5, cy: 6, r: 1.25, accent: true },
    line([[10.5, 1.25], [10.5, 2]], { garnish: true }),
    line([[13.25, 3.25], [12.75, 3.75]], { garnish: true }),
  ],
  tasks: [
    { t: "rect", x: 2.5, y: 2.5, w: 11, h: 11, r: 2, fill: true },
    line([[5, 8.25], [7.25, 10.5], [11, 5.75]]),
    { t: "dot", cx: 14.75, cy: 1.75, r: 0.7, garnish: true },
  ],
  check: [line([[3, 8.5], [6.5, 12], [13, 4]]), { t: "dot", cx: 13.5, cy: 9.5, r: 0.7, garnish: true }],
  settings: [
    { t: "circle", cx: 8, cy: 8, r: 2.5, accent: true, fill: true },
    ...[0, 45, 90, 135, 180, 225, 270, 315].map((deg): GridShape => {
      const a = (deg * Math.PI) / 180;
      return line([
        [8 + Math.cos(a) * 4.5, 8 + Math.sin(a) * 4.5],
        [8 + Math.cos(a) * 6.25, 8 + Math.sin(a) * 6.25],
      ]);
    }),
  ],
  panelLeft: [
    { t: "rect", x: 2, y: 3, w: 12, h: 10, r: 1.5 },
    line([[6, 3], [6, 13]]),
    line([[3.75, 6], [4.25, 6]], { garnish: true }),
    line([[3.75, 8], [4.25, 8]], { garnish: true }),
  ],
  search: [
    { t: "circle", cx: 7, cy: 7, r: 4.5, fill: true },
    line([[10.5, 10.5], [14, 14]]),
    { t: "arc", cx: 7, cy: 7, r: 2.5, from: 190, to: 260, accent: true, garnish: true },
  ],
  mic: [
    // Capsule 6..10 x 2..10; the cradle sits 2 units outside it on three sides.
    { t: "rect", x: 6, y: 2, w: 4, h: 8, r: 2, fill: true },
    { t: "cup", x: 4, y: 6, w: 8, h: 6, r: 2, grow: 2 },
    line([[8, 12], [8, 14]]),
    line([[5.5, 14], [10.5, 14]]),
    { t: "arc", cx: 8, cy: 6, r: 7, from: -25, to: 25, accent: true, garnish: true },
    { t: "arc", cx: 8, cy: 6, r: 7, from: 155, to: 205, accent: true, garnish: true },
  ],
  trash: [
    line([[2.5, 4.5], [13.5, 4.5]]),
    line([[6, 4.5], [6.5, 2.5], [9.5, 2.5], [10, 4.5]]),
    line([[3.5, 4.5], [4.5, 14], [11.5, 14], [12.5, 4.5]], { fill: true }),
    line([[6.5, 7], [6.75, 11.5]]),
    line([[9.5, 7], [9.25, 11.5]]),
  ],
  chevronDown: [line([[4, 6], [8, 10], [12, 6]])],
  chevronRight: [line([[6, 4], [10, 8], [6, 12]])],
  copy: [
    { t: "rect", x: 5, y: 5, w: 9, h: 9, r: 1.5, fill: true },
    line([[5, 11], [2, 11], [2, 2], [11, 2], [11, 5]]),
  ],
  pin: [
    { t: "circle", cx: 8, cy: 5.5, r: 3.5, accent: true, fill: true },
    line([[8, 9], [8, 14.5]]),
    { t: "dot", cx: 6.75, cy: 4.25, r: 0.7, garnish: true },
  ],
  pencil: [
    line([[3, 13], [3.5, 10.5], [11, 3], [13, 5], [5.5, 12.5]], { close: true, fill: true }),
    line([[9.5, 4.5], [11.5, 6.5]]),
    line([[8.5, 14.25], [10, 13], [11.5, 14.25], [13, 13]], { accent: true, garnish: true }),
  ],
  more: [
    { t: "dot", cx: 8, cy: 3.5, r: 1.1 },
    { t: "dot", cx: 8, cy: 8, r: 1.1 },
    { t: "dot", cx: 8, cy: 12.5, r: 1.1, accent: true },
  ],
  send: [
    line([[8, 13.5], [8, 3]]),
    line([[4, 7], [8, 3], [12, 7]]),
    { t: "dot", cx: 5.5, cy: 14.5, r: 0.6, garnish: true },
    { t: "dot", cx: 10.5, cy: 14.5, r: 0.6, garnish: true },
  ],
  refresh: [{ t: "arc", cx: 8, cy: 8, r: 5, from: 0, to: 270 }, line([[6.5, 1], [8.5, 3], [6.5, 5]])],
  folder: [
    line([[2, 4], [6, 4], [7.5, 5.5], [14, 5.5], [14, 13], [2, 13]], { close: true, fill: true }),
    line([[4, 8], [6, 8]], { garnish: true }),
  ],
  file: [
    line([[4, 2], [10, 2], [13, 5], [13, 14], [4, 14]], { close: true, fill: true }),
    line([[10, 2], [10, 5], [13, 5]]),
  ],
  eye: [
    { t: "arc", cx: 8, cy: 13, r: 8, from: 222, to: 318 },
    { t: "arc", cx: 8, cy: 3, r: 8, from: 42, to: 138 },
    { t: "circle", cx: 8, cy: 8, r: 2, accent: true, fill: true },
    { t: "dot", cx: 8.8, cy: 7.2, r: 0.5, garnish: true },
  ],
  sparkles: [
    line(
      [[8, 2], [9.2, 6.8], [14, 8], [9.2, 9.2], [8, 14], [6.8, 9.2], [2, 8], [6.8, 6.8]],
      { close: true, fill: true, accent: true },
    ),
    line([[13, 1.5], [13, 4.5]], { garnish: true }),
    line([[11.5, 3], [14.5, 3]], { garnish: true }),
  ],
  close: [line([[4, 4], [12, 12]]), line([[12, 4], [4, 12]])],
  play: [line([[5, 3], [13, 8], [5, 13]], { close: true, fill: true })],
  download: [
    line([[8, 2], [8, 10.5]]),
    line([[4.5, 7], [8, 10.5], [11.5, 7]]),
    line([[2.5, 11], [2.5, 13.5], [13.5, 13.5], [13.5, 11]]),
  ],
  external: [
    line([[7, 3], [3, 3], [3, 13], [13, 13], [13, 9]]),
    line([[8, 8], [13.5, 2.5]]),
    line([[9.5, 2.5], [13.5, 2.5], [13.5, 6.5]]),
  ],
} satisfies Record<string, GridShape[]>;

export type GridIconName = keyof typeof GRID_ICONS;

export const GRID_ICON_NAMES = Object.keys(GRID_ICONS) as GridIconName[];
