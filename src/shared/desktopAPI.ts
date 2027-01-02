import type { CodeSessionRecord, CodeStreamUpdate, CodeWorkspace } from "./code";
import type {
  AppendMessageMeta,
  ContextPreview,
  LayoutOptions,
  MessageAttachment,
  RecordingLink,
  SearchResult,
  Settings,
  SystemPromptPreview,
} from "./types";
import type { TextFile } from "./files";
import type {
  Note,
  NoteChangedEvent,
  NoteRefineInput,
  NoteRefineOption,
  NoteSummary,
} from "./writing";
import type { GeneratedImage, ImageCreateInput, ImageGenerateInput } from "./images";
import type { SyncResult, SyncStatus } from "./sync";
import type { SpeechModelStatus } from "./speechModel";

/** A name or term that recurs in recent dictations, with how often it appeared. */
export interface GlossarySuggestion {
  term: string;
  count: number;
}

/** `none`: no path set; `loaded`: readable, with the characters Clarify will use; `missing`: unreadable or empty. */
export interface WritingStyleStatus {
  state: "none" | "loaded" | "missing";
  chars?: number;
}
import type { ChatProviderId, HostedProviderId } from "./chatProviders";
import type { UiSession } from "./uiSession";
import type { UpdateStatus } from "./updateStatus";

export type RecordingChime = "start" | "stop" | "done" | "cancel" | "error";

/** A saved take under audio-recordings/ (`rec_<ms>.wav`). */
export interface RecentRecording {
  path: string;
  /** Epoch ms. */
  recordedAt: number;
  durationMs: number | null;
}

export interface GlobalRecordingStatus {
  monitorHealth: "stopped" | "running" | "accessibility_denied";
  frontendReady: boolean;
  hotkeyActive: boolean;
  sessionMode: string;
  captureBackend: string;
  microphonePermission: "granted" | "denied" | "undetermined" | "unsupported";
}

export interface ExternalButtonStatus {
  enabled: boolean;
  host: string;
  keyConfigured: boolean;
  state: "off" | "searching" | "connected" | "error";
  message: string | null;
  /** Record dictation from the device's microphone instead of the Mac's. */
  useMic: boolean;
  /** Connected to firmware that can stream its microphone. */
  micAvailable: boolean;
}

/** One timed step of a dictation (transcribe, cleanup, paste, title, ...). */
export interface DictationStep {
  name: string;
  /** Engine or model. */
  detail?: string;
  /** Offset from the dictation's `startedAt`. */
  startMs: number;
  durationMs: number;
  outcome: "ok" | "error" | "cancelled";
}

/** Step timings for one dictation, recorded by the desktop app. */
export interface DictationTiming {
  id: string;
  /** When processing began (recording stopped), unix ms. */
  startedAt: number;
  audioMs?: number;
  /** Time from stop until the text was delivered. */
  readyMs?: number;
  conversationId?: string;
  steps: DictationStep[];
}

export interface HarnessAPI {
  app: {
    getVersion: () => Promise<string>;
  };
  env: {
    isHarnessE2E: () => Promise<boolean>;
    isHarnessDev: () => Promise<boolean>;
    /** When true, image generate/adjust writes stub PNGs (no provider call). */
    isStubImages: () => Promise<boolean>;
    /** True when the renderer is running as the browser debug shell (no Tauri). */
    isHarnessWeb: () => Promise<boolean>;
  };
  system: {
    getPlatform: () => Promise<NodeJS.Platform>;
    macosAccessibilityTrusted: () => Promise<boolean>;
    requestAccessibilityPrompt: () => Promise<boolean>;
    openAccessibilitySettings: () => Promise<void>;
    openMicrophoneSettings: () => Promise<void>;
    /** Reveal a local path in Finder (or the OS file manager). */
    showInFolder: (path: string) => Promise<void>;
  };
  settings: {
    get: () => Promise<Settings>;
    set: (partial: Partial<Settings>) => Promise<void>;
    getSystemPromptPreview: (platform: "desktop" | "ios") => Promise<SystemPromptPreview>;
  };
  credentials: {
    getStatus: () => Promise<{
      /** Each hosted provider has a key, saved or from its environment variable. */
      providerKeys: Record<HostedProviderId, boolean>;
      hasTavilyApiKey: boolean;
      hasTodoistApiToken: boolean;
      hasR2SecretAccessKey: boolean;
      encryptionAvailable: boolean;
      /** Provider picked in Settings > Model. */
      chatProvider: ChatProviderId;
      /** The picked provider can run: its key is saved, or it is local. */
      chatModelReady: boolean;
      /** The model chat replies run on; empty while the provider cannot run. */
      chatModel: string;
    }>;
    getSecretsForSettings: () => Promise<{
      /** Saved keys only; one from the environment shows in getStatus, not here. */
      providerApiKeys: Record<HostedProviderId, string>;
      tavilyApiKey: string;
      todoistApiToken: string;
      r2SecretAccessKey: string;
    }>;
    setProviderApiKey: (provider: HostedProviderId, value: string) => Promise<void>;
    setTavilyApiKey: (value: string) => Promise<void>;
    setTodoistApiToken: (value: string) => Promise<void>;
    setR2SecretAccessKey: (value: string) => Promise<void>;
  };
  /** Voice PE centre button over the ESPHome API, standing in for Fn. */
  externalButton: {
    getStatus: () => Promise<ExternalButtonStatus>;
    /** Saves and reconnects. Omit `key` (or pass "") to keep the stored one; omit `useMic` to keep it. */
    configure: (input: {
      enabled: boolean;
      host: string;
      key?: string;
      useMic?: boolean;
    }) => Promise<ExternalButtonStatus>;
    onStatus: (cb: (status: ExternalButtonStatus) => void) => () => void;
  };
  memory: {
    createConversation: () => Promise<string>;
    getConversation: (id: string) => Promise<unknown>;
    listConversations: () => Promise<
      {
        id: string;
        title: string | null;
        createdAt: number;
        sessionKind?: "dictation" | "chat";
        hasAssistantReply?: boolean;
        hasMessages?: boolean;
      }[]
    >;
    deleteConversation: (id: string) => Promise<void>;
    getMessages: (id: string) => Promise<
      {
        role: string;
        content: string;
        toolCalls?: unknown;
        timestamp?: number;
        model?: string;
        attachments?: MessageAttachment[];
      }[]
    >;
    appendMessage: (conversationId: string, role: string, content: string, meta?: AppendMessageMeta) => Promise<void>;
    searchConversations: (query: string, composeFirstOnly?: boolean) => Promise<SearchResult[]>;
    importFromChatGPTFolder: () => Promise<{ imported: number; errors: string[] }>;
    /** Pick a Claude export folder and return a reviewable preview (no writes). */
    previewClaudeImport: () => Promise<{
      folderPath: string | null;
      found: number;
      alreadyImported: number;
      conversations: Array<{
        claudeId: string;
        title: string | null;
        createdAt: number;
        messageCount: number;
        alreadyImported: boolean;
      }>;
      errors: string[];
    }>;
    /** Persist selected Claude conversations from a previously previewed folder. */
    confirmClaudeImport: (
      folderPath: string,
      claudeIds?: string[],
    ) => Promise<{ imported: number; updated: number; errors: string[] }>;
    openAppDataFolder: () => Promise<void>;
    getDataStatus: () => Promise<{
      localDataDir: string;
      appStateDir: string;
      localDataExists: boolean;
      conversationsCount: number;
      messageFilesCount: number;
      notesFilesCount: number;
      hasSettingsFile: boolean;
      recordingsDir: string;
      recordingsLocalOnly: true;
      legacyMemoryDir: string;
      legacyMemoryExists: boolean;
      sync: SyncStatus;
    }>;
    cleanupLegacyMemory: () => Promise<{ removed: boolean }>;
    setConversationTitle: (conversationId: string, title: string) => Promise<void>;
    /** Write a new title from the messages; progress arrives on the chat title events. */
    refreshConversationTitle: (conversationId: string) => Promise<void>;
    /** Replace the dictation's text (the last user message), as edited in the Composer. */
    setDictationText: (conversationId: string, content: string) => Promise<void>;
    markVoiceDictationSession: (conversationId: string) => Promise<string>;
    linkDictationRecording: (conversationId: string, path: string) => Promise<void>;
    getConversationRecordings: (conversationId: string) => Promise<{ recordings: RecordingLink[] }>;
  };
  chat: {
    send: (conversationId: string, content: string) => Promise<void>;
    /** Replace last user message with polish instruction + same text, then stream. */
    polishLastUser: (conversationId: string) => Promise<void>;
    generateReply: (conversationId: string) => Promise<void>;
    stop: (conversationId: string) => Promise<void>;
    /** The reply still being written in a conversation, for picking it up when it is reopened. */
    getActiveTurn: (conversationId: string) => Promise<{ content: string; reasoning?: string } | null>;
    /** Every conversation with a reply in progress, sent whenever that changes. */
    onActiveTurnsChanged: (cb: (conversationIds: string[]) => void) => () => void;
    getContextPreview: (conversationId?: string | null) => Promise<ContextPreview>;
    onStreamChunk: (cb: (conversationId: string, chunk: string) => void) => () => void;
    /** Reasoning summary text for the in-flight assistant reply. */
    onStreamReasoning: (cb: (conversationId: string, chunk: string) => void) => () => void;
    onStreamEnd: (cb: (conversationId: string) => void) => () => void;
    onNoteStreamOpen: (
      cb: (conversationId: string, noteId: string, title: string, summary: string) => void,
    ) => () => void;
    onNoteStreamChunk: (cb: (conversationId: string, noteId: string, chunk: string) => void) => () => void;
    onNoteStreamClose: (cb: (conversationId: string, noteId: string) => void) => () => void;
    onToolPanelUpdate: (cb: (conversationId: string, toolName: string, payload: unknown) => void) => () => void;
    onConversationTitleUpdated: (cb: (conversationId: string) => void) => () => void;
    onTitleGenerationStarted: (cb: (conversationId: string) => void) => () => void;
    onTitleGenerationEnded: (cb: (conversationId: string) => void) => () => void;
  };
  /** Code sessions: one agent, one model, one folder each. Several can run at once. */
  code: {
    list: () => Promise<CodeSessionRecord[]>;
    create: () => Promise<CodeSessionRecord>;
    /** Opens the folder dialog; null when it is dismissed. */
    chooseFolder: (id: string) => Promise<CodeSessionRecord | null>;
    /** Picks a folder that another session already uses. */
    useFolder: (id: string, folder: string) => Promise<CodeSessionRecord>;
    setModel: (id: string, model: string) => Promise<CodeSessionRecord>;
    /** Resolves once the agent has started; the reply arrives through the events below. */
    send: (id: string, text: string) => Promise<void>;
    stop: (id: string) => Promise<void>;
    delete: (id: string) => Promise<void>;
    getWorkspace: (id: string) => Promise<CodeWorkspace>;
    /** Opens a page or image in its default app. */
    openFile: (id: string, path: string) => Promise<void>;
    /** Address the preview frame loads a workspace file from. */
    previewUrl: (id: string, path: string) => string;
    onChanged: (cb: (session: CodeSessionRecord) => void) => () => void;
    onStream: (cb: (update: CodeStreamUpdate) => void) => () => void;
  };
  uiSession: {
    get: () => Promise<UiSession>;
    set: (partial: Partial<UiSession>) => Promise<UiSession>;
  };
  customization: {
    getLayoutOptions: () => Promise<LayoutOptions>;
    setLayout: (o: Partial<LayoutOptions>) => Promise<void>;
    onUpdated: (cb: (p: { type: string }) => void) => () => void;
  };
  /** Multi-note Notes surface, separate from chat conversations. */
  notes: {
    list: () => Promise<NoteSummary[]>;
    create: (
      title?: string,
      content?: string,
      options?: { conversationId?: string }
    ) => Promise<Note>;
    read: (id: string) => Promise<Note | null>;
    /** With `expectedUpdatedAt`, rejects with `note_conflict` if the note changed since. */
    save: (id: string, content: string, options?: { expectedUpdatedAt?: number }) => Promise<Note>;
    delete: (id: string) => Promise<NoteSummary[]>;
    showInFolder: (id: string) => Promise<void>;
    /** Composer: a shorter, plainer version of a passage. */
    tighten: (input: NoteRefineInput) => Promise<NoteRefineOption[]>;
    /** Composer: the passage said more clearly, in the writing style (same rewrite as dictation Clarify). */
    clarify: (input: NoteRefineInput) => Promise<NoteRefineOption[]>;
    /** Composer: the passage organized into markdown bullets, steps and short paragraphs. */
    proofread: (input: NoteRefineInput) => Promise<NoteRefineOption[]>;
    print: (html: string, jobName?: string) => Promise<{ success: boolean }>;
    openSticky: (noteId: string) => Promise<{
      noteId: string;
      pinned: boolean;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
    }>;
    setStickyPinned: (noteId: string, pinned: boolean) => Promise<void>;
    setStickyTitle: (noteId: string, title: string) => Promise<void>;
    popInSticky: (noteId: string) => Promise<void>;
    onOpenInMain: (cb: (noteId: string) => void) => () => void;
    onChanged: (cb: (event: NoteChangedEvent) => void) => () => void;
  };
  /** Plain text files on disk, edited in place (`harness <path>`, Finder Open With). */
  files: {
    readText: (path: string) => Promise<TextFile>;
    /** Modification time in ms, or null when the file no longer exists. */
    stat: (path: string) => Promise<number | null>;
    /** With `expectedModifiedMs`, rejects with `file_conflict` if the file changed on disk. */
    saveText: (
      path: string,
      content: string,
      options?: { expectedModifiedMs?: number },
    ) => Promise<number>;
    importAsNote: (path: string) => Promise<Note>;
    openWindow: (path: string) => Promise<void>;
    installCli: () => Promise<{ path: string; onPath: boolean }>;
  };
  /** Generated image library objects (peer to notes/chats). */
  images: {
    list: () => Promise<GeneratedImage[]>;
    create: (input: ImageCreateInput) => Promise<GeneratedImage>;
    read: (id: string) => Promise<GeneratedImage | null>;
    delete: (id: string) => Promise<GeneratedImage[]>;
    generate: (input: ImageGenerateInput) => Promise<GeneratedImage>;
    setActiveVersion: (id: string, versionId: string) => Promise<GeneratedImage>;
    cancel: (id: string) => Promise<void>;
    deleteVersion: (id: string, versionId: string) => Promise<GeneratedImage>;
    copyToClipboard: (id: string) => Promise<void>;
    revealInFinder: (id: string) => Promise<void>;
  };
  recording: {
    /** Call once after IPC listeners are registered so Fn monitor can start. */
    signalFrontendReady: () => Promise<void>;
    requestMicrophoneAccess: () => Promise<boolean>;
    microphonePermissionStatus: () => Promise<
      "granted" | "denied" | "undetermined" | "unsupported"
    >;
    saveWav: (data: ArrayBuffer) => Promise<{ path: string }>;
    /**
     * Copy an OS-dropped audio path into audio-recordings/drop-cache for
     * `convertFileSrc` / fetch in the webview.
     */
    stageDroppedAudio: (path: string) => Promise<{ path: string; name: string }>;
    showInFolder: (path: string) => Promise<void>;
    exportWav: (data: ArrayBuffer, suggestedName?: string) => Promise<{ path: string } | { cancelled: true }>;
    openFolder: () => Promise<void>;
    /** Count audio files under audio-recordings/ (excludes the local index JSON). */
    countFiles: () => Promise<number>;
    /** File count + summed WAV duration under audio-recordings/. */
    archiveStats: () => Promise<{ fileCount: number; durationMs: number }>;
    /** Running total of dictated words for this profile (seeded from its conversations; not synced). */
    wordsDictated: () => Promise<number>;
    /** Newest saved takes (default 3) for the Settings retry list. */
    listRecent: (limit?: number) => Promise<RecentRecording[]>;
    /** Step timings for the last few dictations, newest first. */
    listDictationTimings: () => Promise<DictationTiming[]>;
    transcribe: (
      data: ArrayBuffer,
      options?: { requestId?: string }
    ) => Promise<{ text: string; cleanupSkipped?: "no_api_key" } | { error: string }>;
    cancelTranscription: (requestId: string) => Promise<void>;
    /** Whether an engine's on-device models are downloaded (Apple is always ready). */
    speechModelStatus: () => Promise<SpeechModelStatus>;
    /** Start an engine's one-time model download in the background. */
    prepareSpeechModel: () => Promise<void>;
    /** Whether the writing-style file at `path` can be read, and how much Clarify will use. */
    writingStyleStatus: (path: string) => Promise<WritingStyleStatus>;
    /** Preferred spellings worth adding, counted from the last 90 days of dictations. */
    suggestGlossary: () => Promise<GlossarySuggestion[]>;
    /** Play a recording cue natively (not throttled with the webview). */
    playChime: (kind: RecordingChime) => Promise<void>;
    pasteText: (text: string) => Promise<void>;
    getGlobalStatus: () => Promise<GlobalRecordingStatus>;
    /** `focused` lands the transcript in the chat input instead of pasting it back. */
    retryGlobalTranscription: (path: string, options?: { focused?: boolean }) => Promise<void>;
    cancelGlobalTranscription: () => Promise<void>;
    cancelGlobalSession: () => Promise<void>;
    stopGlobalRecording: () => Promise<void>;
    onGlobalRecordingStarted: (cb: (info: { focused: boolean }) => void) => () => void;
    onGlobalRecordingStopped: (cb: () => void) => () => void;
    onGlobalRecordingTranscribing: (
      cb: (info: { recordingPath?: string }) => void,
    ) => () => void;
    onGlobalRecordingCancelled: (cb: () => void) => () => void;
    /** Menu bar "Retry Last Recording" started while Harness is focused. */
    onGlobalRecordingRetrying: (cb: () => void) => () => void;
    onGlobalRecordingError: (
      cb: (info: { message: string; recordingPath?: string; needsAccessibility?: boolean }) => void,
    ) => () => void;
    onGlobalRecordingLevel: (cb: (level: number) => void) => () => void;
    onGlobalTranscriptReady: (cb: (text: string) => void) => () => void;
    onGlobalTranscriptDelivered: (cb: (conversationId: string) => void) => () => void;
  };
  sync: {
    getStatus: () => Promise<SyncStatus>;
    runNow: () => Promise<SyncResult>;
    testConnection: () => Promise<{ ok: boolean; error?: string }>;
    setR2Config: (partial: {
      accountId?: string;
      bucket?: string;
      prefix?: string;
      accessKeyId?: string;
    }) => Promise<SyncStatus>;
    setR2SecretAccessKey: (secret: string) => Promise<void>;
    onChanged: (cb: () => void) => () => void;
  };
  updater: {
    check: () => Promise<void>;
    getStatus: () => Promise<UpdateStatus>;
    downloadAndInstall: () => Promise<void>;
    onStatus: (cb: (status: UpdateStatus) => void) => () => void;
  };
  /** Present when the app is launched with `HARNESS_E2E=1`. */
  e2e?: {
    injectFnEvent: (phase: "down" | "up", ms?: number) => Promise<void>;
  };
}

declare global {
  interface Window {
    harness: HarnessAPI;
  }
}
