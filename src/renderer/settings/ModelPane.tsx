import { CHAT_PROVIDERS } from "../../shared/chatProviders";
import { ModelTaskRows } from "./ModelTaskRows";
import { SettingsField } from "./SettingsField";
import { SettingsNote, SettingsPane, SettingsPanelBlock, SettingsRow, SettingsSegmented } from "./SettingsPanel";
import { CONNECTIONS_SECTION } from "./settingsSections";
import type { useModelSettings } from "./useModelSettings";

/** The default provider, and the provider and model for each task. Keys are under Services. */
export function ModelPane({ model }: { model: ReturnType<typeof useModelSettings> }) {
  const active = CHAT_PROVIDERS.find((p) => p.id === model.provider);
  const missingKey =
    active?.apiKey && active.id !== "local" && !model.keyAvailable[active.id] ? active.apiKey.name : null;

  return (
    <SettingsPane title="Model" id={CONNECTIONS_SECTION.model}>
      <SettingsRow
        label="Default provider"
        description="Used by any task below that has no choice of its own"
        testId="settings-chat-provider"
      >
        <SettingsSegmented
          label="Default provider"
          options={CHAT_PROVIDERS.map((provider) => ({ value: provider.id, label: provider.label }))}
          value={model.provider}
          onChange={model.selectProvider}
        />
      </SettingsRow>

      {missingKey ? (
        <SettingsPanelBlock>
          <SettingsNote>Add the {missingKey} key under Services.</SettingsNote>
        </SettingsPanelBlock>
      ) : null}

      {model.provider === "local" ? (
        <SettingsPanelBlock>
          <div className="settings-field-grid">
            <SettingsField label="Server URL" htmlFor="settings-local-base-url">
              <input
                id="settings-local-base-url"
                type="text"
                value={model.localBaseUrl}
                onChange={(e) => model.setLocalBaseUrl(e.target.value)}
                onBlur={model.saveLocal}
                autoComplete="off"
                spellCheck={false}
              />
            </SettingsField>
            <SettingsField label="Model" htmlFor="settings-local-model">
              <input
                id="settings-local-model"
                type="text"
                value={model.localModel}
                onChange={(e) => model.setLocalModel(e.target.value)}
                onBlur={model.saveLocal}
                autoComplete="off"
                spellCheck={false}
              />
            </SettingsField>
          </div>
          <SettingsNote>
            Any OpenAI-compatible server, such as Ollama or LM Studio. Give Ollama a 16K context
            (OLLAMA_CONTEXT_LENGTH=16384) or tools can overflow it.
          </SettingsNote>
        </SettingsPanelBlock>
      ) : null}

      <ModelTaskRows model={model} />
    </SettingsPane>
  );
}
