import { describe, expect, it } from "vitest";
import { DEFAULT_INPUT_RIM, inputRimVars, parseInputRimSettings } from "./inputRim";

describe("parseInputRimSettings", () => {
  it("falls back to defaults for missing or broken input", () => {
    expect(parseInputRimSettings(null)).toEqual(DEFAULT_INPUT_RIM);
    expect(parseInputRimSettings("{nope")).toEqual(DEFAULT_INPUT_RIM);
  });

  it("rejects unknown enums and clamps numbers into range", () => {
    const parsed = parseInputRimSettings(
      JSON.stringify({ pattern: "plaid", when: "focus", color: "neon", width: 99, hue: "red", pulseFloor: -1 }),
    );
    expect(parsed.pattern).toBe(DEFAULT_INPUT_RIM.pattern);
    expect(parsed.when).toBe("focus");
    expect(parsed.color).toBe(DEFAULT_INPUT_RIM.color);
    expect(parsed.width).toBe(6);
    expect(parsed.hue).toBe(DEFAULT_INPUT_RIM.hue);
    expect(parsed.pulseFloor).toBe(0);
  });
});

describe("inputRimVars", () => {
  it("pauses animations and flattens the pulse when durations are 0", () => {
    const vars = inputRimVars({ ...DEFAULT_INPUT_RIM, spinSeconds: 0, pulseSeconds: 0 });
    expect(vars["--rim-spin-state"]).toBe("paused");
    expect(vars["--rim-pulse-state"]).toBe("paused");
    expect(vars["--rim-pulse-floor"]).toBe("1");
  });
});
