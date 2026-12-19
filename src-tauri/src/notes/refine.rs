//! Rewriting a passage in the Composer: a tighter version, or one organized into markdown.

use serde::{Deserialize, Serialize};

use crate::llm::{complete, Completion, ModelTier, Provider, ProviderKind, Task};
use crate::rewrite_timing::RewriteTimer;

/// How much text on each side of the span goes to the model as context.
const CONTEXT_CHARS: usize = 600;

const TIGHTEN_SYSTEM: &str = "You tighten a passage of someone's writing: fewer words, active voice, \
strong verbs, plain words. Keep the meaning, every fact, and the writer's voice; add nothing. \
It was probably dictated, so drop filler, false starts, and repeated points. \
Keep its markdown (lists, emphasis) where it has any. Return only the revised passage.";

const STRUCTURE_SYSTEM: &str = "You give a passage of someone's writing a clear structure in markdown. \
Group related points and put them in a sensible order. Use bullet points for lists of items, steps, \
options, or separate points; use a numbered list only when order matters; keep connected reasoning as \
short paragraphs. Add a short bold lead-in or a heading only when it helps scanning. \
Keep the meaning, every fact, and the writer's voice; add nothing. It was probably dictated, so drop \
filler, false starts, and repeated points. Don't force bullets onto text that reads better as a \
sentence or two. Return only the restructured passage.";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefineInput {
    pub selected_text: String,
    #[serde(default)]
    pub before_text: String,
    #[serde(default)]
    pub after_text: String,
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

async fn rewrite(
    name: &str,
    provider: &Provider,
    system: &str,
    user: &str,
    passage: &str,
) -> Result<String, String> {
    let timer = RewriteTimer::start(name, provider.model(ModelTier::Small), passage);
    let text = complete(
        provider,
        Completion {
            tier: ModelTier::Small,
            system,
            user,
            max_tokens: None,
            reasoning_effort: "low",
            json: false,
            timeout: crate::recording::rewrite_timeout(passage),
        },
    )
    .await
    .map_err(|e| e.to_string())?;
    if text.trim().is_empty() {
        return Err("The model returned nothing. Try again.".into());
    }
    timer.ok();
    Ok(text)
}

/// The tightened passage from one provider.
pub async fn tighten_with(provider: &Provider, input: &RefineInput) -> Result<String, String> {
    let passage = selected(input)?;
    let user = format!(
        "Passage:\n{passage}\n\nText around it, for context only:\n{}",
        span_in_context(input)
    );
    rewrite("Shorten", provider, TIGHTEN_SYSTEM, &user, passage).await
}

pub async fn tighten(input: &RefineInput) -> Result<Vec<RefineOption>, String> {
    if input.compare {
        return tighten_compare(input).await;
    }
    let provider = Provider::for_task(Task::Writing).await?;
    let text = tighten_with(&provider, input).await?;
    Ok(vec![RefineOption { text, label: None }])
}

/// The passage organized into markdown: bullets, numbered steps, short paragraphs.
pub async fn structure(input: &RefineInput) -> Result<Vec<RefineOption>, String> {
    let passage = selected(input)?;
    let provider = Provider::for_task(Task::Writing).await?;
    let user = format!(
        "Passage:\n{passage}\n\nText around it, for context only:\n{}",
        span_in_context(input)
    );
    let text = rewrite("Structure", &provider, STRUCTURE_SYSTEM, &user, passage).await?;
    Ok(vec![RefineOption { text, label: None }])
}

/// What a compared version is labeled with: the provider, and the model where
/// the user picked it.
fn version_label(provider: &Provider) -> String {
    let named = provider.has_model_override()
        || provider.kind == ProviderKind::Local;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn context_is_clipped_on_char_boundaries() {
        let input = RefineInput {
            selected_text: "mid".into(),
            before_text: "é".repeat(700),
            after_text: "ü".repeat(700),
            compare: false,
        };
        let shown = span_in_context(&input);
        assert_eq!(shown.chars().count(), CONTEXT_CHARS * 2 + 5);
        assert!(shown.contains("«mid»"));
    }
}
