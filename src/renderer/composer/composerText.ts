/** A span of the Composer's text, in string offsets. */
export interface RefineRange {
  start: number;
  end: number;
  text: string;
}

const WORD_CHAR = /[\p{L}\p{N}'’-]/u;

/** The word touching `pos`, or null when the caret sits between spaces or punctuation. */
export function wordRangeAt(doc: string, pos: number): RefineRange | null {
  let start = Math.max(0, Math.min(pos, doc.length));
  let end = start;
  while (start > 0 && WORD_CHAR.test(doc[start - 1])) start -= 1;
  while (end < doc.length && WORD_CHAR.test(doc[end])) end += 1;
  // Apostrophes and hyphens join words; they don't start or end one.
  while (start < end && /['’-]/.test(doc[start])) start += 1;
  while (end > start && /['’-]/.test(doc[end - 1])) end -= 1;
  if (start === end) return null;
  return { start, end, text: doc.slice(start, end) };
}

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
