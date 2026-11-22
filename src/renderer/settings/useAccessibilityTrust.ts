import { useCallback, useEffect, useState } from "react";
import { getCachedAccessibilityTrusted, setCachedAccessibilityTrusted } from "./settingsSessionCache";

/**
 * macOS Accessibility trust, the one place the renderer reads it.
 *
 * Granting happens in System Settings, so the answer is rechecked whenever Harness
 * comes back to the front instead of on a guessed timer. The native check also
 * reinstalls the Fn monitor when access has just been granted.
 */
export function useAccessibilityTrust(isMac: boolean) {
  const [trusted, setTrusted] = useState<boolean | null>(() =>
    isMac ? getCachedAccessibilityTrusted() : null,
  );

  const refresh = useCallback(async () => {
    if (!isMac) return;
    try {
      const value = await window.harness.system.macosAccessibilityTrusted();
      setCachedAccessibilityTrusted(value);
      setTrusted(value);
    } catch {
      // Keep the last known answer rather than flashing an unknown state.
    }
  }, [isMac]);

  useEffect(() => {
    if (!isMac) return;
    void refresh();
    const onReturn = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [isMac, refresh]);

  /** Ask macOS to list Harness (first time only) and open the Accessibility pane. */
  const requestAccess = useCallback(() => {
    void window.harness.system.requestAccessibilityPrompt();
    void window.harness.system.openAccessibilitySettings();
  }, []);

  return { trusted, refresh, requestAccess };
}
