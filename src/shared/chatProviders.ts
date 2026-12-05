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
}

interface ChatProvidersContract {
  default: ChatProviderId;
  providers: ChatProviderDefinition[];
}

const parsed = contract as ChatProvidersContract;

export const CHAT_PROVIDERS: ChatProviderDefinition[] = parsed.providers;

export const HOSTED_PROVIDERS = CHAT_PROVIDERS.filter(
  (p): p is ChatProviderDefinition & { id: HostedProviderId; apiKey: ProviderApiKeySpec } => p.apiKey != null,
);

export const DEFAULT_CHAT_PROVIDER: ChatProviderId = parsed.default;

const LOCAL = CHAT_PROVIDERS.find((p) => p.id === "local");

export const DEFAULT_LOCAL_BASE_URL = LOCAL?.defaultBaseUrl ?? "";

export const DEFAULT_LOCAL_MODEL = LOCAL?.chatModel ?? "";

export const DEFAULT_OPENROUTER_MODEL = CHAT_PROVIDERS.find((p) => p.id === "openrouter")?.chatModel ?? "";

export function normalizeChatProvider(raw: unknown): ChatProviderId {
  return CHAT_PROVIDERS.some((p) => p.id === raw) ? (raw as ChatProviderId) : DEFAULT_CHAT_PROVIDER;
}
