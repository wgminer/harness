import { useCallback, useRef, useState } from "react";
import type { NoteRefineInput, NoteRefineOption } from "../../shared/writing";

export type RewriteKind = "tighten" | "clarify" | "proofread";

export const REWRITE_LABELS: Record<RewriteKind, { verb: string; done: string }> = {
  tighten: { verb: "Shorten", done: "Shortened" },
  clarify: { verb: "Clarify", done: "Clarified" },
  proofread: { verb: "Fix", done: "Fixed" },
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

/** A saved state of the text, for rolling back. */
export interface ComposerVersion {
  text: string;
  label: string;
}

/**
 * Whole-text rewrites (Clarify, Shorten, Fix) with regenerate, and a version history
 * the user can step back and forth through. A version is saved for every
 * applied change; typing in between is saved as "Edited" before the next one,
 * so stepping back never loses words.
 */
export function useComposerRewrite(text: string, replaceAll: (next: string) => void) {
  const notesApi = window.harness.notes;
  const [rewrite, setRewrite] = useState<ComposerRewrite | null>(null);
  const [versions, setVersions] = useState<ComposerVersion[]>(() => [{ text, label: "Start" }]);
  const [versionAt, setVersionAt] = useState(0);
  const requestId = useRef(0);

  /** Saves `next` as a new version, after saving any typing since the last one. */
  const recordVersion = useCallback(
    (before: string, next: string, label: string) => {
      const out = [...versions];
      // Typing since the last saved state becomes its own version, so it can be rolled back to.
      const saved = out[versionAt]?.text === before || out[out.length - 1]?.text === before;
      if (!saved) out.push({ text: before, label: "Edited" });
      out.push({ text: next, label });
      setVersions(out);
      setVersionAt(out.length - 1);
    },
    [versionAt, versions],
  );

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
    recordVersion(text, next, REWRITE_LABELS[rewrite.kind].done);
    replaceAll(next);
  }, [recordVersion, replaceAll, rewrite, text]);

  /** Rolls the text to version `index`, saving any unsaved typing first. */
  const goToVersion = useCallback(
    (index: number) => {
      const target = versions[index];
      if (!target) return;
      requestId.current += 1;
      setRewrite(null);
      let list = versions;
      if (versions[versionAt]?.text !== text && versions[versions.length - 1]?.text !== text) {
        list = [...versions, { text, label: "Edited" }];
        setVersions(list);
      }
      setVersionAt(index);
      if (target.text !== text) replaceAll(target.text);
    },
    [replaceAll, text, versionAt, versions],
  );

  const stepVersion = useCallback(
    (delta: number) => {
      const next = versionAt + delta;
      if (next >= 0 && next < versions.length) goToVersion(next);
    },
    [goToVersion, versionAt, versions.length],
  );

  return {
    rewrite,
    versions,
    versionAt,
    recordVersion,
    runRewrite,
    regenerate,
    cycleCandidate,
    dismissRewrite,
    applyRewrite,
    goToVersion,
    stepVersion,
  };
}
