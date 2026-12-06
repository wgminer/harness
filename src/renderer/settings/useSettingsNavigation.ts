import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  normalizeSettingsTab,
  settingsTabShortcutDelta,
  stepSettingsTab,
  type SettingsTabId,
} from "./settingsNavConfig";

export interface SettingsDestination {
  /** Id of the pane to scroll to and mark. */
  section?: string;
  /** Put the cursor in the pane's first empty field. */
  focusEmpty?: boolean;
}

export type OpenSettingsTab = (tab: SettingsTabId, destination?: SettingsDestination) => void;

/** Frames to wait for async content (keys, model list) before giving up on a scroll target. */
const SETTLE_FRAMES = 30;
const LANDED_MS = 1400;

/** Retry `attempt` each frame until it returns true or the frames run out. */
function retryFrames(attempt: () => boolean): () => void {
  let frame = 0;
  let handle = 0;
  const tick = () => {
    if (attempt() || ++frame >= SETTLE_FRAMES) return;
    handle = requestAnimationFrame(tick);
  };
  tick();
  return () => cancelAnimationFrame(handle);
}

/** Scroll a pane into view, mark it briefly, and optionally focus its first empty field. */
function landOn(section: HTMLElement, focusEmpty: boolean): () => void {
  section.scrollIntoView({ block: "start" });
  delete section.dataset.landed;
  void section.offsetWidth; // restart the mark's animation when landing twice in a row
  section.dataset.landed = "";
  const timer = window.setTimeout(() => delete section.dataset.landed, LANDED_MS);
  if (focusEmpty) {
    const inputs = Array.from(section.querySelectorAll<HTMLInputElement>("input:not([type='checkbox'])"));
    (inputs.find((input) => input.value.trim() === "") ?? inputs[0])?.focus({ preventScroll: true });
  }
  return () => {
    window.clearTimeout(timer);
    delete section.dataset.landed;
  };
}

/**
 * Which Settings tab is showing, plus where each tab was scrolled to.
 * Switching back to a tab returns to where you left it; opening a tab with a
 * section lands on that pane instead.
 */
export function useSettingsNavigation(
  initialTab: SettingsTabId | undefined,
  scrollRef: RefObject<HTMLDivElement | null>,
) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(() => normalizeSettingsTab(initialTab));
  const [arrival, setArrival] = useState(0);
  const activeRef = useRef(activeTab);
  activeRef.current = activeTab;
  const scrollByTab = useRef<Partial<Record<SettingsTabId, number>>>({});
  const destination = useRef<SettingsDestination | undefined>(undefined);

  const openTab = useCallback<OpenSettingsTab>(
    (tab, dest) => {
      const scroller = scrollRef.current;
      if (scroller) scrollByTab.current[activeRef.current] = scroller.scrollTop;
      destination.current = dest;
      setActiveTab(tab);
      setArrival((n) => n + 1);
    },
    [scrollRef],
  );

  useEffect(() => {
    openTab(normalizeSettingsTab(initialTab));
  }, [initialTab, openTab]);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || arrival === 0) return;
    // Read, not consumed: StrictMode runs this effect twice for one arrival.
    const dest = destination.current;

    if (dest?.section) {
      let release = () => {};
      const cancel = retryFrames(() => {
        const section = document.getElementById(dest.section!);
        if (!section) return false;
        release = landOn(section, dest.focusEmpty === true);
        return true;
      });
      return () => {
        cancel();
        release();
      };
    }

    // Content can arrive a few frames late, so keep nudging until the saved spot fits.
    const saved = scrollByTab.current[activeRef.current] ?? 0;
    return retryFrames(() => {
      scroller.scrollTop = saved;
      return Math.abs(scroller.scrollTop - saved) < 1;
    });
  }, [arrival, scrollRef]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const delta = settingsTabShortcutDelta(e);
      if (delta === 0) return;
      e.preventDefault();
      openTab(stepSettingsTab(activeRef.current, delta));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openTab]);

  return { activeTab, openTab };
}
