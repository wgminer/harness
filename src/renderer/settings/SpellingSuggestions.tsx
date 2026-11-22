import { Plus } from "lucide-react";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { GlossarySuggestion } from "../../shared/desktopAPI";
import { addSpelling } from "./SpellingTagInput";

export interface SpellingSuggestionsProps {
  terms: string[];
  setTerms: Dispatch<SetStateAction<string[]>>;
}

/** Names and terms that recur in recent dictations; click one to add it as a preferred spelling. */
export function SpellingSuggestions({ terms, setTerms }: SpellingSuggestionsProps) {
  const [suggestions, setSuggestions] = useState<GlossarySuggestion[]>([]);

  useEffect(() => {
    let cancelled = false;
    window.harness.recording
      .suggestGlossary()
      .then((next) => {
        if (!cancelled) setSuggestions(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const known = new Set(terms.map((t) => t.toLowerCase()));
  const shown = suggestions.filter((s) => !known.has(s.term.toLowerCase()));
  if (shown.length === 0) return null;

  return (
    <div className="settings-spelling-suggestions">
      <span className="settings-row__desc">From your recent dictations:</span>
      <div className="settings-spelling-suggestions__list">
        {shown.map((s) => (
          <button
            key={s.term}
            type="button"
            className="settings-tag settings-tag--suggestion"
            aria-label={`Add ${s.term}`}
            onClick={() => setTerms((prev) => addSpelling(prev, s.term))}
          >
            <Plus size={12} strokeWidth={2} aria-hidden />
            {s.term}
            <span className="settings-tag__count">{s.count}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
