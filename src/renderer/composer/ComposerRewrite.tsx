import { RefreshCw, X } from "../ui/icons";
import { REWRITE_LABELS, type ComposerRewrite, type ComposerVersion } from "./useComposerRewrite";

/** The rewrite showing, or null while the first version is on its way. */
export function shownCandidate(rewrite: ComposerRewrite | null): string | null {
  return rewrite?.candidates[rewrite.index] ?? null;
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
      <button
        type="button"
        className="btn btn-outline btn-compact btn-icon"
        onClick={onRegenerate}
        disabled={rewrite.loading}
        title="Another version"
        aria-label="Another version"
      >
        <RefreshCw size={16} strokeWidth={1.5} />
      </button>
      <button
        type="button"
        className="btn btn-outline btn-compact btn-icon"
        onClick={onRevert}
        title="Revert"
        aria-label="Revert"
      >
        <X size={16} strokeWidth={1.5} />
      </button>
      <button type="button" className="btn btn-compact btn-primary" onClick={onUse} disabled={shown == null}>
        Keep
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
