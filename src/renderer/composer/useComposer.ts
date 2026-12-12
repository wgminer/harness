import { useCallback, useEffect, useRef, useState } from "react";
import { useComposerRewrite } from "./useComposerRewrite";

/**
 * State for the Composer: the text, plus whole-text rewrites and versions
 * (`useComposerRewrite`).
 * Edits go through the textarea's own insertText so native undo covers them.
 * Starts from `initialText`; `onChange` hears every change after that.
 */
export function useComposer(initialText: string, onChange: (text: string) => void) {
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const [text, setText] = useState(initialText);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const reported = useRef(initialText);
  useEffect(() => {
    if (text === reported.current) return;
    reported.current = text;
    onChangeRef.current(text);
  }, [text]);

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
  const { dismissRewrite } = rewrite;

  const onTextChange = useCallback(
    (next: string) => {
      setText(next);
      dismissRewrite();
    },
    [dismissRewrite],
  );

  return {
    areaRef,
    text,
    onTextChange,
    ...rewrite,
  };
}
