import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import type { Message } from "./chatHelpers";

/**
 * Names the model on a reply while it streams; the stored message carries it afterwards.
 * Settings can change between turns, so every turn starts from the last known model and
 * corrects its own message once the backend answers.
 */
export function useChatModelLabel(setMessages: Dispatch<SetStateAction<Message[]>>) {
  const lastModelRef = useRef<string | undefined>(undefined);

  const refresh = useCallback(async () => {
    const status = await window.harness.credentials.getStatus().catch(() => null);
    if (status) lastModelRef.current = status.chatModel || undefined;
    return lastModelRef.current;
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** The model to show on a new streaming message right away. */
  return useCallback(
    (messageId: string): string | undefined => {
      const shown = lastModelRef.current;
      void refresh().then((model) => {
        if (!model || model === shown) return;
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId && m.model === shown ? { ...m, model } : m)),
        );
      });
      return shown;
    },
    [refresh, setMessages],
  );
}
