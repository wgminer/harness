import { useState, useRef } from "react";
import { SETTINGS_PAGE_TITLE } from "../../shared/settingsPage";
import { SyncQrModal } from "./SyncQrModal";
import { CliInstallRow } from "./CliInstallRow";
import { ConnectionsSettingsTab } from "./ConnectionsSettingsTab";
import { DataSettingsTab } from "./DataSettingsTab";
import { GeneralSettingsTab } from "./GeneralSettingsTab";
import { NotesTemplatesTab } from "./NotesTemplatesTab";
import { SettingsPane, SettingsSwitchRow } from "./SettingsPanel";
import { SettingsSaveToast } from "./SettingsSaveToast";
import { SettingsSwitchProvider } from "./SettingsSwitchContext";
import { StatusTab } from "./StatusTab";
import { SETTINGS_SYNC_SECTION_ID } from "./SyncPane";
import { VoiceSettingsTab } from "./VoiceSettingsTab";
import { WorkspaceHeader } from "../ui/WorkspaceHeader";
import { useSyncStatus } from "../hooks/useSyncStatus";
import type { SettingsTabId } from "./settingsNavConfig";
import { SettingsTabStrip } from "./SettingsTabStrip";
import { shouldLoadSettingsSecrets } from "./settingsSessionCache";
import { useSettingsForm } from "./useSettingsForm";
import { useSettingsNavigation } from "./useSettingsNavigation";

interface SettingsViewProps {
  /** After ChatGPT import (new conversations in sidebar). */
  onImportComplete?: () => void;
  /** After sync pull/merge (sidebar list may have changed). */
  onSyncComplete?: () => void;
  /** Open a specific tab when the view mounts (e.g. from first-run setup). */
  initialTab?: SettingsTabId;
  /** Fires after debounced settings autosave completes. */
  onSettingsChanged?: () => void;
  /** When true, "New note" opens a windowed note instead of the main Editor. */
  openNoteInStickyWindow?: boolean;
  onOpenNoteInStickyWindowChange?: (value: boolean) => void;
  /** Known from app setup; used for Voice cleanup hint before secrets load. */
  openAIConfigured?: boolean;
}

export function SettingsView({
  onImportComplete,
  onSyncComplete,
  initialTab,
  onSettingsChanged,
  openNoteInStickyWindow = false,
  onOpenNoteInStickyWindowChange,
  openAIConfigured = false,
}: SettingsViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { activeTab, openTab } = useSettingsNavigation(initialTab, scrollRef);
  const [syncQrOpen, setSyncQrOpen] = useState(false);
  const { visibleError: syncError, dismissError: dismissSyncError } = useSyncStatus();

  const form = useSettingsForm({
    onSettingsChanged,
    wantsSecrets: shouldLoadSettingsSecrets(activeTab, syncQrOpen, false),
    pollRecordingStatus: activeTab === "voice" || activeTab === "status",
  });
  const {
    tavilyApiKey, setTavilyApiKey, todoistApiToken, setTodoistApiToken,
    r2SecretAccessKey, setR2SecretAccessKey, r2AccountId, setR2AccountId, r2Bucket, setR2Bucket,
    r2Prefix, setR2Prefix, r2AccessKeyId, setR2AccessKeyId,
    cleanupEnabled, setCleanupEnabled, cleanupPrompt, setCleanupPrompt,
    transcriptGlossary, setTranscriptGlossary,
    writingStylePath, setWritingStylePath,
    noteTemplates, defaultNoteTemplateId, handleTemplatesChange,
    autoSend, setAutoSend, globalFnHotkey, setGlobalFnHotkey,
    bringToFrontOnBackgroundDictation, setBringToFrontOnBackgroundDictation,
    openToComposeOnLaunch, setOpenToComposeOnLaunch,
    accent, setAccent, appearanceTheme, setAppearanceTheme, cropCursor, setCropCursor,
    chatFont, setChatFont,
    saveStatus, secretsLoaded, switchAnimationsReady, persistSettings, registerDataRefresh,
    platform, isMac, accessibilityTrusted, requestAccessibility,
    globalRecordingStatus, refreshGlobalRecordingStatus,
  } = form;

  const reviewSyncError = () => openTab("data", { section: SETTINGS_SYNC_SECTION_ID, focusEmpty: true });

  return (
    <div className="workspace-page settings-page">
      <div ref={scrollRef} className="workspace-scroll settings-scroll">
        <WorkspaceHeader title={SETTINGS_PAGE_TITLE}>
          <SettingsTabStrip
            activeTab={activeTab}
            onSelect={(tab) => openTab(tab)}
            label={`${SETTINGS_PAGE_TITLE} sections`}
          />
        </WorkspaceHeader>
        <SettingsSwitchProvider animationsReady={switchAnimationsReady}>
        <div className="workspace-content settings-content">
          {syncError && activeTab !== "data" && activeTab !== "status" ? (
            <div className="settings-banner settings-banner--error" role="alert">
              <div className="settings-banner__text">
                <strong>Sync failed</strong>
                <span>{syncError}</span>
              </div>
              <button type="button" className="btn btn-sm btn-ghost" onClick={dismissSyncError}>
                Dismiss
              </button>
              <button type="button" className="btn btn-sm" onClick={reviewSyncError}>
                Review
              </button>
            </div>
          ) : null}
          {activeTab === "status" && (
            <StatusTab
              globalFnHotkey={globalFnHotkey}
              isMac={isMac}
              onOpenTab={openTab}
            />
          )}

          {activeTab === "general" && (
            <GeneralSettingsTab
              appearanceTheme={appearanceTheme}
              setAppearanceTheme={setAppearanceTheme}
              accent={accent}
              setAccent={setAccent}
              cropCursor={cropCursor}
              setCropCursor={setCropCursor}
              chatFont={chatFont}
              setChatFont={setChatFont}
              openToComposeOnLaunch={openToComposeOnLaunch}
              setOpenToComposeOnLaunch={setOpenToComposeOnLaunch}
            />
          )}

          {activeTab === "notes" && (
            <NotesTemplatesTab
              noteTemplates={noteTemplates}
              defaultNoteTemplateId={defaultNoteTemplateId}
              onTemplatesChange={handleTemplatesChange}
            >
              <SettingsPane title="Opening">
                <SettingsSwitchRow
                  id="openNoteInStickyWindowToggle"
                  testId="settings-open-note-in-window"
                  label="Open new notes in a window"
                  description="A small window beside your work, not the full editor."
                  checked={openNoteInStickyWindow}
                  onChange={(e) => onOpenNoteInStickyWindowChange?.(e.target.checked)}
                />
                {isMac ? <CliInstallRow /> : null}
              </SettingsPane>
            </NotesTemplatesTab>
          )}

          {activeTab === "voice" && (
            <VoiceSettingsTab
              isMac={isMac}
              globalFnHotkey={globalFnHotkey}
              setGlobalFnHotkey={setGlobalFnHotkey}
              accessibilityTrusted={accessibilityTrusted}
              requestAccessibility={requestAccessibility}
              globalRecordingStatus={globalRecordingStatus}
              refreshGlobalRecordingStatus={refreshGlobalRecordingStatus}
              cleanupEnabled={cleanupEnabled}
              setCleanupEnabled={setCleanupEnabled}
              cleanupPrompt={cleanupPrompt}
              setCleanupPrompt={setCleanupPrompt}
              transcriptGlossary={transcriptGlossary}
              writingStylePath={writingStylePath}
              setWritingStylePath={setWritingStylePath}
              setTranscriptGlossary={setTranscriptGlossary}
              autoSend={autoSend}
              setAutoSend={setAutoSend}
              bringToFrontOnBackgroundDictation={bringToFrontOnBackgroundDictation}
              setBringToFrontOnBackgroundDictation={setBringToFrontOnBackgroundDictation}
              openAIConfigured={openAIConfigured}
            />
          )}

          {activeTab === "connections" && (
            <ConnectionsSettingsTab
              tavilyApiKey={tavilyApiKey}
              setTavilyApiKey={setTavilyApiKey}
              todoistApiToken={todoistApiToken}
              setTodoistApiToken={setTodoistApiToken}
              persistSettings={persistSettings}
              secretsLoaded={secretsLoaded}
              onModelSaved={onSettingsChanged}
            />
          )}

          {activeTab === "data" && (
            <DataSettingsTab
              platform={platform}
              onImportComplete={onImportComplete}
              onSyncComplete={onSyncComplete}
              onRegisterRefresh={registerDataRefresh}
              r2AccountId={r2AccountId}
              setR2AccountId={setR2AccountId}
              r2Bucket={r2Bucket}
              setR2Bucket={setR2Bucket}
              r2Prefix={r2Prefix}
              setR2Prefix={setR2Prefix}
              r2AccessKeyId={r2AccessKeyId}
              setR2AccessKeyId={setR2AccessKeyId}
              r2SecretAccessKey={r2SecretAccessKey}
              setR2SecretAccessKey={setR2SecretAccessKey}
              persistSettings={persistSettings}
              onShowSyncQr={() => setSyncQrOpen(true)}
            />
          )}


          <SyncQrModal
            open={syncQrOpen && secretsLoaded}
            onClose={() => setSyncQrOpen(false)}
            accountId={r2AccountId}
            bucket={r2Bucket}
            prefix={r2Prefix}
            accessKeyId={r2AccessKeyId}
            secretAccessKey={r2SecretAccessKey}
          />
        </div>
        </SettingsSwitchProvider>
      </div>
      <SettingsSaveToast status={saveStatus} />
    </div>
  );
}
