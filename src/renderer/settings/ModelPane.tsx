import { CHAT_PROVIDERS } from "../../shared/chatProviders";
import { SettingsField } from "./SettingsField";
import { SettingsNote, SettingsPane, SettingsPanelBlock, SettingsRow, SettingsSegmented } from "./SettingsPanel";
import type { useModelSettings } from "./useModelSettings";

/** Which provider runs chat, titles, cleanup and the helpers. Keys are under Services. */
export function ModelPane({ model }: { model: ReturnType<typeof useModelSettings> }) {
  const active = CHAT_PROVIDERS.find((p) => p.id === model.provider);
  const missingKey =
    active?.apiKey && active.id !== "local" && !model.keyAvailable[active.id] ? active.apiKey.name : null;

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

      {model.provider === "openai" || model.provider === "claude" || model.provider === "google" ? (
        <SettingsPanelBlock>
          <SettingsNote>
            {active?.chatModel}, with {active?.smallModel} for titles and cleanup.
            {missingKey ? ` Add the ${missingKey} key under Services.` : null}
          </SettingsNote>
        </SettingsPanelBlock>
      ) : null}

      {model.provider === "openrouter" ? (
        <SettingsPanelBlock>
          <SettingsField label="Model" htmlFor="settings-openrouter-model">
            <input
              id="settings-openrouter-model"
              type="text"
              value={model.openRouterModel}
              onChange={(e) => model.setOpenRouterModel(e.target.value)}
              onBlur={model.saveLocal}
              autoComplete="off"
              spellCheck={false}
            />
          </SettingsField>
          <SettingsNote>
            The model slug from OpenRouter&apos;s list, used for chat and the small calls.
            openrouter/auto picks one per request.
            {missingKey ? ` Add the ${missingKey} key under Services.` : null}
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
