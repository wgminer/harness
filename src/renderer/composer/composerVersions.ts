/** Texts the Composer can go back to, oldest first, and the one it was last on. */
export interface ComposerHistory {
  versions: string[];
  at: number;
}

/**
 * Lines the history up with the text on screen. Native undo can land on an
 * earlier version without telling us; any other text is typing, which becomes
 * its own version so that going back never loses words.
 */
function settle({ versions, at }: ComposerHistory, text: string): ComposerHistory {
  if (versions[at] === text) return { versions, at };
  const found = versions.lastIndexOf(text);
  if (found !== -1) return { versions, at: found };
  return { versions: [...versions.slice(0, at + 1), text], at: at + 1 };
}

/** Adds `next` after `text`. Versions that had been undone are dropped, as in any undo. */
export function recordVersion(history: ComposerHistory, text: string, next: string): ComposerHistory {
  const { versions, at } = settle(history, text);
  return { versions: [...versions.slice(0, at + 1), next], at: at + 1 };
}

/** The history one step back (-1) or forward (1) from `text`, or null when there is nowhere to go. */
export function stepHistory(history: ComposerHistory, text: string, delta: -1 | 1): ComposerHistory | null {
  // Typing alone is native undo's job; this takes over once there is a rewrite to undo.
  if (history.versions.length < 2) return null;
  const { versions, at } = settle(history, text);
  const next = at + delta;
  return next >= 0 && next < versions.length ? { versions, at: next } : null;
}
