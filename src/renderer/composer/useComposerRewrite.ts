import { useCallback, useRef, useState } from "react";
import type { NoteRefineInput, NoteRefineOption } from "../../shared/writing";
import { recordVersion, stepHistory, type ComposerHistory } from "./composerVersions";

export type RewriteKind = "tighten" | "clarify" | "proofread";

export const REWRITE_LABELS: Record<RewriteKind, { verb: string }> = {
  tighten: { verb: "Shorten" },
  clarify: { verb: "Clarify" },
  proofread: { verb: "Fix" },
};

/** A whole-text rewrite being previewed: every version asked for so far, and the one showing. */
export interface ComposerRewrite {
  kind: RewriteKind;
  /** The text the rewrite was asked for; versions are compared against it. */
  source: string;
  candidates: string[];
  index: number;
  loading: boolean;
  error: string | null;
}

/**
 * Whole-text rewrites (Clarify, Shorten, Fix) with regenerate, and a version history
 * the user can undo and redo through. A version is saved for every applied
 * change, and for typing in between.
 */
export function useComposerRewrite(text: string, replaceAll: (next: string) => void) {
  const notesApi = window.harness.notes;
  const [rewrite, setRewrite] = useState<ComposerRewrite | null>(null);
  const [history, setHistory] = useState<ComposerHistory>(() => ({ versions: [text], at: 0 }));
  const requestId = useRef(0);

  const fetchVersion = useCallback(
    async (kind: RewriteKind, source: string) => {
      const id = ++requestId.current;
      const input: NoteRefineInput = { selectedText: source, beforeText: "", afterText: "" };
      try {
        const result: NoteRefineOption[] =
          kind === "tighten"
            ? await notesApi.tighten(input)
            : kind === "proofread"
              ? await notesApi.proofread(input)
              : await notesApi.clarify(input);
        if (id !== requestId.current) return;
        const next = result[0]?.text?.trim();
        setRewrite((r) => {
          if (!r) return r;
          if (!next) return { ...r, loading: false, error: "Nothing came back." };
          if (next === source.trim()) {
            const error = kind === "proofread" ? "Nothing to fix." : "That version matched the original.";
            return { ...r, loading: false, error };
          }
          const candidates = [...r.candidates, next];
          return { ...r, candidates, index: candidates.length - 1, loading: false, error: null };
        });
      } catch (e) {
        if (id !== requestId.current) return;
        setRewrite((r) => (r ? { ...r, loading: false, error: e instanceof Error ? e.message : String(e) } : r));
      }
    },
    [notesApi],
  );

  /** Starts a rewrite of the whole text, or asks for another version when one of this kind is open. */
  const runRewrite = useCallback(
    (kind: RewriteKind) => {
      if (!text.trim()) return;
      if (rewrite && rewrite.kind === kind && rewrite.source === text) {
        setRewrite({ ...rewrite, loading: true, error: null });
        void fetchVersion(kind, text);
        return;
      }
      setRewrite({ kind, source: text, candidates: [], index: 0, loading: true, error: null });
      void fetchVersion(kind, text);
    },
    [fetchVersion, rewrite, text],
  );

  const regenerate = useCallback(() => {
    if (rewrite) runRewrite(rewrite.kind);
  }, [rewrite, runRewrite]);

  const cycleCandidate = useCallback((delta: number) => {
    setRewrite((r) => {
      if (!r || r.candidates.length < 2) return r;
      const n = r.candidates.length;
      return { ...r, index: (((r.index + delta) % n) + n) % n };
    });
  }, []);

  /** Puts the rewrite away and keeps the text as it was. */
  const dismissRewrite = useCallback(() => {
    requestId.current += 1;
    setRewrite(null);
  }, []);

  const applyRewrite = useCallback(() => {
    if (!rewrite) return;
    const next = rewrite.candidates[rewrite.index];
    if (next == null) return;
    requestId.current += 1;
    setRewrite(null);
    setHistory(recordVersion(history, text, next));
    replaceAll(next);
  }, [history, replaceAll, rewrite, text]);

  /** Undoes (-1) or redoes (1) one version. */
  const stepVersion = useCallback(
    (delta: -1 | 1) => {
      const next = stepHistory(history, text, delta);
      if (!next) return;
      requestId.current += 1;
      setRewrite(null);
      setHistory(next);
      replaceAll(next.versions[next.at]);
    },
    [history, replaceAll, text],
  );

  return {
    rewrite,
    canUndo: stepHistory(history, text, -1) != null,
    runRewrite,
    regenerate,
    cycleCandidate,
    dismissRewrite,
    applyRewrite,
    stepVersion,
  };
}
