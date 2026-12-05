import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_CHAT_PROVIDER,
  DEFAULT_LOCAL_BASE_URL,
  DEFAULT_LOCAL_MODEL,
  DEFAULT_OPENROUTER_MODEL,
  normalizeChatProvider,
  type ChatProviderId,
  type HostedProviderId,
  type ModelTaskId,
  type ModelTaskSettings,
} from "../../shared/chatProviders";
import type { Settings } from "../../shared/types";

type ModelSettings = NonNullable<Settings["model"]>;

const NO_KEYS: Record<HostedProviderId, string> = { openai: "", claude: "", google: "", openrouter: "" };
const NO_STATUS: Record<HostedProviderId, boolean> = { openai: false, claude: false, google: false, openrouter: false };

/** Drops blank models so a task falls back to its provider's usual one. */
function trimTasks(tasks: ModelTaskSettings): ModelTaskSettings {
  const out: ModelTaskSettings = {};
  for (const [id, choice] of Object.entries(tasks) as Array<[ModelTaskId, NonNullable<ModelTaskSettings[ModelTaskId]>]>) {
    const model = choice.model?.trim();
    out[id] = model ? { provider: choice.provider, model } : { provider: choice.provider };
  }
  return out;
}

/** Settings > Connections: provider choice, local endpoint, OpenRouter model, and every provider's key. Saves on its own. */
export function useModelSettings({ onSaved }: { onSaved?: () => void }) {
  const [provider, setProvider] = useState<ChatProviderId>(DEFAULT_CHAT_PROVIDER);
  const [localBaseUrl, setLocalBaseUrl] = useState(DEFAULT_LOCAL_BASE_URL);
  const [localModel, setLocalModel] = useState(DEFAULT_LOCAL_MODEL);
  const [openRouterModel, setOpenRouterModel] = useState(DEFAULT_OPENROUTER_MODEL);
  const [tasks, setTasks] = useState<ModelTaskSettings>({});
  /** Saved keys, as edited. */
  const [apiKeys, setApiKeys] = useState(NO_KEYS);
  /** A key is available, saved or from the environment. */
  const [keyAvailable, setKeyAvailable] = useState(NO_STATUS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [settings, secrets, status] = await Promise.all([
        window.harness.settings.get() as Promise<Settings>,
        window.harness.credentials.getSecretsForSettings(),
        window.harness.credentials.getStatus(),
      ]);
      if (cancelled) return;
      setProvider(normalizeChatProvider(settings.model?.provider));
      setLocalBaseUrl(settings.model?.localBaseUrl || DEFAULT_LOCAL_BASE_URL);
      setLocalModel(settings.model?.localModel || DEFAULT_LOCAL_MODEL);
      setOpenRouterModel(settings.model?.openRouterModel || DEFAULT_OPENROUTER_MODEL);
      setTasks(settings.model?.tasks ?? {});
      setApiKeys({ ...NO_KEYS, ...secrets.providerApiKeys });
      setKeyAvailable({ ...NO_STATUS, ...status.providerKeys });
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const saveModel = useCallback(
    async (next: ModelSettings) => {
      await window.harness.settings.set({ model: next });
      onSaved?.();
    },
    [onSaved],
  );

  const current = useCallback(
    (): ModelSettings => ({
      provider,
      localBaseUrl: localBaseUrl.trim() || DEFAULT_LOCAL_BASE_URL,
      localModel: localModel.trim() || DEFAULT_LOCAL_MODEL,
      openRouterModel: openRouterModel.trim() || DEFAULT_OPENROUTER_MODEL,
      tasks: trimTasks(tasks),
    }),
    [provider, localBaseUrl, localModel, openRouterModel, tasks],
  );

  /** Point a task at a provider ("" for the default). Its model resets to that provider's usual one. */
  const setTaskProvider = useCallback(
    (id: ModelTaskId, next: ChatProviderId | "") => {
      const nextTasks = { ...tasks };
      if (next) nextTasks[id] = { provider: next };
      else delete nextTasks[id];
      setTasks(nextTasks);
      void saveModel({ ...current(), tasks: nextTasks });
    },
    [current, saveModel, tasks],
  );

  /** Edit a task's model; saved on blur with saveLocal. */
  const setTaskModel = useCallback((id: ModelTaskId, model: string) => {
    setTasks((prev) => {
      const choice = prev[id];
      return choice ? { ...prev, [id]: { ...choice, model } } : prev;
    });
  }, []);

  const selectProvider = useCallback(
    (id: ChatProviderId) => {
      setProvider(id);
      void saveModel({ ...current(), provider: id });
    },
    [current, saveModel],
  );

  const saveLocal = useCallback(() => {
    const next = current();
    setLocalBaseUrl(next.localBaseUrl);
    setLocalModel(next.localModel);
    setOpenRouterModel(next.openRouterModel ?? DEFAULT_OPENROUTER_MODEL);
    setTasks(next.tasks ?? {});
    void saveModel(next);
  }, [current, saveModel]);

  const setApiKey = useCallback((id: HostedProviderId, value: string) => {
    setApiKeys((prev) => ({ ...prev, [id]: value }));
  }, []);

  const saveApiKey = useCallback(
    async (id: HostedProviderId) => {
      await window.harness.credentials.setProviderApiKey(id, apiKeys[id].trim());
      const status = await window.harness.credentials.getStatus();
      setKeyAvailable({ ...NO_STATUS, ...status.providerKeys });
      onSaved?.();
    },
    [apiKeys, onSaved],
  );

  return {
    loaded,
    provider,
    selectProvider,
    localBaseUrl,
    setLocalBaseUrl,
    localModel,
    setLocalModel,
    saveLocal,
    openRouterModel,
    setOpenRouterModel,
    tasks,
    setTaskProvider,
    setTaskModel,
    apiKeys,
    setApiKey,
    saveApiKey,
    keyAvailable,
  };
}
