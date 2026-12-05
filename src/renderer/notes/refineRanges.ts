/** A span of the note being refined, in document offsets. */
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

/**
 * The paragraph holding `pos`: the run of non-blank lines around it, without a
 * leading heading marker or list bullet on its first line. Null on a blank line.
 */
export function paragraphRangeAt(doc: string, pos: number): RefineRange | null {
  const at = Math.max(0, Math.min(pos, doc.length));
  const lineStart = (i: number) => doc.lastIndexOf("\n", i - 1) + 1;
  const lineEnd = (i: number) => {
    const next = doc.indexOf("\n", i);
    return next === -1 ? doc.length : next;
  };
  const isBlank = (from: number) => doc.slice(from, lineEnd(from)).trim() === "";

  let start = lineStart(at);
  if (isBlank(start)) return null;
  while (start > 0) {
    const prev = lineStart(start - 1);
    if (isBlank(prev)) break;
    start = prev;
  }
  let end = lineEnd(at);
  while (end < doc.length) {
    const nextStart = end + 1;
    if (isBlank(nextStart)) break;
    end = lineEnd(nextStart);
  }
  const marker = /^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|\d+\.\s+)/.exec(doc.slice(start, end));
  if (marker) start += marker[0].length;
  while (end > start && /\s/.test(doc[end - 1])) end -= 1;
  if (start >= end) return null;
  return { start, end, text: doc.slice(start, end) };
}

/** True when the span is a word or short phrase, where alternatives make sense. */
export function isShortSpan(text: string): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 6 && !text.includes("\n");
}
