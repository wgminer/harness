import { DEFAULT_NOTE_TEMPLATES, DEFAULT_NOTE_TEMPLATE_ID } from "./writing";
import { DEFAULT_ACCENT } from "./accent";
import { DEFAULT_TRANSCRIPT_CLEANUP_PROMPT } from "./transcriptCleanup";
import { DEFAULT_TRANSCRIPTION_ENGINE, type TranscriptionEngineId } from "./transcriptionEngines";
import {
  DEFAULT_CHAT_PROVIDER,
  DEFAULT_LOCAL_BASE_URL,
  DEFAULT_LOCAL_MODEL,
  type ChatProviderId,
} from "./chatProviders";

export type MessageRole = "user" | "assistant" | "system";

/** Fixed dark or light chrome + accents, or a shell tinted from the local hour. */
export type AppearanceTheme = "dark" | "light" | "time";
export const DEFAULT_APPEARANCE_THEME: AppearanceTheme = "dark";

export function normalizeAppearanceTheme(raw: unknown): AppearanceTheme {
  return raw === "time" || raw === "light" ? raw : "dark";
}

/** Which of the base font stacks assistant replies use in the chat thread. */
export type ChatFont = "sans" | "serif" | "mono";
export const DEFAULT_CHAT_FONT: ChatFont = "sans";

export function normalizeChatFont(raw: unknown): ChatFont {
  return raw === "serif" || raw === "mono" ? raw : "sans";
}

export interface ContextPreviewMemory {
  key: string;
  value: string;
}

export interface ContextPreviewMessage {
  role: string;
  content: string;
}

export interface ContextPreviewTool {
  name: string;
  description: string;
}

export interface ContextPreview {
  selectedMemories: ContextPreviewMemory[];
  systemPrompt: string;
  temporalContext: string;
  memoryBlock: string;
  messages: ContextPreviewMessage[];
  tools: ContextPreviewTool[];
}

export interface RecordingLink {
  path: string;
  filename: string;
  exists: boolean;
  /** File size in bytes when the recording exists on disk. */
  byteSize?: number | null;
  /** Approximate duration from WAV header when available. */
  durationMs?: number | null;
}

export interface ToolCallRecord {
  toolName: string;
  payload?: unknown;
}

export interface SystemPromptPreviewMemory {
  key: string;
  value: string;
}

export interface SystemPromptPreview {
  platform: "desktop" | "ios";
  /** Shared instructions from resources/contracts/systemPrompt.json. */
  shared: string;
  /** Platform overlay from the same contract (desktop | ios). */
  platformOverlay: string;
  /** shared + platform overlay (static portion before runtime blocks). */
  staticPrompt: string;
  /** Desktop chat-mode overlay; empty for chat / iOS. */
  modeOverlay: string;
  /** Mode used when assembling this preview. */
  chatMode: string;
  memoryBlock: string;
  recentConversationsBlock: string;
  temporalContext: string;
  assembledPrompt: string;
  selectedMemories: SystemPromptPreviewMemory[];
  /** Tool schemas on the chat request — sibling to the system prompt, not inside it. */
  tools: SystemPromptPreviewTool[];
}

export interface SystemPromptPreviewTool {
  name: string;
  description: string;
}

export interface MessageAttachment {
  id: string;
  mimeType: string;
  /** Path relative to the app data root (e.g. app-state/chat-attachments/...). */
  relativePath: string;
}

export interface ChatMessage {
  role: MessageRole;
  content: string;
  toolCalls?: ToolCallRecord[];
  /** When the message was created (ms since epoch). */
  timestamp?: number;
  /** Chat model used for assistant messages; omitted for user/system. */
  model?: string;
  /** Optional image (or other) attachments; preserved across sync rewrites. */
  attachments?: MessageAttachment[];
  /** Model reasoning summary for assistant messages, when the API returned one. */
  reasoning?: string;
}

/** Optional fields when appending a message via IPC / storage. */
export type AppendMessageMeta = {
  toolCalls?: ToolCallRecord[];
  timestamp?: number;
  model?: string;
};

export interface Conversation {
  id: string;
  title?: string;
  createdAt: number;
}

export interface Settings {
  version: number;
  /** Legacy shape — secrets are stored in the OS credential store, not on disk. */
  openai?: {
    apiKey?: string;
  };
  recording?: {
    autoSend: boolean;
    /** macOS menu bar icon + global Fn dictation hotkey. */
    globalFnHotkey: boolean;
    /** When Fn dictation starts while Harness is unfocused, raise/activate the main window. */
    bringToFrontOnBackgroundDictation: boolean;
  };
  transcription?: {
    cleanup?: {
      /** Optional post-transcription cleanup pass via OpenAI (separate from chat model). */
      enabled: boolean;
      /** User-editable prompt that guides transcript cleanup behavior. */
      prompt: string;
    };
    /** Canonical names/terms injected into transcript cleanup (not a mechanical replace). */
    glossary: string[];
    /** Desktop on-device speech-to-text engine; Apple Speech is the fallback. */
    engine?: TranscriptionEngineId;
    /** Path to a writing-style guide that Clarify follows (desktop only; `~` allowed). */
    styleFilePath?: string;
  };
  /** Optional Tavily API key for the `web_search` assistant tool. */
  search?: {
    tavilyApiKey?: string;
  };
  notes?: {
    templates: import("./writing").NoteTemplateConfig[];
    /** Template id applied when creating a new note. Defaults to Blank. */
    defaultTemplateId?: string;
  };
  /** Cloudflare R2 remote backup (S3-compatible). Non-secret fields only — secret access key lives in the OS credential store. */
  sync?: {
    accountId: string;
    bucket: string;
    /** Object key prefix, e.g. `harness/`. */
    prefix: string;
    accessKeyId: string;
  };
  chat?: {
    /** When true, app launch opens the centered compose splash instead of restoring the last session. */
    openToComposeOnLaunch: boolean;
    /** When true, selecting text in chat looks up a Tavily image popover. */
    selectionImageLookup: boolean;
  };
  /** Which provider runs chat and the other text calls (titles, cleanup, notes). */
  model?: {
    provider: ChatProviderId;
    /** OpenAI-compatible endpoint for the local provider (Ollama, LM Studio). */
    localBaseUrl: string;
    /** Model name as the local server lists it, e.g. `qwen3:4b`. */
    localModel: string;
  };
  /** Desktop appearance (accent drives derived CSS tokens). */
  appearance?: {
    /** Accent hex (`#rrggbb`). */
    accent?: string;
    /** `dark` is fixed chrome + accents; `time` tints the shell from the local hour. */
    theme?: AppearanceTheme;
    /** Riding-crop mouse cursor in place of the system arrow. */
    cropCursor?: boolean;
    /** Font stack for assistant replies in the chat thread. */
    chatFont?: ChatFont;
  };
  /** Defaults for compose ambient weather (US ZIP → Open-Meteo). */
  weather?: {
    /** US ZIP used for compose-corner temperature. */
    defaultZip: string;
  };
}

export interface SearchResult {
  id: string;
  kind: import("./conversationSearch").SearchResultKind;
  title: string | null;
  createdAt: number;
  titleMatched: boolean;
  titleMatchRange: [number, number] | undefined;
  snippet: string;
  snippetMatchRange: [number, number];
  score: number;
}

export type { MemorySearchHit, SearchResultKind } from "./conversationSearch";

export interface LayoutOptions {
  sidebar: "left" | "right";
}

export const DEFAULT_LAYOUT: LayoutOptions = {
  sidebar: "left",
};

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  openai: {
    apiKey: "",
  },
  recording: {
    autoSend: true,
    globalFnHotkey: true,
    bringToFrontOnBackgroundDictation: false,
  },
  transcription: {
    cleanup: {
      enabled: false,
      prompt: DEFAULT_TRANSCRIPT_CLEANUP_PROMPT,
    },
    glossary: [],
    engine: DEFAULT_TRANSCRIPTION_ENGINE,
    styleFilePath: "",
  },
  search: {
    tavilyApiKey: "",
  },
  notes: {
    templates: DEFAULT_NOTE_TEMPLATES.map((t) => ({ ...t })),
    defaultTemplateId: DEFAULT_NOTE_TEMPLATE_ID,
  },
  sync: {
    accountId: "",
    bucket: "",
    prefix: "harness/",
    accessKeyId: "",
  },
  chat: {
    openToComposeOnLaunch: true,
    selectionImageLookup: false,
  },
  model: {
    provider: DEFAULT_CHAT_PROVIDER,
    localBaseUrl: DEFAULT_LOCAL_BASE_URL,
    localModel: DEFAULT_LOCAL_MODEL,
  },
  appearance: {
    accent: DEFAULT_ACCENT,
    theme: DEFAULT_APPEARANCE_THEME,
    cropCursor: false,
    chatFont: DEFAULT_CHAT_FONT,
  },
  weather: {
    defaultZip: "12528",
  },
};
