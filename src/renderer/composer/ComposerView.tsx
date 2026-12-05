import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { getListContinuationPrefixForLine } from "../../shared/writing";
import { markdownMarks, renderMarked } from "./composerMarkdown";
import { RewriteBar, shownCandidate, VersionStrip } from "./ComposerRewrite";
import { Flap } from "./Flap";
import { useComposer } from "./useComposer";
import type { RewriteKind } from "./useComposerRewrite";
import "./composer.css";

interface WheelPos {
  left: number;
  top: number;
  line: number;
  /** The span wraps onto more than one line, so the options open under it instead of over it. */
  below: boolean;
}

/**
 * The Composer: one surface for refining a short piece of text. The mirror
 * draws the text; a transparent textarea on top takes typing, caret and
 * selection. Select a word or phrase (or press Esc on one) and a wheel of
 * alternatives opens on it, set in the same type; up and down try each one in
 * place, Enter keeps it, Esc puts the words back. Clarify (⌥C), Shorten (⌥T)
 * and Structure rewrite the whole text in place, as a preview; hold ⌥ to see
 * the original. ⌥[ and ⌥] roll through saved versions.
 */
export function ComposerView() {
  const c = useComposer();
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
      const sel = surface?.querySelector(".composer-selspan");
      const rects = sel ? [...sel.getClientRects()] : [];
      const first = rects[0];
      const last = rects[rects.length - 1];
      if (!surface || !first || !last) return;
      const box = surface.getBoundingClientRect();
      const line = parseFloat(getComputedStyle(surface).lineHeight) || first.height;
      const below = last.top - first.top > line / 2;
      setWheelPos(
        below
          ? { left: 0, top: last.top + last.height / 2 + line / 2 - box.top, line, below }
          : { left: first.left - box.left, top: first.top + first.height / 2 - line / 2 - box.top, line, below },
      );
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
    // Place once per span, so trying a longer option doesn't drag the wheel.
  }, [c.span]);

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
  const active = c.preview + 1;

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
        <span className="composer-run">{renderMarked(c.text, marks, 0, c.span ? c.span.start : c.text.length)}</span>
        {c.span ? (
          <span className={["composer-selspan", tried ? "composer-selspan--tried" : ""].filter(Boolean).join(" ")}>
            {tried ? <Flap text={tried.text} /> : renderMarked(c.text, marks, c.span.start, c.span.end)}
          </span>
        ) : null}
        {c.span ? <span className="composer-run">{renderMarked(c.text, marks, c.span.end)}</span> : null}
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
                  className={["composer-wheel", wheelPos?.below ? "composer-wheel--below" : ""].filter(Boolean).join(" ")}
                  aria-label="Options"
                  style={
                    !wheelPos
                      ? { visibility: "hidden" }
                      : wheelPos.below
                        ? { left: wheelPos.left, top: wheelPos.top }
                        : { left: wheelPos.left, top: wheelPos.top, transform: `translateY(${-active * wheelPos.line}px)` }
                  }
                  onMouseDown={(e) => e.preventDefault()}
                >
                  <ol className="composer-wheel__rows">
                    <li
                      className={["composer-wheel__row", "composer-wheel__row--original", active === 0 ? "is-here" : ""].join(
                        " ",
                      )}
                    >
                      {c.span.text}
                    </li>
                    {c.options.map((option, i) => (
                      <li
                        key={`${option.text}-${i}`}
                        className={["composer-wheel__row", active === i + 1 ? "is-here" : ""].join(" ")}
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

          <div className="composer-below">
            <div className={["composer-actions", c.span ? "composer-actions--dim" : ""].filter(Boolean).join(" ")}>
              <button
                type="button"
                className="btn btn-compact btn-ghost"
                onClick={() => startRewrite("clarify")}
                disabled={!c.text.trim()}
              >
                Clarify
              </button>
              <button
                type="button"
                className="btn btn-compact btn-ghost"
                onClick={() => startRewrite("tighten")}
                disabled={!c.text.trim()}
              >
                Shorten
              </button>
              <button
                type="button"
                className="btn btn-compact btn-ghost"
                onClick={() => startRewrite("structure")}
                disabled={!c.text.trim()}
              >
                Structure
              </button>
            </div>
          </div>
        </div>
      </div>
      <aside className="composer-rail" aria-label="Composer tools">
        {c.rewrite ? (
          <RewriteBar
            rewrite={c.rewrite}
            onCycle={c.cycleCandidate}
            onRegenerate={c.regenerate}
            onRevert={c.dismissRewrite}
            onUse={c.applyRewrite}
          />
        ) : null}
        <VersionStrip versions={c.versions} versionAt={c.versionAt} onGo={c.goToVersion} />
      </aside>
    </div>
  );
}
