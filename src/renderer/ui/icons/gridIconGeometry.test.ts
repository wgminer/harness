import { describe, expect, it } from "vitest";
import { buildGridIcon, gridIconSvg } from "./gridIconGeometry";
import { GRID_ICON_NAMES } from "./gridIconGlyphs";
import { GRID_ICON_DIRECTIONS, normalizeGridIconStyle } from "./gridIconStyle";

describe("grid icons", () => {
  it("every icon draws something in every direction, with no NaN coordinates", () => {
    for (const direction of GRID_ICON_DIRECTIONS) {
      for (const name of GRID_ICON_NAMES) {
        const icon = buildGridIcon(name, direction.style);
        const parts = icon.paths.length + icon.dots.length + icon.cells.length;
        expect(parts, `${direction.id}/${name}`).toBeGreaterThan(0);
        expect(gridIconSvg(name, direction.style), `${direction.id}/${name}`).not.toContain("NaN");
      }
    }
  });

  it("garnish shapes only draw when garnish is on", () => {
    const base = normalizeGridIconStyle({ garnish: false });
    const plain = buildGridIcon("mic", base);
    const garnished = buildGridIcon("mic", { ...base, garnish: true });
    expect(garnished.paths.length).toBeGreaterThan(plain.paths.length);
  });

  it("pixel render stays on the cell grid", () => {
    const style = normalizeGridIconStyle({ render: "pixel", cells: 16 });
    const { cells } = buildGridIcon("plus", style);
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      expect(Number.isInteger(cell.x)).toBe(true);
      expect(Number.isInteger(cell.y)).toBe(true);
    }
  });

  it("wobble is deterministic per icon", () => {
    const style = normalizeGridIconStyle({ wobble: 0.6 });
    expect(gridIconSvg("note", style)).toBe(gridIconSvg("note", style));
  });

  it("normalize keeps known fields and drops bad ones", () => {
    const style = normalizeGridIconStyle({ weight: 2, render: "laser", caps: 4 });
    expect(style.weight).toBe(2);
    expect(style.render).toBe("stroke");
    expect(typeof style.caps).toBe("string");
  });
});
