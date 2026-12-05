import { useMemo } from "react";
import { RefreshCw, X } from "../ui/icons";
import { countWords } from "../../shared/wordCount";
import { isListMode, type NoteRefine, type RefineMode } from "./useNoteRefine";

const TITLES: Record<RefineMode, string> = {
  alternatives: "Alternatives",
  tighten: "Tighten",
  voice: "Voice edit",
  prompt: "Rewrite",
  spell: "Spelling & grammar",
};

const LOADING_LABELS: Record<RefineMode, string> = {
  alternatives: "Finding words…",
  tighten: "Tightening…",
  voice: "Working…",
  prompt: "Generating…",
  spell: "Checking…",
};

/** Keep focus in the editor's selection when a panel button is pressed. */
const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();

export function NoteRefinePanel({ refine }: { refine: NoteRefine }) {
  const { mode, status, options, activeIndex, target, position } = refine;
  const loading = status.kind === "loading";
  const list = isListMode(mode);
  const proposal = options[0];
  const hasProposal = !list && proposal != null && proposal.text.trim().length > 0;
  const beforeWords = target ? countWords(target.text) : 0;

  const proposalRows = useMemo(() => {
    const source = (proposal?.text ?? "").replace(/\r/g, "");
    if (!source) return 3;
    const estimated = source
      .split("\n")
      .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 48)), 0);
    return Math.max(3, Math.min(12, estimated));
  }, [proposal?.text]);

  const onListKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      refine.moveActive(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      refine.apply();
    } else if (e.key === "Escape") {
      e.preventDefault();
      refine.dismiss();
    } else if (/^[1-9]$/.test(e.key) && Number(e.key) <= options.length) {
      e.preventDefault();
      refine.apply(Number(e.key) - 1);
    }
  };

  return (
    <section
      ref={refine.panelRef}
      className={`notes-aside-panel notes-aside-panel--floating refine-panel refine-panel--${mode}`}
      aria-label={TITLES[mode]}
      style={{ top: `${position.top}px`, left: `${position.left}px`, width: `${position.width}px` }}
    >
      <div className="notes-aside-panel__header">
        <h3 className="notes-aside-panel__title">{TITLES[mode]}</h3>
        <button
          type="button"
          className="btn btn-icon-sm notes-aside-panel__close"
          onMouseDown={keepFocus}
          onClick={refine.dismiss}
          aria-label="Close"
          title="Close"
        >
          <X size={12} />
        </button>
      </div>
      <div className="notes-aside-panel__body">
        {mode === "voice" && refine.spokenText ? (
          <p className="refine-panel__spoken">“{refine.spokenText}”</p>
        ) : null}
        {mode === "prompt" ? (
          <div className="notes-aside-panel__field">
            <textarea
              ref={refine.promptRef}
              className="notes-aside-panel__textarea"
              value={refine.prompt}
              onChange={(e) => refine.setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  refine.dismiss();
                  return;
                }
                const hasModifier = e.shiftKey || e.ctrlKey || e.metaKey || e.altKey;
                if (e.nativeEvent.isComposing || e.repeat) return;
                if (e.key === "Enter" && !hasModifier) {
                  e.preventDefault();
                  if (!loading) refine.regenerate();
                }
              }}
              rows={3}
              placeholder="Describe your change"
              disabled={loading}
            />
          </div>
        ) : null}
        {list ? (
          <div
            ref={refine.listRef}
            className="refine-panel__list"
            role="listbox"
            tabIndex={0}
            aria-label={TITLES[mode]}
            aria-activedescendant={options.length ? `refine-option-${activeIndex}` : undefined}
            aria-busy={loading}
            onKeyDown={onListKeyDown}
          >
            {options.map((option, index) => {
              const words = countWords(option.text);
              return (
                <div
                  key={`${index}:${option.label ?? ""}`}
                  id={`refine-option-${index}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  className={`refine-panel__option${index === activeIndex ? " refine-panel__option--active" : ""}`}
                  onMouseEnter={() => refine.setActiveIndex(index)}
                  onMouseDown={keepFocus}
                  onClick={() => refine.apply(index)}
                >
                  <span className="refine-panel__option-text">{option.text}</span>
                  {mode === "tighten" ? (
                    <span className="refine-panel__option-meta">
                      {option.label ? `${option.label} · ` : ""}
                      {beforeWords} → {words} words
                    </span>
                  ) : null}
                </div>
              );
            })}
            {loading && options.length === 0 ? (
              <p className="refine-panel__status">
                {refine.comparing ? "Asking each provider…" : LOADING_LABELS[mode]}
              </p>
            ) : null}
          </div>
        ) : null}
        {hasProposal ? (
          <div className="notes-aside-panel__field">
            <label className="notes-aside-panel__label" htmlFor="refine-proposal">
              Proposal
            </label>
            <textarea
              id="refine-proposal"
              className="notes-aside-panel__textarea notes-aside-panel__textarea--output"
              value={proposal.text}
              onChange={(e) => refine.setOptionText(0, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  refine.dismiss();
                } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  refine.apply(0);
                }
              }}
              rows={proposalRows}
            />
          </div>
        ) : null}
        {!list && !hasProposal && loading && mode !== "prompt" ? (
          <p className="refine-panel__status">{LOADING_LABELS[mode]}</p>
        ) : null}
        {status.kind === "error" ? <p className="notes-aside-panel__error">{status.message}</p> : null}
      </div>
      <div className="notes-aside-panel__footer">
        {list ? (
          <>
            <span className="refine-panel__hint">↑↓ choose · ↵ use · esc close</span>
            {mode === "tighten" && !refine.comparing ? (
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onMouseDown={keepFocus}
                onClick={refine.compare}
                disabled={loading}
                title="One version from each provider with a key"
              >
                Compare
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-icon-sm"
              onMouseDown={keepFocus}
              onClick={refine.regenerate}
              disabled={loading}
              aria-label="Try again"
              title="Try again"
            >
              <RefreshCw size={12} className={loading ? "notes-aside-panel__regen-icon--spinning" : undefined} />
            </button>
          </>
        ) : hasProposal ? (
          <>
            <button type="button" className="btn btn-sm btn-outline" onMouseDown={keepFocus} onClick={refine.dismiss}>
              Discard
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onMouseDown={keepFocus}
              onClick={refine.regenerate}
              disabled={loading}
            >
              <RefreshCw size={12} className={loading ? "notes-aside-panel__regen-icon--spinning" : undefined} />
              Regenerate
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onMouseDown={keepFocus}
              onClick={() => refine.apply(0)}
              disabled={loading}
            >
              Apply
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn-sm btn-primary notes-aside-panel__footer-primary"
            onMouseDown={keepFocus}
            onClick={refine.regenerate}
            disabled={loading || (mode === "prompt" && !refine.prompt.trim())}
          >
            <RefreshCw size={12} className={loading ? "notes-aside-panel__regen-icon--spinning" : undefined} />
            {loading ? LOADING_LABELS[mode] : mode === "spell" ? "Check Spelling" : "Generate"}
          </button>
        )}
      </div>
    </section>
  );
}
