import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildGridIcon, gridIconSvg } from "./gridIconGeometry";
import { GRID_ICON_NAMES } from "./gridIconGlyphs";
import { DEFAULT_GRID_ICON_STYLE, normalizeGridIconStyle } from "./gridIconStyle";

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

describe("grid icons", () => {
  it("every icon draws something, with no NaN coordinates", () => {
    for (const name of GRID_ICON_NAMES) {
      const icon = buildGridIcon(name, DEFAULT_GRID_ICON_STYLE);
      expect(icon.paths.length + icon.dots.length, name).toBeGreaterThan(0);
      expect(gridIconSvg(name, DEFAULT_GRID_ICON_STYLE), name).not.toContain("NaN");
    }
  });

  it("mic cradle stays concentric with the capsule at any corner setting", () => {
    for (const roundness of [0, 0.5, 1]) {
      const { paths } = buildGridIcon("mic", normalizeGridIconStyle({ roundness }));
      const cradle = paths[1];
      // Capsule radius is 2 * roundness; the cradle is 2 units out, so its bottom corner radius is that plus 2.
      const r = 2 * roundness + 2;
      expect(cradle.startsWith("M4 6")).toBe(true);
      expect(cradle).toContain(`L${4 + r} 12`);
      expect(cradle.endsWith("L12 6")).toBe(true);
    }
  });

  it("normalize keeps known fields and drops bad ones", () => {
    const style = normalizeGridIconStyle({ weight: 2, caps: 4, roundness: "x" });
    expect(style.weight).toBe(2);
    expect(style.caps).toBe(DEFAULT_GRID_ICON_STYLE.caps);
    expect(style.roundness).toBe(DEFAULT_GRID_ICON_STYLE.roundness);
  });

  it("the renderer imports no lucide icons", () => {
    const root = path.resolve(__dirname, "../..");
    const needle = ["from", ' "lucide', '-react"'].join("");
    const offenders = sourceFiles(root).filter((file) => fs.readFileSync(file, "utf8").includes(needle));
    expect(offenders.map((file) => path.relative(root, file))).toEqual([]);
  });
});
