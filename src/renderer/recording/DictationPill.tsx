import { useEffect, useState } from "react";
import { DictationControls } from "./DictationControls";
import {
  cancelTake,
  landingKey,
  stopTake,
  useDictationTake,
  useTakeHasInlineChrome,
  type TakeLanding,
} from "./dictationTake";

interface DictationPillProps {
  /** The surface on screen now; a take landing there shows in that surface's own chrome. */
  currentLanding: TakeLanding | null;
}

/**
 * Floating controls for a take whose own surface is not on screen: the user moved
 * to another view mid-take, or it is an Fn take with no chat input to show it.
 * Never blocks the app underneath.
 */
export function DictationPill({ currentLanding }: DictationPillProps) {
  const take = useDictationTake();
  const inlineChrome = useTakeHasInlineChrome();
  const [elapsedMs, setElapsedMs] = useState(0);

  const shownInline =
    inlineChrome &&
    take?.landing != null &&
    currentLanding != null &&
    landingKey(take.landing) === landingKey(currentLanding);
  const visible = take != null && !shownInline;
  const recordingSince = visible && take.phase === "recording" ? take.startedAt : null;

  useEffect(() => {
    if (recordingSince == null) return;
    const tick = () => setElapsedMs(Date.now() - recordingSince);
    tick();
    const timer = setInterval(tick, 100);
    return () => clearInterval(timer);
  }, [recordingSince]);

  if (!visible) return null;

  return (
    <div className="dictation-pill" data-testid="dictation-pill" data-phase={take.phase}>
      <DictationControls
        phase={take.phase}
        elapsedMs={elapsedMs}
        onStop={() => void stopTake()}
        onCancel={() => void cancelTake()}
      />
    </div>
  );
}
