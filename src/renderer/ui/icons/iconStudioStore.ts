/** Studio state shared by the panel and every in-app grid icon. Kept in localStorage. */
import { useSyncExternalStore } from "react";
import { DEFAULT_GRID_ICON_STYLE, normalizeGridIconStyle, type GridIconStyle } from "./gridIconStyle";

/** Flip to false once a look is picked and baked into DEFAULT_GRID_ICON_STYLE. */
export const ICON_STUDIO_ENABLED = true;

export interface IconStudioState {
  style: GridIconStyle;
  /** Direction the style started from; null once a knob moves off it. */
  directionId: string | null;
  /** Swap the titlebar's lucide icons for grid icons. */
  useInApp: boolean;
  open: boolean;
}

const STORAGE_KEY = "harness.icon-studio.v1";

const INITIAL: IconStudioState = {
  style: DEFAULT_GRID_ICON_STYLE,
  directionId: "soft",
  useInApp: false,
  open: false,
};

function read(): IconStudioState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL;
    const parsed = JSON.parse(raw) as Partial<IconStudioState>;
    return {
      style: normalizeGridIconStyle(parsed.style),
      directionId: typeof parsed.directionId === "string" ? parsed.directionId : null,
      useInApp: parsed.useInApp === true,
      open: parsed.open === true,
    };
  } catch {
    return INITIAL;
  }
}

let state: IconStudioState | null = null;
const listeners = new Set<() => void>();

function current(): IconStudioState {
  if (!state) state = ICON_STUDIO_ENABLED && typeof window !== "undefined" ? read() : INITIAL;
  return state;
}

export function updateIconStudio(patch: Partial<IconStudioState>): void {
  state = { ...current(), ...patch };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota / private-mode failures.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useIconStudio(): IconStudioState {
  return useSyncExternalStore(subscribe, current, () => INITIAL);
}
