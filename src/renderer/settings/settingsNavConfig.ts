import { SETTINGS_NOTES_TAB_LABEL } from "../../shared/settingsPage";

export type SettingsTabId = "status" | "general" | "notes" | "voice" | "connections" | "data";

export const SETTINGS_NAV: Array<{
  id: SettingsTabId;
  label: string;
  keywords: string[];
}> = [
  {
    id: "status",
    label: "Status",
    keywords: ["status", "health", "usage", "stats", "ready", "permissions"],
  },
  {
    id: "general",
    label: "General",
    keywords: [
      "theme",
      "dark",
      "light",
      "time",
      "accent",
      "color",
      "cursor",
      "launch",
      "new prompt",
      "font",
      "reply",
    ],
  },
  {
    id: "notes",
    label: SETTINGS_NOTES_TAB_LABEL,
    keywords: ["notes", "editor", "template", "window", "sticky", "cli", "command line", "terminal"],
  },
  {
    id: "voice",
    label: "Voice",
    keywords: [
      "transcription",
      "dictation",
      "cleanup",
      "spelling",
      "glossary",
      "auto-send",
      "fn",
      "shortcut",
      "accessibility",
      "microphone",
      "voice pe",
      "desk button",
      "home assistant",
      "recordings",
      "timing",
    ],
  },
  {
    id: "connections",
    label: "Connections",
    keywords: [
      "openai",
      "api",
      "key",
      "model",
      "provider",
      "claude",
      "anthropic",
      "gemini",
      "local",
      "ollama",
      "lm studio",
      "tavily",
      "web search",
      "todoist",
      "tasks",
      "google",
      "connection",
    ],
  },
  {
    id: "data",
    label: "Data",
    keywords: [
      "sync",
      "backup",
      "r2",
      "cloudflare",
      "iphone",
      "qr",
      "import",
      "chatgpt",
      "claude",
      "storage",
      "finder",
      "system prompt",
    ],
  },
];

/** Header tab strip (id + label only). */
export const SETTINGS_TABS: Array<{ id: SettingsTabId; label: string }> = SETTINGS_NAV.map(
  ({ id, label }) => ({ id, label }),
);

export function normalizeSettingsTab(tab: string | undefined): SettingsTabId {
  if (tab === "tools" || tab === "appearance") return "general";
  if (tab === "accounts" || tab === "model") return "connections";
  if (tab === "memory") return "data";
  if (SETTINGS_NAV.some((item) => item.id === tab)) return tab as SettingsTabId;
  return "status";
}

/** The tab `delta` steps from `id`, wrapping at either end. */
export function stepSettingsTab(id: SettingsTabId, delta: number): SettingsTabId {
  const n = SETTINGS_TABS.length;
  const idx = Math.max(0, SETTINGS_TABS.findIndex((tab) => tab.id === id));
  return SETTINGS_TABS[(((idx + delta) % n) + n) % n].id;
}

type TabShortcutKey = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

/** Ctrl+Tab / Ctrl+Shift+Tab and Cmd+Shift+] / [ move between tabs: +1, -1, or 0 for no match. */
export function settingsTabShortcutDelta(e: TabShortcutKey): -1 | 0 | 1 {
  if (e.altKey) return 0;
  if (e.ctrlKey && !e.metaKey && e.key === "Tab") return e.shiftKey ? -1 : 1;
  if (e.metaKey && !e.ctrlKey && e.shiftKey) {
    if (e.code === "BracketRight") return 1;
    if (e.code === "BracketLeft") return -1;
  }
  return 0;
}
