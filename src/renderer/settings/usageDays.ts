export interface UsageDay {
  /** Local midnight, epoch ms. */
  start: number;
  count: number;
}

export const USAGE_CHART_DAYS = 30;

/** Counts per local calendar day, oldest first, ending today. Days with nothing count 0. */
export function countByDay(timestamps: number[], now: number = Date.now(), days: number = USAGE_CHART_DAYS): UsageDay[] {
  const counts = new Map<number, number>();
  for (const ms of timestamps) {
    const start = new Date(ms).setHours(0, 0, 0, 0);
    counts.set(start, (counts.get(start) ?? 0) + 1);
  }
  const today = new Date(now);
  return Array.from({ length: days }, (_, i) => {
    // Calendar arithmetic, so clock changes don't skip or repeat a day.
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1 - i)).getTime();
    return { start, count: counts.get(start) ?? 0 };
  });
}
