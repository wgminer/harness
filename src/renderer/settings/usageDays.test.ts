import { describe, expect, it } from "vitest";
import { countByDay } from "./usageDays";

const at = (month: number, day: number, hour = 12) => new Date(2026, month - 1, day, hour).getTime();

describe("countByDay", () => {
  it("buckets by local day, fills gaps, and ends today", () => {
    const days = countByDay([at(12, 19, 0), at(12, 19, 23), at(12, 17)], at(12, 19, 9), 3);
    expect(days).toEqual([
      { start: at(12, 17, 0), count: 1 },
      { start: at(12, 18, 0), count: 0 },
      { start: at(12, 19, 0), count: 2 },
    ]);
  });

  it("leaves out anything before the window", () => {
    const days = countByDay([at(11, 1)], at(12, 19));
    expect(days).toHaveLength(30);
    expect(days.every((d) => d.count === 0)).toBe(true);
  });

  it("keeps one entry per day across clock changes", () => {
    const days = countByDay([at(11, 1), at(3, 8)], at(11, 5), 300);
    expect(new Set(days.map((d) => new Date(d.start).toDateString())).size).toBe(300);
    expect(days.reduce((sum, d) => sum + d.count, 0)).toBe(2);
  });
});
