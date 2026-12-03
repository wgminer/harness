import { describe, expect, it } from "vitest";
import type { DictationStep, DictationTiming } from "../../shared/desktopAPI";
import { dictationTimeline, formatDuration, summarizeTimings, timeToPaste } from "./dictationTimeline";

function step(name: string, startMs: number, durationMs: number): DictationStep {
  return { name, startMs, durationMs, outcome: "ok" };
}

function timing(partial: Partial<DictationTiming>): DictationTiming {
  return { id: "d", startedAt: 0, steps: [], ...partial };
}

describe("dictationTimeline", () => {
  it("scales bars to time to paste and moves later steps out", () => {
    const t = dictationTimeline(
      timing({
        readyMs: 2100,
        steps: [
          step("Title", 2100, 2000),
          step("Transcribe", 0, 1000),
          step("Cleanup", 1000, 1000),
          step("Paste", 2000, 50),
          step("Reply action", 2100, 1000),
        ],
      }),
    );
    expect(t.pasteMs).toBe(2050);
    expect(t.spanMs).toBe(2050);
    expect(t.rows.map((r) => r.step.name)).toEqual(["Transcribe", "Cleanup", "Paste"]);
    expect(t.after.map((s) => s.name)).toEqual(["Title", "Reply action"]);
  });

  it("keeps tiny bars visible and inside the track", () => {
    const t = dictationTimeline(timing({ readyMs: 10_000, steps: [step("Paste", 9_999, 1)] }));
    expect(t.rows[0].widthPct).toBeGreaterThan(0);
    expect(t.rows[0].leftPct + t.rows[0].widthPct).toBeLessThanOrEqual(100);
  });

  it("shows every step for an unfinished dictation", () => {
    const t = dictationTimeline(timing({ steps: [step("Transcribe", 0, 500)] }));
    expect(t.pasteMs).toBeNull();
    expect(t.rows).toHaveLength(1);
  });
});

describe("timeToPaste", () => {
  it("falls back to the ready mark without a Paste step", () => {
    expect(timeToPaste(timing({ readyMs: 1200 }))).toBe(1200);
  });
});

describe("summarizeTimings", () => {
  it("averages time to paste and each step, skipping unfinished takes", () => {
    const s = summarizeTimings([
      timing({ readyMs: 1000, steps: [step("Transcribe", 0, 600), step("Title", 1000, 400)] }),
      timing({ readyMs: 2000, steps: [step("Transcribe", 0, 800), step("Cleanup", 800, 900)] }),
      timing({ steps: [step("Transcribe", 0, 5000)] }),
    ]);
    expect(s.count).toBe(2);
    expect(s.avgPasteMs).toBe(1500);
    expect(s.before).toEqual([
      { name: "Transcribe", avgMs: 700, count: 2 },
      { name: "Cleanup", avgMs: 900, count: 1 },
    ]);
    expect(s.after).toEqual([{ name: "Title", avgMs: 400, count: 1 }]);
  });
});

describe("formatDuration", () => {
  it("uses milliseconds under a second and two decimals under ten", () => {
    expect(formatDuration(42.4)).toBe("42 ms");
    expect(formatDuration(1234)).toBe("1.23s");
    expect(formatDuration(12_600)).toBe("12.6s");
  });
});
