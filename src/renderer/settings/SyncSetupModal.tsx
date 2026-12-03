import { useEffect, useRef, useState, type ReactNode } from "react";
import { CircleCheck, Cloud, ExternalLink, Laptop, Loader2, Smartphone } from "../ui/icons";
import { Modal } from "../ui/Modal";
import { SecretField } from "./SecretField";
import { SettingsField } from "./SettingsField";
import { SettingsNote } from "./SettingsPanel";

export type SyncSetupStep = "intro" | "bucket" | "keys" | "check";

const STEPS: SyncSetupStep[] = ["intro", "bucket", "keys", "check"];

const R2_OVERVIEW_URL = "https://dash.cloudflare.com/?to=/:account/r2/overview";
const R2_TOKENS_URL = "https://dash.cloudflare.com/?to=/:account/r2/api-tokens";

export interface SyncSetupFields {
  accountId: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface SyncSetupModalProps {
  open: boolean;
  /** Step to open on. Editing an existing bucket skips the intro. */
  startStep: SyncSetupStep;
  fields: SyncSetupFields;
  setField: (key: keyof SyncSetupFields, value: string) => void;
  /** Saves the form, then tests the bucket. Resolves to an error message, or null when it works. */
  connect: () => Promise<string | null>;
  onClose: () => void;
  onFinish: () => void;
  onPairIphone: () => void;
}

function PathNode({ icon, name, sub, hub }: { icon: ReactNode; name: string; sub: string; hub?: boolean }) {
  return (
    <div className={`settings-sync-node${hub ? " settings-sync-node--hub" : ""}`}>
      <span className="settings-sync-node__box">{icon}</span>
      <span className="settings-sync-node__name">{name}</span>
      <span className="settings-sync-node__sub">{sub}</span>
    </div>
  );
}

function DashLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="sync-setup__link" href={href} target="_blank" rel="noreferrer noopener">
      {children} <ExternalLink size={12} aria-hidden />
    </a>
  );
}

export function SyncSetupModal({
  open,
  startStep,
  fields,
  setField,
  connect,
  onClose,
  onFinish,
  onPairIphone,
}: SyncSetupModalProps) {
  const [step, setStep] = useState<SyncSetupStep>(startStep);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const snapshotRef = useRef<SyncSetupFields | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep(startStep);
    setChecking(false);
    setCheckError(null);
    setConnected(false);
    snapshotRef.current = { ...fields };
    // Snapshot only when the modal opens, so Cancel can put the old values back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, startStep]);

  const index = STEPS.indexOf(step);
  const bucketReady = fields.accountId.trim() !== "" && fields.bucket.trim() !== "";
  const keysReady = fields.accessKeyId.trim() !== "" && fields.secretAccessKey.trim() !== "";

  const cancel = () => {
    if (checking) return;
    const snap = snapshotRef.current;
    if (!connected && snap) {
      (Object.keys(snap) as (keyof SyncSetupFields)[]).forEach((key) => {
        if (fields[key] !== snap[key]) setField(key, snap[key]);
      });
    }
    onClose();
  };

  const runCheck = async () => {
    setStep("check");
    setChecking(true);
    setCheckError(null);
    setConnected(false);
    try {
      const error = await connect();
      setCheckError(error);
      setConnected(error == null);
    } catch (e) {
      setCheckError(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  };

  const back = () => setStep(STEPS[Math.max(0, index - 1)]);

  let body: ReactNode;
  let footer: ReactNode;

  if (step === "intro") {
    body = (
      <>
        <div className="settings-sync-path sync-setup__path" aria-hidden>
          <PathNode icon={<Laptop size={20} />} name="This Mac" sub="Everything" />
          <span className="settings-sync-link" />
          <PathNode icon={<Cloud size={20} />} name="Your bucket" sub="Cloudflare R2" hub />
          <span className="settings-sync-link" />
          <PathNode icon={<Smartphone size={20} />} name="iPhone" sub="Optional" />
        </div>
        <p className="sync-setup__lead">
          Harness copies your conversations, notes, and settings to a storage bucket you own. Nothing passes
          through a Harness server, and recordings stay on this Mac.
        </p>
        <p className="sync-setup__lead">
          You need a Cloudflare account with R2 turned on. The free tier covers normal use. Setup takes about five
          minutes.
        </p>
      </>
    );
    footer = (
      <>
        <button type="button" className="btn" onClick={cancel}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" onClick={() => setStep("bucket")}>
          Start
        </button>
      </>
    );
  } else if (step === "bucket") {
    body = (
      <>
        <p className="sync-setup__lead">
          In Cloudflare, open <DashLink href={R2_OVERVIEW_URL}>R2</DashLink> and create a bucket. Any name works,
          for example <code>harness</code>. Your account ID is on the same page, under Account details.
        </p>
        <SettingsField label="Account ID" htmlFor="sync-setup-account">
          <input
            id="sync-setup-account"
            type="text"
            value={fields.accountId}
            onChange={(e) => setField("accountId", e.target.value)}
            autoComplete="off"
            spellCheck={false}
            autoFocus
          />
        </SettingsField>
        <SettingsField label="Bucket name" htmlFor="sync-setup-bucket">
          <input
            id="sync-setup-bucket"
            type="text"
            value={fields.bucket}
            onChange={(e) => setField("bucket", e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </SettingsField>
        <SettingsField label="Folder in bucket" htmlFor="sync-setup-prefix">
          <input
            id="sync-setup-prefix"
            type="text"
            value={fields.prefix}
            onChange={(e) => setField("prefix", e.target.value)}
            placeholder="harness/"
            autoComplete="off"
            spellCheck={false}
          />
        </SettingsField>
      </>
    );
    footer = (
      <>
        {startStep === "intro" ? (
          <button type="button" className="btn" onClick={back}>
            Back
          </button>
        ) : (
          <button type="button" className="btn" onClick={cancel}>
            Cancel
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={() => setStep("keys")} disabled={!bucketReady}>
          Next
        </button>
      </>
    );
  } else if (step === "keys") {
    body = (
      <>
        <p className="sync-setup__lead">
          Open <DashLink href={R2_TOKENS_URL}>R2 API tokens</DashLink> and create a token with{" "}
          <strong>Object Read &amp; Write</strong>, limited to <strong>{fields.bucket.trim() || "your bucket"}</strong>.
          Cloudflare shows the secret once, so paste it now.
        </p>
        <SettingsField label="Access key ID" htmlFor="sync-setup-access-key-id">
          <input
            id="sync-setup-access-key-id"
            type="text"
            value={fields.accessKeyId}
            onChange={(e) => setField("accessKeyId", e.target.value)}
            autoComplete="off"
            spellCheck={false}
            autoFocus
          />
        </SettingsField>
        <SettingsField label="Secret access key" htmlFor="sync-setup-secret">
          <SecretField
            id="sync-setup-secret"
            value={fields.secretAccessKey}
            onChange={(e) => setField("secretAccessKey", e.target.value)}
            ariaLabel="R2 secret access key"
          />
        </SettingsField>
      </>
    );
    footer = (
      <>
        <button type="button" className="btn" onClick={back}>
          Back
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void runCheck()} disabled={!keysReady}>
          Connect
        </button>
      </>
    );
  } else {
    body = checking ? (
      <div className="sync-setup__result" role="status">
        <Loader2 size={20} className="voice-spinner" aria-hidden />
        <p>Checking {fields.bucket.trim() || "your bucket"}…</p>
      </div>
    ) : connected ? (
      <div className="sync-setup__result" role="status">
        <CircleCheck size={20} className="sync-setup__ok" aria-hidden />
        <p>
          Connected to <strong>{fields.bucket.trim()}</strong>. Harness syncs in the background from now on.
        </p>
        <SettingsNote>
          Using Harness on iPhone? Pair it now to give it the same bucket, or later from Settings.
        </SettingsNote>
      </div>
    ) : (
      <div className="sync-setup__result" role="alert">
        <p>Harness couldn’t reach the bucket.</p>
        <SettingsNote tone="error">{checkError}</SettingsNote>
        <SettingsNote>Check the account ID, bucket name, and that the token can write to it.</SettingsNote>
      </div>
    );
    footer = checking ? (
      <button type="button" className="btn" disabled>
        Checking…
      </button>
    ) : connected ? (
      <>
        <button type="button" className="btn" onClick={onPairIphone}>
          Pair iPhone
        </button>
        <button type="button" className="btn btn-primary" onClick={onFinish}>
          Done
        </button>
      </>
    ) : (
      <>
        <button type="button" className="btn" onClick={() => setStep("bucket")}>
          Edit bucket
        </button>
        <button type="button" className="btn" onClick={() => setStep("keys")}>
          Edit keys
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void runCheck()}>
          Try again
        </button>
      </>
    );
  }

  return (
    <Modal
      open={open}
      onClose={cancel}
      closeDisabled={checking}
      title={startStep === "intro" ? "Set up sync" : "Edit sync"}
      data-testid="sync-setup-modal"
      footer={footer}
    >
      <ol className="sync-setup__steps" aria-label={`Step ${index + 1} of ${STEPS.length}`}>
        {STEPS.map((s, i) => (
          <li key={s} className={i <= index ? "is-done" : undefined} />
        ))}
      </ol>
      {body}
    </Modal>
  );
}
