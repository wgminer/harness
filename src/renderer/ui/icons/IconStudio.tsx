import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { GridIcon } from "./GridIcon";
import { GRID_ICON_NAMES, type GridIconName } from "./gridIconGlyphs";
import { DEFAULT_GRID_ICON_STYLE, GRID_ICON_RANGES, type GridIconCaps, type GridIconStyle } from "./gridIconStyle";
import { ICON_STUDIO_ENABLED, updateIconStudio, useIconStudio } from "./iconStudioStore";
import "./iconStudio.css";

const PREVIEW_SIZES = [16, 20, 24, 32];

/** 16 x 16 guide lines plus the 2..14 keyline square and a 6-unit circle, under the big preview. */
function GridGuides() {
  const lines = Array.from({ length: 17 }, (_, i) => i);
  return (
    <svg className="icon-studio__guides" viewBox="0 0 16 16" aria-hidden>
      {lines.map((i) => (
        <g key={i} className={i % 4 === 0 ? "icon-studio__guide--major" : undefined}>
          <line x1={i} y1={0} x2={i} y2={16} />
          <line x1={0} y1={i} x2={16} y2={i} />
        </g>
      ))}
      <rect className="icon-studio__keyline" x={2} y={2} width={12} height={12} />
      <circle className="icon-studio__keyline" cx={8} cy={8} r={6} />
    </svg>
  );
}

/** Dev jig: check glyphs on their grid and nudge Blueprint. A tag on the middle of the right edge. */
export function IconStudio() {
  const { style, open } = useIconStudio();
  const [selected, setSelected] = useState<GridIconName>("mic");
  const [copied, setCopied] = useState(false);

  const patch = useCallback(
    (partial: Partial<GridIconStyle>) => updateIconStudio({ style: { ...style, ...partial } }),
    [style],
  );

  const copyStyle = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(style, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  }, [style]);

  if (!ICON_STUDIO_ENABLED) return null;

  if (!open) {
    return createPortal(
      <button type="button" className="icon-studio-tab" onClick={() => updateIconStudio({ open: true })}>
        <GridIcon name="sparkles" size={14} />
        Icons
      </button>,
      document.body,
    );
  }

  return createPortal(
    <aside className="icon-studio" aria-label="Icon studio">
      <header className="icon-studio__header">
        <h2 className="icon-studio__title">Blueprint icons</h2>
        <button type="button" className="icon-studio__link" onClick={() => updateIconStudio({ open: false })}>
          Hide
        </button>
      </header>

      <div className="icon-studio__stage">
        <div className="icon-studio__preview">
          <GridGuides />
          <GridIcon name={selected} size={144} />
        </div>
        <div className="icon-studio__sizes">
          {PREVIEW_SIZES.map((size) => (
            <span key={size} className="icon-studio__size">
              <GridIcon name={selected} size={size} />
              <span className="icon-studio__size-label">{size}</span>
            </span>
          ))}
          <span className="icon-studio__name">{selected}</span>
        </div>
      </div>

      <div className="icon-studio__sheet" role="listbox" aria-label="Icons">
        {GRID_ICON_NAMES.map((name) => (
          <button
            key={name}
            type="button"
            role="option"
            aria-selected={selected === name}
            title={name}
            className={`icon-studio__cell${selected === name ? " icon-studio__cell--on" : ""}`}
            onClick={() => setSelected(name)}
          >
            <GridIcon name={name} size={20} />
          </button>
        ))}
      </div>

      <div className="icon-studio__controls">
        <div className="icon-studio__row icon-studio__row--pair">
          <span className="icon-studio__label">Ends</span>
          <div className="icon-studio__segmented" role="radiogroup" aria-label="Line ends">
            {(["square", "round", "butt"] as GridIconCaps[]).map((caps) => (
              <button
                key={caps}
                type="button"
                role="radio"
                aria-checked={style.caps === caps}
                className={style.caps === caps ? "is-on" : undefined}
                onClick={() => patch({ caps })}
              >
                {caps === "round" ? "Round" : caps === "square" ? "Square" : "Flat"}
              </button>
            ))}
          </div>
        </div>
        {GRID_ICON_RANGES.map((range) => (
          <label key={range.key} className="icon-studio__row">
            <span className="icon-studio__label">{range.label}</span>
            <input
              type="range"
              min={range.min}
              max={range.max}
              step={range.step}
              value={style[range.key]}
              onChange={(e) => patch({ [range.key]: Number(e.target.value) })}
              onDoubleClick={() => patch({ [range.key]: DEFAULT_GRID_ICON_STYLE[range.key] })}
            />
            <span className="icon-studio__value">{style[range.key].toFixed(2)}</span>
          </label>
        ))}
      </div>

      <footer className="icon-studio__footer">
        <button type="button" className="icon-studio__link" onClick={() => updateIconStudio({ style: DEFAULT_GRID_ICON_STYLE })}>
          Reset
        </button>
        <button type="button" className="icon-studio__link" onClick={() => void copyStyle()}>
          {copied ? "Copied" : "Copy style"}
        </button>
      </footer>
    </aside>,
    document.body,
  );
}
