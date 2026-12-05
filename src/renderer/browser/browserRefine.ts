import type { NoteRefineInput, NoteRefineOption } from "../../shared/writing";

/**
 * Stand-in alternatives for the browser shell, so the list can be laid out
 * without a model. Each comes with its sentence, the word swapped in.
 */
export function demoAlternatives(input: NoteRefineInput): NoteRefineOption[] {
  const word = input.selectedText.trim();
  const before = input.sentenceBefore ?? "";
  const after = input.sentenceAfter ?? "";
  return ["plainly", "simply", "quickly", "at once", "without fuss", "outright"]
    .filter((option) => option !== word.toLowerCase())
    .map((text) => ({ text, sentence: `${before}${text}${after}` }));
}

/** Stand-in Tighten: drops common filler so the before/after counts move. */
export function demoTighten(selected: string): string {
  return selected
    .replace(/\b(um|uh|like|you know|basically|actually|really|just|kind of|sort of|I think)\b,?\s*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const demoCalls = { tighten: 0, clarify: 0 };

/** Small pause so loading states can be seen in the browser shell. */
function demoDelay<T>(value: T): Promise<T> {
  return new Promise((resolve) => window.setTimeout(() => resolve(value), 450));
}

const TIGHTEN_VARIANTS: [RegExp, string][][] = [
  [],
  [[/\bso\s+/gi, ""], [/\bthat\s+/gi, ""]],
  [[/\bI wanted to\b/gi, "I want to"], [/\bI'd rather we\b/gi, "let's"], [/\bwhen it's done\b/gi, "once it's done"]],
];

const CLARIFY_VARIANTS: [RegExp, string][][] = [
  [[/^Hey,?\s*so\s*/i, ""], [/\bI wanted to follow up on\b/i, "Following up on"]],
  [[/^Hey,?\s*so\s*/i, "Quick note: "], [/\bI think we should\b/i, "Let's"]],
  [[/^Hey,?\s*so\s*I wanted to follow up on the launch plan\.\s*/i, "On the launch plan: "], [/\bbecause\b/i, "since"]],
];

function applyVariant(text: string, rules: [RegExp, string][]): string {
  const out = rules.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), text);
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** Stand-in Tighten that changes a little on each call, so regenerate has something to show. */
export function demoTightenVersion(selected: string): Promise<NoteRefineOption[]> {
  const rules = TIGHTEN_VARIANTS[demoCalls.tighten++ % TIGHTEN_VARIANTS.length];
  return demoDelay([{ text: applyVariant(demoTighten(selected), rules) }]);
}

/** Stand-in Clarify: reorders the opening and drops filler, a little differently each call. */
export function demoClarifyVersion(selected: string): Promise<NoteRefineOption[]> {
  const rules = CLARIFY_VARIANTS[demoCalls.clarify++ % CLARIFY_VARIANTS.length];
  return demoDelay([{ text: applyVariant(demoTighten(selected), rules) }]);
}

/** Stand-in Structure: one bullet per sentence, so the markdown styling can be seen. */
export function demoStructureVersion(selected: string): Promise<NoteRefineOption[]> {
  const sentences = selected
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return demoDelay([{ text: sentences.map((s) => `- ${s}`).join("\n") }]);
}
