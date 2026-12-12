import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from "react";

interface CaretBox {
  at: number;
  left: number;
  top: number;
  height: number;
}

/** Where the caret sits before character `at` of the mirror, relative to the mirror's box. */
function measureCaret(mirror: HTMLElement, at: number): CaretBox | null {
  const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
  let rest = at;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (rest >= node.length) {
      rest -= node.length;
      continue;
    }
    const range = document.createRange();
    range.setStart(node, rest);
    range.setEnd(node, rest + 1);
    // WebKit adds an empty rect at the end of the line above when the character starts a line.
    const rects = range.getClientRects();
    const rect = rects[rects.length - 1];
    if (!rect) return null;
    const box = mirror.getBoundingClientRect();
    return { at, left: rect.left - box.left, top: rect.top - box.top, height: rect.height };
  }
  return null;
}

/**
 * The Composer's caret. WebKit stretches a textarea's own caret to the full
 * line height, so it is hidden and this one is drawn at the height of the
 * letters, like the note editor's. Measured on the mirror, which lays out
 * exactly as the textarea does and ends in a zero-width character, so there is
 * always something to measure at the end of the text.
 */
export function ComposerCaret({
  areaRef,
  mirrorRef,
  text,
}: {
  areaRef: RefObject<HTMLTextAreaElement | null>;
  mirrorRef: RefObject<HTMLDivElement | null>;
  text: string;
}) {
  const [caret, setCaret] = useState<CaretBox | null>(null);

  const place = useCallback(() => {
    const area = areaRef.current;
    const mirror = mirrorRef.current;
    const shown =
      area && mirror && document.activeElement === area && area.selectionStart === area.selectionEnd;
    setCaret(shown ? measureCaret(mirror, area.selectionStart) : null);
  }, [areaRef, mirrorRef]);

  useLayoutEffect(place, [place, text]);

  useEffect(() => {
    const area = areaRef.current;
    const mirror = mirrorRef.current;
    if (!area || !mirror) return;
    const hide = () => setCaret(null);
    const resized = new ResizeObserver(place);
    resized.observe(mirror);
    document.addEventListener("selectionchange", place);
    area.addEventListener("focus", place);
    area.addEventListener("blur", hide);
    return () => {
      resized.disconnect();
      document.removeEventListener("selectionchange", place);
      area.removeEventListener("focus", place);
      area.removeEventListener("blur", hide);
    };
  }, [areaRef, mirrorRef, place]);

  if (!caret) return null;
  return (
    <span
      // A new key restarts the blink, so the caret stays solid while it moves.
      key={`${caret.at}:${text.length}`}
      className="composer-caret"
      aria-hidden="true"
      style={{ left: caret.left, top: caret.top, height: caret.height }}
    />
  );
}
