import { wordRangeAt, type RefineRange } from "../notes/refineRanges";

export type { RefineRange };

/** Word count for the readout under the text. */
export function countComposerWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

/**
 * The span to open for a textarea selection: the selected text trimmed of
 * surrounding whitespace, or the word at the caret when nothing is selected.
 * Null when there is nothing to open, or the selection crosses a line break.
 */
export function spanForSelection(text: string, start: number, end: number): RefineRange | null {
  if (start === end) return wordRangeAt(text, start);
  let s = Math.min(start, end);
  let e = Math.max(start, end);
  while (s < e && /\s/.test(text[s])) s += 1;
  while (e > s && /\s/.test(text[e - 1])) e -= 1;
  if (s === e) return null;
  const slice = text.slice(s, e);
  if (slice.includes("\n")) return null;
  return { start: s, end: e, text: slice };
}

/** Steps the wheel: -1 is the original, then 0..count-1, looping both ways. */
export function stepPreview(current: number, delta: number, count: number): number {
  const rows = count + 1;
  const row = (((current + 1 + delta) % rows) + rows) % rows;
  return row - 1;
}
