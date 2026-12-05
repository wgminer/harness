use std::collections::HashMap;
use std::fs;
use std::sync::Once;

use keyring::Entry;
use serde::{Deserialize, Serialize};

use crate::env_util::{is_harness_dev, is_harness_e2e};
use crate::paths::get_credentials_path;

pub const SERVICE: &str = "com.harness.credentials";

pub const KEY_OPENAI_API_KEY: &str = "openai.apiKey";
pub const KEY_ANTHROPIC_API_KEY: &str = "anthropic.apiKey";
pub const KEY_OPENROUTER_API_KEY: &str = "openrouter.apiKey";
pub const KEY_TAVILY_API_KEY: &str = "search.tavilyApiKey";
pub const KEY_R2_SECRET_ACCESS_KEY: &str = "r2.secretAccessKey";
pub const KEY_GOOGLE_API_KEY: &str = "google.apiKey";
pub const KEY_GOOGLE_CLIENT_ID: &str = "google.clientId";
pub const KEY_GOOGLE_CLIENT_SECRET: &str = "google.clientSecret";
pub const KEY_GMAIL_REFRESH_TOKEN: &str = "gmail.refreshToken";
pub const KEY_GMAIL_ACCOUNT_EMAIL: &str = "gmail.accountEmail";
pub const KEY_EXTERNAL_BUTTON_KEY: &str = "externalButton.encryptionKey";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum CredentialKey {
    OpenAiApiKey,
    AnthropicApiKey,
    OpenRouterApiKey,
    TavilyApiKey,
    R2SecretAccessKey,
    GoogleApiKey,
    GoogleClientId,
    GoogleClientSecret,
    GmailRefreshToken,
    GmailAccountEmail,
    ExternalButtonKey,
}

impl CredentialKey {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::OpenAiApiKey => KEY_OPENAI_API_KEY,
            Self::AnthropicApiKey => KEY_ANTHROPIC_API_KEY,
            Self::OpenRouterApiKey => KEY_OPENROUTER_API_KEY,
            Self::TavilyApiKey => KEY_TAVILY_API_KEY,
            Self::R2SecretAccessKey => KEY_R2_SECRET_ACCESS_KEY,
            Self::GoogleApiKey => KEY_GOOGLE_API_KEY,
            Self::GoogleClientId => KEY_GOOGLE_CLIENT_ID,
            Self::GoogleClientSecret => KEY_GOOGLE_CLIENT_SECRET,
            Self::GmailRefreshToken => KEY_GMAIL_REFRESH_TOKEN,
            Self::GmailAccountEmail => KEY_GMAIL_ACCOUNT_EMAIL,
            Self::ExternalButtonKey => KEY_EXTERNAL_BUTTON_KEY,
        }
    }

    pub fn from_str(key: &str) -> Option<Self> {
        match key {
            KEY_OPENAI_API_KEY => Some(Self::OpenAiApiKey),
            KEY_ANTHROPIC_API_KEY => Some(Self::AnthropicApiKey),
            KEY_OPENROUTER_API_KEY => Some(Self::OpenRouterApiKey),
            KEY_TAVILY_API_KEY => Some(Self::TavilyApiKey),
            KEY_R2_SECRET_ACCESS_KEY => Some(Self::R2SecretAccessKey),
            KEY_GOOGLE_API_KEY => Some(Self::GoogleApiKey),
            KEY_GOOGLE_CLIENT_ID => Some(Self::GoogleClientId),
            KEY_GOOGLE_CLIENT_SECRET => Some(Self::GoogleClientSecret),
            KEY_GMAIL_REFRESH_TOKEN => Some(Self::GmailRefreshToken),
            KEY_GMAIL_ACCOUNT_EMAIL => Some(Self::GmailAccountEmail),
            KEY_EXTERNAL_BUTTON_KEY => Some(Self::ExternalButtonKey),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialStatus {
    #[serde(rename = "hasOpenAIApiKey")]
    pub has_open_ai_api_key: bool,
    pub has_anthropic_api_key: bool,
    pub has_open_router_api_key: bool,
    pub has_tavily_api_key: bool,
    pub has_r2_secret_access_key: bool,
    /// Includes a key supplied through the environment.
    pub has_google_api_key: bool,
    pub encryption_available: bool,
    /// The provider text calls use (`chatProviders.json` id).
    pub chat_provider: String,
    /// The chosen provider has what it needs to run (its key, or none for local).
    pub chat_model_ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsSecrets {
    #[serde(rename = "openaiApiKey")]
    pub openai_api_key: String,
    #[serde(rename = "anthropicApiKey")]
    pub anthropic_api_key: String,
    #[serde(rename = "openRouterApiKey")]
    pub open_router_api_key: String,
    #[serde(rename = "tavilyApiKey")]
    pub tavily_api_key: String,
    #[serde(rename = "r2SecretAccessKey")]
    pub r2_secret_access_key: String,
    #[serde(rename = "googleApiKey")]
    pub google_api_key: String,
}

fn entry_for(key: CredentialKey) -> Result<Entry, keyring::Error> {
    Entry::new(SERVICE, key.as_str())
}

fn uses_file_store() -> bool {
    is_harness_dev() && !is_harness_e2e()
}

fn platform_failure(err: impl std::error::Error + Send + Sync + 'static) -> keyring::Error {
    keyring::Error::PlatformFailure(Box::new(err))
}

fn read_file_store() -> HashMap<String, String> {
    let path = get_credentials_path();
    if !path.exists() {
        return HashMap::new();
    }
    fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn write_file_store(store: &HashMap<String, String>) -> Result<(), keyring::Error> {
    let path = get_credentials_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(platform_failure)?;
    }
    let json = serde_json::to_string_pretty(store).map_err(platform_failure)?;
    fs::write(&path, json).map_err(platform_failure)
}

fn file_store_has_secrets() -> bool {
    read_file_store()
        .values()
        .any(|value| !value.trim().is_empty())
}

fn migrate_keyring_to_file_once() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        if file_store_has_secrets() {
            return;
        }
        let mut store = HashMap::new();
        for key in [
            CredentialKey::OpenAiApiKey,
            CredentialKey::AnthropicApiKey,
            CredentialKey::OpenRouterApiKey,
            CredentialKey::TavilyApiKey,
            CredentialKey::R2SecretAccessKey,
            CredentialKey::GoogleApiKey,
            CredentialKey::GoogleClientId,
            CredentialKey::GoogleClientSecret,
            CredentialKey::GmailRefreshToken,
            CredentialKey::GmailAccountEmail,
            CredentialKey::ExternalButtonKey,
        ] {
            let Ok(entry) = entry_for(key) else {
                continue;
            };
            let Ok(value) = entry.get_password() else {
                continue;
            };
            if value.trim().is_empty() {
                continue;
            }
            store.insert(key.as_str().to_string(), value);
        }
        if !store.is_empty() {
            let _ = write_file_store(&store);
        }
    });
}

fn get_credential_from_file(key: CredentialKey) -> Option<String> {
    migrate_keyring_to_file_once();
    let value = read_file_store().get(key.as_str())?.clone();
    if value.trim().is_empty() {
        None
    } else {
        Some(value)
    }
}

fn set_credential_in_file(key: CredentialKey, value: &str) -> Result<(), keyring::Error> {
    migrate_keyring_to_file_once();
    let mut store = read_file_store();
    let trimmed = value.trim();
    if trimmed.is_empty() {
        store.remove(key.as_str());
    } else {
        store.insert(key.as_str().to_string(), trimmed.to_string());
    }
    write_file_store(&store)
}

fn get_credential_from_keyring(key: CredentialKey) -> Option<String> {
    let entry = entry_for(key).ok()?;
    let value = entry.get_password().ok()?;
    if value.trim().is_empty() {
        None
    } else {
        Some(value)
    }
}

fn set_credential_in_keyring(key: CredentialKey, value: &str) -> Result<(), keyring::Error> {
    let entry = entry_for(key)?;
    let trimmed = value.trim();
    if trimmed.is_empty() {
        let _ = entry.set_password("");
        return Ok(());
    }
    entry.set_password(trimmed)
}

pub fn encryption_available() -> bool {
    if uses_file_store() {
        return true;
    }
    const PROBE_KEY: &str = "__harness_keyring_probe__";
    match Entry::new(SERVICE, PROBE_KEY) {
        Ok(entry) => {
            if entry.set_password("1").is_err() {
                return false;
            }
            let ok = entry.get_password().is_ok();
            let _ = entry.set_password("");
            ok
        }
        Err(_) => false,
    }
}

pub fn get_credential(key: CredentialKey) -> Option<String> {
    if uses_file_store() {
        get_credential_from_file(key)
    } else {
        get_credential_from_keyring(key)
    }
}

pub fn get_credential_by_name(key: &str) -> Option<String> {
    CredentialKey::from_str(key).and_then(get_credential)
}

pub fn set_credential(key: CredentialKey, value: &str) -> Result<(), keyring::Error> {
    if uses_file_store() {
        set_credential_in_file(key, value)
    } else {
        set_credential_in_keyring(key, value)
    }
}

pub fn set_credential_by_name(key: &str, value: &str) -> Result<(), keyring::Error> {
    let Some(cred_key) = CredentialKey::from_str(key) else {
        return Ok(());
    };
    set_credential(cred_key, value)
}

pub fn delete_credential(key: CredentialKey) -> Result<(), keyring::Error> {
    set_credential(key, "")
}

pub async fn get_secrets_for_settings() -> SettingsSecrets {
    SettingsSecrets {
        openai_api_key: get_credential(CredentialKey::OpenAiApiKey).unwrap_or_default(),
        anthropic_api_key: get_credential(CredentialKey::AnthropicApiKey).unwrap_or_default(),
        open_router_api_key: get_credential(CredentialKey::OpenRouterApiKey).unwrap_or_default(),
        tavily_api_key: get_credential(CredentialKey::TavilyApiKey).unwrap_or_default(),
        r2_secret_access_key: get_credential(CredentialKey::R2SecretAccessKey).unwrap_or_default(),
        google_api_key: get_credential(CredentialKey::GoogleApiKey).unwrap_or_default(),
    }
}

pub async fn get_credential_status() -> CredentialStatus {
    let secrets = get_secrets_for_settings().await;
    let chat = crate::llm::chat_provider_status().await;
    CredentialStatus {
        has_open_ai_api_key: !secrets.openai_api_key.trim().is_empty(),
        has_anthropic_api_key: !secrets.anthropic_api_key.trim().is_empty(),
        has_open_router_api_key: !secrets.open_router_api_key.trim().is_empty(),
        has_tavily_api_key: !secrets.tavily_api_key.trim().is_empty(),
        has_r2_secret_access_key: !secrets.r2_secret_access_key.trim().is_empty(),
        has_google_api_key: !resolve_google_api_key().await.trim().is_empty(),
        encryption_available: encryption_available(),
        chat_provider: chat.provider,
        chat_model_ready: chat.ready,
    }
}

pub async fn migrate_secrets_from_settings_raw(raw: &mut serde_json::Value) -> bool {
    let mut changed = false;

    if let Some(openai_key) = raw
        .get("openai")
        .and_then(|v| v.get("apiKey"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if get_credential(CredentialKey::OpenAiApiKey).is_none() {
            let _ = set_credential(CredentialKey::OpenAiApiKey, openai_key);
        }
        if let Some(openai) = raw.get_mut("openai").and_then(|v| v.as_object_mut()) {
            openai.remove("apiKey");
            changed = true;
        }
    }

    if let Some(tavily_key) = raw
        .get("search")
        .and_then(|v| v.get("tavilyApiKey"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if get_credential(CredentialKey::TavilyApiKey).is_none() {
            let _ = set_credential(CredentialKey::TavilyApiKey, tavily_key);
        }
        if let Some(search) = raw.get_mut("search").and_then(|v| v.as_object_mut()) {
            search.remove("tavilyApiKey");
            changed = true;
        }
    }

    changed
}

pub async fn resolve_openai_api_key() -> String {
    get_credential(CredentialKey::OpenAiApiKey).unwrap_or_default()
}

pub async fn resolve_anthropic_api_key() -> String {
    get_credential(CredentialKey::AnthropicApiKey).unwrap_or_default()
}

pub async fn resolve_open_router_api_key() -> String {
    get_credential(CredentialKey::OpenRouterApiKey).unwrap_or_default()
}

pub async fn resolve_tavily_api_key() -> String {
    get_credential(CredentialKey::TavilyApiKey).unwrap_or_default()
}

/// Dev builds also read `GOOGLE_API_KEY` from the repo's `.env.local`.
#[cfg(debug_assertions)]
fn google_api_key_from_env_local() -> Option<String> {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.env.local");
    let raw = fs::read_to_string(path).ok()?;
    raw.lines()
        .find_map(|line| line.trim().strip_prefix("GOOGLE_API_KEY="))
        .map(|value| value.trim().trim_matches(['"', '\'']).to_string())
        .filter(|value| !value.is_empty())
}

#[cfg(not(debug_assertions))]
fn google_api_key_from_env_local() -> Option<String> {
    None
}

/// Saved key first, then the `GOOGLE_API_KEY` environment variable.
pub async fn resolve_google_api_key() -> String {
    get_credential(CredentialKey::GoogleApiKey)
        .or_else(|| {
            std::env::var("GOOGLE_API_KEY")
                .ok()
                .filter(|value| !value.trim().is_empty())
        })
        .or_else(google_api_key_from_env_local)
        .unwrap_or_default()
}

pub async fn resolve_r2_secret_access_key() -> String {
    get_credential(CredentialKey::R2SecretAccessKey).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::SettingsSecrets;

    #[test]
    fn settings_secrets_use_frontend_field_names() {
        let secrets = SettingsSecrets {
            openai_api_key: "sk-test".into(),
            anthropic_api_key: "sk-ant-test".into(),
            open_router_api_key: "sk-or-test".into(),
            tavily_api_key: "tvly-test".into(),
            r2_secret_access_key: "r2-test".into(),
            google_api_key: "g-test".into(),
        };
        let json = serde_json::to_value(secrets).expect("serialize");
        assert_eq!(json.get("openaiApiKey").and_then(|v| v.as_str()), Some("sk-test"));
        assert_eq!(json.get("anthropicApiKey").and_then(|v| v.as_str()), Some("sk-ant-test"));
        assert_eq!(json.get("tavilyApiKey").and_then(|v| v.as_str()), Some("tvly-test"));
        assert_eq!(
            json.get("r2SecretAccessKey").and_then(|v| v.as_str()),
            Some("r2-test")
        );
    }
}
