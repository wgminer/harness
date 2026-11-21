import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { GridIcon } from "./GridIcon";
import { GRID_ICON_NAMES, type GridIconName } from "./gridIconGlyphs";
import {
  DEFAULT_GRID_ICON_STYLE,
  GRID_ICON_DIRECTIONS,
  GRID_ICON_RANGES,
  type GridIconCaps,
  type GridIconStyle,
} from "./gridIconStyle";
import { ICON_STUDIO_ENABLED, updateIconStudio, useIconStudio } from "./iconStudioStore";
import "./iconStudio.css";

type StudioTab = "tune" | "mood";

const PREVIEW_SIZES = [16, 20, 24, 32];
const MOOD_STRIP: GridIconName[] = ["chat", "note", "mic", "image", "search", "settings", "sparkles", "trash"];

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

function StudioSlider({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
  onReset,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (value: number) => void;
  onReset: () => void;
}) {
  return (
    <label className="icon-studio__row">
      <span className="icon-studio__label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={onReset}
      />
      <span className="icon-studio__value">
        {Number.isInteger(step) ? value : value.toFixed(2)}
        {unit ?? ""}
      </span>
    </label>
  );
}

function MoodBoard({ activeId, onPick }: { activeId: string | null; onPick: (id: string) => void }) {
  return (
    <div className="icon-studio__mood">
      {GRID_ICON_DIRECTIONS.map((direction) => (
        <button
          key={direction.id}
          type="button"
          className={`icon-studio__mood-row${activeId === direction.id ? " icon-studio__mood-row--on" : ""}`}
          onClick={() => onPick(direction.id)}
        >
          <span className="icon-studio__mood-name">{direction.name}</span>
          <span className="icon-studio__mood-strip">
            {MOOD_STRIP.map((name) => (
              <GridIcon key={name} name={name} size={20} style={direction.style} />
            ))}
          </span>
          <span className="icon-studio__mood-vibe">{direction.vibe}</span>
        </button>
      ))}
    </div>
  );
}

/** Dev jig: dial in the grid icon style. A tag on the middle of the right edge that opens a panel. */
export function IconStudio() {
  const { style, directionId, useInApp, open } = useIconStudio();
  const [tab, setTab] = useState<StudioTab>("tune");
  const [selected, setSelected] = useState<GridIconName>("mic");
  const [copied, setCopied] = useState(false);

  const patch = useCallback(
    (partial: Partial<GridIconStyle>) => updateIconStudio({ style: { ...style, ...partial }, directionId: null }),
    [style],
  );

  const pickDirection = useCallback((id: string) => {
    const direction = GRID_ICON_DIRECTIONS.find((d) => d.id === id);
    if (direction) updateIconStudio({ style: direction.style, directionId: id });
  }, []);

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

  const ranges = GRID_ICON_RANGES.filter((range) => !range.render || range.render === style.render);

  return createPortal(
    <aside className="icon-studio" aria-label="Icon studio">
      <header className="icon-studio__header">
        <div className="icon-studio__tabs" role="tablist" aria-label="Icon studio view">
          {(["tune", "mood"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`icon-studio__tab${tab === id ? " icon-studio__tab--on" : ""}`}
              onClick={() => setTab(id)}
            >
              {id === "tune" ? "Tune" : "Mood board"}
            </button>
          ))}
        </div>
        <button type="button" className="icon-studio__link" onClick={() => updateIconStudio({ open: false })}>
          Hide
        </button>
      </header>

      {tab === "mood" ? (
        <MoodBoard
          activeId={directionId}
          onPick={(id) => {
            pickDirection(id);
            setTab("tune");
          }}
        />
      ) : (
        <>
          <div className="icon-studio__chips" role="radiogroup" aria-label="Direction">
            {GRID_ICON_DIRECTIONS.map((direction) => (
              <button
                key={direction.id}
                type="button"
                role="radio"
                aria-checked={directionId === direction.id}
                className={`icon-studio__chip${directionId === direction.id ? " icon-studio__chip--on" : ""}`}
                onClick={() => pickDirection(direction.id)}
              >
                {direction.name}
              </button>
            ))}
          </div>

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
              <span className="icon-studio__label">Render</span>
              <div className="icon-studio__segmented" role="radiogroup" aria-label="Render">
                {(["stroke", "pixel"] as const).map((render) => (
                  <button
                    key={render}
                    type="button"
                    role="radio"
                    aria-checked={style.render === render}
                    className={style.render === render ? "is-on" : undefined}
                    onClick={() => patch({ render })}
                  >
                    {render === "stroke" ? "Stroke" : "Pixel"}
                  </button>
                ))}
              </div>
            </div>
            {style.render === "stroke" ? (
              <div className="icon-studio__row icon-studio__row--pair">
                <span className="icon-studio__label">Ends</span>
                <div className="icon-studio__segmented" role="radiogroup" aria-label="Line ends">
                  {(["round", "square", "butt"] as GridIconCaps[]).map((caps) => (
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
            ) : null}
            {ranges.map((range) => (
              <StudioSlider
                key={range.key}
                label={range.label}
                value={style[range.key]}
                min={range.min}
                max={range.max}
                step={range.step}
                unit={range.unit}
                onChange={(value) => patch({ [range.key]: value })}
                onReset={() => patch({ [range.key]: DEFAULT_GRID_ICON_STYLE[range.key] })}
              />
            ))}
            <div className="icon-studio__toggles">
              <label>
                <input type="checkbox" checked={style.accent} onChange={(e) => patch({ accent: e.target.checked })} />
                Accent color
              </label>
              <label>
                <input type="checkbox" checked={style.garnish} onChange={(e) => patch({ garnish: e.target.checked })} />
                Garnish
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={useInApp}
                  onChange={(e) => updateIconStudio({ useInApp: e.target.checked })}
                />
                Use in titlebar
              </label>
            </div>
          </div>

          <footer className="icon-studio__footer">
            <button
              type="button"
              className="icon-studio__link"
              onClick={() => updateIconStudio({ style: DEFAULT_GRID_ICON_STYLE, directionId: "soft" })}
            >
              Reset
            </button>
            <button type="button" className="icon-studio__link" onClick={() => void copyStyle()}>
              {copied ? "Copied" : "Copy style"}
            </button>
          </footer>
        </>
      )}
    </aside>,
    document.body,
  );
}
