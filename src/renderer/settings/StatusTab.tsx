import type { ReactNode } from "react";
import { Download, KeyRound, Keyboard, Mic, RefreshCw } from "../ui/icons";
import { CHAT_PROVIDERS } from "../../shared/chatProviders";
import { formatAudioDuration, formatRelativeTime } from "../../shared/usageFormat";
import { SettingsPane, SettingsRow } from "./SettingsPanel";
import { SettingsTabPanel } from "./SettingsTabPanel";
import type { SettingsTabId } from "./settingsNavConfig";
import { CONNECTIONS_SECTION, VOICE_SECTION } from "./settingsSections";
import { SETTINGS_SYNC_SECTION_ID } from "./SyncPane";
import { UsageChart } from "./UsageChart";
import type { OpenSettingsTab } from "./useSettingsNavigation";
import { useSystemStatus, type SystemStatus } from "./useSystemStatus";

type Tone = "ok" | "attention" | "idle";

interface Attention {
  id: string;
  icon: ReactNode;
  title: string;
  detail: string;
  actionLabel: string;
  onAction: () => void;
}

interface Tile {
  id: string;
  label: string;
  value: string;
  detail: string;
  tone: Tone;
  tab: SettingsTabId;
  /** Pane the tile lands on. */
  section: string;
}

export interface StatusTabProps {
  globalFnHotkey: boolean;
  isMac: boolean;
  onOpenTab: OpenSettingsTab;
}

const LOADING = "…";

function count(value: number | null): string {
  return value == null ? LOADING : value.toLocaleString();
}

function needsMicrophone(status: SystemStatus): boolean {
  return status.microphone === "denied" || status.microphone === "undetermined";
}

function attentionItems(
  status: SystemStatus,
  { globalFnHotkey, isMac }: Omit<StatusTabProps, "onOpenTab">,
  actions: {
    openTab: OpenSettingsTab;
    allowMicrophone: () => void;
    allowAccessibility: () => void;
  },
): Attention[] {
  const items: Attention[] = [];
  if (status.keys && !status.keys.chatReady) {
    const keyName = CHAT_PROVIDERS.find((p) => p.id === status.keys?.chatProvider)?.apiKey?.name;
    items.push({
      id: "openai",
      icon: <KeyRound size={16} aria-hidden />,
      title: "Chat needs a model",
      detail: `Add ${keyName ? `the ${keyName} key` : "an API key"}, or pick another provider. Chat and cleanup don't run without one.`,
      actionLabel: "Set up",
      onAction: () => actions.openTab("connections", { section: CONNECTIONS_SECTION.services }),
    });
  }
  if (needsMicrophone(status)) {
    items.push({
      id: "microphone",
      icon: <Mic size={16} aria-hidden />,
      title: "Dictation can't record",
      detail: "Microphone access is off for Harness in macOS.",
      actionLabel: "Allow microphone",
      onAction: actions.allowMicrophone,
    });
  }
  if (isMac && globalFnHotkey && status.accessibilityTrusted === false) {
    items.push({
      id: "accessibility",
      icon: <Keyboard size={16} aria-hidden />,
      title: "Fn only works inside Harness",
      detail: "Other apps need macOS access. If it already looks switched on, remove that entry with − and allow again.",
      actionLabel: "Open Accessibility",
      onAction: actions.allowAccessibility,
    });
  }
  if (status.sync?.configured && status.sync.lastError) {
    items.push({
      id: "sync",
      icon: <RefreshCw size={16} aria-hidden />,
      title: "Sync failed",
      detail: status.sync.lastError,
      actionLabel: "Review",
      onAction: () => actions.openTab("data", { section: SETTINGS_SYNC_SECTION_ID, focusEmpty: true }),
    });
  }
  if (status.speechModel === "failed") {
    items.push({
      id: "speech-model",
      icon: <Download size={16} aria-hidden />,
      title: "The speech model didn't download",
      detail: "Dictation needs it to work.",
      actionLabel: "Open Voice",
      onAction: () => actions.openTab("voice", { section: VOICE_SECTION.transcribe }),
    });
  }
  return items;
}

const READY = "Ready";
const OFF = "Off";

/** Where each tile lands: the pane that holds its setting. */
const TILE_TARGET: Record<string, { tab: SettingsTabId; section: string }> = {
  chat: { tab: "connections", section: CONNECTIONS_SECTION.model },
  dictation: { tab: "voice", section: VOICE_SECTION.trigger },
  sync: { tab: "data", section: SETTINGS_SYNC_SECTION_ID },
  tools: { tab: "connections", section: CONNECTIONS_SECTION.services },
};

function tile(id: keyof typeof TILE_TARGET, label: string, value: string, detail: string, tone: Tone): Tile {
  return { id, label, value, detail, tone, ...TILE_TARGET[id] };
}

function statusTiles(
  status: SystemStatus,
  { globalFnHotkey, isMac }: Omit<StatusTabProps, "onOpenTab">,
): Tile[] {
  const keys = status.keys;
  const sync = status.sync;

  const chat = !keys
    ? tile("chat", "Chat", LOADING, "", "idle")
    : keys.chatReady
      ? tile("chat", "Chat", READY, CHAT_PROVIDERS.find((p) => p.id === keys.chatProvider)?.label ?? "", "ok")
      : tile("chat", "Chat", "No model", "", "attention");

  const hotkey = isMac && globalFnHotkey && status.accessibilityTrusted !== false ? "Fn in any app" : "Fn in Harness only";
  const dictation = needsMicrophone(status)
    ? tile("dictation", "Dictation", "No microphone", "", "attention")
    : status.speechModel === "failed"
      ? { ...tile("dictation", "Dictation", "Model missing", "Parakeet", "attention"), section: VOICE_SECTION.transcribe }
      : status.speechModel === "downloading" || status.speechModel === "missing"
        ? { ...tile("dictation", "Dictation", "Downloading", "Parakeet", "idle"), section: VOICE_SECTION.transcribe }
        : tile("dictation", "Dictation", READY, `Parakeet · ${hotkey}`, "ok");

  const syncTile = !sync
    ? tile("sync", "Sync", LOADING, "", "idle")
    : !sync.configured
      ? tile("sync", "Sync", OFF, "", "idle")
      : sync.lastError
        ? tile("sync", "Sync", "Failed", "", "attention")
        : tile("sync", "Sync", READY, sync.lastSuccessAt ? `Synced ${formatRelativeTime(sync.lastSuccessAt)}` : "Not synced yet", "ok");

  const tools = [
    { name: "Web search", on: keys?.tavily === true },
    { name: "Todoist", on: keys?.todoist === true },
    { name: "Images", on: Boolean(keys?.google || keys?.openai) },
  ];
  const onTools = tools.filter((t) => t.on).map((t) => t.name);
  const toolsTile =
    !keys
      ? tile("tools", "Tools", LOADING, "", "idle")
      : onTools.length === 0
        ? tile("tools", "Tools", OFF, "", "idle")
        : tile("tools", "Tools", `${onTools.length} of ${tools.length} on`, onTools.join(", "), "ok");

  return [chat, dictation, syncTile, toolsTile];
}

function TileBody({ tile }: { tile: Tile }) {
  return (
    <>
      <span className="settings-tile__top">
        {tile.label}
        <span className={`settings-dot settings-dot--${tile.tone}`} aria-hidden />
      </span>
      <span className="settings-tile__value">{tile.value}</span>
      <span className="settings-tile__detail">{tile.detail || "\u00a0"}</span>
    </>
  );
}

export function StatusTab({ globalFnHotkey, isMac, onOpenTab }: StatusTabProps) {
  const { status, allowMicrophone, allowAccessibility } = useSystemStatus({ isMac });
  const context = { globalFnHotkey, isMac };
  const attention = attentionItems(status, context, {
    openTab: onOpenTab,
    allowMicrophone: () => void allowMicrophone(),
    allowAccessibility,
  });
  const tiles = statusTiles(status, context);
  const usage = status.usage;
  const stats: Array<{ label: string; value: string }> = [
    { label: "All conversations", value: count(usage.conversations) },
    { label: "Words dictated", value: count(usage.wordsDictated) },
    { label: "Audio recorded", value: usage.audioMs == null ? LOADING : formatAudioDuration(usage.audioMs) },
    { label: "Recordings", value: count(usage.recordings) },
    { label: "Notes", value: count(usage.notes) },
    { label: "Images", value: count(usage.images) },
  ];

  return (
    <SettingsTabPanel id="status">
      {attention.length > 0 ? (
        <SettingsPane title="Needs you">
          {attention.map((item) => (
            <SettingsRow
              key={item.id}
              label={item.title}
              description={item.detail}
              leading={<span className="settings-attention__icon">{item.icon}</span>}
              testId={`settings-attention-${item.id}`}
            >
              <button type="button" className="btn btn-sm btn-primary" onClick={item.onAction}>
                {item.actionLabel}
              </button>
            </SettingsRow>
          ))}
        </SettingsPane>
      ) : null}

      <SettingsPane title="Usage">
        <UsageChart days={usage.conversationsByDay} />
        <dl className="settings-stats">
          {stats.map((stat) => (
            <div key={stat.label} className="settings-stat">
              <dt className="settings-stat__label">{stat.label}</dt>
              <dd className="settings-stat__value">{stat.value}</dd>
            </div>
          ))}
        </dl>
      </SettingsPane>

      <SettingsPane title="Status" bare>
        <div className="settings-tiles">
          {tiles.map((tile) => (
            <button
              key={tile.id}
              type="button"
              className={`settings-tile${tile.tone === "attention" ? " settings-tile--attention" : ""}`}
              data-testid={`settings-status-${tile.id}`}
              onClick={() => onOpenTab(tile.tab, { section: tile.section })}
            >
              <TileBody tile={tile} />
            </button>
          ))}
        </div>
      </SettingsPane>
    </SettingsTabPanel>
  );
}
