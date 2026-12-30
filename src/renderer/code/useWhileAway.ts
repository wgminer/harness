import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CodeSession } from "./codeSession";
import { awayRows, awaySpan, type AwaySpan } from "./whileAway";

/** Saved, so time with the app closed counts too. */
const LAST_HERE_KEY = "harness.code.lastHere";
const SAVE_EVERY_MS = 10_000;

function readLastHere(): number | null {
  return Number(localStorage.getItem(LAST_HERE_KEY)) || null;
}

/** Notices a return to Harness and lists what code sessions did in between. */
export function useWhileAway(sessions: CodeSession[], visibleId: string | null) {
  const [span, setSpan] = useState<AwaySpan | null>(() => awaySpan(readLastHere(), Date.now(), null));
  const visibleIdRef = useRef(visibleId);
  visibleIdRef.current = visibleId;

  useEffect(() => {
    let lastHere = Date.now();
    localStorage.setItem(LAST_HERE_KEY, String(lastHere));
    // Input rather than focus: Harness can stay in front while nobody is at the computer.
    const onHere = () => {
      if (!document.hasFocus()) return;
      const now = Date.now();
      if (now - lastHere < SAVE_EVERY_MS) return;
      const next = awaySpan(lastHere, now, visibleIdRef.current);
      if (next) setSpan(next);
      lastHere = now;
      localStorage.setItem(LAST_HERE_KEY, String(now));
    };
    const events = ["focus", "pointermove", "pointerdown", "keydown", "wheel"] as const;
    events.forEach((event) => window.addEventListener(event, onHere, { capture: true, passive: true }));
    return () => events.forEach((event) => window.removeEventListener(event, onHere, { capture: true }));
  }, []);

  const rows = useMemo(() => (span ? awayRows(sessions, span) : []), [sessions, span]);
  return { rows, dismiss: useCallback(() => setSpan(null), []) };
}
