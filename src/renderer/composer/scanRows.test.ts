import { describe, expect, it } from "vitest";
import { SCAN_TRAIL, scanRows, scanTiming } from "./scanRows";

const box = (left: number, top: number, width: number, height = 16) => ({ left, top, width, height });

describe("scanRows", () => {
  it("joins styled runs on one line and keeps lines apart", () => {
    expect(scanRows([box(0, 0, 50), box(50, 1, 30), box(0, 24, 40)])).toEqual([box(0, 0, 80, 17), box(0, 24, 40)]);
  });

  it("skips the empty boxes of blank lines and the trailing zero-width character", () => {
    expect(scanRows([box(0, 0, 50), box(0, 24, 0), box(0, 48, 20)])).toEqual([box(0, 0, 50), box(0, 48, 20)]);
  });
});

describe("scanTiming", () => {
  it("starts each row when the light reaches the end of the one above", () => {
    const { spans } = scanTiming([box(0, 0, 300), box(0, 24, 100)]);
    const length = 400 + SCAN_TRAIL;
    expect(spans[0]).toEqual({ start: 0, end: (300 + SCAN_TRAIL) / length });
    expect(spans[1]).toEqual({ start: 300 / length, end: 1 });
  });
});
