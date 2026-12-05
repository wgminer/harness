import { useCallback, useEffect, useRef, useState } from "react";
import type { NoteRefineOption } from "../../shared/writing";
import { spanForSelection, stepPreview, type RefineRange } from "./composerText";

const STORAGE_KEY = "harness.composer.dev.v1";

const SAMPLE_TEXT =
  "Hey, so I wanted to follow up on the launch plan. I think we should basically move the review to Thursday, " +
  "because the design isn't really ready yet and I'd rather we look at it when it's actually done.";

function loadText(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? SAMPLE_TEXT;
  } catch {
    return SAMPLE_TEXT;
  }
}

export type ComposerStatus = "idle" | "loading" | "error";

export interface ComposerTighten {
  status: ComposerStatus;
  /** The shorter version, once it arrives. */
  text: string | null;
  error: string | null;
}

/**
 * State for the Composer: the text, the span open in the wheel, its options
 * and the one being tried, and a Tighten suggestion for the whole text.
 * Edits go through the textarea's own insertText so native undo covers them.
 */
export function useComposer() {
  const notesApi = window.harness.notes;
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const [text, setText] = useState(loadText);
  const [span, setSpan] = useState<RefineRange | null>(null);
  const [options, setOptions] = useState<NoteRefineOption[]>([]);
  const [status, setStatus] = useState<ComposerStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  /** -1 shows the original words; 0..n-1 tries that option in place. */
  const [preview, setPreview] = useState(-1);
  const [tighten, setTighten] = useState<ComposerTighten>({ status: "idle", text: null, error: null });
  const cache = useRef(new Map<string, NoteRefineOption[]>());
  const requestId = useRef(0);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, text);
    } catch {
      // Storage full or blocked; the text still lives in memory.
    }
  }, [text]);

  const close = useCallback(() => {
    requestId.current += 1;
    setSpan(null);
    setOptions([]);
    setPreview(-1);
    setStatus("idle");
    setError(null);
  }, []);

  const open = useCallback(
    async (range: RefineRange) => {
      const key = `${text.slice(0, range.start)}\u0000${range.text}\u0000${text.slice(range.end)}`;
      setSpan(range);
      setPreview(-1);
      setError(null);
      const cached = cache.current.get(key);
      if (cached) {
        setOptions(cached);
        setStatus("idle");
        return;
      }
      setOptions([]);
      setStatus("loading");
      const id = ++requestId.current;
      try {
        const result = await notesApi.alternatives({
          selectedText: range.text,
          beforeText: text.slice(0, range.start),
          afterText: text.slice(range.end),
        });
        if (id !== requestId.current) return;
        const usable = result.filter((o) => o.text.trim() !== range.text.trim());
        cache.current.set(key, usable);
        setOptions(usable);
        setStatus("idle");
      } catch (e) {
        if (id !== requestId.current) return;
        setError(e instanceof Error ? e.message : String(e));
        setStatus("error");
      }
    },
    [notesApi, text],
  );

  /** Opens the current selection, or the word at the caret. */
  const openAtSelection = useCallback(() => {
    const area = areaRef.current;
    if (!area) return false;
    const range = spanForSelection(text, area.selectionStart, area.selectionEnd);
    if (!range) return false;
    void open(range);
    return true;
  }, [open, text]);

  /** Replaces [start, end) through the textarea so the change lands on the undo stack. */
  const replaceRange = useCallback((start: number, end: number, replacement: string) => {
    const area = areaRef.current;
    if (!area) return;
    area.focus();
    area.setSelectionRange(start, end);
    const inserted = document.execCommand("insertText", false, replacement);
    if (!inserted) {
      setText((prev) => prev.slice(0, start) + replacement + prev.slice(end));
    }
    const caret = start + replacement.length;
    requestAnimationFrame(() => area.setSelectionRange(caret, caret));
  }, []);

  const commit = useCallback(
    (index: number) => {
      if (!span) return;
      const option = options[index];
      close();
      if (option) replaceRange(span.start, span.end, option.text);
    },
    [close, options, replaceRange, span],
  );

  const step = useCallback(
    (delta: number) => setPreview((current) => stepPreview(current, delta, options.length)),
    [options.length],
  );

  /** Puts the original words back without closing the wheel. */
  const resetPreview = useCallback(() => setPreview(-1), []);

  const onTextChange = useCallback(
    (next: string) => {
      setText(next);
      if (span) close();
      setTighten((t) => (t.status === "idle" && t.text == null ? t : { status: "idle", text: null, error: null }));
    },
    [close, span],
  );

  const runTighten = useCallback(async () => {
    if (!text.trim()) return;
    close();
    setTighten({ status: "loading", text: null, error: null });
    try {
      const [first] = await notesApi.tighten({ selectedText: text, beforeText: "", afterText: "" });
      setTighten({ status: "idle", text: first?.text ?? null, error: first ? null : "No shorter version came back." });
    } catch (e) {
      setTighten({ status: "error", text: null, error: e instanceof Error ? e.message : String(e) });
    }
  }, [close, notesApi, text]);

  const applyTightened = useCallback(() => {
    if (tighten.text == null) return;
    const next = tighten.text;
    setTighten({ status: "idle", text: null, error: null });
    replaceRange(0, text.length, next);
  }, [replaceRange, text.length, tighten.text]);

  const dismissTighten = useCallback(() => setTighten({ status: "idle", text: null, error: null }), []);

  return {
    areaRef,
    text,
    span,
    options,
    status,
    error,
    preview,
    tighten,
    open,
    openAtSelection,
    close,
    commit,
    step,
    resetPreview,
    onTextChange,
    runTighten,
    applyTightened,
    dismissTighten,
  };
}
