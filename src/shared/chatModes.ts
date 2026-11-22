/**
 * Desktop chat composer copy from resources/contracts/chatModes.json.
 * Chat is the only mode; the contract keeps its list shape so older builds still read it.
 */

import contract from "../../resources/contracts/chatModes.json";

interface ChatModeDefinition {
  id: string;
  label: string;
  placeholders: string[];
  systemOverlay: string | null;
}

const modes = (contract as { modes: ChatModeDefinition[] }).modes;

const FALLBACK_PLACEHOLDER = "Write a message…";

/** The composer placeholder for an empty chat. */
export function chatPlaceholder(): string {
  const line = modes.find((m) => m.id === "chat")?.placeholders.find((p) => p.trim().length > 0);
  return line ?? FALLBACK_PLACEHOLDER;
}
