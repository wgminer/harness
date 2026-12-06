import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { getListContinuationPrefixForLine } from "../../shared/writing";
import { markdownMarks, renderMarked } from "./composerMarkdown";
import { wordRangeIn } from "./composerText";
import { RewriteBar, shownCandidate, VersionStrip } from "./ComposerRewrite";
import { useComposer } from "./useComposer";
import type { RewriteKind } from "./useComposerRewrite";
import "./composer.css";

/** Where the options list opens: under the last line of the sentence. */
interface WheelPos {
  top: number;
}

interface ComposerViewProps {
  /** The text to start from; remount (with a key) to load different text. */
  initialText: string;
  /** Every change to the text, typed or applied. */
  onTextChange: (text: string) => void;
  /** More buttons for the bottom strip, after Clarify, Shorten and Structure. */
  actions?: ReactNode;
}

/**
 * The Composer: one surface for refining a short piece of text. The mirror
 * draws the text; a transparent textarea on top takes typing, caret and
 * selection. Select a word or a short phrase (or press Esc on one) and a list
 * of other words opens under its sentence. Each comes with the sentence
 * rewritten to fit it; up and down try each one in place, Enter keeps it, Esc
 * puts the words back. Clarify (⌥C), Shorten (⌥T)
 * and Structure rewrite the whole text in place, as a preview; hold ⌥ to see
 * the original. ⌥[ and ⌥] roll through saved versions. A dictation opens
 * here; its reply pills sit in the bottom strip as `actions`.
 */
export function ComposerView({ initialText, onTextChange, actions }: ComposerViewProps) {
  const c = useComposer(initialText, onTextChange);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [wheelPos, setWheelPos] = useState<WheelPos | null>(null);
  /** Holding ⌥ during a preview shows the original. */
  const [peeking, setPeeking] = useState(false);
  const candidate = shownCandidate(c.rewrite);
  /** The rewrite is drawn in the text itself, which is read-only until it is used or reverted. */
  const previewInText = c.rewrite != null && candidate != null;
  const tried = c.span && c.preview >= 0 ? c.options[c.preview] : null;

  useLayoutEffect(() => {
    if (!c.span) {
      setWheelPos(null);
      return;
    }
    const place = () => {
      const surface = surfaceRef.current;
      const sentence = surface?.querySelector(".composer-sentence");
      const rects = sentence ? [...sentence.getClientRects()] : [];
      const last = rects[rects.length - 1];
      if (!surface || !last) return;
      const box = surface.getBoundingClientRect();
      setWheelPos({ top: last.bottom - box.top });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
    // A tried option can change the sentence's length, so place again when it changes.
  }, [c.span, c.preview, c.options]);

  useEffect(() => {
    if (!c.rewrite) {
      setPeeking(false);
      return;
    }
    const down = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Alt") setPeeking(true);
    };
    const up = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Alt") setPeeking(false);
    };
    const blur = () => setPeeking(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [c.rewrite]);

  const startRewrite = (kind: RewriteKind) => {
    c.close();
    c.runRewrite(kind);
    c.areaRef.current?.focus();
  };

  /** Shortcuts that work whatever is open. Returns true when the key was used. */
  const handleShortcut = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!e.altKey || e.metaKey || e.ctrlKey) return false;
    // e.code, since ⌥ turns the letter into a symbol on macOS.
    switch (e.code) {
      case "KeyT":
        startRewrite("tighten");
        return true;
      case "KeyC":
        startRewrite("clarify");
        return true;
      case "KeyR":
        if (c.rewrite) c.regenerate();
        return c.rewrite != null;
      case "BracketLeft":
        c.stepVersion(-1);
        return true;
      case "BracketRight":
        c.stepVersion(1);
        return true;
      default:
        return false;
    }
  };

  /** Keys while a rewrite is previewed. Returns true when the key was used. */
  const handleRewriteKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!c.rewrite) return false;
    if (e.key === "Escape") {
      c.dismissRewrite();
      return true;
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey || previewInText)) {
      c.applyRewrite();
      return true;
    }
    if (e.key === "Tab") {
      c.cycleCandidate(e.shiftKey ? -1 : 1);
      return true;
    }
    return false;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (handleShortcut(e) || handleRewriteKey(e)) {
      e.preventDefault();
      return;
    }
    if (!c.span) {
      if (e.key === "Escape" && c.openAtSelection()) e.preventDefault();
      else if (e.key === "Enter" && !e.shiftKey && !e.altKey && continueList(e.currentTarget)) e.preventDefault();
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (c.options.length > 0) c.step(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (c.preview >= 0) c.commit(c.preview);
      else c.close();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (c.preview >= 0) c.resetPreview();
      else c.close();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      c.close();
    }
  };

  /** Enter at the end of a list item starts the next one, as in notes. */
  const continueList = (area: HTMLTextAreaElement): boolean => {
    const at = area.selectionStart;
    if (at !== area.selectionEnd) return false;
    const lineEnd = c.text.indexOf("\n", at);
    if (lineEnd !== -1 && lineEnd !== at) return false;
    const line = c.text.slice(c.text.lastIndexOf("\n", at - 1) + 1, at);
    const prefix = getListContinuationPrefixForLine(line);
    if (!prefix) return false;
    return document.execCommand("insertText", false, `\n${prefix}`);
  };

  const onMouseUp = () => {
    const area = c.areaRef.current;
    if (!area || previewInText) return;
    if (area.selectionStart !== area.selectionEnd) c.openAtSelection();
    else if (c.span) c.close();
  };

  const marks = useMemo(() => markdownMarks(c.text), [c.text]);

  let mirror;
  if (previewInText && c.rewrite && candidate != null) {
    const shown = peeking ? c.rewrite.source : candidate;
    mirror = (
      <span key={shown} className={peeking ? "composer-peek" : "composer-inplace"}>
        {renderMarked(shown, markdownMarks(shown))}
      </span>
    );
  } else {
    mirror = (
      <>
        <span className="composer-run">
          {renderMarked(c.text, marks, 0, c.span ? c.span.sentenceStart : c.text.length)}
        </span>
        {c.span ? <span className="composer-sentence">{sentenceMirror(c.text, marks, c.span, tried)}</span> : null}
        {c.span ? (
          <span className="composer-run composer-run--after">{renderMarked(c.text, marks, c.span.sentenceEnd)}</span>
        ) : null}
      </>
    );
  }

  return (
    <div className="workspace-page composer-page" data-testid="composer">
      <div className="composer-scroll">
        <div className="composer-column">
          <div className="composer-stage">
            <div
              ref={surfaceRef}
              className={[
                "composer-surface",
                c.span ? "composer-surface--open" : "",
                previewInText ? "composer-surface--previewing" : "",
                c.rewrite?.loading ? "composer-surface--waiting" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <div className="composer-mirror" aria-hidden="true">
                {mirror}
                {"\u200b"}
              </div>
              <textarea
                ref={c.areaRef}
                className="composer-area"
                value={c.text}
                readOnly={previewInText}
                spellCheck={false}
                placeholder="Say it, or type it."
                aria-label="Composer text"
                onChange={(e) => c.onTextChange(e.target.value)}
                onKeyDown={onKeyDown}
                onMouseUp={onMouseUp}
              />
              {c.span ? (
                <div
                  className="composer-wheel"
                  aria-label="Options"
                  style={wheelPos ? { top: wheelPos.top } : { visibility: "hidden" }}
                  onMouseDown={(e) => e.preventDefault()}
                >
                  <ol className="composer-wheel__rows">
                    {c.options.map((option, i) => (
                      <li
                        key={`${option.text}-${i}`}
                        className={["composer-wheel__row", c.preview === i ? "is-here" : ""].join(" ")}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          c.commit(i);
                        }}
                      >
                        {option.text}
                      </li>
                    ))}
                    {c.status === "loading"
                      ? [0, 1, 2, 3].map((i) => (
                          <li
                            key={`skeleton-${i}`}
                            className="composer-wheel__row composer-wheel__row--skeleton"
                            aria-hidden="true"
                          >
                            <span
                              className="composer-wheel__bar"
                              style={{ width: `${3 + ((i * 37) % 4)}em`, animationDelay: `${i * 80}ms` }}
                            />
                          </li>
                        ))
                      : null}
                    {c.status === "error" ? <li className="composer-wheel__error">{c.error}</li> : null}
                    {c.status === "idle" && c.options.length === 0 ? (
                      <li className="composer-wheel__error">Nothing better came back.</li>
                    ) : null}
                  </ol>
                </div>
              ) : null}
            </div>
          </div>

          <div className="composer-below" />
        </div>
      </div>
      <div className={["composer-actions", c.span ? "composer-actions--dim" : ""].filter(Boolean).join(" ")}>
        {c.rewrite ? (
          <RewriteBar
            rewrite={c.rewrite}
            onCycle={c.cycleCandidate}
            onRegenerate={c.regenerate}
            onRevert={c.dismissRewrite}
            onUse={c.applyRewrite}
          />
        ) : (
          <>
            <button
              type="button"
              className="btn btn-compact"
              onClick={() => startRewrite("clarify")}
              disabled={!c.text.trim()}
            >
              Clarify
            </button>
            <button
              type="button"
              className="btn btn-compact"
              onClick={() => startRewrite("tighten")}
              disabled={!c.text.trim()}
            >
              Shorten
            </button>
            <button
              type="button"
              className="btn btn-compact"
              onClick={() => startRewrite("structure")}
              disabled={!c.text.trim()}
            >
              Structure
            </button>
            {actions}
          </>
        )}
      </div>
      <aside className="composer-rail" aria-label="Versions">
        <VersionStrip versions={c.versions} versionAt={c.versionAt} onGo={c.goToVersion} />
      </aside>
    </div>
  );
}

/**
 * The open span's sentence: as written with the words marked, or, while an
 * option is tried, the sentence the model rewrote around it with the new word
 * marked.
 */
function sentenceMirror(
  text: string,
  marks: ReturnType<typeof markdownMarks>,
  span: { start: number; end: number; sentenceStart: number; sentenceEnd: number },
  tried: { text: string; sentence?: string } | null,
) {
  if (!tried) {
    return (
      <>
        {renderMarked(text, marks, span.sentenceStart, span.start)}
        <span className="composer-selspan">{renderMarked(text, marks, span.start, span.end)}</span>
        {renderMarked(text, marks, span.end, span.sentenceEnd)}
      </>
    );
  }
  const sentence =
    tried.sentence ?? text.slice(span.sentenceStart, span.start) + tried.text + text.slice(span.end, span.sentenceEnd);
  const word = wordRangeIn(sentence, tried.text);
  if (!word) return <span className="composer-tried">{sentence}</span>;
  return (
    <span key={sentence} className="composer-tried">
      {sentence.slice(0, word.start)}
      <span className="composer-selspan composer-selspan--tried">{sentence.slice(word.start, word.end)}</span>
      {sentence.slice(word.end)}
    </span>
  );
}
