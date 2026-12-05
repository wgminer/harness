//! Refining a span of a note: alternatives for a word or phrase, a tighter version
//! of a passage, and edits spoken over a selection.

use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::llm::{complete, Completion, ModelTier, Provider, ProviderKind, Task};

/// How much text on each side of the span goes to the model as context.
const CONTEXT_CHARS: usize = 600;
const MAX_ALTERNATIVES: usize = 8;

const ALTERNATIVES_SYSTEM: &str = "You suggest replacements for a word or phrase in someone's writing. \
Reply with JSON: {\"options\": [\"...\"]}, up to 8 replacements for the span marked with « », \
ordered from closest in meaning to boldest. Each one must drop into the text in place of the span \
and read correctly with the words around it. Keep the writer's voice and register. \
Never repeat the original span. Give only the replacement text: no quotes, notes, or numbering.";

const TIGHTEN_SYSTEM: &str = "You tighten a passage of someone's writing: fewer words, active voice, \
strong verbs, plain words. Keep the meaning, every fact, and the writer's voice; add nothing. \
It was probably dictated, so drop filler, false starts, and repeated points. \
Keep its markdown (lists, emphasis) where it has any. Return only the revised passage.";

const VOICE_EDIT_SYSTEM: &str = "Someone selected part of their writing and then spoke. \
What they said is either new text to put in place of the selection, or an instruction about how \
to change it (\"shorter\", \"make it a question\", \"say we ship Friday instead\"). Decide which. \
If it is new text, return it as clean written prose that fits the text around the selection. \
If it is an instruction, apply it to the selection. \
Return only the text that should replace the selection: no quotes or commentary.";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefineInput {
    pub selected_text: String,
    #[serde(default)]
    pub before_text: String,
    #[serde(default)]
    pub after_text: String,
    /// What was said over the selection; only for voice edits.
    #[serde(default)]
    pub spoken_text: String,
    /// Tighten only: one version from every provider with a key, side by side.
    #[serde(default)]
    pub compare: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RefineOption {
    pub text: String,
    /// The model that wrote it, when the panel shows versions side by side.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

fn tail(text: &str, max: usize) -> &str {
    let count = text.chars().count();
    if count <= max {
        return text;
    }
    let skip = text.char_indices().nth(count - max).map(|(i, _)| i).unwrap_or(0);
    &text[skip..]
}

fn head(text: &str, max: usize) -> &str {
    match text.char_indices().nth(max) {
        Some((i, _)) => &text[..i],
        None => text,
    }
}

/// The span in its surroundings, the way every refine prompt shows it.
fn span_in_context(input: &RefineInput) -> String {
    format!(
        "{}«{}»{}",
        tail(&input.before_text, CONTEXT_CHARS),
        input.selected_text,
        head(&input.after_text, CONTEXT_CHARS)
    )
}

fn selected(input: &RefineInput) -> Result<&str, String> {
    let text = input.selected_text.trim();
    if text.is_empty() {
        return Err("Select some text first.".into());
    }
    Ok(text)
}

/// Options from the model's JSON reply: trimmed, deduped, without the original.
pub(crate) fn parse_alternatives(raw: &str, original: &str) -> Vec<String> {
    let value: serde_json::Value = serde_json::from_str(raw).unwrap_or_default();
    let list = value
        .get("options")
        .and_then(|v| v.as_array())
        .or_else(|| value.as_array())
        .cloned()
        .unwrap_or_default();
    let original = original.trim().to_lowercase();
    let mut seen = std::collections::HashSet::new();
    list.iter()
        .filter_map(|v| v.as_str())
        .map(|s| s.trim().trim_matches(|c| c == '"' || c == '«' || c == '»').trim().to_string())
        .filter(|s| !s.is_empty() && s.to_lowercase() != original)
        .filter(|s| seen.insert(s.to_lowercase()))
        .take(MAX_ALTERNATIVES)
        .collect()
}

pub async fn alternatives(input: &RefineInput) -> Result<Vec<RefineOption>, String> {
    let original = selected(input)?;
    let provider = Provider::for_task(Task::Writing).await?;
    let user = format!("Text:\n{}", span_in_context(input));
    let raw = complete(
        &provider,
        Completion {
            tier: ModelTier::Small,
            system: ALTERNATIVES_SYSTEM,
            user: &user,
            max_tokens: Some(800),
            reasoning_effort: crate::openai::SMALL_MODEL_REASONING_EFFORT,
            json: true,
            timeout: Duration::from_secs(20),
        },
    )
    .await
    .map_err(|e| e.to_string())?;
    let options = parse_alternatives(&raw, original);
    if options.is_empty() {
        return Err("No alternatives came back. Try again.".into());
    }
    Ok(options
        .into_iter()
        .map(|text| RefineOption { text, label: None })
        .collect())
}

async fn rewrite(provider: &Provider, system: &str, user: &str, size: &str) -> Result<String, String> {
    let text = complete(
        provider,
        Completion {
            tier: ModelTier::Small,
            system,
            user,
            max_tokens: None,
            reasoning_effort: "low",
            json: false,
            timeout: crate::recording::cleanup_timeout(size) * 2,
        },
    )
    .await
    .map_err(|e| e.to_string())?;
    if text.trim().is_empty() {
        return Err("The model returned nothing. Try again.".into());
    }
    Ok(text)
}

/// The tightened passage from one provider.
pub async fn tighten_with(provider: &Provider, input: &RefineInput) -> Result<String, String> {
    let passage = selected(input)?;
    let user = format!(
        "Passage:\n{passage}\n\nText around it, for context only:\n{}",
        span_in_context(input)
    );
    rewrite(provider, TIGHTEN_SYSTEM, &user, passage).await
}

pub async fn tighten(input: &RefineInput) -> Result<Vec<RefineOption>, String> {
    if input.compare {
        return tighten_compare(input).await;
    }
    let provider = Provider::for_task(Task::Writing).await?;
    let text = tighten_with(&provider, input).await?;
    Ok(vec![RefineOption { text, label: None }])
}

/// What a compared version is labeled with: the provider, and the model where
/// the user picked it.
fn version_label(provider: &Provider) -> String {
    let named = provider.has_model_override()
        || matches!(provider.kind, ProviderKind::OpenRouter | ProviderKind::Local);
    if named {
        format!("{} · {}", provider.kind.label(), provider.model(ModelTier::Small))
    } else {
        provider.kind.label().to_string()
    }
}

/// Writing's provider first, then every other hosted provider that has a key.
async fn compare_providers() -> Vec<Provider> {
    let mut providers: Vec<Provider> = Provider::for_task(Task::Writing).await.into_iter().collect();
    for kind in ProviderKind::HOSTED {
        if providers.iter().any(|p| p.kind == kind) {
            continue;
        }
        if let Ok(provider) = Provider::for_kind(kind).await {
            providers.push(provider);
        }
    }
    providers
}

async fn tighten_compare(input: &RefineInput) -> Result<Vec<RefineOption>, String> {
    selected(input)?;
    let providers = compare_providers().await;
    if providers.is_empty() {
        return Err("Add a model provider's API key in System → Connections first.".into());
    }
    let runs = providers.iter().map(|provider| async move {
        (provider, tighten_with(provider, input).await)
    });
    let mut first_error = None;
    let mut options = Vec::new();
    for (provider, result) in futures_util::future::join_all(runs).await {
        match result {
            Ok(text) => options.push(RefineOption {
                text,
                label: Some(version_label(provider)),
            }),
            Err(err) => {
                first_error.get_or_insert(format!("{}: {err}", provider.kind.label()));
            }
        }
    }
    if options.is_empty() {
        return Err(first_error.unwrap_or_else(|| "No versions came back.".into()));
    }
    Ok(options)
}

pub async fn voice_edit(input: &RefineInput) -> Result<Vec<RefineOption>, String> {
    let selection = selected(input)?;
    let spoken = input.spoken_text.trim();
    if spoken.is_empty() {
        return Err("Nothing was heard.".into());
    }
    let provider = Provider::for_task(Task::Writing).await?;
    let user = format!(
        "Selection:\n{selection}\n\nIn context:\n{}\n\nThey said:\n{spoken}",
        span_in_context(input)
    );
    let text = rewrite(&provider, VOICE_EDIT_SYSTEM, &user, selection).await?;
    Ok(vec![RefineOption { text, label: None }])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn alternatives_drop_the_original_duplicates_and_quotes() {
        let raw = r#"{"options": ["\"swift\"", "quick", "Fast", "rapid", "", "Rapid", "brisk"]}"#;
        assert_eq!(parse_alternatives(raw, "fast"), vec!["swift", "quick", "rapid", "brisk"]);
    }

    #[test]
    fn alternatives_accept_a_bare_array_and_cap_at_eight() {
        let raw = r#"["a","b","c","d","e","f","g","h","i"]"#;
        assert_eq!(parse_alternatives(raw, "z").len(), MAX_ALTERNATIVES);
        assert!(parse_alternatives("not json", "z").is_empty());
    }

    #[test]
    fn context_is_clipped_on_char_boundaries() {
        let input = RefineInput {
            selected_text: "mid".into(),
            before_text: "é".repeat(700),
            after_text: "ü".repeat(700),
            spoken_text: String::new(),
            compare: false,
        };
        let shown = span_in_context(&input);
        assert_eq!(shown.chars().count(), CONTEXT_CHARS * 2 + 5);
        assert!(shown.contains("«mid»"));
    }
}
