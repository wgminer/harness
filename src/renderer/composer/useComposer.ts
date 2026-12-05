import { useCallback, useEffect, useRef, useState } from "react";
import type { NoteRefineOption } from "../../shared/writing";
import { sentenceRangeAt, spanForSelection, stepPreview, type RefineRange } from "./composerText";
import { useComposerRewrite } from "./useComposerRewrite";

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

/** Replace the Composer's text, so the next time it opens it starts from `text`. */
export function loadIntoComposer(text: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, text);
  } catch {
    // Storage full or blocked; the Composer keeps its old text.
  }
}

/** The words open in the options list, and the sentence an option rewrites. */
export interface ComposerSpan extends RefineRange {
  sentenceStart: number;
  sentenceEnd: number;
}

export type ComposerStatus = "idle" | "loading" | "error";

/**
 * State for the Composer: the text, the span open in the wheel, its options
 * and the one being tried, plus whole-text rewrites and versions
 * (`useComposerRewrite`).
 * Edits go through the textarea's own insertText so native undo covers them.
 */
export function useComposer() {
  const notesApi = window.harness.notes;
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const [text, setText] = useState(loadText);
  const [span, setSpan] = useState<ComposerSpan | null>(null);
  const [options, setOptions] = useState<NoteRefineOption[]>([]);
  const [status, setStatus] = useState<ComposerStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  /** -1 shows the original words; 0..n-1 tries that option in place. */
  const [preview, setPreview] = useState(-1);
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
      const sentence = sentenceRangeAt(text, range.start, range.end);
      setSpan({ ...range, sentenceStart: sentence.start, sentenceEnd: sentence.end });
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
          sentenceBefore: text.slice(sentence.start, range.start),
          sentenceAfter: text.slice(range.end, sentence.end),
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
    // Previews make the textarea read-only; insertText needs it writable.
    area.readOnly = false;
    area.focus();
    area.setSelectionRange(start, end);
    const inserted = document.execCommand("insertText", false, replacement);
    if (!inserted) {
      setText((prev) => prev.slice(0, start) + replacement + prev.slice(end));
    }
    const caret = start + replacement.length;
    requestAnimationFrame(() => area.setSelectionRange(caret, caret));
  }, []);

  const replaceAll = useCallback(
    (next: string) => replaceRange(0, areaRef.current?.value.length ?? 0, next),
    [replaceRange],
  );

  const rewrite = useComposerRewrite(text, replaceAll);
  const { recordVersion, dismissRewrite } = rewrite;

  const commit = useCallback(
    (index: number) => {
      if (!span) return;
      const option = options[index];
      close();
      if (!option) return;
      // An option rewrites the whole sentence around the new word, when the model gave one.
      const [start, end, replacement] = option.sentence
        ? [span.sentenceStart, span.sentenceEnd, option.sentence]
        : [span.start, span.end, option.text];
      const next = text.slice(0, start) + replacement + text.slice(end);
      recordVersion(text, next, `${span.text} \u2192 ${option.text}`);
      replaceRange(start, end, replacement);
    },
    [close, options, recordVersion, replaceRange, span, text],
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
      dismissRewrite();
    },
    [close, dismissRewrite, span],
  );

  return {
    areaRef,
    text,
    span,
    options,
    status,
    error,
    preview,
    open,
    openAtSelection,
    close,
    commit,
    step,
    resetPreview,
    onTextChange,
    ...rewrite,
  };
}
