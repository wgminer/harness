//! The text-model provider picked in Settings > Model, from
//! `resources/contracts/chatProviders.json`.

use std::sync::OnceLock;

use serde::Deserialize;
use serde_json::{json, Value};

use super::task::{parse_task_settings, task_choice, Task};

pub(super) const CONTRACT_JSON: &str = include_str!("../../../resources/contracts/chatProviders.json");

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProviderKind {
    OpenAi,
    Claude,
    Google,
    OpenRouter,
    Local,
}

impl ProviderKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ProviderKind::OpenAi => "openai",
            ProviderKind::Claude => "claude",
            ProviderKind::Google => "google",
            ProviderKind::OpenRouter => "openrouter",
            ProviderKind::Local => "local",
        }
    }

    pub fn from_id(id: &str) -> Option<ProviderKind> {
        match id.trim() {
            "openai" => Some(ProviderKind::OpenAi),
            "claude" => Some(ProviderKind::Claude),
            "google" => Some(ProviderKind::Google),
            "openrouter" => Some(ProviderKind::OpenRouter),
            "local" => Some(ProviderKind::Local),
            _ => None,
        }
    }

    /// Hosted providers, in the order versions are listed when compared.
    pub const HOSTED: [ProviderKind; 4] = [
        ProviderKind::OpenAi,
        ProviderKind::Claude,
        ProviderKind::Google,
        ProviderKind::OpenRouter,
    ];

    /// The provider's name for people, from the contract.
    pub fn label(self) -> &'static str {
        &contract_provider(self).label
    }

    /// The key this provider needs; `None` for local.
    pub fn api_key_spec(self) -> Option<&'static ApiKeySpec> {
        contract_provider(self).api_key.as_ref()
    }

    pub fn parse(raw: Option<&str>) -> ProviderKind {
        raw.and_then(ProviderKind::from_id)
            .or_else(|| ProviderKind::from_id(&contract().default))
            .unwrap_or(ProviderKind::OpenAi)
    }
}

/// Where a hosted provider's API key is saved and which environment variable stands in for it.
#[derive(Deserialize)]
pub struct ApiKeySpec {
    /// The credential store entry, such as `openai.apiKey`.
    pub credential: String,
    pub env: String,
    /// What the provider's own site calls the key's owner, such as "Anthropic".
    pub name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ContractProvider {
    id: String,
    label: String,
    #[serde(default)]
    api_key: Option<ApiKeySpec>,
    chat_model: String,
    small_model: String,
    #[serde(default)]
    default_base_url: Option<String>,
    /// Default image model, for providers that make images.
    #[serde(default)]
    image_model: Option<String>,
}

#[derive(Deserialize)]
struct Contract {
    default: String,
    providers: Vec<ContractProvider>,
}

fn contract() -> &'static Contract {
    static CONTRACT: OnceLock<Contract> = OnceLock::new();
    CONTRACT.get_or_init(|| {
        serde_json::from_str(CONTRACT_JSON).expect("resources/contracts/chatProviders.json must parse")
    })
}

fn contract_provider(kind: ProviderKind) -> &'static ContractProvider {
    contract()
        .providers
        .iter()
        .find(|p| p.id == kind.as_str())
        .expect("chatProviders.json lists every provider")
}

/// Default chat and small models for a provider.
pub fn contract_models(kind: ProviderKind) -> (&'static str, &'static str) {
    let provider = contract_provider(kind);
    (&provider.chat_model, &provider.small_model)
}

/// Default image model for OpenAI or Google.
pub fn contract_image_model(kind: ProviderKind) -> Option<&'static str> {
    contract_provider(kind).image_model.as_deref()
}

fn default_base_url(kind: ProviderKind) -> &'static str {
    contract_provider(kind).default_base_url.as_deref().unwrap_or("")
}

/// The `model` settings object, with defaults filled in.
pub fn parse_model_settings(raw: Option<&Value>) -> Value {
    let text = |key: &str, fallback: &str| {
        raw.and_then(|v| v.get(key))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(fallback)
            .to_string()
    };
    json!({
        "provider": ProviderKind::parse(raw.and_then(|v| v.get("provider")).and_then(|v| v.as_str())).as_str(),
        "localBaseUrl": text("localBaseUrl", default_base_url(ProviderKind::Local)),
        "localModel": text("localModel", contract_models(ProviderKind::Local).0),
        "openRouterModel": text("openRouterModel", contract_models(ProviderKind::OpenRouter).0),
        "tasks": parse_task_settings(raw),
    })
}

/// Which model a call needs. OpenAI keeps its per-purpose env overrides.
#[derive(Debug, Clone, Copy)]
pub enum ModelTier {
    Chat,
    Small,
    Cleanup,
}

#[derive(Debug, Clone)]
pub struct Provider {
    pub kind: ProviderKind,
    pub(super) api_key: String,
    pub(super) base_url: String,
    /// The model the user named, for providers that take any model (local, OpenRouter).
    custom_model: String,
    /// The model a task is set to in Settings > Model; wins over every tier.
    model_override: Option<String>,
}

impl Provider {
    /// The provider from settings, or why it can't run yet.
    pub async fn active() -> Result<Provider, String> {
        let settings = crate::settings::read_settings_snapshot().await;
        let kind = ProviderKind::parse(
            settings.pointer("/model/provider").and_then(|v| v.as_str()),
        );
        Provider::for_kind_with(&settings, kind).await
    }

    /// The provider and model set for a task, falling back to the default provider.
    pub async fn for_task(task: Task) -> Result<Provider, String> {
        let settings = crate::settings::read_settings_snapshot().await;
        Provider::for_task_with(&settings, task).await
    }

    async fn for_task_with(settings: &Value, task: Task) -> Result<Provider, String> {
        let choice = task_choice(settings, task);
        let kind = choice.provider.unwrap_or_else(|| {
            ProviderKind::parse(settings.pointer("/model/provider").and_then(|v| v.as_str()))
        });
        let mut provider = Provider::for_kind_with(settings, kind).await?;
        provider.model_override = choice.model;
        Ok(provider)
    }

    /// A given provider with the saved settings, or why it can't run.
    pub async fn for_kind(kind: ProviderKind) -> Result<Provider, String> {
        let settings = crate::settings::read_settings_snapshot().await;
        Provider::for_kind_with(&settings, kind).await
    }

    async fn for_kind_with(settings: &Value, kind: ProviderKind) -> Result<Provider, String> {
        let key = crate::credentials::resolve_provider_api_key(kind);
        Provider::from_settings(settings, kind, key.trim())
    }

    pub fn from_settings(settings: &Value, kind: ProviderKind, api_key: &str) -> Result<Provider, String> {
        let model = parse_model_settings(settings.get("model"));
        let base_url = match kind {
            ProviderKind::OpenAi => super::OPENAI_BASE_URL.to_string(),
            ProviderKind::Claude => super::ANTHROPIC_BASE_URL.to_string(),
            ProviderKind::Google | ProviderKind::OpenRouter => default_base_url(kind).to_string(),
            ProviderKind::Local => with_trailing_slash(model["localBaseUrl"].as_str().unwrap_or("")),
        };
        if kind.api_key_spec().is_some() && api_key.is_empty() {
            return Err(missing_key_message(kind));
        }
        let custom_model = match kind {
            ProviderKind::OpenRouter => model["openRouterModel"].as_str(),
            _ => model["localModel"].as_str(),
        };
        Ok(Provider {
            kind,
            api_key: api_key.to_string(),
            base_url,
            custom_model: custom_model.unwrap_or("").to_string(),
            model_override: None,
        })
    }

    /// The user picked this model for the task, rather than the provider's default.
    pub fn has_model_override(&self) -> bool {
        self.model_override.is_some()
    }

    pub fn model(&self, tier: ModelTier) -> String {
        if let Some(model) = &self.model_override {
            return model.clone();
        }
        match (self.kind, tier) {
            (ProviderKind::OpenAi, ModelTier::Chat) => crate::openai::openai_chat_model(),
            (ProviderKind::OpenAi, ModelTier::Small) => crate::openai::openai_title_model(),
            (ProviderKind::OpenAi, ModelTier::Cleanup) => crate::openai::openai_transcript_cleanup_model(),
            (ProviderKind::Local | ProviderKind::OpenRouter, _) => self.custom_model.clone(),
            (ProviderKind::Claude | ProviderKind::Google, ModelTier::Chat) => contract_models(self.kind).0.to_string(),
            (ProviderKind::Claude | ProviderKind::Google, _) => contract_models(self.kind).1.to_string(),
        }
    }
}

#[cfg(test)]
impl Provider {
    pub(super) fn for_test(kind: ProviderKind, base_url: &str, custom_model: &str) -> Provider {
        Provider {
            kind,
            api_key: "sk-test".into(),
            base_url: base_url.into(),
            custom_model: custom_model.into(),
            model_override: None,
        }
    }
}

/// "Anthropic API key required." and the like.
pub fn missing_key_message(kind: ProviderKind) -> String {
    let name = kind.api_key_spec().map_or(kind.label(), |spec| spec.name.as_str());
    format!("{name} API key required.")
}

fn with_trailing_slash(url: &str) -> String {
    let url = url.trim();
    if url.ends_with('/') {
        url.to_string()
    } else {
        format!("{url}/")
    }
}

pub struct ChatProviderStatus {
    pub provider: String,
    pub ready: bool,
}

/// The provider chat runs on (its task setting, else the default) and whether it can run.
pub async fn chat_provider_status() -> ChatProviderStatus {
    let settings = crate::settings::read_settings_snapshot().await;
    let kind = task_choice(&settings, Task::Chat).provider.unwrap_or_else(|| {
        ProviderKind::parse(settings.pointer("/model/provider").and_then(|v| v.as_str()))
    });
    ChatProviderStatus {
        provider: kind.as_str().to_string(),
        ready: Provider::for_task_with(&settings, Task::Chat).await.is_ok(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_contract_provider_has_a_kind() {
        for provider in &contract().providers {
            assert!(ProviderKind::from_id(&provider.id).is_some(), "unknown provider {}", provider.id);
        }
        assert!(ProviderKind::from_id(&contract().default).is_some());
    }

    #[test]
    fn hosted_providers_and_only_they_name_a_key() {
        for kind in ProviderKind::HOSTED {
            let spec = kind.api_key_spec().expect("hosted provider has a key");
            assert!(
                crate::credentials::CredentialKey::from_str(&spec.credential).is_some(),
                "{} names an unknown credential {}",
                kind.as_str(),
                spec.credential
            );
        }
        assert!(ProviderKind::Local.api_key_spec().is_none());
    }

    #[test]
    fn model_settings_default_from_the_contract() {
        let parsed = parse_model_settings(None);
        assert_eq!(parsed["provider"], "openai");
        assert_eq!(parsed["localBaseUrl"], "http://localhost:11434/v1");
        assert_eq!(parsed["localModel"], "qwen3:4b");
        let parsed = parse_model_settings(Some(&json!({ "provider": "gemini", "localModel": "  " })));
        assert_eq!(parsed["provider"], "openai");
        assert_eq!(parsed["localModel"], "qwen3:4b");
    }

    #[test]
    fn providers_need_their_key_except_local() {
        let settings = |provider: &str| json!({ "model": { "provider": provider, "localModel": "llama4" } });
        assert_eq!(
            Provider::from_settings(&settings("openai"), ProviderKind::OpenAi, "").unwrap_err(),
            "OpenAI API key required."
        );
        assert_eq!(
            Provider::from_settings(&settings("claude"), ProviderKind::Claude, "").unwrap_err(),
            "Anthropic API key required."
        );
        let local = Provider::from_settings(&settings("local"), ProviderKind::Local, "").unwrap();
        assert_eq!(local.base_url, "http://localhost:11434/v1/");
        assert_eq!(local.model(ModelTier::Chat), "llama4");
        assert_eq!(local.model(ModelTier::Small), "llama4");
        let claude = Provider::from_settings(&settings("claude"), ProviderKind::Claude, "sk-ant").unwrap();
        assert_eq!(claude.model(ModelTier::Chat), "claude-opus-5-5");
        assert_eq!(claude.model(ModelTier::Cleanup), "claude-haiku-5-5");
        assert_eq!(
            Provider::from_settings(&settings("google"), ProviderKind::Google, "").unwrap_err(),
            "Google AI API key required."
        );
        let google = Provider::from_settings(&settings("google"), ProviderKind::Google, "g").unwrap();
        assert_eq!(google.base_url, "https://generativelanguage.googleapis.com/v1beta/openai/");
        assert_eq!(google.model(ModelTier::Chat), "gemini-pro-latest");
        assert_eq!(google.model(ModelTier::Small), "gemini-flash-latest");
        let router = Provider::from_settings(&settings("openrouter"), ProviderKind::OpenRouter, "or").unwrap();
        assert_eq!(router.base_url, "https://openrouter.ai/api/v1/");
        assert_eq!(router.model(ModelTier::Small), "openrouter/auto");
        let named = json!({ "model": { "openRouterModel": "moonshotai/kimi-k2" } });
        let router = Provider::from_settings(&named, ProviderKind::OpenRouter, "or").unwrap();
        assert_eq!(router.model(ModelTier::Chat), "moonshotai/kimi-k2");
    }

    #[test]
    fn a_task_model_wins_over_every_tier() {
        let mut claude = Provider::from_settings(&json!({}), ProviderKind::Claude, "sk-ant").unwrap();
        claude.model_override = Some("claude-sonnet-5-5".into());
        assert!(claude.has_model_override());
        assert_eq!(claude.model(ModelTier::Chat), "claude-sonnet-5-5");
        assert_eq!(claude.model(ModelTier::Small), "claude-sonnet-5-5");
    }

    #[test]
    fn openai_defaults_match_the_contract() {
        let (chat, small) = contract_models(ProviderKind::OpenAi);
        if std::env::var("OPENAI_CHAT_MODEL").is_err() {
            assert_eq!(crate::openai::openai_chat_model(), chat);
        }
        if std::env::var("OPENAI_TITLE_MODEL").is_err() {
            assert_eq!(crate::openai::openai_title_model(), small);
        }
    }
}
