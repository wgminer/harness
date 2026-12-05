//! What a model call is for, so Settings > Model can send each task to its own
//! provider and model. Ids come from `tasks` in `chatProviders.json`.

use serde_json::Value;

use super::provider::ProviderKind;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Task {
    /// Conversations.
    Chat,
    /// Note edits, Tighten, alternatives, Clarify.
    Writing,
    /// Dictation cleanup and spell check.
    Cleanup,
    /// Conversation titles and reply suggestions.
    Titles,
    /// Image generation and edits.
    Images,
}

impl Task {
    pub const ALL: [Task; 5] = [Task::Chat, Task::Writing, Task::Cleanup, Task::Titles, Task::Images];

    pub fn as_str(self) -> &'static str {
        match self {
            Task::Chat => "chat",
            Task::Writing => "writing",
            Task::Cleanup => "cleanup",
            Task::Titles => "titles",
            Task::Images => "images",
        }
    }
}

/// The provider and model a task is set to; either may be unset, meaning the
/// default provider and that provider's usual model.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TaskChoice {
    pub provider: Option<ProviderKind>,
    pub model: Option<String>,
}

/// Reads `model.tasks.<task>` from the settings object.
pub fn task_choice(settings: &Value, task: Task) -> TaskChoice {
    let entry = settings.pointer(&format!("/model/tasks/{}", task.as_str()));
    let text = |key: &str| {
        entry
            .and_then(|v| v.get(key))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
    };
    let provider = text("provider").and_then(ProviderKind::from_id).filter(|kind| match task {
        Task::Images => matches!(kind, ProviderKind::OpenAi | ProviderKind::Google),
        _ => true,
    });
    TaskChoice {
        provider,
        // A model only means something with the provider it belongs to.
        model: provider.and(text("model")).map(str::to_string),
    }
}

/// `model.tasks` with unknown tasks and providers dropped.
pub fn parse_task_settings(model: Option<&Value>) -> Value {
    let wrapped = serde_json::json!({ "model": model.cloned().unwrap_or(Value::Null) });
    let mut out = serde_json::Map::new();
    for task in Task::ALL {
        let choice = task_choice(&wrapped, task);
        let Some(kind) = choice.provider else { continue };
        let mut entry = serde_json::Map::new();
        entry.insert("provider".into(), kind.as_str().into());
        if let Some(model) = choice.model {
            entry.insert("model".into(), model.into());
        }
        out.insert(task.as_str().into(), entry.into());
    }
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn every_contract_task_has_a_task() {
        let contract: Value = serde_json::from_str(super::super::provider::CONTRACT_JSON).unwrap();
        let contract_ids: Vec<&str> = contract["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t["id"].as_str())
            .collect();
        let ids: Vec<&str> = Task::ALL.iter().map(|t| t.as_str()).collect();
        assert_eq!(contract_ids, ids);
    }

    #[test]
    fn task_choice_needs_a_known_provider_for_its_model() {
        let settings = json!({ "model": { "tasks": {
            "chat": { "provider": "claude", "model": " claude-sonnet-5-5 " },
            "titles": { "model": "orphan" },
            "cleanup": { "provider": "nope", "model": "x" },
            "images": { "provider": "claude" },
        } } });
        assert_eq!(
            task_choice(&settings, Task::Chat),
            TaskChoice { provider: Some(ProviderKind::Claude), model: Some("claude-sonnet-5-5".into()) }
        );
        assert_eq!(task_choice(&settings, Task::Titles), TaskChoice::default());
        assert_eq!(task_choice(&settings, Task::Cleanup), TaskChoice::default());
        assert_eq!(task_choice(&settings, Task::Images), TaskChoice::default());
        assert_eq!(task_choice(&settings, Task::Writing), TaskChoice::default());
        let parsed = parse_task_settings(settings.get("model"));
        assert_eq!(parsed, json!({ "chat": { "provider": "claude", "model": "claude-sonnet-5-5" } }));
    }
}
