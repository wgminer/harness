import { useState } from "react";
import { Loader2 } from "../ui/icons";
import { formatRelativeTime } from "../../shared/usageFormat";
import { Tooltip } from "../ui/Tooltip";
import { SettingsPane, SettingsPill, SettingsRow } from "./SettingsPanel";
import { SyncSetupModal, type SyncSetupFields, type SyncSetupStep } from "./SyncSetupModal";
import type { useDataSettings } from "./useDataSettings";

/** Anchor for the sync error banner's "Review" button. */
export const SETTINGS_SYNC_SECTION_ID = "settings-sync";

export interface SyncPaneProps {
  data: ReturnType<typeof useDataSettings>;
  r2AccountId: string;
  setR2AccountId: (value: string) => void;
  r2Bucket: string;
  setR2Bucket: (value: string) => void;
  r2Prefix: string;
  setR2Prefix: (value: string) => void;
  r2AccessKeyId: string;
  setR2AccessKeyId: (value: string) => void;
  r2SecretAccessKey: string;
  setR2SecretAccessKey: (value: string) => void;
  persistSettings: () => Promise<boolean>;
  onShowSyncQr: () => void;
}

export function SyncPane({
  data,
  r2AccountId,
  setR2AccountId,
  r2Bucket,
  setR2Bucket,
  r2Prefix,
  setR2Prefix,
  r2AccessKeyId,
  setR2AccessKeyId,
  r2SecretAccessKey,
  setR2SecretAccessKey,
  persistSettings,
  onShowSyncQr,
}: SyncPaneProps) {
  const [setupStep, setSetupStep] = useState<SyncSetupStep | null>(null);
  const sync = data.dataStatus?.sync;
  const configured = sync?.configured === true;
  const syncError = sync?.lastError ?? data.r2TestError;

  const fields: SyncSetupFields = {
    accountId: r2AccountId,
    bucket: r2Bucket,
    prefix: r2Prefix,
    accessKeyId: r2AccessKeyId,
    secretAccessKey: r2SecretAccessKey,
  };
  const setters: Record<keyof SyncSetupFields, (value: string) => void> = {
    accountId: setR2AccountId,
    bucket: setR2Bucket,
    prefix: setR2Prefix,
    accessKeyId: setR2AccessKeyId,
    secretAccessKey: setR2SecretAccessKey,
  };

  const connect = async () => {
    const saved = await persistSettings();
    if (!saved) return "Couldn’t save the settings.";
    return data.testR2Connection();
  };

  const finish = () => {
    setSetupStep(null);
    void data.runSyncNow();
  };

  const statusLine = !configured
    ? ""
    : syncError
      ? syncError
      : (data.syncInlineStatus ??
        (sync?.lastSuccessAt ? `Last synced ${formatRelativeTime(sync.lastSuccessAt)}` : "Not synced yet"));

  return (
    <>
      <SettingsPane
        id={SETTINGS_SYNC_SECTION_ID}
        title="Sync"
        description="Optional. Back up conversations, notes, and settings to your own Cloudflare R2 bucket. Recordings stay on this Mac."
      >
        {!sync ? (
          <SettingsRow label="Cloudflare R2" />
        ) : configured ? (
          <SettingsRow label={r2Bucket.trim() || "Cloudflare R2"} description={statusLine} testId="settings-sync-r2">
            {syncError ? (
              <SettingsPill tone="attention">Needs attention</SettingsPill>
            ) : (
              <SettingsPill tone="ok">Connected</SettingsPill>
            )}
            <button type="button" className="btn btn-sm" onClick={() => setSetupStep(syncError ? "keys" : "bucket")}>
              Edit
            </button>
            <Tooltip label={data.syncTooltip}>
              <button
                type="button"
                className="btn btn-sm btn-primary settings-sync-now"
                onClick={() => void data.runSyncNow()}
                disabled={data.syncBusy}
                aria-busy={data.syncBusy}
              >
                {data.syncBusy ? (
                  <>
                    <Loader2 size={14} className="voice-spinner" aria-hidden />
                    Syncing…
                  </>
                ) : (
                  "Sync now"
                )}
              </button>
            </Tooltip>
          </SettingsRow>
        ) : (
          <SettingsRow label="Off" description="Everything stays on this Mac." testId="settings-sync-r2">
            <button type="button" className="btn btn-sm btn-primary" onClick={() => setSetupStep("intro")}>
              Set up sync
            </button>
          </SettingsRow>
        )}
      </SettingsPane>

      <SettingsPane title="iPhone">
        <SettingsRow
          label="Pair with QR code"
          description={
            configured
              ? "Scan a code on your iPhone to give it your sync bucket and OpenAI key. It then shares your notes and conversations."
              : "Shares your notes and conversations through sync. Set up sync first."
          }
          testId="settings-sync-pair"
        >
          <button type="button" className="btn btn-sm" onClick={onShowSyncQr} disabled={!configured}>
            Show QR code
          </button>
        </SettingsRow>
      </SettingsPane>

      <SyncSetupModal
        open={setupStep != null}
        startStep={setupStep ?? "intro"}
        fields={fields}
        setField={(key, value) => setters[key](value)}
        connect={connect}
        onClose={() => setSetupStep(null)}
        onFinish={finish}
        onPairIphone={() => {
          finish();
          onShowSyncQr();
        }}
      />
    </>
  );
}
