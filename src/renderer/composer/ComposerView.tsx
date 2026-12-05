import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { countComposerWords } from "./composerText";
import { Flap } from "./Flap";
import { useComposer } from "./useComposer";
import "./composer.css";

interface WheelPos {
  left: number;
  top: number;
  line: number;
}

/**
 * The Composer: one surface for refining a short piece of text. The mirror
 * draws the text; a transparent textarea on top takes typing, caret and
 * selection. Select a word or phrase (or press Esc on one) and a wheel of
 * alternatives opens on it, set in the same type; up and down try each one in
 * place, Enter keeps it, Esc puts the words back.
 */
export function ComposerView() {
  const c = useComposer();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [wheelPos, setWheelPos] = useState<WheelPos | null>(null);
  const tried = c.span && c.preview >= 0 ? c.options[c.preview] : null;

  useLayoutEffect(() => {
    if (!c.span) {
      setWheelPos(null);
      return;
    }
    const place = () => {
      const surface = surfaceRef.current;
      const sel = surface?.querySelector(".composer-selspan");
      const first = sel?.getClientRects()[0];
      if (!surface || !first) return;
      const box = surface.getBoundingClientRect();
      const line = parseFloat(getComputedStyle(surface).lineHeight) || first.height;
      setWheelPos({
        left: first.left - box.left,
        top: first.top + first.height / 2 - line / 2 - box.top,
        line,
      });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
    // Place once per span, so trying a longer option doesn't drag the wheel.
  }, [c.span]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!c.span) {
      if (e.key === "Escape" && c.openAtSelection()) e.preventDefault();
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

  const onMouseUp = () => {
    const area = c.areaRef.current;
    if (!area) return;
    if (area.selectionStart !== area.selectionEnd) c.openAtSelection();
    else if (c.span) c.close();
  };

  const before = c.span ? c.text.slice(0, c.span.start) : c.text;
  const after = c.span ? c.text.slice(c.span.end) : "";
  const active = c.preview + 1;
  const words = countComposerWords(c.text);

  return (
    <div className="workspace-page composer-page" data-testid="composer">
      <div className="composer-scroll">
        <div className="composer-column">
          <div
            ref={surfaceRef}
            className={["composer-surface", c.span ? "composer-surface--open" : ""].filter(Boolean).join(" ")}
          >
            <div className="composer-mirror" aria-hidden="true">
              <span className="composer-run">{before}</span>
              {c.span ? (
                <span className={["composer-selspan", tried ? "composer-selspan--tried" : ""].filter(Boolean).join(" ")}>
                  {tried ? <Flap text={tried.text} /> : c.span.text}
                </span>
              ) : null}
              <span className="composer-run">{after}</span>
              {"​"}
            </div>
            <textarea
              ref={c.areaRef}
              className="composer-area"
              value={c.text}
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
                style={
                  wheelPos
                    ? { left: wheelPos.left, top: wheelPos.top, transform: `translateY(${-active * wheelPos.line}px)` }
                    : { visibility: "hidden" }
                }
                onMouseDown={(e) => e.preventDefault()}
              >
                <ol className="composer-wheel__rows">
                  <li className={["composer-wheel__row", "composer-wheel__row--original", active === 0 ? "is-here" : ""].join(" ")}>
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
                        <li key={`skeleton-${i}`} className="composer-wheel__row composer-wheel__row--skeleton" aria-hidden="true">
                          <span className="composer-wheel__bar" style={{ width: `${3 + ((i * 37) % 4)}em`, animationDelay: `${i * 80}ms` }} />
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

          <div className="composer-below">
            <div className="composer-footer">
              <span className="composer-count">
                {words} word{words === 1 ? "" : "s"}
              </span>
              <button
                type="button"
                className="btn btn-compact btn-ghost"
                onClick={() => void c.runTighten()}
                disabled={c.tighten.status === "loading" || !c.text.trim()}
              >
                {c.tighten.status === "loading" ? "Tightening…" : "Tighten"}
              </button>
            </div>

            {c.tighten.text != null ? (
              <section className="composer-suggestion" aria-label="Tighter version">
                <p className="composer-suggestion__text">{c.tighten.text}</p>
                <div className="composer-suggestion__bar">
                  <span className="composer-count">
                    {words} → {countComposerWords(c.tighten.text)} words
                  </span>
                  <button type="button" className="btn btn-compact btn-ghost" onClick={c.dismissTighten}>
                    Dismiss
                  </button>
                  <button type="button" className="btn btn-compact btn-primary" onClick={c.applyTightened}>
                    Use it
                  </button>
                </div>
              </section>
            ) : null}
            {c.tighten.error ? <p className="composer-suggestion__error">{c.tighten.error}</p> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
