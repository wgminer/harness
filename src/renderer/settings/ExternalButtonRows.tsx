import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { ExternalButtonStatus } from "../../shared/desktopAPI";
import { SecretField } from "./SecretField";
import { SettingsField } from "./SettingsField";
import { SettingsPanelBlock, SettingsPill, SettingsSwitchRow, type SettingsPillTone } from "./SettingsPanel";

const STATE_PILL: Record<ExternalButtonStatus["state"], { tone: SettingsPillTone; label: string } | null> = {
  connected: { tone: "ok", label: "Connected" },
  searching: { tone: "idle", label: "Searching" },
  error: { tone: "attention", label: "Not connected" },
  off: null,
};

function statusLine(status: ExternalButtonStatus): string {
  switch (status.state) {
    case "connected":
      return `Press the button on ${status.host} once to start dictating, and again to stop.`;
    case "searching":
      return `Looking for ${status.host}. Check that it is plugged in and on the same Wi-Fi as this Mac.`;
    case "error":
      return status.message ?? "Could not connect.";
    default:
      return "";
  }
}

function micLine(status: ExternalButtonStatus): string {
  if (status.state !== "connected") {
    return "Dictation uses the Mac mic until the button connects.";
  }
  if (!status.micAvailable) {
    return "This device's firmware can't stream its mic yet, so dictation uses the Mac mic.";
  }
  return "Dictation uses the device's mic. Slide its side switch to mute it.";
}

/** Desk button: a Home Assistant Voice PE centre button over the ESPHome API, standing in for the Fn key. */
export function ExternalButtonRows({
  status,
  setStatus,
}: {
  status: ExternalButtonStatus | null;
  setStatus: Dispatch<SetStateAction<ExternalButtonStatus | null>>;
}) {
  const [host, setHost] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const savedHost = status?.host;
  useEffect(() => {
    if (savedHost !== undefined) setHost(savedHost);
  }, [savedHost]);

  const save = useCallback(
    async (input: { enabled: boolean; host: string; key?: string; useMic?: boolean }) => {
      setBusy(true);
      setError(null);
      try {
        setStatus(await window.harness.externalButton.configure(input));
        if (input.key) setKey("");
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [setStatus],
  );

  if (!status) return null;

  const hostChanged = host.trim() !== status.host;
  const pill = STATE_PILL[status.state];

  return (
    <>
      <SettingsSwitchRow
        id="externalButtonToggle"
        testId="settings-external-button"
        label="Connect a Home Assistant Voice"
        description="Its centre button starts and stops dictation, so you don't have to hold Fn."
        checked={status.enabled}
        disabled={busy}
        onChange={(e) => void save({ enabled: e.target.checked, host })}
      />
      {status.enabled ? (
        <SettingsPanelBlock>
          <div className="settings-field-grid">
            <SettingsField label="Address" htmlFor="settings-external-button-host">
              <input
                id="settings-external-button-host"
                type="text"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                onBlur={() => {
                  if (hostChanged) void save({ enabled: true, host });
                }}
                placeholder="voicepe.local"
                autoComplete="off"
                spellCheck={false}
              />
            </SettingsField>
            <SettingsField label="Encryption key" htmlFor="settings-external-button-key">
              <SecretField
                id="settings-external-button-key"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                onBlur={() => {
                  if (key.trim()) void save({ enabled: true, host, key: key.trim() });
                }}
                ariaLabel="Desk button encryption key"
                placeholder={status.keyConfigured ? "Saved" : "api_key from the ESPHome config"}
              />
            </SettingsField>
          </div>
          {error ? (
            <p className="settings-inline-error">{error}</p>
          ) : (
            <div className="settings-external-button__status">
              {pill ? <SettingsPill tone={pill.tone}>{pill.label}</SettingsPill> : null}
              <p className="settings-row__desc">{statusLine(status)}</p>
            </div>
          )}
        </SettingsPanelBlock>
      ) : null}
      {status.enabled ? (
        <SettingsSwitchRow
          id="externalButtonMicToggle"
          testId="settings-external-button-mic"
          label="Record from its mic"
          description={status.useMic ? micLine(status) : "Off uses the Mac mic."}
          checked={status.useMic}
          disabled={busy}
          onChange={(e) => void save({ enabled: true, host, useMic: e.target.checked })}
        />
      ) : null}
    </>
  );
}
