import { ChevronLeft, ChevronRight, RefreshCw, X } from "../ui/icons";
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
            <ChevronLeft size={14} aria-hidden />
          </button>
          <span className="composer-stepper__value">
            {rewrite.index + 1}/{count}
          </span>
          <button type="button" className="composer-stepper__btn" onClick={() => onCycle(1)} aria-label="Next version">
            <ChevronRight size={14} aria-hidden />
          </button>
        </span>
      ) : null}
      <button
        type="button"
        className="btn btn-compact btn-icon"
        onClick={onRegenerate}
        disabled={rewrite.loading}
        title="Another version"
        aria-label="Another version"
      >
        <RefreshCw size={16} strokeWidth={1.5} />
      </button>
      <button
        type="button"
        className="btn btn-compact btn-icon"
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

/** Saved versions as a stepper, ‹ 2/3 ›; ⌥[ and ⌥] step too. */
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
    <span className="composer-stepper" aria-label="Versions">
      <button
        type="button"
        className="composer-stepper__btn"
        onClick={() => onGo(versionAt - 1)}
        disabled={versionAt === 0}
        aria-label="Previous version (⌥[)"
        title="Previous version (⌥[)"
      >
        <ChevronLeft size={14} aria-hidden />
      </button>
      <span className="composer-stepper__value" title={current?.label}>
        {versionAt + 1}/{versions.length}
      </span>
      <button
        type="button"
        className="composer-stepper__btn"
        onClick={() => onGo(versionAt + 1)}
        disabled={versionAt === versions.length - 1}
        aria-label="Next version (⌥])"
        title="Next version (⌥])"
      >
        <ChevronRight size={14} aria-hidden />
      </button>
    </span>
  );
}
