import { describe, expect, it } from "vitest";
import { SETTINGS_TABS, settingsTabShortcutDelta, stepSettingsTab } from "./settingsNavConfig";

const key = (over: Partial<Parameters<typeof settingsTabShortcutDelta>[0]>) => ({
  key: "",
  code: "",
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...over,
});

describe("stepSettingsTab", () => {
  it("wraps at both ends", () => {
    const first = SETTINGS_TABS[0].id;
    const last = SETTINGS_TABS[SETTINGS_TABS.length - 1].id;
    expect(stepSettingsTab(last, 1)).toBe(first);
    expect(stepSettingsTab(first, -1)).toBe(last);
    expect(stepSettingsTab(first, 1)).toBe(SETTINGS_TABS[1].id);
  });
});

describe("settingsTabShortcutDelta", () => {
  it("reads Ctrl+Tab and Ctrl+Shift+Tab", () => {
    expect(settingsTabShortcutDelta(key({ key: "Tab", ctrlKey: true }))).toBe(1);
    expect(settingsTabShortcutDelta(key({ key: "Tab", ctrlKey: true, shiftKey: true }))).toBe(-1);
  });

  it("reads Cmd+Shift+] and Cmd+Shift+[ by physical key", () => {
    expect(settingsTabShortcutDelta(key({ key: "}", code: "BracketRight", metaKey: true, shiftKey: true }))).toBe(1);
    expect(settingsTabShortcutDelta(key({ key: "{", code: "BracketLeft", metaKey: true, shiftKey: true }))).toBe(-1);
  });

  it("ignores plain Tab, Cmd+] without Shift, and Alt chords", () => {
    expect(settingsTabShortcutDelta(key({ key: "Tab" }))).toBe(0);
    expect(settingsTabShortcutDelta(key({ key: "]", code: "BracketRight", metaKey: true }))).toBe(0);
    expect(settingsTabShortcutDelta(key({ key: "Tab", ctrlKey: true, altKey: true }))).toBe(0);
  });
});
