import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_ARRANGEMENT,
  close,
  isOpen,
  open,
  parseArrangement,
  putBeside,
  resetSplit,
  resize,
  type Side,
  type TileDividerLayout,
  type TileKind,
} from "./tiles";

/** Local to this device. */
const STORAGE_KEY = "harness.code.tiles.v1";
const SAVE_DELAY_MS = 300;

function readSaved(): string | null {
  try {
    return globalThis.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** How the Code view's panels are arranged, shared by every session and kept between launches. */
export function useCodeLayout() {
  const [arrangement, setArrangement] = useState(() => parseArrangement(readSaved()));

  // Dragging a divider changes this on every frame.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(arrangement));
      } catch {
        /* storage unavailable; the arrangement still applies until Harness quits */
      }
    }, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [arrangement]);

  return {
    arrangement,
    isDefault: JSON.stringify(arrangement) === JSON.stringify(DEFAULT_ARRANGEMENT),
    open: useCallback((kind: TileKind) => setArrangement((a) => open(a, kind)), []),
    close: useCallback((kind: TileKind) => setArrangement((a) => close(a, kind)), []),
    toggle: useCallback(
      (kind: TileKind) => setArrangement((a) => (isOpen(a, kind) ? close(a, kind) : open(a, kind))),
      [],
    ),
    putBeside: useCallback(
      (kind: TileKind, target: TileKind, side: Side) =>
        setArrangement((a) => putBeside(a, kind, target, side)),
      [],
    ),
    resize: useCallback(
      (divider: TileDividerLayout, offset: number) => setArrangement((a) => resize(a, divider, offset)),
      [],
    ),
    resetSplit: useCallback(
      (divider: TileDividerLayout) => setArrangement((a) => resetSplit(a, divider)),
      [],
    ),
    reset: useCallback(() => setArrangement(DEFAULT_ARRANGEMENT), []),
  };
}

export type CodeLayout = ReturnType<typeof useCodeLayout>;
