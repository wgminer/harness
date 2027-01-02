import { useCallback, useEffect, useRef, useState } from "react";
import type { View } from "../sidebar/sidebarUtils";

/** A screen, plus the item open on it. A null id is a blank chat or image, or a screen without items. */
export type NavLocation = { view: View; id: string | null };
export type NavHistory = { entries: NavLocation[]; index: number };

const MAX_ENTRIES = 100;

const sameLocation = (a: NavLocation | undefined, b: NavLocation | undefined) =>
  a?.view === b?.view && a?.id === b?.id;

/** Records a screen and drops anything forward of it. `created` marks an item that did not exist before. */
export function visit(history: NavHistory, next: NavLocation, created = false): NavHistory {
  const current = history.entries[history.index];
  if (sameLocation(current, next)) return history;
  // A blank chat or image that just got its id is still the same screen.
  const becameItem = created && current?.view === next.view && current.id === null;
  const kept = history.entries.slice(0, becameItem ? history.index : history.index + 1);
  const entries = [...kept, next].slice(-MAX_ENTRIES);
  return { entries, index: entries.length - 1 };
}

/** Index of the nearest screen in a direction, skipping deleted items. Null when there is none. */
export function findStep(
  { entries, index }: NavHistory,
  delta: -1 | 1,
  exists: (location: NavLocation) => boolean,
): number | null {
  for (let i = index + delta; i >= 0 && i < entries.length; i += delta) {
    if (exists(entries[i]) && !sameLocation(entries[i], entries[index])) return i;
  }
  return null;
}

/** Back and forward through the screens visited since launch. */
export function useNavHistory({
  location,
  exists,
  open,
}: {
  /** Null while the screen is still settling; nothing is recorded. */
  location: NavLocation | null;
  exists: (location: NavLocation) => boolean;
  open: (location: NavLocation) => void;
}) {
  const [history, setHistory] = useState<NavHistory>({ entries: [], index: -1 });
  const previousExists = useRef(exists);

  const view = location?.view;
  const id = location?.id ?? null;
  useEffect(() => {
    if (!view) return;
    const next = { view, id };
    const created = !previousExists.current(next);
    setHistory((prev) => visit(prev, next, created));
  }, [view, id]);
  // Runs after the effect above, so that one still sees the items from before this change.
  useEffect(() => { previousExists.current = exists; }, [exists]);

  const backIndex = findStep(history, -1, exists);
  const forwardIndex = findStep(history, 1, exists);

  const go = useCallback((index: number | null) => {
    if (index === null) return;
    setHistory((prev) => ({ ...prev, index }));
    open(history.entries[index]);
  }, [history.entries, open]);

  return {
    canGoBack: backIndex !== null,
    canGoForward: forwardIndex !== null,
    goBack: () => go(backIndex),
    goForward: () => go(forwardIndex),
  };
}
