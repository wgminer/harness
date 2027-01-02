import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SIDEBAR_DEFAULT_PX, clampSidebarWidth } from "./useSidebarWidth";

describe("sidebar width", () => {
  it("stays usable, and leaves half the window for the main area", () => {
    expect(clampSidebarWidth(50, 1400)).toBe(200);
    expect(clampSidebarWidth(900, 1400)).toBe(480);
    expect(clampSidebarWidth(900, 800)).toBe(400);
  });

  it("defaults to the width in base.css", () => {
    const css = readFileSync("src/renderer/base.css", "utf8");
    const grid = Number(css.match(/--grid: (\d+)px/)?.[1]);
    const units = Number(css.match(/--sidebar-width: calc\(var\(--grid\) \* (\d+)\)/)?.[1]);
    expect(grid * units).toBe(SIDEBAR_DEFAULT_PX);
  });
});
