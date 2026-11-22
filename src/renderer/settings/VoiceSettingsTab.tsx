import { ArrowRight, Loader2 } from "lucide-react";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { GlobalRecordingStatus, WritingStyleStatus } from "../../shared/desktopAPI";
import { settingsSection } from "../../shared/settingsPage";
import { DEFAULT_SETTINGS } from "../../shared/types";
import {
  TRANSCRIPTION_ENGINES,
  type TranscriptionEngineId,
  type TranscriptionEngineStatus,
} from "../../shared/transcriptionEngines";
import { Modal } from "../ui/Modal";
import { DictationTimingBody } from "./DictationTimingBody";
import { ExternalButtonRows } from "./ExternalButtonRows";
import { RecentRecordingsRows } from "./RecentRecordingsRows";
import {
  SettingsDisclosure,
  SettingsPane,
  SettingsPanelBlock,
  SettingsPill,
  SettingsRow,
  SettingsSwitchRow,
} from "./SettingsPanel";
import { SettingsTabPanel } from "./SettingsTabPanel";
import { SpellingSuggestions } from "./SpellingSuggestions";
import { SpellingTagInput } from "./SpellingTagInput";
import { VoicePermissionRows } from "./VoicePermissionRows";
import { VoicePipeline } from "./VoicePipeline";
import { useExternalButtonStatus } from "./useExternalButtonStatus";

const D = DEFAULT_SETTINGS;

const ENGINE_STATUS_POLL_MS = 2000;
const STYLE_STATUS_DEBOUNCE_MS = 400;

const SECTION = {
  trigger: "settings-voice-trigger",
  deskButton: "settings-voice-desk-button",
  transcribe: "settings-voice-transcribe",
  cleanup: "settings-voice-cleanup",
  clarify: "settings-voice-clarify",
  deliver: "settings-voice-deliver",
} as const;

/** Parakeet model readiness; starts the one-time download when models are missing. */
function useEngineStatus(engine: TranscriptionEngineId) {
  const [status, setStatus] = useState<TranscriptionEngineStatus | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (engine === "apple") {
      setStatus(null);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const api = window.harness.recording;
    const poll = async () => {
      try {
        let next = await api.transcriptionEngineStatus(engine);
        if (next.state === "missing") {
          await api.prepareTranscriptionEngine(engine);
          next = { state: "downloading" };
        }
        if (cancelled) return;
        setStatus(next);
        if (next.state === "downloading") timer = setTimeout(poll, ENGINE_STATUS_POLL_MS);
      } catch (err) {
        if (!cancelled) setStatus({ state: "failed", error: String(err) });
      }
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [engine, attempt]);

  const retry = async () => {
    await window.harness.recording.prepareTranscriptionEngine(engine);
    setAttempt((n) => n + 1);
  };

  return { status, retry };
}

/** Re-checks the style file a moment after the path stops changing. */
function useWritingStyleStatus(path: string) {
  const [status, setStatus] = useState<WritingStyleStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      window.harness.recording
        .writingStyleStatus(path)
        .then((next) => {
          if (!cancelled) setStatus(next);
        })
        .catch(() => {
          if (!cancelled) setStatus({ state: "missing" });
        });
    }, STYLE_STATUS_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [path]);

  return status;
}

function writingStyleDescription(status: WritingStyleStatus | null): string {
  if (status?.state === "loaded") return `Loaded, ${(status.chars ?? 0).toLocaleString()} characters.`;
  if (status?.state === "missing") return "File not found.";
  return "A file that describes how you write, such as a voice guide.";
}

export interface VoiceSettingsTabProps {
  isMac: boolean;
  globalFnHotkey: boolean;
  setGlobalFnHotkey: (value: boolean) => void;
  accessibilityTrusted: boolean | null;
  requestAccessibility: () => void;
  globalRecordingStatus: GlobalRecordingStatus | null;
  refreshGlobalRecordingStatus: () => Promise<void>;
  transcriptionEngine: TranscriptionEngineId;
  setTranscriptionEngine: (value: TranscriptionEngineId) => void;
  cleanupEnabled: boolean;
  setCleanupEnabled: (value: boolean) => void;
  cleanupPrompt: string;
  setCleanupPrompt: (value: string) => void;
  transcriptGlossary: string[];
  setTranscriptGlossary: Dispatch<SetStateAction<string[]>>;
  writingStylePath: string;
  setWritingStylePath: (value: string) => void;
  autoSend: boolean;
  setAutoSend: (value: boolean) => void;
  bringToFrontOnBackgroundDictation: boolean;
  setBringToFrontOnBackgroundDictation: (value: boolean) => void;
  /** True when the chosen chat provider can run (its key is saved, or it is local). */
  openAIConfigured: boolean;
}

export function VoiceSettingsTab({
  isMac,
  globalFnHotkey,
  setGlobalFnHotkey,
  accessibilityTrusted,
  requestAccessibility,
  globalRecordingStatus,
  refreshGlobalRecordingStatus,
  transcriptionEngine,
  setTranscriptionEngine,
  cleanupEnabled,
  setCleanupEnabled,
  cleanupPrompt,
  setCleanupPrompt,
  transcriptGlossary,
  setTranscriptGlossary,
  writingStylePath,
  setWritingStylePath,
  autoSend,
  setAutoSend,
  bringToFrontOnBackgroundDictation,
  setBringToFrontOnBackgroundDictation,
  openAIConfigured,
}: VoiceSettingsTabProps) {
  const [cleanupPromptDraft, setCleanupPromptDraft] = useState(cleanupPrompt);
  const [cleanupPromptModalOpen, setCleanupPromptModalOpen] = useState(false);
  const { status: engineStatus, retry: retryEngineDownload } = useEngineStatus(transcriptionEngine);
  const writingStyleStatus = useWritingStyleStatus(writingStylePath);
  const engineLabel = TRANSCRIPTION_ENGINES.find((e) => e.id === transcriptionEngine)?.label ?? "";
  const fnActive = isMac && globalFnHotkey;
  const [buttonStatus, setButtonStatus] = useExternalButtonStatus();
  const buttonOn = isMac && buttonStatus?.enabled === true;
  const buttonConnected = buttonOn && buttonStatus?.state === "connected";

  const openCleanupPromptModal = () => {
    setCleanupPromptDraft(cleanupPrompt);
    setCleanupPromptModalOpen(true);
  };

  const closeCleanupPromptModal = () => {
    setCleanupPromptDraft(cleanupPrompt);
    setCleanupPromptModalOpen(false);
  };

  const saveCleanupPrompt = () => {
    const trimmed = cleanupPromptDraft.trim();
    if (!trimmed) return;
    setCleanupPrompt(trimmed);
    setCleanupPromptModalOpen(false);
  };

  const resetCleanupPromptDraft = () => {
    setCleanupPromptDraft(D.transcription?.cleanup?.prompt ?? "");
  };

  const spellingCount = transcriptGlossary.length;

  return (
    <>
      <SettingsTabPanel id="voice">
        <VoicePipeline
          steps={[
            {
              targetId: SECTION.trigger,
              label: fnActive ? "You press Fn" : "You press record",
              value: !buttonOn
                ? fnActive
                  ? "Anywhere on your Mac"
                  : "In Harness"
                : buttonConnected
                  ? "Or the desk button, connected"
                  : "Desk button not connected",
              live: buttonOn ? (buttonConnected ? "ok" : "attention") : undefined,
            },
            {
              targetId: SECTION.transcribe,
              label: "Speech becomes text",
              value: engineStatus?.state === "downloading" ? `${engineLabel}, downloading` : engineLabel,
            },
            {
              targetId: SECTION.cleanup,
              label: "Text gets cleaned",
              value: !cleanupEnabled
                ? "Off"
                : spellingCount > 0
                  ? `${spellingCount} preferred spelling${spellingCount === 1 ? "" : "s"}`
                  : "On",
              off: !cleanupEnabled,
            },
            {
              targetId: SECTION.deliver,
              label: "It lands",
              value: autoSend ? "Sent right away" : "Waits in the composer",
            },
          ]}
        />

        <SettingsPane title="Trigger" id={SECTION.trigger}>
          {isMac ? (
            <>
              <SettingsSwitchRow
                id="globalFnHotkeyToggle"
                testId="settings-global-fn-hotkey"
                label="Press Fn to dictate"
                description="Works in any app. Press it again to stop."
                checked={globalFnHotkey}
                onChange={(e) => setGlobalFnHotkey(e.target.checked)}
              />
              {globalFnHotkey ? (
                <VoicePermissionRows
                  accessibilityTrusted={accessibilityTrusted}
                  requestAccessibility={requestAccessibility}
                  globalRecordingStatus={globalRecordingStatus}
                  refreshGlobalRecordingStatus={refreshGlobalRecordingStatus}
                />
              ) : null}
            </>
          ) : (
            <SettingsRow label="Mic button" description="Press the mic in the composer to start and stop." />
          )}
        </SettingsPane>

        {isMac ? (
          <SettingsPane title="Desk button" id={SECTION.deskButton}>
            <ExternalButtonRows status={buttonStatus} setStatus={setButtonStatus} />
          </SettingsPane>
        ) : null}

        <SettingsPane title="Transcribe" id={SECTION.transcribe}>
          <SettingsPanelBlock>
            <div
              className="settings-engine-cards"
              role="radiogroup"
              aria-label="Transcription engine"
              data-testid="settings-transcription-engine"
            >
              {TRANSCRIPTION_ENGINES.map((engine) => {
                const selected = transcriptionEngine === engine.id;
                return (
                  <button
                    key={engine.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`settings-engine-card${selected ? " settings-engine-card--selected" : ""}`}
                    onClick={() => setTranscriptionEngine(engine.id)}
                  >
                    <span className="settings-engine-card__head">
                      {engine.label}
                      <span className="settings-engine-card__radio" aria-hidden />
                    </span>
                    <span className="settings-row__desc">{engine.description}</span>
                  </button>
                );
              })}
            </div>
          </SettingsPanelBlock>
          {engineStatus?.state === "downloading" ? (
            <SettingsRow
              label="Downloading the model"
              description="Apple Speech is used until it's ready."
              leading={<Loader2 size={16} className="voice-spinner" aria-hidden />}
            />
          ) : null}
          {engineStatus?.state === "failed" ? (
            <SettingsRow
              label="The model didn't download"
              description={`${engineStatus.error ? `${engineStatus.error}. ` : ""}Apple Speech is used instead.`}
            >
              <button type="button" className="btn btn-sm" onClick={() => void retryEngineDownload()}>
                Retry download
              </button>
            </SettingsRow>
          ) : null}
          {engineStatus?.state === "ready" ? (
            <SettingsRow label="Model" description="Downloaded and ready on this Mac.">
              <SettingsPill tone="ok">Ready</SettingsPill>
            </SettingsRow>
          ) : null}
        </SettingsPane>

        <SettingsPane title="Clean up" id={SECTION.cleanup}>
          <SettingsSwitchRow
            id="transcriptCleanupToggle"
            label="Clean up transcripts"
            description="Removes filler words and fixes punctuation with your chat model."
            checked={cleanupEnabled}
            onChange={(e) => {
              const enabled = e.target.checked;
              setCleanupEnabled(enabled);
              if (!enabled) setCleanupPromptModalOpen(false);
            }}
          />
          {cleanupEnabled && !openAIConfigured ? (
            <SettingsRow
              label="Needs a chat model"
              description={`Add an OpenAI key, or pick another provider, in ${settingsSection("Connections")}.`}
            />
          ) : null}
          {cleanupEnabled ? (
            <>
              <SettingsPanelBlock>
                <div className="settings-row__text">
                  <label className="settings-row__label" htmlFor="settings-spellings-input">
                    Preferred spellings
                  </label>
                  <span className="settings-row__desc">
                    Names and terms cleanup should prefer, including close variants.
                  </span>
                </div>
                <SpellingTagInput
                  id="settings-spellings-input"
                  terms={transcriptGlossary}
                  setTerms={setTranscriptGlossary}
                />
                <SpellingSuggestions terms={transcriptGlossary} setTerms={setTranscriptGlossary} />
                <div className="settings-cleanup-example" aria-label="Example">
                  <div className="settings-cleanup-example__side">
                    <span className="settings-cleanup-example__label">Heard</span>
                    <span className="settings-cleanup-example__heard">
                      um, so ask cloud code to, uh, check the harness build
                    </span>
                  </div>
                  <ArrowRight size={14} className="settings-cleanup-example__arrow" aria-hidden />
                  <div className="settings-cleanup-example__side">
                    <span className="settings-cleanup-example__label">Cleaned</span>
                    <span className="settings-cleanup-example__clean">
                      Ask <mark>Claude Code</mark> to check the <mark>Harness</mark> build.
                    </span>
                  </div>
                </div>
              </SettingsPanelBlock>
              <SettingsRow label="Prompt" description="The instructions cleanup follows.">
                <button type="button" className="btn btn-sm" onClick={openCleanupPromptModal}>
                  Edit
                </button>
              </SettingsRow>
            </>
          ) : null}
        </SettingsPane>

        <SettingsPane title="Clarify" id={SECTION.clarify}>
          <SettingsRow
            label="Shift and Fn"
            description="Hold Shift when you press Fn to stop. The dictation is rewritten to say the same thing more clearly before it lands."
          />
          <SettingsPanelBlock>
            <div className="settings-row__text">
              <label className="settings-row__label" htmlFor="settings-writing-style-input">
                Writing style
              </label>
              <span className="settings-row__desc">{writingStyleDescription(writingStyleStatus)}</span>
            </div>
            <input
              id="settings-writing-style-input"
              className="settings-path-input"
              type="text"
              value={writingStylePath}
              onChange={(e) => setWritingStylePath(e.target.value)}
              placeholder="~/Projects/preferences/skills/voice/skill.md"
              spellCheck={false}
              autoComplete="off"
            />
          </SettingsPanelBlock>
          {!openAIConfigured ? (
            <SettingsRow
              label="Needs a chat model"
              description={`Add an OpenAI key, or pick another provider, in ${settingsSection("Connections")}.`}
            />
          ) : null}
        </SettingsPane>

        <SettingsPane title="Deliver" id={SECTION.deliver}>
          <SettingsSwitchRow
            id="autoSendToggle"
            testId="settings-auto-send"
            label="Send after dictation"
            description="Off leaves the text in the composer to edit first."
            checked={autoSend}
            onChange={(e) => setAutoSend(e.target.checked)}
          />
          <SettingsSwitchRow
            id="bringToFrontOnBackgroundDictationToggle"
            testId="settings-bring-to-front-background-dictation"
            label="Bring Harness forward"
            description="When you dictate from another app."
            checked={bringToFrontOnBackgroundDictation}
            onChange={(e) => setBringToFrontOnBackgroundDictation(e.target.checked)}
          />
        </SettingsPane>

        <SettingsPane
          title="Recordings"
          description="Audio is saved even when transcription fails. Retry sends a take through dictation again."
        >
          <RecentRecordingsRows />
          <SettingsDisclosure label="Dictation timing" description="How long each step took, last five.">
            <DictationTimingBody />
          </SettingsDisclosure>
        </SettingsPane>
      </SettingsTabPanel>

      <Modal
        open={cleanupPromptModalOpen}
        onClose={closeCleanupPromptModal}
        title="Automatic text cleanup prompt"
        data-testid="settings-cleanup-prompt-modal"
        footer={
          <>
            <button type="button" className="btn" onClick={closeCleanupPromptModal}>
              Cancel
            </button>
            <button type="button" className="btn btn-outline" onClick={resetCleanupPromptDraft}>
              Reset to Default
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={saveCleanupPrompt}
              disabled={!cleanupPromptDraft.trim()}
            >
              Save
            </button>
          </>
        }
      >
        <div className="app-modal-stack">
          <label className="app-modal-field">
            <span className="app-modal-field__label">Prompt text</span>
            <textarea
              value={cleanupPromptDraft}
              onChange={(e) => setCleanupPromptDraft(e.target.value)}
              className="app-modal-input app-modal-input--multiline"
              rows={6}
            />
          </label>
        </div>
      </Modal>

    </>
  );
}
