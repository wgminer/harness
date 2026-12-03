import { ArrowRight, Loader2 } from "../ui/icons";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { GlobalRecordingStatus, WritingStyleStatus } from "../../shared/desktopAPI";
import { settingsSection } from "../../shared/settingsPage";
import { DEFAULT_SETTINGS } from "../../shared/types";
import type { SpeechModelStatus } from "../../shared/speechModel";
import { Modal } from "../ui/Modal";
import { DictationTimingBody } from "./DictationTimingBody";
import { ExternalButtonRows } from "./ExternalButtonRows";
import { RecentRecordingsRows } from "./RecentRecordingsRows";
import {
  SettingsPane,
  SettingsPanelBlock,
  SettingsPill,
  SettingsRow,
  SettingsRowText,
  SettingsSwitchRow,
} from "./SettingsPanel";
import { SettingsTabPanel } from "./SettingsTabPanel";
import { SpellingSuggestions } from "./SpellingSuggestions";
import { SpellingTagInput } from "./SpellingTagInput";
import { VoicePermissionRows } from "./VoicePermissionRows";
import { VoicePipeline } from "./VoicePipeline";
import { useExternalButtonStatus } from "./useExternalButtonStatus";

const D = DEFAULT_SETTINGS;

const MODEL_STATUS_POLL_MS = 2000;
const STYLE_STATUS_DEBOUNCE_MS = 400;

const SECTION = {
  trigger: "settings-voice-trigger",
  deskButton: "settings-voice-desk-button",
  transcribe: "settings-voice-transcribe",
  cleanup: "settings-voice-cleanup",
  clarify: "settings-voice-clarify",
  deliver: "settings-voice-deliver",
} as const;

/** Parakeet model readiness; starts the one-time download when it's missing. */
function useSpeechModelStatus() {
  const [status, setStatus] = useState<SpeechModelStatus | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const api = window.harness.recording;
    const poll = async () => {
      try {
        let next = await api.speechModelStatus();
        if (next.state === "missing") {
          await api.prepareSpeechModel();
          next = { state: "downloading" };
        }
        if (cancelled) return;
        setStatus(next);
        if (next.state === "downloading") timer = setTimeout(poll, MODEL_STATUS_POLL_MS);
      } catch (err) {
        if (!cancelled) setStatus({ state: "failed", error: String(err) });
      }
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [attempt]);

  const retry = async () => {
    await window.harness.recording.prepareSpeechModel();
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
  typeAtCursor: boolean;
  setBringToFrontOnBackgroundDictation: (value: boolean) => void;
  setTypeAtCursor: (value: boolean) => void;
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
  typeAtCursor,
  setBringToFrontOnBackgroundDictation,
  setTypeAtCursor,
  openAIConfigured,
}: VoiceSettingsTabProps) {
  const [cleanupPromptDraft, setCleanupPromptDraft] = useState(cleanupPrompt);
  const [cleanupPromptModalOpen, setCleanupPromptModalOpen] = useState(false);
  const { status: modelStatus, retry: retryModelDownload } = useSpeechModelStatus();
  const writingStyleStatus = useWritingStyleStatus(writingStylePath);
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
              label: "Trigger",
              value: !buttonOn
                ? fnActive
                  ? "Fn key"
                  : "Mic button"
                : buttonConnected
                  ? fnActive
                    ? "Fn key, desk button"
                    : "Mic button, desk button"
                  : "Desk button disconnected",
            },
            {
              targetId: SECTION.transcribe,
              label: "Transcribe",
              value: modelStatus?.state === "downloading" ? "Parakeet, downloading" : "Parakeet",
            },
            {
              targetId: SECTION.cleanup,
              label: "Clean up",
              value: !cleanupEnabled
                ? "Off"
                : spellingCount > 0
                  ? `On, ${spellingCount} spelling${spellingCount === 1 ? "" : "s"}`
                  : "On",
              off: !cleanupEnabled,
            },
            {
              targetId: SECTION.deliver,
              label: "Deliver",
              value: autoSend ? "Auto-send" : "Composer",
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
            <SettingsRow label="Mic button" description="In the composer, click the mic to start and stop." />
          )}
        </SettingsPane>

        {isMac ? (
          <SettingsPane title="Desk button" id={SECTION.deskButton}>
            <ExternalButtonRows status={buttonStatus} setStatus={setButtonStatus} />
          </SettingsPane>
        ) : null}

        <SettingsPane title="Transcribe" id={SECTION.transcribe}>
          {modelStatus?.state === "downloading" ? (
            <SettingsRow
              label="Downloading Parakeet"
              description="About 450 MB, one time only. Dictation works when it finishes."
              leading={<Loader2 size={16} className="voice-spinner" aria-hidden />}
            />
          ) : null}
          {modelStatus?.state === "failed" ? (
            <SettingsRow
              label="Parakeet didn't download"
              description={`${modelStatus.error ? `${modelStatus.error}. ` : ""}Dictation needs it to work.`}
            >
              <button type="button" className="btn btn-sm" onClick={() => void retryModelDownload()}>
                Retry download
              </button>
            </SettingsRow>
          ) : null}
          {modelStatus?.state === "ready" ? (
            <SettingsRow label="Parakeet" description="Runs on this Mac. Your audio never leaves it.">
              <SettingsPill tone="ok">Ready</SettingsPill>
            </SettingsRow>
          ) : null}
        </SettingsPane>

        <SettingsPane title="Clean up" id={SECTION.cleanup}>
          <SettingsSwitchRow
            id="transcriptCleanupToggle"
            label="Clean up transcripts"
            description="Your chat model drops filler words and fixes punctuation."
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
              description={`Add a provider in ${settingsSection("Connections")}.`}
            />
          ) : null}
          {cleanupEnabled ? (
            <>
              <SettingsPanelBlock>
                <SettingsRowText
                  label="Preferred spellings"
                  description="Names and terms cleanup should prefer, including close variants."
                  htmlFor="settings-spellings-input"
                />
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
              <SettingsRow label="Prompt" description="The instructions your chat model uses for cleanup.">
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
            description="Hold Shift as you press Fn to stop. Your chat model rewrites the dictation more clearly."
          />
          <SettingsPanelBlock>
            <SettingsRowText
              label="Writing style"
              description={writingStyleDescription(writingStyleStatus)}
              htmlFor="settings-writing-style-input"
            />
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
              description={`Add a provider in ${settingsSection("Connections")}.`}
            />
          ) : null}
        </SettingsPane>

        <SettingsPane title="Deliver" id={SECTION.deliver}>
          <SettingsSwitchRow
            id="autoSendToggle"
            testId="settings-auto-send"
            label="Send after dictation"
            description="When off, the text stays in the composer so you can edit it."
            checked={autoSend}
            onChange={(e) => setAutoSend(e.target.checked)}
          />
          <SettingsSwitchRow
            id="typeAtCursorToggle"
            testId="settings-type-at-cursor"
            label="Type at cursor"
            description="In other apps, words appear as you speak, without cleanup or Clarify."
            checked={typeAtCursor}
            onChange={(e) => setTypeAtCursor(e.target.checked)}
          />
          <SettingsSwitchRow
            id="bringToFrontOnBackgroundDictationToggle"
            testId="settings-bring-to-front-background-dictation"
            label="Bring Harness forward"
            description={
              typeAtCursor
                ? "Off while Type at cursor is on."
                : "Shows Harness when you dictate from another app."
            }
            checked={bringToFrontOnBackgroundDictation && !typeAtCursor}
            disabled={typeAtCursor}
            onChange={(e) => setBringToFrontOnBackgroundDictation(e.target.checked)}
          />
        </SettingsPane>

        <SettingsPane title="Recordings">
          <RecentRecordingsRows />
        </SettingsPane>

        <SettingsPane title="Dictation timing" description="Your last five dictations, newest first. Bars that overlap ran at the same time.">
          <DictationTimingBody />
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
