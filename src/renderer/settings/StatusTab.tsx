import type { ReactNode } from "react";
import { Download, KeyRound, Keyboard, Mic, RefreshCw } from "lucide-react";
import { CHAT_PROVIDERS } from "../../shared/chatProviders";
import { TRANSCRIPTION_ENGINES, type TranscriptionEngineId } from "../../shared/transcriptionEngines";
import { formatAudioDuration, formatRelativeTime } from "../../shared/usageFormat";
import { SettingsPane } from "./SettingsPanel";
import { SettingsTabPanel } from "./SettingsTabPanel";
import type { SettingsTabId } from "./settingsNavConfig";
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
  tab?: SettingsTabId;
}

export interface StatusTabProps {
  engine: TranscriptionEngineId;
  globalFnHotkey: boolean;
  isMac: boolean;
  onOpenTab: (tab: SettingsTabId) => void;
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
  { engine, globalFnHotkey, isMac }: Omit<StatusTabProps, "onOpenTab">,
  actions: {
    openTab: (tab: SettingsTabId) => void;
    allowMicrophone: () => void;
    allowAccessibility: () => void;
  },
): Attention[] {
  const items: Attention[] = [];
  if (status.keys && !status.keys.chatReady) {
    items.push({
      id: "openai",
      icon: <KeyRound size={16} aria-hidden />,
      title: "Chat needs a model",
      detail: "Add an OpenAI key, or pick another provider. Chat and cleanup don't run without one.",
      actionLabel: "Set up",
      onAction: () => actions.openTab("connections"),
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
      onAction: () => actions.openTab("data"),
    });
  }
  if (engine !== "apple" && status.engine === "failed") {
    items.push({
      id: "engine",
      icon: <Download size={16} aria-hidden />,
      title: "The transcription model didn't download",
      detail: "Apple Speech is used until it does.",
      actionLabel: "Open Voice",
      onAction: () => actions.openTab("voice"),
    });
  }
  return items;
}

const READY = "Ready";
const OFF = "Off";

function tile(id: string, label: string, tab: SettingsTabId, value: string, detail: string, tone: Tone): Tile {
  return { id, label, value, detail, tone, tab };
}

function statusTiles(
  status: SystemStatus,
  { engine, globalFnHotkey, isMac }: Omit<StatusTabProps, "onOpenTab">,
): Tile[] {
  const keys = status.keys;
  const engineLabel = TRANSCRIPTION_ENGINES.find((e) => e.id === engine)?.label ?? engine;
  const sync = status.sync;
  const gmail = status.gmail;

  const chat = !keys
    ? tile("chat", "Chat", "connections", LOADING, "", "idle")
    : keys.chatReady
      ? tile("chat", "Chat", "connections", READY, CHAT_PROVIDERS.find((p) => p.id === keys.chatProvider)?.label ?? "", "ok")
      : tile("chat", "Chat", "connections", "No model", "", "attention");

  const dictation = needsMicrophone(status)
    ? tile("dictation", "Dictation", "voice", "No microphone", "", "attention")
    : isMac && globalFnHotkey && status.accessibilityTrusted !== false
      ? tile("dictation", "Dictation", "voice", READY, "Fn in any app", "ok")
      : tile("dictation", "Dictation", "voice", READY, "Fn in Harness only", "ok");

  const transcription =
    status.engine === "failed"
      ? tile("transcription", "Transcription", "voice", READY, "Apple Speech", "attention")
      : status.engine === "downloading"
        ? tile("transcription", "Transcription", "voice", "Downloading", engineLabel, "idle")
        : tile("transcription", "Transcription", "voice", READY, engineLabel, "ok");

  const syncTile = !sync
    ? tile("sync", "Sync", "data", LOADING, "", "idle")
    : !sync.configured
      ? tile("sync", "Sync", "data", OFF, "", "idle")
      : sync.lastError
        ? tile("sync", "Sync", "data", "Failed", "", "attention")
        : tile("sync", "Sync", "data", READY, sync.lastSuccessAt ? `Synced ${formatRelativeTime(sync.lastSuccessAt)}` : "Not synced yet", "ok");

  const search = !keys
    ? tile("search", "Web search", "connections", LOADING, "", "idle")
    : keys.tavily
      ? tile("search", "Web search", "connections", READY, "Tavily", "ok")
      : tile("search", "Web search", "connections", OFF, "", "idle");

  const imageProvider = keys?.google ? "Google AI" : keys?.openai ? "OpenAI" : null;
  const images = !keys
    ? tile("images", "Images", "connections", LOADING, "", "idle")
    : imageProvider
      ? tile("images", "Images", "connections", READY, imageProvider, "ok")
      : tile("images", "Images", "connections", OFF, "", "idle");

  const gmailTile = !gmail
    ? tile("gmail", "Gmail", "connections", LOADING, "", "idle")
    : gmail.connected
      ? tile("gmail", "Gmail", "connections", READY, "", "ok")
      : tile("gmail", "Gmail", "connections", OFF, "", "idle");

  const memory = tile(
    "memory",
    "Memory",
    "data",
    status.memoryCount == null ? LOADING : READY,
    status.memoryCount == null ? "" : `${count(status.memoryCount)} saved`,
    "ok",
  );

  return [chat, dictation, transcription, syncTile, search, images, gmailTile, memory];
}

function TileBody({ tile }: { tile: Tile }) {
  return (
    <>
      <span className="settings-tile__top">
        {tile.label}
        <span className={`settings-dot settings-dot--${tile.tone}`} aria-hidden />
      </span>
      <span className="settings-tile__value">{tile.value}</span>
      {tile.detail ? <span className="settings-tile__detail">{tile.detail}</span> : null}
    </>
  );
}

export function StatusTab({ engine, globalFnHotkey, isMac, onOpenTab }: StatusTabProps) {
  const { status, allowMicrophone, allowAccessibility } = useSystemStatus({ engine, isMac });
  const context = { engine, globalFnHotkey, isMac };
  const attention = attentionItems(status, context, {
    openTab: onOpenTab,
    allowMicrophone: () => void allowMicrophone(),
    allowAccessibility,
  });
  const tiles = statusTiles(status, context);
  const usage = status.usage;
  const loaded = status.keys != null && status.microphone != null;
  const summary: Tile =
    attention.length > 0
      ? {
          id: "summary",
          label: "Status",
          value: attention.length === 1 ? "1 issue" : `${attention.length} issues`,
          detail: "",
          tone: "attention",
        }
      : loaded
        ? { id: "summary", label: "Status", value: "All systems go", detail: "", tone: "ok" }
        : { id: "summary", label: "Status", value: LOADING, detail: "", tone: "idle" };

  const stats: Array<{ label: string; value: string }> = [
    { label: "Conversations", value: count(usage.conversations) },
    { label: "Started this week", value: count(usage.conversationsThisWeek) },
    { label: "Words dictated", value: count(usage.wordsDictated) },
    { label: "Audio recorded", value: usage.audioMs == null ? LOADING : formatAudioDuration(usage.audioMs) },
    { label: "Recordings", value: count(usage.recordings) },
    { label: "Notes", value: count(usage.notes) },
    { label: "Open tasks", value: count(usage.openTasks) },
    { label: "Images", value: count(usage.images) },
  ];

  return (
    <SettingsTabPanel id="status">
      {attention.length > 0 ? (
        <SettingsPane title="Needs you">
          {attention.map((item) => (
            <div key={item.id} className="settings-row settings-attention" data-testid={`settings-attention-${item.id}`}>
              <span className="settings-attention__icon">{item.icon}</span>
              <span className="settings-row__text">
                <span className="settings-row__label">{item.title}</span>
                <span className="settings-row__desc">{item.detail}</span>
              </span>
              <button type="button" className="btn btn-sm btn-primary" onClick={item.onAction}>
                {item.actionLabel}
              </button>
            </div>
          ))}
        </SettingsPane>
      ) : null}

      <SettingsPane title="Overview" bare>
        <div className="settings-tiles">
          <div
            className={`settings-tile settings-tile--summary settings-tile--summary-${summary.tone}`}
            data-testid="settings-status-summary"
            role="status"
          >
            <TileBody tile={summary} />
          </div>
          {tiles.map((tile) => (
            <button
              key={tile.id}
              type="button"
              className={`settings-tile${tile.tone === "attention" ? " settings-tile--attention" : ""}`}
              data-testid={`settings-status-${tile.id}`}
              onClick={() => tile.tab && onOpenTab(tile.tab)}
            >
              <TileBody tile={tile} />
            </button>
          ))}
        </div>
      </SettingsPane>

      <SettingsPane title="Usage" bare>
        <dl className="settings-stats">
          {stats.map((stat) => (
            <div key={stat.label} className="settings-stat">
              <dt className="settings-stat__label">{stat.label}</dt>
              <dd className="settings-stat__value">{stat.value}</dd>
            </div>
          ))}
        </dl>
      </SettingsPane>
    </SettingsTabPanel>
  );
}
