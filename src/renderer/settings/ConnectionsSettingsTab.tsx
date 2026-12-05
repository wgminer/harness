import { useState } from "react";
import { GmailRows } from "./GmailRows";
import { ModelPane } from "./ModelPane";
import { SecretField } from "./SecretField";
import { SettingsPane, SettingsPanelBlock, SettingsPill, SettingsRow } from "./SettingsPanel";
import { SettingsTabPanel } from "./SettingsTabPanel";
import { useModelSettings } from "./useModelSettings";

interface ProviderKeyRowProps {
  id: string;
  name: string;
  description: string;
  /** Where to get a key; shown beside the field while it is open. */
  keyUrl?: string;
  required?: boolean;
  value: string;
  onChange: (value: string) => void;
  onCommit: () => void;
  secretsLoaded: boolean;
}

/** One provider: its state, and the key field revealed on demand. */
function ProviderKeyRow({
  id,
  name,
  description,
  keyUrl,
  required = false,
  value,
  onChange,
  onCommit,
  secretsLoaded,
}: ProviderKeyRowProps) {
  const [editing, setEditing] = useState(false);
  const hasKey = value.trim().length > 0;
  const open = editing || (secretsLoaded && required && !hasKey);

  return (
    <>
      <SettingsRow label={name} description={description} testId={`settings-provider-${id}`}>
        {!secretsLoaded ? null : required && !hasKey ? (
          <SettingsPill tone="attention">Required</SettingsPill>
        ) : (
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={open}
            onClick={() => {
              if (editing) onCommit();
              setEditing((v) => !v);
            }}
          >
            {editing ? "Done" : hasKey ? "Replace" : "Add key"}
          </button>
        )}
      </SettingsRow>
      {open ? (
        <SettingsPanelBlock>
          <SecretField
            id={`settings-${id}-key`}
            testId={`settings-${id}-key`}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onCommit}
            ariaLabel={`${name} API key`}
            placeholder="Paste a key"
          />
          {keyUrl ? (
            <a className="settings-row__desc" href={keyUrl} target="_blank" rel="noreferrer noopener">
              Get a key
            </a>
          ) : null}
        </SettingsPanelBlock>
      ) : null}
    </>
  );
}

export interface ConnectionsSettingsTabProps {
  apiKey: string;
  setApiKey: (value: string) => void;
  tavilyApiKey: string;
  setTavilyApiKey: (value: string) => void;
  googleApiKey: string;
  setGoogleApiKey: (value: string) => void;
  persistSettings: () => Promise<boolean>;
  secretsLoaded: boolean;
  /** After the provider or its settings save, so setup state can refresh. */
  onModelSaved?: () => void;
}

export function ConnectionsSettingsTab({
  apiKey,
  setApiKey,
  tavilyApiKey,
  setTavilyApiKey,
  googleApiKey,
  setGoogleApiKey,
  persistSettings,
  secretsLoaded,
  onModelSaved,
}: ConnectionsSettingsTabProps) {
  const commit = () => void persistSettings();
  const model = useModelSettings({ onSaved: onModelSaved });

  return (
    <SettingsTabPanel id="connections">
      {model.loaded ? (
        <ModelPane model={model} googleKeySaved={model.hasGoogleApiKey || googleApiKey.trim().length > 0} />
      ) : null}

      <SettingsPane title="Services">
        <ProviderKeyRow
          id="openai"
          name="OpenAI"
          description="Chat and images"
          keyUrl="https://platform.openai.com/api-keys"
          required={model.provider === "openai"}
          value={apiKey}
          onChange={setApiKey}
          onCommit={commit}
          secretsLoaded={secretsLoaded}
        />
        <ProviderKeyRow
          id="google"
          name="Google AI"
          description={model.provider === "google" ? "Chat and images" : "Images"}
          required={model.provider === "google"}
          keyUrl="https://aistudio.google.com/apikey"
          value={googleApiKey}
          onChange={setGoogleApiKey}
          onCommit={commit}
          secretsLoaded={secretsLoaded}
        />
        <ProviderKeyRow
          id="tavily"
          name="Tavily"
          description="Web search"
          keyUrl="https://tavily.com"
          value={tavilyApiKey}
          onChange={setTavilyApiKey}
          onCommit={commit}
          secretsLoaded={secretsLoaded}
        />
        <GmailRows />
      </SettingsPane>
    </SettingsTabPanel>
  );
}
