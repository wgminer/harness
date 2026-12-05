import { useState } from "react";
import {
  CHAT_PROVIDERS,
  MODEL_TASKS,
  defaultTaskModel,
  providersForTask,
  type ChatProviderDefinition,
  type ChatProviderId,
  type ModelTaskDefinition,
} from "../../shared/chatProviders";
import { SettingsField } from "./SettingsField";
import { SettingsNote, SettingsPanelBlock, SettingsRow } from "./SettingsPanel";
import type { useModelSettings } from "./useModelSettings";

type ModelSettings = ReturnType<typeof useModelSettings>;

function providerById(id: ChatProviderId | undefined): ChatProviderDefinition | undefined {
  return CHAT_PROVIDERS.find((p) => p.id === id);
}

/** The provider a task runs on when it has none of its own. */
function fallbackProvider(task: ModelTaskDefinition, model: ModelSettings): ChatProviderDefinition | undefined {
  if (task.tier !== "image") return providerById(model.provider);
  // Images go to Google when it has a key, else OpenAI.
  return providerById(model.keyAvailable.google || !model.keyAvailable.openai ? "google" : "openai");
}

/** The model a provider uses for a task when none is named; OpenRouter and Local use their own field. */
function usualModel(provider: ChatProviderDefinition, task: ModelTaskDefinition, model: ModelSettings): string | null {
  if (task.tier !== "image" && provider.id === "openrouter") return model.openRouterModel;
  if (task.tier !== "image" && provider.id === "local") return model.localModel;
  return defaultTaskModel(provider, task);
}

function TaskRow({ task, model }: { task: ModelTaskDefinition; model: ModelSettings }) {
  const [editing, setEditing] = useState(false);
  const choice = model.tasks[task.id];
  const provider = providerById(choice?.provider) ?? fallbackProvider(task, model);
  const usual = provider ? usualModel(provider, task, model) : null;
  const shownModel = choice?.model?.trim() || usual;
  const summary = provider ? [provider.label, shownModel].filter(Boolean).join(" · ") : "";
  const missingKey =
    choice && provider?.apiKey && provider.id !== "local" && !model.keyAvailable[provider.id]
      ? provider.apiKey.name
      : null;
  const listId = `settings-task-${task.id}-models`;
  const suggestions = provider
    ? task.tier === "image"
      ? [provider.imageModel].filter((m): m is string => Boolean(m))
      : provider.models
    : [];

  return (
    <>
      <SettingsRow label={task.label} description={task.description} testId={`settings-task-${task.id}`}>
        <span className="settings-row__desc">{choice ? summary : `Default: ${summary}`}</span>
        <button
          type="button"
          className="btn btn-sm"
          aria-expanded={editing}
          onClick={() => {
            if (editing) model.saveLocal();
            setEditing((v) => !v);
          }}
        >
          {editing ? "Done" : "Change"}
        </button>
      </SettingsRow>
      {editing ? (
        <SettingsPanelBlock>
          <div className="settings-field-grid">
            <SettingsField label="Provider" htmlFor={`settings-task-${task.id}-provider`}>
              <select
                id={`settings-task-${task.id}-provider`}
                value={choice?.provider ?? ""}
                onChange={(e) => model.setTaskProvider(task.id, e.target.value as ChatProviderId | "")}
              >
                <option value="">Default</option>
                {providersForTask(task).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </SettingsField>
            <SettingsField label="Model" htmlFor={`settings-task-${task.id}-model`}>
              <input
                id={`settings-task-${task.id}-model`}
                type="text"
                list={listId}
                value={choice?.model ?? ""}
                placeholder={usual ?? "Its usual models"}
                disabled={!choice}
                onChange={(e) => model.setTaskModel(task.id, e.target.value)}
                onBlur={model.saveLocal}
                autoComplete="off"
                spellCheck={false}
              />
              <datalist id={listId}>
                {suggestions.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </SettingsField>
          </div>
          <SettingsNote>
            {choice
              ? "Leave the model blank for the provider's usual one, or type any model id it serves."
              : "Pick a provider to name a model."}
            {missingKey ? ` Add the ${missingKey} key under Services.` : null}
          </SettingsNote>
        </SettingsPanelBlock>
      ) : null}
    </>
  );
}

/** One row per task: what it runs on, and a provider and model to override it with. */
export function ModelTaskRows({ model }: { model: ModelSettings }) {
  return (
    <>
      {MODEL_TASKS.map((task) => (
        <TaskRow key={task.id} task={task} model={model} />
      ))}
    </>
  );
}
