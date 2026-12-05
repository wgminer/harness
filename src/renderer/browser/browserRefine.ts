import type { NoteRefineOption } from "../../shared/writing";

/** Stand-in alternatives for the browser shell, so the panel can be laid out without a model. */
export function demoAlternatives(selected: string): NoteRefineOption[] {
  const word = selected.trim();
  return ["plainly", "simply", "quickly", "at once", "without fuss", "outright"]
    .filter((option) => option !== word.toLowerCase())
    .map((text) => ({ text }));
}

/** Stand-in Tighten: drops common filler so the before/after counts move. */
export function demoTighten(selected: string): string {
  return selected
    .replace(/\b(um|uh|like|you know|basically|actually|really|just|kind of|sort of|I think)\b,?\s*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
