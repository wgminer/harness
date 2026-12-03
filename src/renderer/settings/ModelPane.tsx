import { CHAT_PROVIDERS } from "../../shared/chatProviders";
import { SecretField } from "./SecretField";
import { SettingsField } from "./SettingsField";
import { SettingsNote, SettingsPane, SettingsPanelBlock, SettingsRow, SettingsSegmented } from "./SettingsPanel";
import type { useModelSettings } from "./useModelSettings";

/** Which provider runs chat, titles, cleanup and the helpers, plus what that provider needs. */
export function ModelPane({ model }: { model: ReturnType<typeof useModelSettings> }) {
  const claude = CHAT_PROVIDERS.find((p) => p.id === "claude");

  return (
    <SettingsPane title="Model">
      <SettingsRow label="Provider" testId="settings-chat-provider">
        <SettingsSegmented
          label="Provider"
          options={CHAT_PROVIDERS.map((provider) => ({ value: provider.id, label: provider.label }))}
          value={model.provider}
          onChange={model.selectProvider}
        />
      </SettingsRow>

      {model.provider === "claude" ? (
        <SettingsPanelBlock>
          <SettingsField label="Anthropic API key" htmlFor="settings-anthropic-key">
            <SecretField
              id="settings-anthropic-key"
              testId="settings-anthropic-key"
              value={model.anthropicApiKey}
              onChange={(e) => model.setAnthropicApiKey(e.target.value)}
              onBlur={() => void model.saveAnthropicApiKey()}
              ariaLabel="Anthropic API key"
            />
          </SettingsField>
          <SettingsNote>
            {claude?.chatModel}, with {claude?.smallModel} for titles and cleanup.{" "}
            <a href="https://console.anthropic.com" target="_blank" rel="noreferrer noopener">
              Get a key
            </a>
          </SettingsNote>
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
    </SettingsPane>
  );
}
