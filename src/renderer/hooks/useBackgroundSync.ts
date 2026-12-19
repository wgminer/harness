import { useEffect } from "react";
import { createHandoffSync } from "./handoffSync";

async function runBackgroundSync() {
  const status = await window.harness.sync.getStatus();
  if (!status.configured) return;
  await window.harness.sync.runNow();
}

const ACTIVITY_EVENTS = ["pointermove", "pointerdown", "keydown", "wheel"] as const;

/** Sync when you arrive at or leave the app; call `onChanged` whenever a sync lands new data. */
export function useBackgroundSync(onChanged: () => void) {
  useEffect(() => {
    const sync = createHandoffSync(() => void runBackgroundSync());
    sync.arrive();
    window.addEventListener("focus", sync.arrive);
    window.addEventListener("blur", sync.leave);
    for (const name of ACTIVITY_EVENTS) window.addEventListener(name, sync.activity, { passive: true });
    return () => {
      sync.dispose();
      window.removeEventListener("focus", sync.arrive);
      window.removeEventListener("blur", sync.leave);
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, sync.activity);
    };
  }, []);

  useEffect(() => window.harness.sync.onChanged(onChanged), [onChanged]);
}
