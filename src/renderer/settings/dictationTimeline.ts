import type { DictationStep, DictationTiming } from "../../shared/desktopAPI";

export interface TimelineRow {
  step: DictationStep;
  leftPct: number;
  widthPct: number;
}

export interface Timeline {
  /** Stop until the text landed: the Paste step's end, else the ready mark. Null if it never finished. */
  pasteMs: number | null;
  /** The bars cover stop until paste, so later work (title, suggested reply) can't squash them. */
  spanMs: number;
  rows: TimelineRow[];
  /** Steps that started once the text was already delivered. */
  after: DictationStep[];
}

const MIN_BAR_PCT = 0.75;

/** Step names as Settings shows them; the stored names stay as the desktop app writes them. */
const STEP_LABELS: Record<string, string> = {
  "Reply action": "Suggested reply",
};

export function stepLabel(name: string): string {
  return STEP_LABELS[name] ?? name;
}

/** Milliseconds under a second, two decimals under ten, one above. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(2)}s`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function timeToPaste(timing: DictationTiming): number | null {
  const paste = timing.steps.find((s) => s.name === "Paste" && s.outcome === "ok");
  if (paste) return paste.startMs + paste.durationMs;
  return timing.readyMs ?? null;
}

export function dictationTimeline(timing: DictationTiming): Timeline {
  const pasteMs = timeToPaste(timing);
  const steps = [...timing.steps].sort((a, b) => a.startMs - b.startMs);
  const before = pasteMs == null ? steps : steps.filter((s) => s.startMs < pasteMs);
  const after = pasteMs == null ? [] : steps.filter((s) => s.startMs >= pasteMs);
  const spanMs = Math.max(1, pasteMs ?? Math.max(0, ...before.map((s) => s.startMs + s.durationMs)));
  const pct = (ms: number) => (ms / spanMs) * 100;
  return {
    pasteMs,
    spanMs,
    after,
    rows: before.map((step) => {
      const leftPct = Math.min(pct(step.startMs), 100 - MIN_BAR_PCT);
      return {
        step,
        leftPct,
        widthPct: Math.min(Math.max(pct(step.durationMs), MIN_BAR_PCT), 100 - leftPct),
      };
    }),
  };
}

export interface StepAverage {
  name: string;
  avgMs: number;
  count: number;
}

export interface TimingSummary {
  /** Dictations that finished and count toward the averages. */
  count: number;
  avgPasteMs: number | null;
  /** Per step, in the order the steps usually run. */
  before: StepAverage[];
  after: StepAverage[];
}

/** Averages over finished dictations: time to paste, and each step that ran. */
export function summarizeTimings(timings: DictationTiming[]): TimingSummary {
  const finished = timings
    .map((t) => ({ t, line: dictationTimeline(t) }))
    .filter(({ line }) => line.pasteMs != null);

  const collect = (pick: (line: Timeline) => DictationStep[]) => {
    const byName = new Map<string, { total: number; count: number; startTotal: number }>();
    for (const { line } of finished) {
      for (const step of pick(line)) {
        if (step.outcome !== "ok") continue;
        const entry = byName.get(step.name) ?? { total: 0, count: 0, startTotal: 0 };
        entry.startTotal += step.startMs;
        entry.total += step.durationMs;
        entry.count += 1;
        byName.set(step.name, entry);
      }
    }
    return [...byName.entries()]
      .sort((a, b) => a[1].startTotal / a[1].count - b[1].startTotal / b[1].count)
      .map(([name, e]) => ({ name, avgMs: e.total / e.count, count: e.count }));
  };

  const pasteTotal = finished.reduce((sum, { line }) => sum + (line.pasteMs ?? 0), 0);
  return {
    count: finished.length,
    avgPasteMs: finished.length > 0 ? pasteTotal / finished.length : null,
    before: collect((line) => line.rows.map((r) => r.step)),
    after: collect((line) => line.after),
  };
}
