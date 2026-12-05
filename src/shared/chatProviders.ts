/**
 * Desktop text-model providers from resources/contracts/chatProviders.json.
 */

import contract from "../../resources/contracts/chatProviders.json";

export type ChatProviderId = "openai" | "claude" | "google" | "openrouter" | "local";

/** Providers that need an API key: every one but local. */
export type HostedProviderId = Exclude<ChatProviderId, "local">;

/** Where a hosted provider's key is saved, and where to get one. */
export interface ProviderApiKeySpec {
  /** Credential store entry, such as "openai.apiKey". */
  credential: string;
  /** Environment variable read when no key is saved. */
  env: string;
  /** Whose key it is, as the provider's own site says: "Anthropic" for Claude. */
  name: string;
  url: string;
}

export interface ChatProviderDefinition {
  id: ChatProviderId;
  label: string;
  description: string;
  apiKey?: ProviderApiKeySpec;
  chatModel: string;
  smallModel: string;
  /** OpenAI-compatible endpoint: Ollama for local, the hosted one for Google and OpenRouter. */
  defaultBaseUrl?: string;
  /** Known model ids, offered as suggestions; any other id the provider takes works too. */
  models: string[];
  /** Default image model, for providers that make images (OpenAI, Google). */
  imageModel?: string;
}

/** What a model call is for; each can run on its own provider and model. */
export type ModelTaskId = "chat" | "writing" | "cleanup" | "titles" | "images";

export interface ModelTaskDefinition {
  id: ModelTaskId;
  label: string;
  description: string;
  /** Which of a provider's defaults the task uses; absent when its calls mix tiers. */
  tier?: "chat" | "small" | "image";
}

export interface ModelTaskChoice {
  provider: ChatProviderId;
  /** Empty or absent: the provider's usual model for the task. */
  model?: string;
}

export type ModelTaskSettings = Partial<Record<ModelTaskId, ModelTaskChoice>>;

interface ChatProvidersContract {
  default: ChatProviderId;
  providers: ChatProviderDefinition[];
  tasks: ModelTaskDefinition[];
}

const parsed = contract as ChatProvidersContract;

export const CHAT_PROVIDERS: ChatProviderDefinition[] = parsed.providers;

export const HOSTED_PROVIDERS = CHAT_PROVIDERS.filter(
  (p): p is ChatProviderDefinition & { id: HostedProviderId; apiKey: ProviderApiKeySpec } => p.apiKey != null,
);

export const DEFAULT_CHAT_PROVIDER: ChatProviderId = parsed.default;

export const MODEL_TASKS: ModelTaskDefinition[] = parsed.tasks;

/** Providers a task can run on: images only on OpenAI and Google. */
export function providersForTask(task: ModelTaskDefinition): ChatProviderDefinition[] {
  return task.tier === "image" ? CHAT_PROVIDERS.filter((p) => p.imageModel) : CHAT_PROVIDERS;
}

/** The model a task gets from a provider when none is named. */
export function defaultTaskModel(provider: ChatProviderDefinition, task: ModelTaskDefinition): string | null {
  if (task.tier === "image") return provider.imageModel ?? null;
  if (task.tier === "small") return provider.smallModel;
  if (task.tier === "chat") return provider.chatModel;
  return null;
}

const LOCAL = CHAT_PROVIDERS.find((p) => p.id === "local");

export const DEFAULT_LOCAL_BASE_URL = LOCAL?.defaultBaseUrl ?? "";

export const DEFAULT_LOCAL_MODEL = LOCAL?.chatModel ?? "";

export const DEFAULT_OPENROUTER_MODEL = CHAT_PROVIDERS.find((p) => p.id === "openrouter")?.chatModel ?? "";

export function normalizeChatProvider(raw: unknown): ChatProviderId {
  return CHAT_PROVIDERS.some((p) => p.id === raw) ? (raw as ChatProviderId) : DEFAULT_CHAT_PROVIDER;
}
