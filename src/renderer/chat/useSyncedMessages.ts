import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import type { Message } from "./chatHelpers";

/** Stored messages as chat rows. */
export function historyMessages(list: readonly unknown[]): Message[] {
  return (list as Message[]).map((m, i) => ({
    id: `history-${m.timestamp ?? Date.now()}-${i}`,
    role: m.role,
    content: m.content,
    toolCalls: m.toolCalls,
    timestamp: m.timestamp,
    model: m.model,
    reasoning: m.reasoning,
  }));
}

/** Show messages another device added to the open conversation, unless a turn is running here. */
export function useSyncedMessages(
  conversationId: string | null,
  isBusy: () => boolean,
  setMessages: Dispatch<SetStateAction<Message[]>>,
) {
  const isBusyRef = useRef(isBusy);
  isBusyRef.current = isBusy;

  useEffect(() => {
    if (!conversationId) return;
    let cancelled = false;
    const unsubscribe = window.harness.sync.onChanged(() => {
      void window.harness.memory.getMessages(conversationId).then((list) => {
        if (cancelled || isBusyRef.current()) return;
        // A merge only ever adds messages, so a longer list is the only change to show.
        setMessages((shown) => (list.length > shown.length ? historyMessages(list) : shown));
      });
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [conversationId, setMessages]);
}
