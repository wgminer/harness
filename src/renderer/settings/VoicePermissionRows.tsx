import { ExternalLink } from "lucide-react";
import type { GlobalRecordingStatus } from "../../shared/desktopAPI";
import { SettingsPill, SettingsRow } from "./SettingsPanel";

/**
 * macOS keys grants to a build's code signature, so a switch left over from an older
 * build can look on in System Settings while this build is still denied.
 */
const STALE_GRANT_HINT =
  "Lets Fn work in other apps. If Harness already looks on in macOS, remove it with − and allow it again.";

/** macOS permissions the Fn shortcut depends on, each with its state and a way to grant it. */
export function VoicePermissionRows({
  accessibilityTrusted,
  requestAccessibility,
  globalRecordingStatus,
  refreshGlobalRecordingStatus,
}: {
  accessibilityTrusted: boolean | null;
  requestAccessibility: () => void;
  globalRecordingStatus: GlobalRecordingStatus | null;
  refreshGlobalRecordingStatus: () => Promise<void>;
}) {
  // Avoid flashing the wrong state while macOS permission checks are still in flight.
  if (accessibilityTrusted === null || globalRecordingStatus == null) {
    return null;
  }

  // The native trust check also repairs the Fn monitor, so trust alone is the answer.
  const accessibilityOk = accessibilityTrusted === true;
  const mic = globalRecordingStatus.microphonePermission;
  const microphoneOk = mic === "granted" || mic === "unsupported";

  const allowMicrophone = () => {
    void window.harness.recording.requestMicrophoneAccess().then((ok) => {
      void refreshGlobalRecordingStatus();
      if (!ok) void window.harness.system.openMicrophoneSettings();
    });
  };

  return (
    <>
      <SettingsRow label="Microphone" description="Records what you say.">
        {microphoneOk ? (
          <SettingsPill tone="ok">Allowed</SettingsPill>
        ) : (
          <button
            type="button"
            className="btn btn-sm"
            data-testid="settings-microphone-prompt"
            onClick={allowMicrophone}
          >
            Allow
          </button>
        )}
      </SettingsRow>
      <SettingsRow
        label="Accessibility"
        description={accessibilityOk ? "Lets Fn start dictation while you're in other apps." : STALE_GRANT_HINT}
      >
        {accessibilityOk ? (
          <SettingsPill tone="ok">Allowed</SettingsPill>
        ) : (
          <button
            type="button"
            className="btn btn-sm"
            data-testid="settings-accessibility-prompt"
            onClick={requestAccessibility}
          >
            Open Accessibility <ExternalLink size={14} aria-hidden />
          </button>
        )}
      </SettingsRow>
      <SettingsRow label="Speech recognition" description="Needed for Apple Speech.">
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          data-testid="settings-open-speech-recognition"
          onClick={() => void window.harness.system.openSpeechRecognitionSettings()}
        >
          Open settings <ExternalLink size={14} aria-hidden />
        </button>
      </SettingsRow>
    </>
  );
}
