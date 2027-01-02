import { describe, expect, it } from "vitest";
import {
  DEFAULT_ARRANGEMENT,
  close,
  isBeside,
  layOut,
  open,
  parseArrangement,
  putBeside,
  resetSplit,
  resize,
  sideAt,
  SIDES,
  TILE_KINDS,
  type TileArrangement,
  type TileLayout,
} from "./tiles";

const W = 1200;
const H = 800;
const area = ({ tiles }: TileLayout) =>
  Object.values(tiles).reduce((sum, r) => sum + r.width * r.height, 0);

/** Every arrangement two moves away from the default, plus each of those with a panel closed. */
function reachable(): TileArrangement[] {
  const step = (from: TileArrangement) =>
    TILE_KINDS.flatMap((kind) =>
      TILE_KINDS.flatMap((target) => SIDES.map((side) => putBeside(from, kind, target, side))),
    );
  const moved = step(DEFAULT_ARRANGEMENT).flatMap(step);
  return [...moved, ...moved.flatMap((a) => TILE_KINDS.map((kind) => close(a, kind)))];
}

describe("code session tiles", () => {
  it("always fill the view, whatever was moved or closed", () => {
    for (const arrangement of reachable()) {
      const layout = layOut(arrangement, W, H);
      const count = TILE_KINDS.length - arrangement.closed.length;
      expect(Object.keys(layout.tiles)).toHaveLength(count);
      expect(layout.dividers).toHaveLength(count - 1);
      expect(area(layout)).toBe(W * H);
      expect(parseArrangement(JSON.stringify(arrangement))).toEqual(arrangement);
    }
  });

  it("put a panel on the side that was asked for", () => {
    for (const side of SIDES) {
      const next = putBeside(close(DEFAULT_ARRANGEMENT, "files"), "files", "artifact", side);
      expect(isBeside(layOut(next, W, H), "files", "artifact", side)).toBe(true);
    }
    expect(putBeside(DEFAULT_ARRANGEMENT, "chat", "chat", "left")).toBe(DEFAULT_ARRANGEMENT);
  });

  it("bring a closed panel back where it was, and keep the last one open", () => {
    const moved = putBeside(DEFAULT_ARRANGEMENT, "files", "chat", "bottom");
    expect(open(close(moved, "files"), "files")).toEqual(moved);
    const one = close(close(moved, "files"), "chat");
    expect(close(one, "artifact")).toBe(one);
  });

  it("resize without squeezing a panel below its smallest size", () => {
    const [outer, inner] = layOut(DEFAULT_ARRANGEMENT, W, H).dividers;
    const wider = layOut(resize(DEFAULT_ARRANGEMENT, outer, 300), W, H);
    expect(wider.tiles.files?.width).toBe(300);
    // 1200 less the smallest chat (300) and artifact (200).
    expect(layOut(resize(DEFAULT_ARRANGEMENT, outer, 9999), W, H).tiles.files?.width).toBe(700);
    expect(layOut(resize(DEFAULT_ARRANGEMENT, inner, 0), W, H).tiles.chat?.width).toBe(300);
    // A view too small for everything still shows all of it.
    expect(area(layOut(DEFAULT_ARRANGEMENT, 400, 200))).toBe(400 * 200);
  });

  it("snap each divider back to its default", () => {
    const { dividers } = layOut(DEFAULT_ARRANGEMENT, W, H);
    const dragged = dividers.reduce((a, d, i) => resize(a, d, 350 + 100 * i), DEFAULT_ARRANGEMENT);
    expect(dragged).not.toEqual(DEFAULT_ARRANGEMENT);
    expect(dividers.reduce(resetSplit, dragged)).toEqual(DEFAULT_ARRANGEMENT);

    const moved = putBeside(DEFAULT_ARRANGEMENT, "files", "artifact", "right");
    for (const d of layOut(moved, W, H).dividers) {
      expect(layOut(resetSplit(resize(moved, d, 500), d), W, H)).toEqual(layOut(resetSplit(moved, d), W, H));
    }
    expect(layOut(close(DEFAULT_ARRANGEMENT, "artifact"), W, H).tiles.files?.width).toBe(240);
  });

  it("find the closest side of the panel under the pointer", () => {
    const layout = layOut(DEFAULT_ARRANGEMENT, W, H);
    expect(sideAt(layout, 5, 400)).toEqual({ kind: "files", side: "left", distance: 5 });
    expect(sideAt(layout, 400, 790)).toEqual({ kind: "chat", side: "bottom", distance: 10 });
    expect(sideAt(layout, W - 2, 300)).toEqual({ kind: "artifact", side: "right", distance: 2 });
    expect(sideAt(layout, W + 5, 300)).toBeNull();
  });

  it("ignore a damaged saved arrangement", () => {
    const twice = { direction: "row", share: 0.5, first: "chat", second: "chat" };
    for (const raw of [null, "{", "[]", JSON.stringify({ root: twice }), JSON.stringify({ root: "chat" })]) {
      expect(parseArrangement(raw)).toBe(DEFAULT_ARRANGEMENT);
    }
    const allClosed = JSON.stringify({ ...DEFAULT_ARRANGEMENT, closed: TILE_KINDS });
    expect(parseArrangement(allClosed)).toBe(DEFAULT_ARRANGEMENT);
  });
});
