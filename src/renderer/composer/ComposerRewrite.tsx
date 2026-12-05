import { useState } from "react";
import { countComposerWords, diffWords } from "./composerText";
import { REWRITE_LABELS, type ComposerRewrite, type ComposerVersion } from "./useComposerRewrite";

/** How a whole-text rewrite is previewed before it is used. */
export type RewritePreviewStyle = "below" | "diff" | "inplace" | "side";

export const PREVIEW_STYLES: { value: RewritePreviewStyle; label: string; hint: string }[] = [
  { value: "below", label: "Below", hint: "The new version under the text" },
  { value: "diff", label: "Diff", hint: "Cuts struck through, additions marked, in the text" },
  { value: "inplace", label: "In place", hint: "The new version replaces the text; hold ⌥ to see the original" },
  { value: "side", label: "Side by side", hint: "Original and new version in two columns" },
];

const PREVIEW_STYLE_KEY = "harness.composer.preview-style";

export function loadPreviewStyle(): RewritePreviewStyle {
  try {
    const stored = window.localStorage.getItem(PREVIEW_STYLE_KEY);
    if (PREVIEW_STYLES.some((s) => s.value === stored)) return stored as RewritePreviewStyle;
  } catch {
    // Fall through to the default.
  }
  return "diff";
}

export function savePreviewStyle(style: RewritePreviewStyle) {
  try {
    window.localStorage.setItem(PREVIEW_STYLE_KEY, style);
  } catch {
    // Not saved; the choice still holds for this visit.
  }
}

/** The rewrite showing, or null while the first version is on its way. */
export function shownCandidate(rewrite: ComposerRewrite | null): string | null {
  return rewrite?.candidates[rewrite.index] ?? null;
}

/** Original and new version as one text: cuts struck through, additions marked. */
export function DiffText({ before, after }: { before: string; after: string }) {
  return (
    <>
      {diffWords(before, after).map((part, i) =>
        part.kind === "same" ? (
          <span key={i}>{part.text}</span>
        ) : (
          <span key={i} className={`composer-diff composer-diff--${part.kind}`}>
            {part.text}
          </span>
        ),
      )}
    </>
  );
}

function Key({ children }: { children: string }) {
  return <kbd className="composer-kbd">{children}</kbd>;
}

/** Controls for a rewrite being previewed: versions, regenerate, revert, use. */
export function RewriteBar({
  rewrite,
  onCycle,
  onRegenerate,
  onRevert,
  onUse,
}: {
  rewrite: ComposerRewrite;
  onCycle: (delta: number) => void;
  onRegenerate: () => void;
  onRevert: () => void;
  onUse: () => void;
}) {
  const label = REWRITE_LABELS[rewrite.kind];
  const shown = shownCandidate(rewrite);
  const count = rewrite.candidates.length;
  return (
    <div className="composer-rewrite-bar" role="group" aria-label={`${label.verb} preview`}>
      <span className="composer-rewrite-bar__title">
        {rewrite.loading ? `${label.busy}…` : label.done}
        {shown != null ? (
          <span className="composer-count">
            {" "}
            {countComposerWords(rewrite.source)} → {countComposerWords(shown)} words
          </span>
        ) : null}
      </span>
      {count > 1 ? (
        <span className="composer-stepper" aria-label="Versions">
          <button type="button" className="composer-stepper__btn" onClick={() => onCycle(-1)} aria-label="Previous version">
            ‹
          </button>
          <span className="composer-stepper__value">
            {rewrite.index + 1}/{count}
          </span>
          <button type="button" className="composer-stepper__btn" onClick={() => onCycle(1)} aria-label="Next version">
            ›
          </button>
        </span>
      ) : null}
      <button type="button" className="btn btn-compact btn-ghost" onClick={onRegenerate} disabled={rewrite.loading}>
        Another <Key>⌥R</Key>
      </button>
      <button type="button" className="btn btn-compact btn-ghost" onClick={onRevert}>
        Revert <Key>esc</Key>
      </button>
      <button type="button" className="btn btn-compact btn-primary" onClick={onUse} disabled={shown == null}>
        Use it <Key>⌘↵</Key>
      </button>
      {rewrite.error ? <p className="composer-rewrite-bar__error">{rewrite.error}</p> : null}
    </div>
  );
}

/** Saved versions as a row of ticks; click one, or ⌥[ and ⌥], to roll the text to it. */
export function VersionStrip({
  versions,
  versionAt,
  onGo,
}: {
  versions: ComposerVersion[];
  versionAt: number;
  onGo: (index: number) => void;
}) {
  if (versions.length < 2) return null;
  const current = versions[versionAt];
  return (
    <div className="composer-versions" aria-label="Versions">
      <button
        type="button"
        className="composer-stepper__btn"
        onClick={() => onGo(versionAt - 1)}
        disabled={versionAt === 0}
        aria-label="Previous version (⌥[)"
        title="Previous version (⌥[)"
      >
        ‹
      </button>
      <span className="composer-versions__ticks">
        {versions.map((v, i) => (
          <button
            key={i}
            type="button"
            className={`composer-versions__tick${i === versionAt ? " is-current" : ""}`}
            onClick={() => onGo(i)}
            title={`${i + 1}. ${v.label}`}
            aria-label={`Version ${i + 1}: ${v.label}`}
          />
        ))}
      </span>
      <button
        type="button"
        className="composer-stepper__btn"
        onClick={() => onGo(versionAt + 1)}
        disabled={versionAt === versions.length - 1}
        aria-label="Next version (⌥])"
        title="Next version (⌥])"
      >
        ›
      </button>
      <span className="composer-versions__label">{current?.label}</span>
    </div>
  );
}

/** Design jig: a small tag on the right edge that switches the rewrite preview style. */
export function PreviewStyleJig({
  value,
  onChange,
}: {
  value: RewritePreviewStyle;
  onChange: (style: RewritePreviewStyle) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = PREVIEW_STYLES.find((s) => s.value === value);
  return (
    <div className={`composer-jig${open ? " is-open" : ""}`}>
      <button type="button" className="composer-jig__tag" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        Preview · {current?.label}
      </button>
      {open ? (
        <ul className="composer-jig__list" role="listbox" aria-label="Rewrite preview style">
          {PREVIEW_STYLES.map((s) => (
            <li key={s.value}>
              <button
                type="button"
                role="option"
                aria-selected={s.value === value}
                className={`composer-jig__option${s.value === value ? " is-current" : ""}`}
                onClick={() => {
                  onChange(s.value);
                  setOpen(false);
                }}
              >
                <span className="composer-jig__option-label">{s.label}</span>
                <span className="composer-jig__option-hint">{s.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
