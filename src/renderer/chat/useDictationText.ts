import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import type { Message } from "./chatHelpers";

const SAVE_DELAY_MS = 400;

/**
 * Edits to a dictation made in the Composer: each change updates the message
 * on screen at once and is saved to the conversation shortly after. `flush`
 * saves anything pending now, before a reply reads the stored text.
 */
export function useDictationText(
  conversationId: string | null,
  setMessages: Dispatch<SetStateAction<Message[]>>,
) {
  const pending = useRef<{ conversationId: string; text: string } | null>(null);
  const timer = useRef<number | null>(null);

  const flush = useCallback(async () => {
    if (timer.current != null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    const save = pending.current;
    pending.current = null;
    if (!save) return;
    try {
      await window.harness.memory.setDictationText(save.conversationId, save.text);
    } catch {
      // Kept on screen; the next edit tries again.
    }
  }, []);

  const onChange = useCallback(
    (text: string) => {
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (!last || last.role !== "user") return prev;
        return [...prev.slice(0, -1), { ...last, content: text }];
      });
      if (!conversationId) return;
      pending.current = { conversationId, text };
      if (timer.current != null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [conversationId, flush, setMessages],
  );

  // Leaving the dictation, or the app view, saves what was typed.
  useEffect(() => () => void flush(), [conversationId, flush]);

  return { onChange, flush };
}
