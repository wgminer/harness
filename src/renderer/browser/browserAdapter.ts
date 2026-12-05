import type {
  ExternalButtonStatus,
  GmailStatus,
  HarnessAPI,
} from "../../shared/desktopAPI";
import type { SearchResult } from "../../shared/conversationSearch";
import { searchConversations, searchTitleOnly } from "../../shared/conversationSearch";
import { IDLE_UPDATE_STATUS } from "../../shared/updateStatus";
import type { SyncResult, SyncStatus } from "../../shared/sync";
import type { NoteSummary } from "../../shared/writing";
import pkg from "../../../package.json";
import { playWebChime } from "../recording/recordingUtils";
import { createBrowserChat } from "./browserChat";
import { emitBrowserEvent, onBrowserEvent } from "./browserEvents";
import { browserContextPreview, browserSystemPromptPreview } from "./browserPrompt";
import { createBrowserStore, type BrowserSecrets } from "./browserStore";
import type { HostedProviderId } from "../../shared/chatProviders";
import { demoAlternatives, demoTighten } from "./browserRefine";

const WEB_UNSUPPORTED = "This action is desktop-only. The browser shell keeps chat, notes, and settings in localStorage.";
const gmailStub: GmailStatus = { clientConfigured: false, connected: false, email: null };
const externalButtonStub: ExternalButtonStatus = {
  enabled: false,
  host: "voicepe.local",
  keyConfigured: false,
  state: "off",
  message: null,
  useMic: false,
  micAvailable: false,
};

/** The browser store keeps its older per-provider secret names. */
const BROWSER_PROVIDER_SECRET = {
  openai: "openaiApiKey",
  claude: "anthropicApiKey",
  google: "googleApiKey",
  openrouter: "openRouterApiKey",
} as const satisfies Record<HostedProviderId, keyof BrowserSecrets>;

function browserProviderKeys(store: ReturnType<typeof createBrowserStore>): Record<HostedProviderId, string> {
  const secrets = store.secrets();
  return mapProviderKeys(BROWSER_PROVIDER_SECRET, (field) => secrets[field]);
}

function mapProviderKeys<A, B>(
  keys: Record<HostedProviderId, A>,
  fn: (value: A) => B,
): Record<HostedProviderId, B> {
  return {
    openai: fn(keys.openai),
    claude: fn(keys.claude),
    google: fn(keys.google),
    openrouter: fn(keys.openrouter),
  };
}

function browserSyncStatus(): SyncStatus {
  return {
    provider: "s3Backup",
    configured: false,
    accountId: null,
    bucket: null,
    prefix: null,
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastAction: null,
    lastSyncedRevision: null,
    remoteRevision: null,
    statusLine: "Browser — localStorage only",
  };
}

function noteSummaries(notes: Array<{ id: string; title: string; updatedAt: number; createdAt: number; wordCount: number }>): NoteSummary[] {
  return notes.map(({ id, title, updatedAt, createdAt, wordCount }) => ({
    id,
    title,
    updatedAt,
    createdAt,
    wordCount,
  }));
}

export function createBrowserAdapter(): HarnessAPI {
  const store = createBrowserStore();
  const chat = createBrowserChat(store);

  return {
    app: {
      getVersion: async () => `${pkg.version}-web`,
    },
    env: {
      isHarnessE2E: async () => false,
      isHarnessDev: async () => true,
      isStubImages: async () => true,
      isHarnessWeb: async () => true,
    },
    system: {
      getPlatform: async () => "linux",
      macosAccessibilityTrusted: async () => true,
      requestAccessibilityPrompt: async () => false,
      openAccessibilitySettings: async () => {},
      openMicrophoneSettings: async () => {},
      showInFolder: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
    },
    settings: {
      get: async () => store.settings(),
      set: async (partial) => {
        store.setSettings(partial);
      },
      getSystemPromptPreview: async (platform) => browserSystemPromptPreview(store, platform),
    },
    credentials: {
      getStatus: async () => ({
        providerKeys: mapProviderKeys(browserProviderKeys(store), (key) => key.trim().length > 0),
        hasTavilyApiKey: store.secrets().tavilyApiKey.trim().length > 0,
        hasR2SecretAccessKey: false,
        encryptionAvailable: false,
        // The browser shell only streams from OpenAI (or dummy replies).
        chatProvider: "openai",
        chatModelReady: store.secrets().openaiApiKey.trim().length > 0,
      }),
      getSecretsForSettings: async () => ({
        providerApiKeys: browserProviderKeys(store),
        tavilyApiKey: store.secrets().tavilyApiKey,
        r2SecretAccessKey: store.secrets().r2SecretAccessKey,
      }),
      setProviderApiKey: async (provider, value) => {
        store.setSecret(BROWSER_PROVIDER_SECRET[provider], value.trim());
      },
      setTavilyApiKey: async (value) => {
        store.setSecret("tavilyApiKey", value.trim());
      },
      setR2SecretAccessKey: async () => {},
    },
    externalButton: {
      getStatus: async () => externalButtonStub,
      configure: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
      onStatus: () => () => {},
    },
    gmail: {
      getStatus: async () => gmailStub,
      setClient: async () => gmailStub,
      connect: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
      disconnect: async () => gmailStub,
    },
    memory: {
      createConversation: async () => store.createConversation(),
      getConversation: async (id) => store.conversation(id) ?? null,
      listConversations: async () =>
        store.conversations().map((c) => ({
          id: c.id,
          title: c.title,
          createdAt: c.createdAt,
          sessionKind: c.sessionKind,
          hasAssistantReply: c.hasAssistantReply,
          hasMessages: c.hasMessages,
          dictationReplyAction: c.dictationReplyAction,
        })),
      deleteConversation: async (id) => {
        store.deleteConversation(id);
      },
      getMessages: async (id) => store.conversation(id)?.messages ?? [],
      appendMessage: async (conversationId, role, content, meta) => {
        store.appendMessage(conversationId, role, content, meta);
      },
      searchConversations: async (query, composeFirstOnly) => {
        const conversationHits = searchConversations(
          store.conversations().map((c) => ({
            id: c.id,
            title: c.title,
            createdAt: c.createdAt,
            sessionKind: c.sessionKind,
            hasAssistantReply: c.hasAssistantReply,
            hasMessages: c.hasMessages,
            messages: c.messages,
          })),
          query,
          { requireMessages: composeFirstOnly === true },
        );
        const noteHits = searchTitleOnly(
          store.notes().map((n) => ({ id: n.id, title: n.title, activityAt: n.updatedAt })),
          query,
          "note",
        );
        const results: SearchResult[] = [...conversationHits, ...noteHits];
        results.sort((a, b) => b.score - a.score || b.createdAt - a.createdAt);
        return results;
      },
      importFromChatGPTFolder: async () => ({
        imported: 0,
        errors: [WEB_UNSUPPORTED],
      }),
      previewClaudeImport: async () => ({
        folderPath: null,
        found: 0,
        alreadyImported: 0,
        conversations: [],
        errors: [WEB_UNSUPPORTED],
      }),
      confirmClaudeImport: async () => ({
        imported: 0,
        updated: 0,
        errors: [WEB_UNSUPPORTED],
      }),
      openAppDataFolder: async () => {
        console.info("Browser shell data is in localStorage under harness.web.v1");
      },
      getDataStatus: async () => {
        const conversations = store.conversations();
        return {
          localDataDir: "browser:localStorage",
          appStateDir: "browser:localStorage",
          localDataExists: true,
          conversationsCount: conversations.length,
          messageFilesCount: conversations.filter((c) => c.messages.length > 0).length,
          notesFilesCount: store.notes().length,
          hasSettingsFile: true,
          recordingsDir: "browser:unavailable",
          recordingsLocalOnly: true as const,
          legacyMemoryDir: "",
          legacyMemoryExists: false,
          sync: browserSyncStatus(),
        };
      },
      cleanupLegacyMemory: async () => ({ removed: false }),
      setConversationTitle: async (conversationId, title) => {
        store.setConversationTitle(conversationId, title);
        emitBrowserEvent("chat:conversationTitleUpdated", { conversationId });
      },
      markVoiceDictationSession: async (conversationId) => conversationId,
      linkDictationRecording: async () => {},
      getConversationRecordings: async () => ({ recordings: [] }),
    },
    chat: {
      send: (conversationId, content) => chat.send(conversationId, content),
      polishLastUser: (conversationId) => chat.polishLastUser(conversationId),
      generateReply: (conversationId) => chat.generateReply(conversationId),
      ensureDictationReplyAction: async () => "run",
      stop: () => chat.stop(),
      resolveGatedTool: async () => {},
      getActiveTurn: async () => ({
        conversationId: null,
        hasActiveStream: false,
        content: "",
        pendingTools: [],
      }),
      getContextPreview: async (conversationId) => browserContextPreview(store, conversationId),
      onStreamChunk: (cb) =>
        onBrowserEvent<{ conversationId: string; chunk: string }>("chat:streamChunk", (p) =>
          cb(p.conversationId, p.chunk),
        ),
      onStreamReasoning: () => () => {},
      onStreamEnd: (cb) =>
        onBrowserEvent<{ conversationId: string }>("chat:streamEnd", (p) => cb(p.conversationId)),
      onNoteStreamOpen: () => () => {},
      onNoteStreamChunk: () => () => {},
      onNoteStreamClose: () => () => {},
      onToolPanelUpdate: () => () => {},
      onConversationTitleUpdated: (cb) =>
        onBrowserEvent<{ conversationId: string }>("chat:conversationTitleUpdated", (p) =>
          cb(p.conversationId),
        ),
      onTitleGenerationStarted: (cb) =>
        onBrowserEvent<{ conversationId: string }>("chat:titleGenerationStarted", (p) =>
          cb(p.conversationId),
        ),
      onTitleGenerationEnded: (cb) =>
        onBrowserEvent<{ conversationId: string }>("chat:titleGenerationEnded", (p) =>
          cb(p.conversationId),
        ),
      onDictationReplyActionUpdated: () => () => {},
    },
    uiSession: {
      get: async () => store.uiSession(),
      set: async (partial) => store.setUiSession(partial),
    },
    customization: {
      getLayoutOptions: async () => store.layout(),
      setLayout: async (o) => {
        store.setLayout(o);
        emitBrowserEvent("customization:updated", { type: "layout" });
      },
      onUpdated: (cb) => onBrowserEvent<{ type: string }>("customization:updated", cb),
    },
    terminal: {
      open: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
      write: async () => {},
      resize: async () => {},
      close: async () => {},
      onData: () => () => {},
      onExit: () => () => {},
    },
    search: {
      lookupImage: async () => ({ query: "", error: WEB_UNSUPPORTED }),
    },
    notes: {
      list: async () => noteSummaries(store.notes()),
      create: async (title, content) => store.createNote(title, content),
      read: async (id) => store.readNote(id),
      save: async (id, content) => store.saveNote(id, content),
      delete: async (id) => store.deleteNote(id),
      showInFolder: async () => {},
      proposeEdit: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
      spellCheck: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
      // Canned results so the refine panel can be designed without a model.
      alternatives: async ({ selectedText }) => demoAlternatives(selectedText),
      tighten: async ({ selectedText, compare }) =>
        compare
          ? [
              { text: demoTighten(selectedText), label: "OpenAI" },
              { text: demoTighten(selectedText).replace(/\bvery\b\s*/gi, ""), label: "Claude" },
            ]
          : [{ text: demoTighten(selectedText) }],
      voiceEdit: async ({ spokenText }) => [{ text: (spokenText ?? "").trim() }],
      print: async () => ({ success: false }),
      openSticky: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
      setStickyPinned: async () => {},
      setStickyTitle: async () => {},
      popInSticky: async () => {},
      onOpenInMain: () => () => {},
      onChanged: () => () => {},
    },
    files: {
      readText: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
      stat: async () => null,
      saveText: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
      importAsNote: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
      openWindow: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
      installCli: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
    },
    images: {
      list: async () => [],
      create: async () => {
        throw new Error("Image generation is not available in the browser debug shell.");
      },
      read: async () => null,
      delete: async () => [],
      generate: async () => {
        throw new Error("Image generation is not available in the browser debug shell.");
      },
      setActiveVersion: async () => {
        throw new Error("Image generation is not available in the browser debug shell.");
      },
      cancel: async () => {},
      deleteVersion: async () => {
        throw new Error("Image generation is not available in the browser debug shell.");
      },
      copyToClipboard: async () => {},
      revealInFinder: async () => {},
    },
    recording: {
      signalFrontendReady: async () => {},
      requestMicrophoneAccess: async () => false,
      microphonePermissionStatus: async () => "unsupported",
      saveWav: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
      stageDroppedAudio: async () => {
        throw new Error(WEB_UNSUPPORTED);
      },
      showInFolder: async () => {},
      exportWav: async () => ({ cancelled: true as const }),
      openFolder: async () => {},
      countFiles: async () => 0,
      archiveStats: async () => ({ fileCount: 0, durationMs: 0 }),
      wordsDictated: async () => 0,
      listRecent: async () => [],
      listDictationTimings: async () => [],
      transcribe: async () => ({ error: WEB_UNSUPPORTED }),
      cancelTranscription: async () => {},
      speechModelStatus: async () => ({ state: "ready" as const }),
      prepareSpeechModel: async () => {},
      writingStyleStatus: async () => ({ state: "none" as const }),
      suggestGlossary: async () => [],
      playChime: async (kind) => {
        await playWebChime(kind);
      },
      pasteText: async () => {},
      getGlobalStatus: async () => ({
        monitorHealth: "stopped",
        frontendReady: true,
        hotkeyActive: false,
        sessionMode: "idle",
        captureBackend: "none",
        microphonePermission: "unsupported",
      }),
      retryGlobalTranscription: async () => {},
      cancelGlobalTranscription: async () => {},
      cancelGlobalSession: async () => {},
      stopGlobalRecording: async () => {},
      onGlobalRecordingStarted: () => () => {},
      onGlobalRecordingStopped: () => () => {},
      onGlobalRecordingTranscribing: () => () => {},
      onGlobalRecordingCancelled: () => () => {},
      onGlobalRecordingRetrying: () => () => {},
      onGlobalRecordingError: () => () => {},
      onGlobalRecordingLevel: () => () => {},
      onGlobalTranscriptReady: () => () => {},
      onGlobalTranscriptDelivered: () => () => {},
    },
    weather: {
      getCurrent: async () => {
        const zip = store.settings().weather?.defaultZip ?? "";
        return {
          tempF: 0,
          place: "Browser",
          state: "",
          zip,
          weather: "debug",
          label: "Browser",
        };
      },
    },
    sync: {
      getStatus: async () => browserSyncStatus(),
      runNow: async (): Promise<SyncResult> => ({
        ok: true,
        status: browserSyncStatus(),
      }),
      testConnection: async () => ({ ok: false, error: WEB_UNSUPPORTED }),
      setR2Config: async () => browserSyncStatus(),
      setR2SecretAccessKey: async () => {},
      onChanged: () => () => {},
    },
    updater: {
      check: async () => {},
      getStatus: async () => IDLE_UPDATE_STATUS,
      downloadAndInstall: async () => {},
      onStatus: () => () => {},
    },
  };
}
