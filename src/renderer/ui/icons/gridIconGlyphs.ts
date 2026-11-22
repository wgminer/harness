/**
 * Harness grid icons. Every glyph is drawn on a 16 x 16 unit grid (one unit is
 * one pixel at 16px), mostly inside the 2..14 keyline. Shapes are geometry
 * only; weight, caps and corner scale come from the style.
 *
 * Arc angles are degrees, 0 = right, 90 = down (SVG y grows downward).
 */

export type GridPoint = [number, number];

export type GridShape =
  | { t: "line"; pts: GridPoint[]; close?: boolean }
  | { t: "rect"; x: number; y: number; w: number; h: number; r?: number }
  /**
   * Open-topped U: down the left side, across the bottom, up the right. Its
   * corner radius is `r` scaled by the style's corners plus `grow`, so a cup
   * drawn `grow` units outside a rect of radius `r` stays a true offset of it.
   */
  | { t: "cup"; x: number; y: number; w: number; h: number; r: number; grow: number }
  | { t: "circle"; cx: number; cy: number; r: number }
  | { t: "arc"; cx: number; cy: number; r: number; from: number; to: number }
  | { t: "dot"; cx: number; cy: number; r?: number };

const line = (...pts: GridPoint[]): GridShape => ({ t: "line", pts });
const closed = (...pts: GridPoint[]): GridShape => ({ t: "line", pts, close: true });

function arcPts(cx: number, cy: number, r: number, from: number, to: number, steps = 10): GridPoint[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as GridPoint;
  });
}

function starPts(cx: number, cy: number, outer: number, inner: number): GridPoint[] {
  return Array.from({ length: 10 }, (_, i) => {
    const r = i % 2 ? inner : outer;
    const a = ((-90 + i * 36) * Math.PI) / 180;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as GridPoint;
  });
}

const FILE: GridShape[] = [closed([4, 2], [10, 2], [13, 5], [13, 14], [4, 14]), line([10, 2], [10, 5], [13, 5])];
const FOLDER: GridShape = closed([2, 3.5], [6, 3.5], [7.5, 5], [14, 5], [14, 13], [2, 13]);
const CHAT: GridShape[] = [{ t: "rect", x: 2, y: 2.5, w: 12, h: 8.5, r: 3 }, line([5, 11], [4, 14], [8, 11])];
const PENCIL_BODY = (s: number, dx: number, dy: number): GridShape[] => {
  const p = (x: number, y: number): GridPoint => [x * s + dx, y * s + dy];
  return [closed(p(3, 13), p(3, 10.5), p(10.5, 3), p(13, 5.5), p(5.5, 13)), line(p(9, 4.5), p(11.5, 7))];
};
const REFRESH_ARROW: GridShape[] = [{ t: "arc", cx: 8, cy: 8, r: 5, from: 0, to: 270 }, line([6.5, 1], [8.5, 3], [6.5, 5])];

export const GRID_ICONS = {
  plus: [line([8, 3], [8, 13]), line([3, 8], [13, 8])],
  close: [line([4, 4], [12, 12]), line([12, 4], [4, 12])],
  check: [line([3, 8.5], [6.5, 12], [13, 4])],
  more: [
    { t: "dot", cx: 8, cy: 3.5, r: 1.1 },
    { t: "dot", cx: 8, cy: 8, r: 1.1 },
    { t: "dot", cx: 8, cy: 12.5, r: 1.1 },
  ],

  chevronDown: [line([4, 6], [8, 10], [12, 6])],
  chevronUp: [line([4, 10], [8, 6], [12, 10])],
  chevronLeft: [line([10, 4], [6, 8], [10, 12])],
  chevronRight: [line([6, 4], [10, 8], [6, 12])],
  arrowUp: [line([8, 13.5], [8, 3]), line([4, 7], [8, 3], [12, 7])],
  arrowLeft: [line([13, 8], [3, 8]), line([7, 4], [3, 8], [7, 12])],
  arrowRight: [line([3, 8], [13, 8]), line([9, 4], [13, 8], [9, 12])],
  arrowSwap: [
    line([3, 5], [13, 5]),
    line([10.5, 2.5], [13, 5], [10.5, 7.5]),
    line([13, 11], [3, 11]),
    line([5.5, 8.5], [3, 11], [5.5, 13.5]),
  ],
  toTop: [line([3, 2.5], [13, 2.5]), line([8, 14], [8, 5.5]), line([4.5, 9], [8, 5.5], [11.5, 9])],
  toBottom: [line([3, 13.5], [13, 13.5]), line([8, 2], [8, 10.5]), line([4.5, 7], [8, 10.5], [11.5, 7])],
  download: [
    line([8, 2], [8, 10.5]),
    line([4.5, 7], [8, 10.5], [11.5, 7]),
    line([2.5, 11], [2.5, 13.5], [13.5, 13.5], [13.5, 11]),
  ],
  external: [line([7, 3], [3, 3], [3, 13], [13, 13], [13, 9]), line([8, 8], [13.5, 2.5]), line([9.5, 2.5], [13.5, 2.5], [13.5, 6.5])],
  dockIn: [{ t: "rect", x: 2, y: 2, w: 12, h: 12, r: 2 }, line([11, 5], [5.5, 10.5]), line([5.5, 6.5], [5.5, 10.5], [9.5, 10.5])],
  minimize: [
    line([13, 3], [9.5, 6.5]),
    line([9.5, 3.5], [9.5, 6.5], [12.5, 6.5]),
    line([3, 13], [6.5, 9.5]),
    line([3.5, 9.5], [6.5, 9.5], [6.5, 12.5]),
  ],
  refresh: REFRESH_ARROW,
  undo: [{ t: "arc", cx: 8, cy: 8, r: 5, from: 180, to: -90 }, line([9.5, 1], [7.5, 3], [9.5, 5])],
  loader: [{ t: "arc", cx: 8, cy: 8, r: 5.75, from: -90, to: 180 }],

  square: [{ t: "rect", x: 2.5, y: 2.5, w: 11, h: 11, r: 2 }],
  circle: [{ t: "circle", cx: 8, cy: 8, r: 5.75 }],
  circleCheck: [{ t: "circle", cx: 8, cy: 8, r: 5.75 }, line([5.5, 8.25], [7.25, 10], [10.75, 6.25])],
  tasks: [{ t: "rect", x: 2.5, y: 2.5, w: 11, h: 11, r: 2 }, line([5, 8.25], [7.25, 10.5], [11, 5.75])],
  star: [closed(...starPts(8, 8.5, 6.25, 2.6))],
  sparkles: [closed([8, 2], [9.2, 6.8], [14, 8], [9.2, 9.2], [8, 14], [6.8, 9.2], [2, 8], [6.8, 6.8])],
  flame: [closed([8, 2], [11.5, 6.5], [12, 9.5], [11, 12], [8, 14], [5, 12], [4, 9.5], [5, 7], [6.5, 8.5], [7, 5])],
  hash: [line([6, 2.5], [5, 13.5]), line([11, 2.5], [10, 13.5]), line([2.5, 6], [13.5, 6]), line([2.5, 10], [13.5, 10])],
  play: [closed([5, 3], [13, 8], [5, 13])],

  chat: CHAT,
  chatText: [...CHAT, line([5, 5.5], [11, 5.5]), line([5, 8], [9, 8])],
  note: [closed([2.5, 2.5], [13.5, 2.5], [13.5, 9.5], [9.5, 13.5], [2.5, 13.5]), line([13.5, 9.5], [9.5, 9.5], [9.5, 13.5])],
  file: FILE,
  fileText: [...FILE, line([6, 8], [11, 8]), line([6, 10.5], [11, 10.5])],
  filePlus: [...FILE, line([8.5, 7.5], [8.5, 12.5]), line([6, 10], [11, 10])],
  fileAudio: [...FILE, line([6.5, 9.5], [6.5, 11.5]), line([8.5, 8], [8.5, 13]), line([10.5, 9], [10.5, 12])],
  folder: [FOLDER],
  folderCode: [FOLDER, line([6.5, 7.5], [5, 9], [6.5, 10.5]), line([9.5, 7.5], [11, 9], [9.5, 10.5])],
  copy: [{ t: "rect", x: 5, y: 5, w: 9, h: 9, r: 1.5 }, line([5, 11], [2, 11], [2, 2], [11, 2], [11, 5])],
  image: [
    { t: "rect", x: 2, y: 3, w: 12, h: 10, r: 1.5 },
    line([2.5, 12], [6, 8], [9, 11], [10.5, 9.5], [13.5, 12.5]),
    { t: "circle", cx: 10.5, cy: 6, r: 1.25 },
  ],
  paperclip: [
    line([11, 5], [11, 11]),
    { t: "arc", cx: 8, cy: 11, r: 3, from: 0, to: 180 },
    line([5, 11], [5, 4.5]),
    { t: "arc", cx: 7, cy: 4.5, r: 2, from: 180, to: 360 },
    line([9, 4.5], [9, 10.5]),
  ],
  printer: [
    line([4.5, 5.5], [4.5, 2], [11.5, 2], [11.5, 5.5]),
    line([4.5, 11.5], [2, 11.5], [2, 5.5], [14, 5.5], [14, 11.5], [11.5, 11.5]),
    closed([4.5, 9.5], [11.5, 9.5], [11.5, 14], [4.5, 14]),
  ],
  trash: [
    line([2.5, 4.5], [13.5, 4.5]),
    line([6, 4.5], [6.5, 2.5], [9.5, 2.5], [10, 4.5]),
    line([3.5, 4.5], [4.5, 14], [11.5, 14], [12.5, 4.5]),
    line([6.5, 7], [6.75, 11.5]),
    line([9.5, 7], [9.25, 11.5]),
  ],
  pencil: PENCIL_BODY(1, 0, 0),
  penLine: [...PENCIL_BODY(0.9, -0.2, -0.2), line([8.5, 13.5], [14, 13.5])],
  squarePen: [line([8, 3], [3, 3], [3, 13], [13, 13], [13, 8]), closed([7, 9], [7.5, 7], [12.5, 2], [14, 3.5], [9, 8.5])],
  pin: [{ t: "circle", cx: 8, cy: 5.5, r: 3.5 }, line([8, 9], [8, 14.5])],
  wrench: [line([3, 13], [8.25, 7.75]), { t: "arc", cx: 10.75, cy: 5.25, r: 3, from: 135, to: 450 }],
  key: [{ t: "circle", cx: 5.5, cy: 10.5, r: 3 }, line([7.75, 8.25], [13, 3]), line([10.5, 5.5], [12, 7])],
  briefcase: [{ t: "rect", x: 2, y: 5, w: 12, h: 8.5, r: 1.5 }, line([6, 5], [6, 3], [10, 3], [10, 5]), line([2, 9], [14, 9])],
  spellCheck: [line([2.5, 9], [5.5, 2], [8.5, 9]), line([3.75, 6.5], [7.25, 6.5]), line([8, 11.5], [10, 13.5], [14, 9.5])],
  listTree: [
    line([3.5, 3.5], [13, 3.5]),
    line([3.5, 3.5], [3.5, 12.5], [6.5, 12.5]),
    line([3.5, 8], [6.5, 8]),
    line([8.5, 8], [13, 8]),
    line([8.5, 12.5], [13, 12.5]),
  ],

  mic: [
    // Capsule 6..10 x 2..10; the cradle sits 2 units outside it on three sides.
    { t: "rect", x: 6, y: 2, w: 4, h: 8, r: 2 },
    { t: "cup", x: 4, y: 6, w: 8, h: 6, r: 2, grow: 2 },
    line([8, 12], [8, 14]),
    line([5.5, 14], [10.5, 14]),
  ],
  search: [{ t: "circle", cx: 7, cy: 7, r: 4.5 }, line([10.5, 10.5], [14, 14])],
  eye: [
    { t: "arc", cx: 8, cy: 13, r: 8, from: 222, to: 318 },
    { t: "arc", cx: 8, cy: 3, r: 8, from: 42, to: 138 },
    { t: "circle", cx: 8, cy: 8, r: 2 },
  ],
  eyeOff: [
    { t: "arc", cx: 8, cy: 13, r: 8, from: 222, to: 318 },
    { t: "arc", cx: 8, cy: 3, r: 8, from: 42, to: 138 },
    { t: "circle", cx: 8, cy: 8, r: 2 },
    line([2.5, 2.5], [13.5, 13.5]),
  ],
  settings: [
    { t: "circle", cx: 8, cy: 8, r: 2.5 },
    ...[0, 45, 90, 135, 180, 225, 270, 315].map((deg): GridShape => {
      const a = (deg * Math.PI) / 180;
      return line([8 + Math.cos(a) * 4.5, 8 + Math.sin(a) * 4.5], [8 + Math.cos(a) * 6.25, 8 + Math.sin(a) * 6.25]);
    }),
  ],
  cloud: [
    closed(...arcPts(4.75, 10, 2.5, 90, 270), ...arcPts(8.5, 7.25, 3.75, 185, 355), ...arcPts(11.75, 10, 2.5, -90, 90)),
  ],

  panelLeft: [{ t: "rect", x: 2, y: 3, w: 12, h: 10, r: 1.5 }, line([6, 3], [6, 13])],
  appWindow: [
    { t: "rect", x: 2, y: 3, w: 12, h: 10, r: 1.5 },
    line([2, 6], [14, 6]),
    { t: "dot", cx: 4, cy: 4.5, r: 0.5 },
    { t: "dot", cx: 5.75, cy: 4.5, r: 0.5 },
  ],
  terminal: [{ t: "rect", x: 2, y: 2, w: 12, h: 12, r: 2 }, line([5, 6], [7, 8], [5, 10]), line([8.5, 10.5], [11, 10.5])],
  laptop: [{ t: "rect", x: 3, y: 3.5, w: 10, h: 7, r: 1 }, line([1.5, 12.5], [14.5, 12.5])],
  phone: [{ t: "rect", x: 4.5, y: 1.5, w: 7, h: 13, r: 1.5 }, line([7.25, 12], [8.75, 12])],
  keyboard: [
    { t: "rect", x: 1.5, y: 4, w: 13, h: 8, r: 1.5 },
    { t: "dot", cx: 4.5, cy: 6.75, r: 0.6 },
    { t: "dot", cx: 7, cy: 6.75, r: 0.6 },
    { t: "dot", cx: 9.5, cy: 6.75, r: 0.6 },
    { t: "dot", cx: 12, cy: 6.75, r: 0.6 },
    line([5.5, 9.5], [10.5, 9.5]),
  ],
} satisfies Record<string, GridShape[]>;

export type GridIconName = keyof typeof GRID_ICONS;

export const GRID_ICON_NAMES = Object.keys(GRID_ICONS) as GridIconName[];
