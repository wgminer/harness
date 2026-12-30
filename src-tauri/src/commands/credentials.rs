//! Credential status and secret storage.

use serde_json::Value;
use tauri::command;

use crate::credentials::{
    get_credential_status, get_secrets_for_settings, set_credential, set_provider_api_key, CredentialKey,
};
use crate::llm::ProviderKind;

use super::map_err;

#[command(rename_all = "camelCase")]
pub async fn credentials_get_status() -> Result<Value, String> {
    let status = get_credential_status().await;
    serde_json::to_value(status).map_err(map_err)
}

#[command(rename_all = "camelCase")]
pub async fn credentials_get_secrets_for_settings() -> Result<Value, String> {
    let secrets = get_secrets_for_settings().await;
    serde_json::to_value(secrets).map_err(map_err)
}

/// Save a hosted model provider's key, by `chatProviders.json` id.
#[command(rename_all = "camelCase")]
pub fn credentials_set_provider_api_key(provider: String, value: String) -> Result<(), String> {
    let kind = ProviderKind::from_id(&provider)
        .filter(|kind| kind.api_key_spec().is_some())
        .ok_or_else(|| format!("No API key for provider \"{provider}\"."))?;
    set_provider_api_key(kind, &value).map_err(map_err)
}

#[command(rename_all = "camelCase")]
pub fn credentials_set_tavily_api_key(value: String) -> Result<(), String> {
    set_credential(CredentialKey::TavilyApiKey, &value).map_err(map_err)
}

#[command(rename_all = "camelCase")]
pub fn credentials_set_todoist_api_token(value: String) -> Result<(), String> {
    set_credential(CredentialKey::TodoistApiToken, &value).map_err(map_err)
}

#[command(rename_all = "camelCase")]
pub fn credentials_set_r2_secret_access_key(value: String) -> Result<(), String> {
    set_credential(CredentialKey::R2SecretAccessKey, &value).map_err(map_err)
}
