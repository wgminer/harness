/**
 * Typographic binding for short centered text (the New prompt quote).
 *
 * Joins words with non-breaking spaces where a line break would look careless:
 * - the last two words, so the final line never holds a single orphaned word
 *   (skipped when the pair is long enough to overflow a narrow line);
 * - words of one or two letters ("I", "a", "to", "of") to the word after them,
 *   so a line never ends on a dangling short word.
 *
 * The browser still balances line lengths (`text-wrap: balance`); this only
 * removes the break points that balancing can't judge.
 */

const NBSP = " ";

/** Longest last-word pair (in characters) that is still bound together. */
const MAX_ORPHAN_BIND = 20;

/** Letters only, so "I," or "a—" count as short but "—" alone does not. */
function isShortWord(word: string): boolean {
  const letters = word.replace(/[^\p{L}\p{N}]/gu, "");
  return letters.length > 0 && letters.length <= 2;
}

export function bindQuoteWords(text: string): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length < 3) return words.join(" ");

  const joins: string[] = [];
  for (let i = 0; i < words.length - 1; i++) {
    joins.push(isShortWord(words[i]!) ? NBSP : " ");
  }

  const last = words.length - 1;
  if (words[last - 1]!.length + words[last]!.length + 1 <= MAX_ORPHAN_BIND) {
    joins[last - 1] = NBSP;
  }

  let out = words[0]!;
  for (let i = 1; i < words.length; i++) out += joins[i - 1]! + words[i]!;
  return out;
}
