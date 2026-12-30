import { useState } from "react";
import { HOSTED_PROVIDERS } from "../../shared/chatProviders";
import { ModelPane } from "./ModelPane";
import { SecretField } from "./SecretField";
import { SettingsPane, SettingsPanelBlock, SettingsPill, SettingsRow } from "./SettingsPanel";
import { SettingsTabPanel } from "./SettingsTabPanel";
import { CONNECTIONS_SECTION } from "./settingsSections";
import { useModelSettings } from "./useModelSettings";

interface ProviderKeyRowProps {
  id: string;
  name: string;
  description: string;
  /** Where to get a key; shown beside the field while it is open. */
  keyUrl?: string;
  required?: boolean;
  /** A key comes from this environment variable while none is saved. */
  envKey?: string;
  /** A key is saved or comes from the environment. Defaults to a non-empty value. */
  connected?: boolean;
  value: string;
  onChange: (value: string) => void;
  onCommit: () => void;
  /** Deletes the saved key. */
  onRemove?: () => void;
  secretsLoaded: boolean;
}

/** One provider: whether it is connected, and the key field revealed on demand. */
function ProviderKeyRow({
  id,
  name,
  description,
  keyUrl,
  required = false,
  envKey,
  connected,
  value,
  onChange,
  onCommit,
  onRemove,
  secretsLoaded,
}: ProviderKeyRowProps) {
  const [editing, setEditing] = useState(false);
  const hasKey = value.trim().length > 0;
  const fromEnv = !hasKey && envKey != null;
  const isConnected = connected ?? (hasKey || fromEnv);
  const missing = required && !isConnected;
  const open = editing || (secretsLoaded && missing);

  return (
    <>
      <SettingsRow
        label={name}
        description={fromEnv ? `${description}. Key from ${envKey}` : description}
        testId={`settings-provider-${id}`}
      >
        {!secretsLoaded ? null : (
          <>
            {isConnected ? (
              <SettingsPill tone="ok">Connected</SettingsPill>
            ) : missing ? (
              <SettingsPill tone="attention">Required</SettingsPill>
            ) : (
              <SettingsPill tone="idle">Not connected</SettingsPill>
            )}
            {missing ? null : (
              <button
                type="button"
                className={`btn btn-sm${!isConnected && !editing ? " btn-primary" : ""}`}
                aria-expanded={open}
                onClick={() => {
                  if (editing) onCommit();
                  setEditing((v) => !v);
                }}
              >
                {editing ? "Done" : hasKey ? "Change key" : "Add key"}
              </button>
            )}
          </>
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
          <div className="settings-key-actions">
            {keyUrl ? (
              <a className="settings-row__desc" href={keyUrl} target="_blank" rel="noreferrer noopener">
                Get a key
              </a>
            ) : null}
            {hasKey && onRemove ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  onRemove();
                  setEditing(false);
                }}
              >
                Remove key
              </button>
            ) : null}
          </div>
        </SettingsPanelBlock>
      ) : null}
    </>
  );
}

export interface ConnectionsSettingsTabProps {
  tavilyApiKey: string;
  setTavilyApiKey: (value: string) => void;
  todoistApiToken: string;
  setTodoistApiToken: (value: string) => void;
  persistSettings: () => Promise<boolean>;
  secretsLoaded: boolean;
  /** After the provider or its settings save, so setup state can refresh. */
  onModelSaved?: () => void;
}

export function ConnectionsSettingsTab({
  tavilyApiKey,
  setTavilyApiKey,
  todoistApiToken,
  setTodoistApiToken,
  persistSettings,
  secretsLoaded,
  onModelSaved,
}: ConnectionsSettingsTabProps) {
  const commit = () => void persistSettings();
  const model = useModelSettings({ onSaved: onModelSaved });

  return (
    <SettingsTabPanel id="connections">
      {model.loaded ? <ModelPane model={model} /> : null}

      <SettingsPane title="Services" id={CONNECTIONS_SECTION.services}>
        {HOSTED_PROVIDERS.map((provider) => (
          <ProviderKeyRow
            key={provider.id}
            id={provider.id}
            name={provider.apiKey.name}
            description={provider.description}
            keyUrl={provider.apiKey.url}
            required={model.provider === provider.id}
            envKey={model.keyAvailable[provider.id] ? provider.apiKey.env : undefined}
            connected={model.keyAvailable[provider.id]}
            value={model.apiKeys[provider.id]}
            onChange={(value) => model.setApiKey(provider.id, value)}
            onCommit={() => void model.saveApiKey(provider.id)}
            onRemove={() => void model.saveApiKey(provider.id, "")}
            secretsLoaded={model.loaded}
          />
        ))}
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
        <ProviderKeyRow
          id="todoist"
          name="Todoist"
          description="Read and add tasks from chat"
          keyUrl="https://app.todoist.com/app/settings/integrations"
          value={todoistApiToken}
          onChange={setTodoistApiToken}
          onCommit={commit}
          secretsLoaded={secretsLoaded}
        />
      </SettingsPane>
    </SettingsTabPanel>
  );
}
