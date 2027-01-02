import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { getListContinuationPrefixForLine } from "../../shared/writing";
import { useCopyFeedback } from "../hooks/useCopyFeedback";
import { Check, Copy, Undo } from "../ui/icons";
import { ComposerCaret } from "./ComposerCaret";
import { ComposerScan } from "./ComposerScan";
import { markdownMarks, renderMarked } from "./composerMarkdown";
import { RewriteBar, shownCandidate } from "./ComposerRewrite";
import { useComposer } from "./useComposer";
import type { RewriteKind } from "./useComposerRewrite";
import "./composer.css";

interface ComposerViewProps {
  /** The text to start from; remount (with a key) to load different text. */
  initialText: string;
  /** Every change to the text, typed or applied. */
  onTextChange: (text: string) => void;
  /** More buttons for the bottom strip, after Copy. */
  actions?: ReactNode;
}

/**
 * The Composer: one surface for refining a short piece of text. The mirror
 * draws the text and `ComposerCaret` the caret; a transparent textarea on top
 * takes typing and selection. Clarify (⌥C), Shorten (⌥T) and Fix rewrite
 * the whole text in place, as a preview; Enter keeps it, Esc puts it back,
 * hold ⌥ to see the original. Undo (⌥[) goes back a version, ⌥] forward. A dictation opens
 * here; its Ask in chat button sits in the bottom strip as `actions`, after Copy.
 */
export function ComposerView({ initialText, onTextChange, actions }: ComposerViewProps) {
  const c = useComposer(initialText, onTextChange);
  const { copied, copyText } = useCopyFeedback();
  const mirrorRef = useRef<HTMLDivElement>(null);
  /** Holding ⌥ during a preview shows the original. */
  const [peeking, setPeeking] = useState(false);
  const candidate = shownCandidate(c.rewrite);
  /** The rewrite is drawn in the text itself, which is read-only until it is used or reverted. */
  const previewInText = c.rewrite != null && candidate != null;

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
    if (e.key === "Enter" && !e.shiftKey && !e.altKey && continueList(e.currentTarget)) e.preventDefault();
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

  const marks = useMemo(() => markdownMarks(c.text), [c.text]);

  let mirror;
  let shown = c.text;
  if (previewInText && c.rewrite && candidate != null) {
    shown = peeking ? c.rewrite.source : candidate;
    mirror = (
      <span key={shown} className={peeking ? "composer-peek" : "composer-inplace"}>
        {renderMarked(shown, markdownMarks(shown))}
      </span>
    );
  } else {
    mirror = renderMarked(c.text, marks);
  }

  return (
    <div className="workspace-page composer-page" data-testid="composer">
      <div className="composer-scroll">
        <div className="composer-column">
          <div className="composer-stage">
            <div
              className={previewInText ? "composer-surface composer-surface--previewing" : "composer-surface"}
            >
              <div ref={mirrorRef} className="composer-mirror" aria-hidden="true">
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
              />
              {c.rewrite?.loading ? <ComposerScan mirrorRef={mirrorRef} text={shown} /> : null}
              {previewInText ? null : <ComposerCaret areaRef={c.areaRef} mirrorRef={mirrorRef} text={c.text} />}
            </div>
          </div>

          <div className="composer-below" />
        </div>
      </div>
      <div className="composer-actions">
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
            {c.canUndo ? (
              <button
                type="button"
                className="btn btn-ghost btn-compact btn-icon"
                data-testid="composer-undo"
                title="Undo (⌥[)"
                aria-label="Undo"
                onClick={() => c.stepVersion(-1)}
              >
                <Undo size={14} aria-hidden />
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-ghost btn-compact"
              onClick={() => startRewrite("clarify")}
              disabled={!c.text.trim()}
            >
              Clarify
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-compact"
              onClick={() => startRewrite("tighten")}
              disabled={!c.text.trim()}
            >
              Shorten
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-compact"
              onClick={() => startRewrite("proofread")}
              disabled={!c.text.trim()}
            >
              Fix
            </button>
            <span className="composer-actions__divider" aria-hidden="true" />
            <button
              type="button"
              className="btn btn-ghost btn-compact btn-icon"
              data-testid="composer-copy"
              title={copied ? "Copied" : "Copy"}
              aria-label={copied ? "Copied" : "Copy"}
              onClick={() => void copyText(c.text)}
              disabled={!c.text.trim()}
            >
              {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
            </button>
            {actions}
          </>
        )}
      </div>
    </div>
  );
}
