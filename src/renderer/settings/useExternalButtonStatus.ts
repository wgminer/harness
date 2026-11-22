import { useEffect, useState } from "react";
import type { ExternalButtonStatus } from "../../shared/desktopAPI";

/** Live desk button status, shared by the Voice overview and the Desk button section. */
export function useExternalButtonStatus() {
  const [status, setStatus] = useState<ExternalButtonStatus | null>(null);

  useEffect(() => {
    window.harness.externalButton
      .getStatus()
      .then(setStatus)
      .catch(() => {});
    return window.harness.externalButton.onStatus(setStatus);
  }, []);

  return [status, setStatus] as const;
}
