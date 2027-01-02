/** The panels of a code session. There is one of each. */
export const TILE_KINDS = ["files", "chat", "artifact"] as const;
export type TileKind = (typeof TILE_KINDS)[number];

export const SIDES = ["left", "right", "top", "bottom"] as const;
export type Side = (typeof SIDES)[number];

/** Two areas side by side ("row") or stacked ("column"). `share` is the first one's part. */
export interface TileSplit {
  direction: "row" | "column";
  share: number;
  first: TileNode;
  second: TileNode;
}
export type TileNode = TileKind | TileSplit;

/** `root` always holds every panel, so a closed one comes back where it was. */
export interface TileArrangement {
  root: TileNode;
  closed: TileKind[];
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TileDividerLayout {
  /** Which split it belongs to: "" is the root, then "1" or "2" per step down. */
  path: string;
  direction: "row" | "column";
  /** The whole area being split. */
  area: Rect;
  /** Where the line sits, in px from the area's start. */
  offset: number;
}

export interface TileLayout {
  tiles: Partial<Record<TileKind, Rect>>;
  dividers: TileDividerLayout[];
}

export const DEFAULT_ARRANGEMENT: TileArrangement = {
  root: {
    direction: "row",
    share: 0.2,
    first: "files",
    second: { direction: "row", share: 0.42, first: "chat", second: "artifact" },
  },
  closed: [],
};

const MIN_SIZE: Record<TileKind, { width: number; height: number }> = {
  files: { width: 160, height: 120 },
  chat: { width: 300, height: 240 },
  artifact: { width: 200, height: 120 },
};
/** How panels divide a row by default. Stacked ones split evenly. */
const ROW_WEIGHT: Record<TileKind, number> = { files: 0.2, chat: 0.42, artifact: 0.58 };

const isKind = (node: unknown): node is TileKind => (TILE_KINDS as readonly unknown[]).includes(node);

/** The least room a node needs; null when nothing in it is open. */
function minSize(node: TileNode, closed: TileKind[]): { width: number; height: number } | null {
  if (isKind(node)) return closed.includes(node) ? null : MIN_SIZE[node];
  const first = minSize(node.first, closed);
  const second = minSize(node.second, closed);
  if (!first || !second) return first ?? second;
  return node.direction === "row"
    ? { width: first.width + second.width, height: Math.max(first.height, second.height) }
    : { width: Math.max(first.width, second.width), height: first.height + second.height };
}

/** Keeps both sides at their smallest size or more. With too little room, they shrink together. */
function fitOffset(wanted: number, total: number, firstMin: number, secondMin: number): number {
  if (firstMin + secondMin >= total) return Math.round((total * firstMin) / (firstMin + secondMin));
  return Math.round(Math.min(Math.max(wanted, firstMin), total - secondMin));
}

export function layOut({ root, closed }: TileArrangement, width: number, height: number): TileLayout {
  const layout: TileLayout = { tiles: {}, dividers: [] };
  const place = (node: TileNode, area: Rect, path: string) => {
    if (isKind(node)) {
      layout.tiles[node] = area;
      return;
    }
    const firstMin = minSize(node.first, closed);
    const secondMin = minSize(node.second, closed);
    if (!firstMin || !secondMin) {
      if (firstMin) place(node.first, area, `${path}1`);
      if (secondMin) place(node.second, area, `${path}2`);
      return;
    }
    const size = node.direction === "row" ? "width" : "height";
    const offset = fitOffset(node.share * area[size], area[size], firstMin[size], secondMin[size]);
    layout.dividers.push({ path, direction: node.direction, area, offset });
    const rest = area[size] - offset;
    place(node.first, { ...area, [size]: offset }, `${path}1`);
    place(
      node.second,
      node.direction === "row"
        ? { ...area, x: area.x + offset, width: rest }
        : { ...area, y: area.y + offset, height: rest },
      `${path}2`,
    );
  };
  if (minSize(root, closed)) place(root, { x: 0, y: 0, width, height }, "");
  return layout;
}

function updateSplit(node: TileNode, path: string, change: (split: TileSplit) => TileSplit): TileNode {
  if (isKind(node)) return node;
  if (!path) return change(node);
  const key = path[0] === "1" ? "first" : "second";
  return { ...node, [key]: updateSplit(node[key], path.slice(1), change) };
}

/** Moves a divider to `offset` px from the start of the area it splits. */
export function resize(
  arrangement: TileArrangement,
  { path, direction, area }: TileDividerLayout,
  offset: number,
): TileArrangement {
  const size = direction === "row" ? "width" : "height";
  if (area[size] <= 0) return arrangement;
  const root = updateSplit(arrangement.root, path, (split) => {
    const firstMin = minSize(split.first, arrangement.closed)?.[size] ?? 0;
    const secondMin = minSize(split.second, arrangement.closed)?.[size] ?? 0;
    return { ...split, share: fitOffset(offset, area[size], firstMin, secondMin) / area[size] };
  });
  return { ...arrangement, root };
}

function rowWeight(node: TileNode, closed: TileKind[]): number {
  if (isKind(node)) return closed.includes(node) ? 0 : ROW_WEIGHT[node];
  const parts = [rowWeight(node.first, closed), rowWeight(node.second, closed)];
  return node.direction === "row" ? parts[0] + parts[1] : Math.max(...parts);
}

function defaultShare({ direction, first, second }: Omit<TileSplit, "share">, closed: TileKind[] = []): number {
  if (direction === "column") return 0.5;
  // The file list is the same width whatever it is next to.
  if (first === "files") return ROW_WEIGHT.files;
  if (second === "files") return 1 - ROW_WEIGHT.files;
  const a = rowWeight(first, closed);
  const b = rowWeight(second, closed);
  return a > 0 && b > 0 ? a / (a + b) : 0.5;
}

/** Puts a divider back where it is by default. */
export function resetSplit(arrangement: TileArrangement, { path }: TileDividerLayout): TileArrangement {
  const root = updateSplit(arrangement.root, path, (split) => ({
    ...split,
    share: defaultShare(split, arrangement.closed),
  }));
  return { ...arrangement, root };
}

export function isOpen({ closed }: TileArrangement, kind: TileKind): boolean {
  return !closed.includes(kind);
}

/** Closes a panel, unless it is the last one open. */
export function close(arrangement: TileArrangement, kind: TileKind): TileArrangement {
  const { closed } = arrangement;
  if (closed.includes(kind) || closed.length === TILE_KINDS.length - 1) return arrangement;
  return { ...arrangement, closed: [...closed, kind] };
}

/** Opens a panel where it last was. */
export function open(arrangement: TileArrangement, kind: TileKind): TileArrangement {
  return isOpen(arrangement, kind)
    ? arrangement
    : { ...arrangement, closed: arrangement.closed.filter((k) => k !== kind) };
}

function without(node: TileNode, kind: TileKind): TileNode | null {
  if (isKind(node)) return node === kind ? null : node;
  const first = without(node.first, kind);
  const second = without(node.second, kind);
  return first && second ? { ...node, first, second } : (first ?? second);
}

/** Opens `kind` against one side of `target`, taking part of its room. */
export function putBeside(
  arrangement: TileArrangement,
  kind: TileKind,
  target: TileKind,
  side: Side,
): TileArrangement {
  const rest = kind === target ? null : without(arrangement.root, kind);
  if (!rest) return arrangement;
  const direction: TileSplit["direction"] = side === "left" || side === "right" ? "row" : "column";
  const before = side === "left" || side === "top";
  const insert = (node: TileNode): TileNode => {
    if (node === target) {
      const split = before
        ? { direction, first: kind, second: target }
        : { direction, first: target, second: kind };
      return { ...split, share: defaultShare(split) };
    }
    return isKind(node) ? node : { ...node, first: insert(node.first), second: insert(node.second) };
  };
  return { root: insert(rest), closed: arrangement.closed.filter((k) => k !== kind) };
}

/** Whether `kind` already fills one side of `target`, so putting it there would do nothing. */
export function isBeside({ tiles }: TileLayout, kind: TileKind, target: TileKind, side: Side): boolean {
  const a = tiles[kind];
  const b = tiles[target];
  if (!a || !b) return false;
  if (side === "left" || side === "right") {
    const touching = side === "left" ? a.x + a.width === b.x : b.x + b.width === a.x;
    return touching && a.y === b.y && a.height === b.height;
  }
  const touching = side === "top" ? a.y + a.height === b.y : b.y + b.height === a.y;
  return touching && a.x === b.x && a.width === b.width;
}

/** The panel under a point, the side of it that is closest, and how far away that side is. */
export function sideAt(
  { tiles }: TileLayout,
  x: number,
  y: number,
): { kind: TileKind; side: Side; distance: number } | null {
  for (const kind of TILE_KINDS) {
    const rect = tiles[kind];
    if (!rect) continue;
    const distances: Record<Side, number> = {
      left: x - rect.x,
      right: rect.x + rect.width - x,
      top: y - rect.y,
      bottom: rect.y + rect.height - y,
    };
    if (SIDES.some((side) => distances[side] < 0)) continue;
    const side = SIDES.reduce((best, next) => (distances[next] < distances[best] ? next : best));
    return { kind, side, distance: distances[side] };
  }
  return null;
}

function parseNode(value: unknown): TileNode | null {
  if (isKind(value)) return value;
  if (!value || typeof value !== "object") return null;
  const { direction, share, first, second } = value as Record<string, unknown>;
  if (direction !== "row" && direction !== "column") return null;
  if (typeof share !== "number" || !(share > 0 && share < 1)) return null;
  const a = parseNode(first);
  const b = parseNode(second);
  return a && b ? { direction, share, first: a, second: b } : null;
}

const kindsIn = (node: TileNode): TileKind[] =>
  isKind(node) ? [node] : [...kindsIn(node.first), ...kindsIn(node.second)];

/** A saved arrangement, or the default if it is missing or damaged. */
export function parseArrangement(raw: string | null): TileArrangement {
  try {
    const saved = JSON.parse(raw ?? "null") as { root?: unknown; closed?: unknown } | null;
    const root = parseNode(saved?.root);
    const savedClosed: unknown[] = Array.isArray(saved?.closed) ? saved.closed : [];
    const closed = TILE_KINDS.filter((k) => savedClosed.includes(k));
    const complete = root && kindsIn(root).sort().join() === [...TILE_KINDS].sort().join();
    if (complete && closed.length < TILE_KINDS.length) return { root, closed };
  } catch {
    /* damaged; fall through */
  }
  return DEFAULT_ARRANGEMENT;
}
