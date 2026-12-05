import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { Modal } from "../ui/Modal";
import {
  decodePairingPayload,
  encodePairingPayload,
  pairingSecondsRemaining,
  type PairingPayloadV1,
} from "../../shared/pairingPayload";
import { useCopyFeedback } from "../hooks/useCopyFeedback";
import { SettingsNote } from "./SettingsPanel";

export interface SyncQrModalProps {
  open: boolean;
  onClose: () => void;
  accountId: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function SyncQrModal({
  open,
  onClose,
  accountId,
  bucket,
  prefix,
  accessKeyId,
  secretAccessKey,
}: SyncQrModalProps) {
  const [encoded, setEncoded] = useState<string | null>(null);
  const [payload, setPayload] = useState<Pick<PairingPayloadV1, "exp"> | null>(null);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState(0);
  const { copied, copyText, clear: clearCopied } = useCopyFeedback();

  const rebuild = useCallback(async () => {
    setError(null);
    clearCopied();
    try {
      // The iPhone app chats through OpenAI, so pairing hands it the saved OpenAI key.
      const { providerApiKeys } = await window.harness.credentials.getSecretsForSettings();
      const code = encodePairingPayload({
        accountId,
        bucket,
        prefix,
        accessKeyId,
        secretAccessKey,
        openaiApiKey: providerApiKeys.openai,
      });
      const parsed = decodePairingPayload(code);
      const url = await QRCode.toDataURL(code, {
        errorCorrectionLevel: "M",
        margin: 1,
        width: 280,
        color: { dark: "#0a0a0a", light: "#ffffff" },
      });
      setEncoded(code);
      setPayload({ exp: parsed.exp });
      setDataUrl(url);
      setRemaining(pairingSecondsRemaining(parsed));
    } catch (e) {
      setEncoded(null);
      setPayload(null);
      setDataUrl(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [accountId, bucket, prefix, accessKeyId, secretAccessKey, clearCopied]);

  useEffect(() => {
    if (!open) {
      setEncoded(null);
      setPayload(null);
      setDataUrl(null);
      setError(null);
      return;
    }
    void rebuild();
  }, [open, rebuild]);

  useEffect(() => {
    if (!open || !payload) return;
    const tick = () => {
      const left = pairingSecondsRemaining(payload);
      setRemaining(left);
      if (left <= 0) onClose();
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [open, payload, onClose]);

  const copyCode = async () => {
    if (!encoded) return;
    const ok = await copyText(encoded);
    if (!ok) setError("Could not copy to clipboard.");
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Show Sync QR"
      data-testid="sync-qr-modal"
      footer={
        <>
          <button type="button" className="btn" onClick={() => void copyCode()} disabled={!encoded}>
            {copied ? "Copied" : "Copy Sync Code"}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <SettingsNote>
        Scan with <strong>Scan QR code</strong> on iPhone. Don’t screenshot or share — expires in{" "}
        {formatCountdown(remaining)}.
      </SettingsNote>
      {error ? (
        <div role="alert">
          <SettingsNote tone="error">
            {error.includes("Missing")
              ? "Fill in R2 account, bucket, access key, and secret access key first."
              : error}
          </SettingsNote>
        </div>
      ) : null}
      {dataUrl ? (
        <div
          className="sync-qr-modal__code"
          style={{ display: "flex", justifyContent: "center", margin: "12px 0" }}
        >
          <img src={dataUrl} alt="Sync pairing QR code" width={280} height={280} />
        </div>
      ) : null}
    </Modal>
  );
}
