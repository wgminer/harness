import { useEffect, useState } from "react";

const NONE: ReadonlySet<string> = new Set();

/** Conversations with a reply still being written, whether or not they are on screen. */
export function useActiveChatTurns(): ReadonlySet<string> {
  const [ids, setIds] = useState(NONE);
  useEffect(() => window.harness.chat.onActiveTurnsChanged((next) => setIds(new Set(next))), []);
  return ids;
}
