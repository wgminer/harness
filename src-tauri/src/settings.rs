use serde_json::{json, Value};

use crate::credentials::{migrate_secrets_from_settings_raw, set_credential, CredentialKey};
use crate::paths::{ensure_data_layout, get_local_data_settings_path};
use crate::storage::{atomic_write_utf8, file_exists, read_json_object_file, WriteChains};
use crate::recording::transcript_cleanup::{
    default_prompt as default_transcription_prompt, glossary_value, migrate_cleanup_prompt,
};

/// Must match `DEFAULT_ACCENT` in `src/shared/accent.ts` and `--accent` in `base.css`.
const DEFAULT_ACCENT: &str = "#5b9cf5";

pub fn default_settings() -> Value {
    json!({
        "version": 1,
        "openai": { "apiKey": "" },
        "recording": {
            "autoSend": true,
            "globalFnHotkey": true,
            "bringToFrontOnBackgroundDictation": false
        },
        "transcription": {
            "cleanup": {
                "enabled": false,
                "prompt": default_transcription_prompt()
            },
            "glossary": [],
            "engine": crate::recording::DEFAULT_TRANSCRIPTION_ENGINE,
            "styleFilePath": ""
        },
        "search": { "tavilyApiKey": "" },
        "notes": {
            "templates": default_note_templates(),
            "defaultTemplateId": "blank"
        },
        "sync": {
            "accountId": "",
            "bucket": "",
            "prefix": "harness/",
            "accessKeyId": ""
        },
        "chat": {
            "openToComposeOnLaunch": true,
            "selectionImageLookup": false
        },
        "model": crate::llm::parse_model_settings(None),
        "appearance": {
            "accent": DEFAULT_ACCENT,
            "theme": "dark",
            "cropCursor": false,
            "chatFont": "sans"
        },
        "weather": {
            "defaultZip": "12528"
        }
    })
}

fn default_note_templates() -> Value {
    json!([
        {
            "id": "blank",
            "title": "Blank",
            "content": "# Note\n"
        },
        {
            "id": "one-on-one",
            "title": "1:1",
            "content": "# 1:1\n\n## Wins\n- \n\n## Updates\n- \n\n## Feedback\n- \n\n## Blockers\n- \n\n## Next steps\n- [ ] "
        },
        {
            "id": "daily-log",
            "title": "Daily log",
            "content": "# Daily Log\n\n{{today}}\n\n## Wins\n- \n\n## Focus\n- \n\n## Blockers\n- \n\n## Tomorrow\n- "
        }
    ])
}

pub fn normalize_note_templates(input: Option<&Value>) -> Value {
    let defaults = default_note_templates();
    let default_arr = defaults.as_array().cloned().unwrap_or_default();

    let Some(items) = input.and_then(|v| v.as_array()) else {
        return defaults;
    };

    let mut by_id = std::collections::HashMap::new();
    let mut custom_order: Vec<String> = Vec::new();
    for item in items {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
        let title = obj.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
        let content = obj
            .get("content")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if id.is_empty() || title.is_empty() || by_id.contains_key(id) {
            continue;
        }
        by_id.insert(
            id.to_string(),
            json!({
                "id": id,
                "title": title,
                "content": content
            }),
        );
        custom_order.push(id.to_string());
    }

    let default_ids: std::collections::HashSet<String> = default_arr
        .iter()
        .filter_map(|base| base.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()))
        .collect();

    let mut merged: Vec<Value> = default_arr
        .into_iter()
        .map(|base| {
            let id = base.get("id").and_then(|v| v.as_str()).unwrap_or("");
            by_id.get(id).cloned().unwrap_or(base)
        })
        .collect();

    for id in custom_order {
        if default_ids.contains(&id) {
            continue;
        }
        if let Some(entry) = by_id.get(&id) {
            merged.push(entry.clone());
        }
    }

    Value::Array(merged)
}

fn normalize_default_note_template_id(input: Option<&Value>, templates: &Value) -> Value {
    let blank = "blank";
    let id = input.and_then(|v| v.as_str()).unwrap_or("").trim();
    let valid = templates
        .as_array()
        .map(|arr| {
            arr.iter()
                .any(|item| item.get("id").and_then(|v| v.as_str()) == Some(id))
        })
        .unwrap_or(false);
    if !id.is_empty() && valid {
        json!(id)
    } else {
        json!(blank)
    }
}

fn parse_transcription(raw: Option<&Value>, defaults: &Value) -> Value {
    let default_cleanup = defaults
        .get("transcription")
        .and_then(|v| v.get("cleanup"))
        .cloned()
        .unwrap_or_else(|| json!({ "enabled": false, "prompt": default_transcription_prompt() }));

    let cleanup_raw = raw.and_then(|v| v.get("cleanup"));
    let enabled = cleanup_raw
        .and_then(|v| v.get("enabled"))
        .and_then(|v| v.as_bool())
        .unwrap_or_else(|| {
            default_cleanup
                .get("enabled")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
        });
    let prompt = migrate_cleanup_prompt(
        cleanup_raw
            .and_then(|v| v.get("prompt"))
            .and_then(|v| v.as_str())
            .unwrap_or(""),
    );

    let engine = crate::recording::TranscriptionEngine::parse(
        raw.and_then(|v| v.get("engine")).and_then(|v| v.as_str()),
    );

    let style_file_path = raw
        .and_then(|v| v.get("styleFilePath"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");

    json!({
        "cleanup": { "enabled": enabled, "prompt": prompt },
        "glossary": glossary_value(raw),
        "engine": engine.as_str(),
        "styleFilePath": style_file_path
    })
}

fn parse_sync(raw: Option<&Value>, defaults: &Value) -> Value {
    let default_sync = defaults.get("sync").cloned().unwrap_or_else(|| {
        json!({
            "accountId": "",
            "bucket": "",
            "prefix": "harness/",
            "accessKeyId": ""
        })
    });

    let prefix_raw = raw
        .and_then(|v| v.get("prefix"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let default_prefix = default_sync
        .get("prefix")
        .and_then(|v| v.as_str())
        .unwrap_or("harness/");
    let prefix = if prefix_raw.is_empty() {
        default_prefix.to_string()
    } else {
        prefix_raw
    };
    let prefix = if prefix.ends_with('/') {
        prefix
    } else {
        format!("{prefix}/")
    };

    json!({
        "accountId": raw
            .and_then(|v| v.get("accountId"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                default_sync
                    .get("accountId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
            }),
        "bucket": raw
            .and_then(|v| v.get("bucket"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                default_sync
                    .get("bucket")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
            }),
        "prefix": prefix,
        "accessKeyId": raw
            .and_then(|v| v.get("accessKeyId"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                default_sync
                    .get("accessKeyId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
            })
    })
}

fn normalize_accent_hex(raw: Option<&Value>) -> String {
    let Some(s) = raw.and_then(|v| v.as_str()) else {
        return DEFAULT_ACCENT.to_string();
    };
    let trimmed = s.trim();
    let hex = trimmed.strip_prefix('#').unwrap_or(trimmed);
    let lower = hex.to_ascii_lowercase();
    let expanded = if lower.len() == 3 && lower.chars().all(|c| c.is_ascii_hexdigit()) {
        lower
            .chars()
            .flat_map(|c| [c, c])
            .collect::<String>()
    } else if lower.len() == 6 && lower.chars().all(|c| c.is_ascii_hexdigit()) {
        lower
    } else {
        return DEFAULT_ACCENT.to_string();
    };
    format!("#{expanded}")
}

fn parse_appearance_theme(raw: Option<&Value>) -> &'static str {
    match raw.and_then(|v| v.as_str()) {
        Some("time") => "time",
        Some("light") => "light",
        _ => "dark",
    }
}

fn parse_chat_font(raw: Option<&Value>) -> &'static str {
    match raw.and_then(|v| v.as_str()) {
        Some("serif") => "serif",
        Some("mono") => "mono",
        _ => "sans",
    }
}

fn parse_appearance(raw: Option<&Value>) -> Value {
    json!({
        "accent": normalize_accent_hex(raw.and_then(|v| v.get("accent"))),
        "theme": parse_appearance_theme(raw.and_then(|v| v.get("theme"))),
        "cropCursor": raw
            .and_then(|v| v.get("cropCursor"))
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        "chatFont": parse_chat_font(raw.and_then(|v| v.get("chatFont"))),
    })
}

fn parse_weather(raw: Option<&Value>, defaults: &Value) -> Value {
    let default_zip = defaults
        .get("weather")
        .and_then(|v| v.get("defaultZip"))
        .and_then(|v| v.as_str())
        .unwrap_or("12528");
    let zip = raw
        .and_then(|v| v.get("defaultZip"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default_zip);
    let digits: String = zip.chars().filter(|c| c.is_ascii_digit()).take(5).collect();
    json!({
        "defaultZip": if digits.len() == 5 { digits } else { default_zip.to_string() }
    })
}

pub fn parse_settings(data: &Value) -> Value {
    let defaults = default_settings();
    let obj = data.as_object();

    let chat_raw = obj.and_then(|o| o.get("chat"));
    let open_to_compose = chat_raw
        .and_then(|v| v.get("openToComposeOnLaunch"))
        .and_then(|v| v.as_bool())
        .or_else(|| chat_raw.and_then(|v| v.get("composeFirst")).and_then(|v| v.as_bool()))
        .unwrap_or_else(|| {
            defaults
                .get("chat")
                .and_then(|v| v.get("openToComposeOnLaunch"))
                .and_then(|v| v.as_bool())
                .unwrap_or(true)
        });
    let selection_image_lookup = chat_raw
        .and_then(|v| v.get("selectionImageLookup"))
        .and_then(|v| v.as_bool())
        .unwrap_or_else(|| {
            defaults
                .get("chat")
                .and_then(|v| v.get("selectionImageLookup"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
        });

    let note_templates = normalize_note_templates(
        obj.and_then(|o| o.get("notes")).and_then(|v| v.get("templates")),
    );
    let default_note_template_id = normalize_default_note_template_id(
        obj.and_then(|o| o.get("notes"))
            .and_then(|v| v.get("defaultTemplateId")),
        &note_templates,
    );

    json!({
        "version": defaults.get("version").cloned().unwrap_or(json!(1)),
        "openai": { "apiKey": "" },
        "search": { "tavilyApiKey": "" },
        "notes": {
            "templates": note_templates,
            "defaultTemplateId": default_note_template_id
        },
        "recording": {
            "autoSend": obj
                .and_then(|o| o.get("recording"))
                .and_then(|v| v.get("autoSend"))
                .and_then(|v| v.as_bool())
                .unwrap_or_else(|| {
                    defaults
                        .get("recording")
                        .and_then(|v| v.get("autoSend"))
                        .and_then(|v| v.as_bool())
                        .unwrap_or(true)
                }),
            "globalFnHotkey": obj
                .and_then(|o| o.get("recording"))
                .and_then(|v| v.get("globalFnHotkey"))
                .and_then(|v| v.as_bool())
                .unwrap_or_else(|| {
                    defaults
                        .get("recording")
                        .and_then(|v| v.get("globalFnHotkey"))
                        .and_then(|v| v.as_bool())
                        .unwrap_or(true)
                }),
            "bringToFrontOnBackgroundDictation": obj
                .and_then(|o| o.get("recording"))
                .and_then(|v| v.get("bringToFrontOnBackgroundDictation"))
                .and_then(|v| v.as_bool())
                .unwrap_or_else(|| {
                    defaults
                        .get("recording")
                        .and_then(|v| v.get("bringToFrontOnBackgroundDictation"))
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false)
                })
        },
        "transcription": parse_transcription(obj.and_then(|o| o.get("transcription")), &defaults),
        "sync": parse_sync(obj.and_then(|o| o.get("sync")), &defaults),
        "chat": {
            "openToComposeOnLaunch": open_to_compose,
            "selectionImageLookup": selection_image_lookup
        },
        "model": crate::llm::parse_model_settings(obj.and_then(|o| o.get("model"))),
        "appearance": parse_appearance(obj.and_then(|o| o.get("appearance"))),
        "weather": parse_weather(obj.and_then(|o| o.get("weather")), &defaults),
    })
}

pub fn strip_settings_secrets(raw: &mut Value) {
    let Some(obj) = raw.as_object_mut() else {
        return;
    };

    if let Some(openai) = obj.get_mut("openai").and_then(|v| v.as_object_mut()) {
        openai.remove("apiKey");
        if openai.is_empty() {
            obj.remove("openai");
        }
    }

    if let Some(search) = obj.get_mut("search").and_then(|v| v.as_object_mut()) {
        search.remove("tavilyApiKey");
        if search.is_empty() {
            obj.remove("search");
        }
    }
}

fn strip_secrets_before_save(settings: &Value) -> Value {
    let mut out = settings.clone();
    if let Some(openai) = out.get_mut("openai").and_then(|v| v.as_object_mut()) {
        openai.insert("apiKey".into(), json!(""));
    } else {
        out["openai"] = json!({ "apiKey": "" });
    }
    if let Some(search) = out.get_mut("search").and_then(|v| v.as_object_mut()) {
        search.insert("tavilyApiKey".into(), json!(""));
    } else {
        out["search"] = json!({ "tavilyApiKey": "" });
    }
    out
}

async fn migrate_settings_file_at_path(chains: &WriteChains, path: &std::path::Path) -> std::io::Result<()> {
    if !file_exists(path).await {
        return Ok(());
    }
    let raw_text = tokio::fs::read_to_string(path).await?;
    let mut raw: Value = match serde_json::from_str(&raw_text) {
        Ok(v) => v,
        Err(_) => return Ok(()),
    };
    let migrated_secrets = migrate_secrets_from_settings_raw(&mut raw).await;
    let stripped_before = raw.clone();
    strip_settings_secrets(&mut raw);
    // Drop legacy settings.systemPrompt — static prompt text lives in the contract only.
    let removed_system_prompt = raw
        .as_object_mut()
        .map(|obj| obj.remove("systemPrompt").is_some())
        .unwrap_or(false);
    let defaults = default_settings();
    let next_transcription = parse_transcription(raw.get("transcription"), &defaults);
    let transcription_migrated = raw.get("transcription") != Some(&next_transcription);
    if transcription_migrated {
        raw["transcription"] = next_transcription;
    }
    if !migrated_secrets && !removed_system_prompt && !transcription_migrated && raw == stripped_before {
        return Ok(());
    }
    let pretty = serde_json::to_string_pretty(&raw).unwrap_or_default();
    atomic_write_utf8(chains, path, &pretty).await
}

pub async fn load_settings_from_path(chains: &WriteChains, path: &std::path::Path) -> Value {
    migrate_settings_file_at_path(chains, path).await.ok();
    if !file_exists(path).await {
        return default_settings();
    }
    let parsed = read_json_object_file(path).await;
    parse_settings(&parsed.value)
}

/// Current settings without the migration pass, for code that has no write chains.
pub async fn read_settings_snapshot() -> Value {
    let path = get_local_data_settings_path();
    if !file_exists(&path).await {
        return default_settings();
    }
    parse_settings(&read_json_object_file(&path).await.value)
}

async fn load_settings(chains: &WriteChains) -> Value {
    ensure_data_layout();
    let path = get_local_data_settings_path();
    load_settings_from_path(chains, &path).await
}

pub async fn save_settings_to_path(
    chains: &WriteChains,
    path: &std::path::Path,
    settings: &Value,
) -> std::io::Result<()> {
    let stripped = strip_secrets_before_save(settings);
    let pretty = serde_json::to_string_pretty(&stripped).unwrap_or_default();
    atomic_write_utf8(chains, path, &pretty).await
}

async fn save_settings(chains: &WriteChains, settings: &Value) -> std::io::Result<()> {
    ensure_data_layout();
    let path = get_local_data_settings_path();
    save_settings_to_path(chains, &path, settings).await
}

pub async fn get_settings(chains: &WriteChains) -> Value {
    load_settings(chains).await
}

fn merge_object_fields(base: &Value, patch: &Value, keys: &[&str]) -> Value {
    let mut out = base.clone();
    let Some(patch_obj) = patch.as_object() else {
        return out;
    };
    let out_obj = out.as_object_mut().unwrap();
    for key in keys {
        if let Some(val) = patch_obj.get(*key) {
            out_obj.insert((*key).to_string(), val.clone());
        }
    }
    out
}

pub async fn set_settings(chains: &WriteChains, partial: &Value) -> Result<Value, Box<dyn std::error::Error + Send + Sync>> {
    let openai_key = partial
        .get("openai")
        .and_then(|v| v.get("apiKey"))
        .and_then(|v| v.as_str());
    let tavily_key = partial
        .get("search")
        .and_then(|v| v.get("tavilyApiKey"))
        .and_then(|v| v.as_str());

    if let Some(key) = openai_key {
        set_credential(CredentialKey::OpenAiApiKey, key)?;
    }
    if let Some(key) = tavily_key {
        set_credential(CredentialKey::TavilyApiKey, key)?;
    }

    let current = load_settings(chains).await;
    let defaults = default_settings();

    let mut next = current.clone();

    if let Some(recording) = partial.get("recording") {
        next["recording"] = merge_object_fields(
            current.get("recording").unwrap_or(&json!({})),
            recording,
            &["autoSend", "globalFnHotkey", "bringToFrontOnBackgroundDictation"],
        );
    }

    if let Some(transcription) = partial.get("transcription") {
        let current_transcription = current.get("transcription").cloned().unwrap_or_else(|| {
            defaults.get("transcription").cloned().unwrap_or(json!({}))
        });
        let mut overlay = current_transcription.clone();
        if let Some(cleanup) = transcription.get("cleanup") {
            overlay["cleanup"] = merge_object_fields(
                overlay.get("cleanup").unwrap_or(&json!({})),
                cleanup,
                &["enabled", "prompt"],
            );
        }
        if transcription.get("glossary").is_some() || transcription.get("dictionary").is_some() {
            overlay["glossary"] = json!(crate::recording::transcript_cleanup::resolve_glossary(Some(transcription)));
        }
        if let Some(engine) = transcription.get("engine") {
            overlay["engine"] = engine.clone();
        }
        if let Some(path) = transcription.get("styleFilePath") {
            overlay["styleFilePath"] = path.clone();
        }
        if let Some(obj) = overlay.as_object_mut() {
            obj.remove("dictionary");
        }
        next["transcription"] = parse_transcription(Some(&overlay), &defaults);
    }

    if let Some(notes) = partial.get("notes") {
        let current_notes = current.get("notes").cloned().unwrap_or_else(|| json!({}));
        let mut merged = current_notes;
        if let Some(templates) = notes.get("templates") {
            merged["templates"] = normalize_note_templates(Some(templates));
        }
        let templates = merged
            .get("templates")
            .cloned()
            .unwrap_or_else(default_note_templates);
        if let Some(default_template_id) = notes.get("defaultTemplateId") {
            merged["defaultTemplateId"] =
                normalize_default_note_template_id(Some(default_template_id), &templates);
        } else {
            merged["defaultTemplateId"] = normalize_default_note_template_id(
                merged.get("defaultTemplateId"),
                &templates,
            );
        }
        next["notes"] = merged;
    }

    if let Some(sync) = partial.get("sync") {
        next["sync"] = merge_object_fields(
            current.get("sync").unwrap_or(&json!({})),
            sync,
            &["accountId", "bucket", "prefix", "accessKeyId"],
        );
    }

    if let Some(chat) = partial.get("chat") {
        next["chat"] = merge_object_fields(
            current.get("chat").unwrap_or(&json!({})),
            chat,
            &["openToComposeOnLaunch", "selectionImageLookup"],
        );
    }

    if let Some(model) = partial.get("model") {
        next["model"] = merge_object_fields(
            current.get("model").unwrap_or(&json!({})),
            model,
            &["provider", "localBaseUrl", "localModel"],
        );
    }

    if let Some(appearance) = partial.get("appearance") {
        next["appearance"] = merge_object_fields(
            current.get("appearance").unwrap_or(&json!({})),
            appearance,
            &["accent", "theme", "cropCursor", "chatFont"],
        );
    }

    if let Some(weather) = partial.get("weather") {
        next["weather"] = merge_object_fields(
            current.get("weather").unwrap_or(&json!({})),
            weather,
            &["defaultZip"],
        );
    }

    next["openai"] = json!({ "apiKey": "" });
    next["search"] = json!({ "tavilyApiKey": "" });

    let normalized = parse_settings(&next);
    save_settings(chains, &normalized).await?;
    Ok(normalized)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transcription_engine_defaults_to_apple() {
        let defaults = default_settings();
        assert_eq!(defaults["transcription"]["engine"], "apple");
        let parsed = parse_transcription(Some(&json!({ "engine": "whisper" })), &defaults);
        assert_eq!(parsed["engine"], "apple");
        let parsed = parse_transcription(None, &defaults);
        assert_eq!(parsed["engine"], "apple");
    }

    #[test]
    fn transcription_engine_keeps_parakeet() {
        let defaults = default_settings();
        let parsed = parse_transcription(Some(&json!({ "engine": "parakeet" })), &defaults);
        assert_eq!(parsed["engine"], "parakeet");
    }

    #[test]
    fn transcription_style_file_path_is_kept_trimmed() {
        let defaults = default_settings();
        assert_eq!(defaults["transcription"]["styleFilePath"], "");
        let parsed = parse_transcription(Some(&json!({ "styleFilePath": " ~/voice.md " })), &defaults);
        assert_eq!(parsed["styleFilePath"], "~/voice.md");
        assert_eq!(parse_transcription(None, &defaults)["styleFilePath"], "");
    }
}
