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

/** The most words a selection can hold and still open the word options. */
export const MAX_SPAN_WORDS = 3;

/**
 * The span to open for a textarea selection: the word at the caret, or the
 * selected words, widened to whole words. Null when there is nothing to open,
 * the selection crosses a line break, or it holds more than MAX_SPAN_WORDS
 * words (longer stretches are for Clarify, Shorten and Structure).
 */
export function spanForSelection(text: string, start: number, end: number): RefineRange | null {
  if (start === end) return wordRangeAt(text, start);
  let s = Math.min(start, end);
  let e = Math.max(start, end);
  while (s < e && /\s/.test(text[s])) s += 1;
  while (e > s && /\s/.test(text[e - 1])) e -= 1;
  if (s === e) return null;
  while (s > 0 && WORD_CHAR.test(text[s - 1]) && WORD_CHAR.test(text[s])) s -= 1;
  while (e < text.length && WORD_CHAR.test(text[e]) && WORD_CHAR.test(text[e - 1])) e += 1;
  const slice = text.slice(s, e);
  if (slice.includes("\n")) return null;
  if (slice.split(/\s+/).filter(Boolean).length > MAX_SPAN_WORDS) return null;
  return { start: s, end: e, text: slice };
}

/**
 * The sentence holding [start, end): back to the end of the previous sentence
 * or line, forward through the next . ! or ? (and any closing quote) or the
 * end of the line.
 */
export function sentenceRangeAt(text: string, start: number, end: number): { start: number; end: number } {
  let s = start;
  while (s > 0 && text[s - 1] !== "\n" && !(/[.!?]/.test(text[s - 2] ?? "") && /\s/.test(text[s - 1]))) s -= 1;
  while (s < start && /\s/.test(text[s])) s += 1;
  let e = end;
  while (e < text.length && text[e] !== "\n" && !/[.!?]/.test(text[e])) e += 1;
  while (e < text.length && /[.!?"'”’)]/.test(text[e])) e += 1;
  return { start: s, end: e };
}

/**
 * Where `word` sits in a rewritten sentence, for marking it; the first match,
 * ignoring case. Null when the model reworded it away.
 */
export function wordRangeIn(sentence: string, word: string): { start: number; end: number } | null {
  const at = sentence.toLowerCase().indexOf(word.trim().toLowerCase());
  return at < 0 || !word.trim() ? null : { start: at, end: at + word.trim().length };
}

/** Steps the wheel: -1 is the original, then 0..count-1, looping both ways. */
export function stepPreview(current: number, delta: number, count: number): number {
  const rows = count + 1;
  const row = (((current + 1 + delta) % rows) + rows) % rows;
  return row - 1;
}
