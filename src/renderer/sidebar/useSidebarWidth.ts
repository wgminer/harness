import { useCallback, useEffect, useState } from "react";

/** Same as --sidebar-width in base.css. */
export const SIDEBAR_DEFAULT_PX = 280;
const MIN_PX = 200;
const MAX_PX = 480;

/** Local to this device. */
const STORAGE_KEY = "harness.sidebar.width.v1";
const SAVE_DELAY_MS = 300;

export function clampSidebarWidth(width: number, windowWidth: number): number {
  return Math.round(Math.max(MIN_PX, Math.min(width, MAX_PX, windowWidth / 2)));
}

function readWidth(): number {
  try {
    const saved = Number(globalThis.localStorage.getItem(STORAGE_KEY));
    return saved >= MIN_PX && saved <= MAX_PX ? saved : SIDEBAR_DEFAULT_PX;
  } catch {
    return SIDEBAR_DEFAULT_PX;
  }
}

/** The sidebar's width, kept between launches. */
export function useSidebarWidth() {
  const [width, setWidth] = useState(readWidth);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        globalThis.localStorage.setItem(STORAGE_KEY, String(width));
      } catch {
        /* storage unavailable; the width still applies until Harness quits */
      }
    }, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [width]);

  return {
    width,
    resize: useCallback((next: number) => setWidth(clampSidebarWidth(next, window.innerWidth)), []),
    reset: useCallback(() => setWidth(SIDEBAR_DEFAULT_PX), []),
  };
}
