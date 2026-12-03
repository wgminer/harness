import { useEffect, useState } from "react";
import type { DictationStep, DictationTiming } from "../../shared/desktopAPI";
import { formatMediumTimestamp } from "../../shared/formatMediumTimestamp";
import { SettingsNote, SettingsPanelBlock } from "./SettingsPanel";
import {
  dictationTimeline,
  formatDuration,
  stepLabel,
  summarizeTimings,
  type StepAverage,
} from "./dictationTimeline";

/** How many of the kept timings Settings shows. */
const SHOWN_TIMINGS = 5;
/** How many recent dictations the averages cover. */
const AVERAGED_TIMINGS = 10;

function afterPasteText(steps: DictationStep[]): string {
  return steps.map((s) => `${stepLabel(s.name)} ${formatDuration(s.durationMs)}`).join(" · ");
}

function StepAverages({ steps, muted }: { steps: StepAverage[]; muted?: boolean }) {
  return (
    <dl className={`dictation-summary__steps${muted ? " dictation-summary__steps--muted" : ""}`}>
      {steps.map((s) => (
        <div key={s.name} className="dictation-summary__step">
          <dt>{stepLabel(s.name)}</dt>
          <dd>{formatDuration(s.avgMs)}</dd>
        </div>
      ))}
    </dl>
  );
}

function DictationSummary({ timings }: { timings: DictationTiming[] }) {
  const summary = summarizeTimings(timings.slice(0, AVERAGED_TIMINGS));
  if (summary.avgPasteMs == null) return null;
  return (
    <div className="dictation-summary" data-testid="dictation-timing-summary">
      <div className="dictation-summary__headline">
        <span className="dictation-summary__value">{formatDuration(summary.avgPasteMs)}</span>
        <span className="dictation-summary__caption">
          Average time to paste, last {summary.count} {summary.count === 1 ? "dictation" : "dictations"}
        </span>
      </div>
      <StepAverages steps={summary.before} />
      {summary.after.length > 0 ? (
        <div className="dictation-summary__after">
          <span className="dictation-summary__caption">After paste</span>
          <StepAverages steps={summary.after} muted />
        </div>
      ) : null}
    </div>
  );
}

function DictationTimingCard({ timing }: { timing: DictationTiming }) {
  const timeline = dictationTimeline(timing);
  const detail = [
    formatMediumTimestamp(timing.startedAt),
    timing.audioMs != null ? `${formatDuration(timing.audioMs)} of audio` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="dictation-timing">
      <div className="dictation-timing__header">
        <span className="dictation-timing__paste">
          {timeline.pasteMs != null ? `${formatDuration(timeline.pasteMs)} to paste` : "Did not finish"}
        </span>
        <span className="dictation-timing__detail">{detail}</span>
      </div>
      <div className="dictation-timing__rows">
        {timeline.rows.map((row, i) => (
          <div key={i} className="dictation-timing__row">
            <span className="dictation-timing__label" title={row.step.detail}>
              {stepLabel(row.step.name)}
            </span>
            <span className="dictation-timing__duration">
              {formatDuration(row.step.durationMs)}
              {row.step.outcome !== "ok" ? ` ${row.step.outcome}` : ""}
            </span>
            <div className="dictation-timing__track">
              <div
                className="dictation-timing__bar"
                data-outcome={row.step.outcome}
                style={{ left: `${row.leftPct}%`, width: `${row.widthPct}%` }}
              />
            </div>
          </div>
        ))}
      </div>
      {timeline.after.length > 0 ? (
        <div className="dictation-timing__after">After paste: {afterPasteText(timeline.after)}</div>
      ) : null}
    </div>
  );
}

/** Average time to paste, then step-by-step timing for the last few dictations. */
export function DictationTimingBody() {
  const [timings, setTimings] = useState<DictationTiming[] | null>(null);

  useEffect(() => {
    void window.harness.recording
      .listDictationTimings()
      .then(setTimings)
      .catch(() => setTimings([]));
  }, []);

  if (!timings) return null;
  if (timings.length === 0) {
    return (
      <SettingsPanelBlock>
        <SettingsNote>No dictations recorded yet.</SettingsNote>
      </SettingsPanelBlock>
    );
  }
  return (
    <>
      <DictationSummary timings={timings} />
      {timings.slice(0, SHOWN_TIMINGS).map((t) => (
        <DictationTimingCard key={t.id} timing={t} />
      ))}
    </>
  );
}
