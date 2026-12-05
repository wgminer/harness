import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { NoteRefineInput, NoteRefineOption } from "../../shared/writing";
import type { NotesCodeEditorHandle } from "./NotesCodeEditor";
import { getNotesEditorCaretCoordinates } from "./notesEditorExtensions";
import { paragraphRangeAt, wordRangeAt, type RefineRange } from "./refineRanges";

/**
 * The floating panel that refines a span of the note:
 * - `alternatives`: drop-in replacements for a word or phrase
 * - `tighten`: a shorter, plainer version of a passage
 * - `voice`: what was dictated over a selection, as new text or an instruction
 * - `prompt` / `spell`: a typed instruction, or a spelling and grammar pass
 */
export type RefineMode = "alternatives" | "tighten" | "voice" | "prompt" | "spell";

export type RefineStatus = { kind: "idle" } | { kind: "loading" } | { kind: "error"; message: string };

export interface RefinePosition {
  top: number;
  left: number;
  width: number;
}

/** Modes whose result is a list to pick from with the keyboard, rather than one editable proposal. */
export function isListMode(mode: RefineMode): boolean {
  return mode === "alternatives" || mode === "tighten" || mode === "voice";
}

const PANEL_W_PX = 320;
const PANEL_MIN_H_PX = 180;
const PANEL_GAP_PX = 8;
/** The typed-prompt and spelling passes keep their old minimum spin, so a fast reply doesn't flash. */
const MIN_PROMPT_SPIN_MS = 3000;

function sameRange(a: RefineRange | null, b: RefineRange | null): boolean {
  return a != null && b != null && a.start === b.start && a.end === b.end && a.text === b.text;
}

function cacheKey(range: RefineRange): string {
  return `${range.start}:${range.text}`;
}

export function useNoteRefine(editorRef: RefObject<NotesCodeEditorHandle | null>) {
  const notesApi = window.harness.notes;
  /** The editor's current non-empty selection; drives the context menu. */
  const [selection, setSelection] = useState<RefineRange | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [mode, setMode] = useState<RefineMode>("alternatives");
  const [target, setTarget] = useState<RefineRange | null>(null);
  const [prompt, setPrompt] = useState("");
  const [spokenText, setSpokenText] = useState("");
  const [options, setOptions] = useState<NoteRefineOption[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [status, setStatus] = useState<RefineStatus>({ kind: "idle" });
  /** Tighten is showing one version per provider. */
  const [comparing, setComparing] = useState(false);
  const [position, setPosition] = useState<RefinePosition>({ top: 24, left: 24, width: PANEL_W_PX });
  const panelRef = useRef<HTMLElement | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const expandedRef = useRef(false);
  const targetRef = useRef<RefineRange | null>(null);
  const requestRef = useRef(0);
  /** Alternatives left over after picking one, so reopening the new word is instant. */
  const alternativesCacheRef = useRef(new Map<string, NoteRefineOption[]>());

  const placeAt = useCallback(
    (range: RefineRange | null) => {
      const view = editorRef.current?.getView();
      if (!view || !range) return;
      const startCoords = getNotesEditorCaretCoordinates(view, range.start);
      const endCoords = getNotesEditorCaretCoordinates(view, range.end);
      if (!startCoords || !endCoords) return;
      const width = Math.min(PANEL_W_PX, Math.max(180, view.dom.clientWidth - 24));
      const maxLeft = Math.max(12, view.dom.clientWidth - width - 12);
      const maxTop = Math.max(12, view.dom.clientHeight - PANEL_MIN_H_PX);
      setPosition({
        left: Math.max(12, Math.min(startCoords.left - 12, maxLeft)),
        top: Math.max(12, Math.min(endCoords.bottom + PANEL_GAP_PX, maxTop)),
        width,
      });
    },
    [editorRef],
  );

  const close = useCallback(() => {
    requestRef.current += 1;
    expandedRef.current = false;
    targetRef.current = null;
    setExpanded(false);
    setSelection(null);
    setTarget(null);
    setPrompt("");
    setSpokenText("");
    setOptions([]);
    setActiveIndex(0);
    setStatus({ kind: "idle" });
    setComparing(false);
  }, []);

  /** Close and put the caret back in the editor, collapsed where the selection ended. */
  const dismiss = useCallback(() => {
    close();
    requestAnimationFrame(() => {
      const view = editorRef.current?.getView();
      const caret = view?.state.selection.main.head ?? 0;
      editorRef.current?.focus();
      editorRef.current?.setSelection(caret, caret);
    });
  }, [close, editorRef]);

  const updateSelectionState = useCallback(() => {
    const view = editorRef.current?.getView();
    if (!view) {
      close();
      return;
    }
    const { from, to } = view.state.selection.main;
    const start = Math.min(from, to);
    const end = Math.max(from, to);
    const text = view.state.sliceDoc(start, end);
    if (start === end || !text.trim()) {
      close();
      return;
    }
    const range = { start, end, text };
    if (expandedRef.current && !sameRange(range, targetRef.current)) close();
    setSelection((prev) => (sameRange(prev, range) ? prev : range));
  }, [close, editorRef]);

  const fetchOptions = useCallback(
    async (
      nextMode: RefineMode,
      range: RefineRange,
      extra: { prompt?: string; spoken?: string; compare?: boolean } = {},
    ) => {
      const view = editorRef.current?.getView();
      if (!view) return;
      const doc = view.state.doc.toString();
      const input: NoteRefineInput = {
        selectedText: range.text,
        beforeText: doc.slice(0, range.start),
        afterText: doc.slice(range.end),
        spokenText: extra.spoken,
        compare: extra.compare,
      };
      const id = ++requestRef.current;
      const startedAt = performance.now();
      setStatus({ kind: "loading" });
      const finish = async (apply: () => void) => {
        if (nextMode === "prompt" || nextMode === "spell") {
          const remaining = MIN_PROMPT_SPIN_MS - (performance.now() - startedAt);
          if (remaining > 0) await new Promise((resolve) => window.setTimeout(resolve, remaining));
        }
        if (id !== requestRef.current) return;
        apply();
      };
      try {
        let result: NoteRefineOption[];
        if (nextMode === "alternatives") result = await notesApi.alternatives(input);
        else if (nextMode === "tighten") result = await notesApi.tighten(input);
        else if (nextMode === "voice") result = await notesApi.voiceEdit(input);
        else if (nextMode === "spell") {
          result = [{ text: (await notesApi.spellCheck({ ...input, documentText: doc })).proposedText }];
        } else {
          const proposal = await notesApi.proposeEdit({ ...input, prompt: extra.prompt ?? "", documentText: doc });
          result = [{ text: proposal.proposedText }];
        }
        await finish(() => {
          setOptions(result);
          setActiveIndex(0);
          setStatus({ kind: "idle" });
        });
      } catch (e) {
        await finish(() => setStatus({ kind: "error", message: e instanceof Error ? e.message : String(e) }));
      }
    },
    [editorRef, notesApi],
  );

  /**
   * Open the panel on `range`, or else the selection, or else the word (alternatives)
   * or paragraph (tighten) at the caret. Returns false when there was nothing to refine.
   */
  const open = useCallback(
    (nextMode: RefineMode, opts: { range?: RefineRange; spoken?: string } = {}): boolean => {
      const view = editorRef.current?.getView();
      if (!view) return false;
      const doc = view.state.doc.toString();
      const { from, to } = view.state.selection.main;
      let range = opts.range ?? null;
      if (!range && from !== to) {
        const start = Math.min(from, to);
        const end = Math.max(from, to);
        range = { start, end, text: doc.slice(start, end) };
      }
      if (!range && nextMode === "alternatives") range = wordRangeAt(doc, from);
      if (!range && nextMode === "tighten") range = paragraphRangeAt(doc, from);
      if (!range || !range.text.trim()) return false;

      expandedRef.current = true;
      targetRef.current = range;
      setMode(nextMode);
      setTarget(range);
      setSelection(range);
      setExpanded(true);
      setPrompt("");
      setSpokenText(opts.spoken ?? "");
      setComparing(false);
      setActiveIndex(0);
      setStatus({ kind: "idle" });
      // Select the span so it reads as the thing being worked on.
      editorRef.current?.setSelection(range.start, range.end);

      const cached = nextMode === "alternatives" ? alternativesCacheRef.current.get(cacheKey(range)) : undefined;
      if (cached?.length) {
        setOptions(cached);
      } else {
        setOptions([]);
        if (nextMode !== "prompt") void fetchOptions(nextMode, range, { spoken: opts.spoken });
      }
      requestAnimationFrame(() => {
        placeAt(range);
        if (nextMode === "prompt") promptRef.current?.focus();
        else if (isListMode(nextMode)) listRef.current?.focus();
      });
      return true;
    },
    [editorRef, fetchOptions, placeAt],
  );

  /**
   * Dictation that lands while text is selected (or the panel is open on a span)
   * becomes a voice edit of that span. False when there's no span, so the caller
   * inserts the text at the caret as usual.
   */
  const voiceEdit = useCallback(
    (spoken: string): boolean => {
      const text = spoken.trim();
      const view = editorRef.current?.getView();
      if (!text || !view) return false;
      let range = expandedRef.current ? targetRef.current : null;
      if (!range) {
        const { from, to } = view.state.selection.main;
        const start = Math.min(from, to);
        const end = Math.max(from, to);
        const selected = view.state.sliceDoc(start, end);
        if (start === end || !selected.trim()) return false;
        range = { start, end, text: selected };
      }
      return open("voice", { range, spoken: text });
    },
    [editorRef, open],
  );

  const regenerate = useCallback(() => {
    const range = targetRef.current;
    if (!range) return;
    if (mode === "prompt" && !prompt.trim()) {
      setStatus({ kind: "error", message: "Enter a prompt first." });
      return;
    }
    alternativesCacheRef.current.delete(cacheKey(range));
    void fetchOptions(mode, range, { prompt: prompt.trim(), spoken: spokenText, compare: comparing });
  }, [comparing, fetchOptions, mode, prompt, spokenText]);

  /** Tighten again with every provider that has a key, one version each. */
  const compare = useCallback(() => {
    const range = targetRef.current;
    if (!range || mode !== "tighten") return;
    setComparing(true);
    setOptions([]);
    void fetchOptions("tighten", range, { compare: true });
    listRef.current?.focus();
  }, [fetchOptions, mode]);

  const setOptionText = useCallback((index: number, text: string) => {
    setOptions((prev) => prev.map((option, i) => (i === index ? { ...option, text } : option)));
  }, []);

  /** Replace the span with option `index` as one undoable edit. */
  const apply = useCallback(
    (index = activeIndex) => {
      const view = editorRef.current?.getView();
      const range = targetRef.current;
      const option = options[index];
      if (!view || !range || !option?.text.trim()) return;
      const appliedMode = mode;
      const others = options.filter((_, i) => i !== index);
      close();
      if (view.state.sliceDoc(range.start, range.end) !== range.text) return;
      const insert = option.text;
      const end = range.start + insert.length;
      view.dispatch({
        changes: { from: range.start, to: range.end, insert },
        // A picked word stays selected, so the next press reopens it.
        selection: appliedMode === "alternatives" ? { anchor: range.start, head: end } : { anchor: end },
        scrollIntoView: true,
        userEvent: "input.refine",
      });
      if (appliedMode === "alternatives") {
        alternativesCacheRef.current.set(cacheKey({ start: range.start, end, text: insert }), [
          ...others,
          { text: range.text },
        ]);
      }
      requestAnimationFrame(() => editorRef.current?.focus());
    },
    [activeIndex, close, editorRef, mode, options],
  );

  const moveActive = useCallback(
    (delta: number) => {
      setActiveIndex((prev) => (options.length ? (prev + delta + options.length) % options.length : 0));
    },
    [options.length],
  );

  const handleScroll = useCallback(() => {
    if (expandedRef.current) placeAt(targetRef.current);
  }, [placeAt]);

  // Option-Return opens alternatives; Shift-Option-Return tightens.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !e.altKey || e.metaKey || e.ctrlKey || e.isComposing) return;
      if (!editorRef.current?.getView()?.hasFocus) return;
      if (open(e.shiftKey ? "tighten" : "alternatives")) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editorRef, open]);

  useEffect(() => {
    if (!expanded) return;
    const onPointerDown = (e: PointerEvent) => {
      if (panelRef.current?.contains(e.target as Node)) return;
      dismiss();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [expanded, dismiss]);

  // Forget cached alternatives once their offsets may be stale.
  const forgetCache = useCallback(() => alternativesCacheRef.current.clear(), []);

  return {
    selection,
    expanded,
    mode,
    target,
    prompt,
    setPrompt,
    spokenText,
    options,
    activeIndex,
    setActiveIndex,
    status,
    position,
    panelRef,
    promptRef,
    listRef,
    open,
    voiceEdit,
    close,
    dismiss,
    regenerate,
    comparing,
    compare,
    apply,
    moveActive,
    setOptionText,
    updateSelectionState,
    handleScroll,
    forgetCache,
  };
}

export type NoteRefine = ReturnType<typeof useNoteRefine>;
