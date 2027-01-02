use regex::Regex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

use crate::env_util::is_harness_e2e;
use crate::llm::{generate_thread_title, ModelTier, Provider};
use crate::state::AppState;
use crate::memory::{format_voice_dictation_title, mark_voice_dictation_session, ConversationMeta, ConversationSessionKind, ConversationTitleSource, MessageRecord};

const CONTEXT_MAX_CHARS: usize = 2400;
const REFINE_EVERY: usize = 4;
const FALLBACK_TITLE_MAX_CHARS: usize = 60;

fn clean_title(raw: &str) -> String {
  let re_quotes = Regex::new(r#"["'`]"#).unwrap();
  let collapsed = re_quotes.replace_all(raw, "");
  collapsed.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn is_time_placeholder_title(title: Option<&str>) -> bool {
  let Some(t) = title.map(str::trim).filter(|s| !s.is_empty()) else {
    return true;
  };
  Regex::new(r"^(?:Dictation|New chat|Empty chat) @ ")
    .unwrap()
    .is_match(t)
}

/// Truncate first user message into a short sidebar title when the LLM returns nothing.
pub fn fallback_title_from_messages(messages: &[MessageRecord]) -> Option<String> {
  let first_user = messages.iter().find(|m| m.role == "user")?;
  let cleaned = clean_title(&first_user.content);
  if cleaned.is_empty() {
    return None;
  }
  if cleaned.chars().count() <= FALLBACK_TITLE_MAX_CHARS {
    return Some(cleaned);
  }
  let mut truncated = String::new();
  for word in cleaned.split_whitespace() {
    let next_len = truncated.chars().count() + word.chars().count() + if truncated.is_empty() { 0 } else { 1 };
    if next_len > FALLBACK_TITLE_MAX_CHARS {
      break;
    }
    if !truncated.is_empty() {
      truncated.push(' ');
    }
    truncated.push_str(word);
  }
  if truncated.is_empty() {
    truncated = cleaned.chars().take(FALLBACK_TITLE_MAX_CHARS).collect();
  }
  Some(truncated)
}

fn settled_fallback_title(messages: &[MessageRecord], meta: &ConversationMeta) -> Option<String> {
  if let Some(from_messages) = fallback_title_from_messages(messages) {
    return Some(from_messages);
  }
  if matches!(meta.session_kind, Some(ConversationSessionKind::Dictation)) {
    return Some(format_voice_dictation_title());
  }
  None
}

async fn apply_fallback_title_if_placeholder(
  app: &AppHandle,
  state: &AppState,
  conversation_id: &str,
  generation: u64,
  messages: &[MessageRecord],
  meta: &ConversationMeta,
) -> Result<(), String> {
  if !is_current_title_refine_generation(conversation_id, generation) {
    return Ok(());
  }
  if !is_time_placeholder_title(meta.title.as_deref()) {
    return Ok(());
  }
  let Some(fallback) = settled_fallback_title(messages, meta) else {
    return Ok(());
  };
  crate::memory::patch_conversation_auto_title(state, conversation_id, &fallback)
    .await
    .map_err(|e| e.to_string())?;
  emit_conversation_title_updated(app, conversation_id);
  Ok(())
}

pub fn should_refine_conversation_title(messages: &[MessageRecord], title: Option<&str>) -> bool {
  let users = messages.iter().filter(|m| m.role == "user").count();
  let assistants = messages.iter().filter(|m| m.role == "assistant").count();
  if users < 1 {
    return false;
  }
  if assistants == 0 {
    return users == 1 && is_time_placeholder_title(title);
  }
  if assistants == 1 {
    return true;
  }
  users > 1 && users % REFINE_EVERY == 0
}

fn build_context(messages: &[MessageRecord]) -> String {
  let mut parts = Vec::new();
  let mut total = 0usize;
  for m in messages.iter().rev() {
    if total >= CONTEXT_MAX_CHARS {
      break;
    }
    let role = if m.role == "user" { "User" } else { "Assistant" };
    let chunk = format!("{role}: {}", m.content);
    total += chunk.len();
    parts.insert(0, chunk);
  }
  let joined = parts.join("\n\n");
  if joined.len() <= CONTEXT_MAX_CHARS {
    joined
  } else {
    joined[joined.len().saturating_sub(CONTEXT_MAX_CHARS)..].to_string()
  }
}

pub fn emit_conversation_title_updated(app: &AppHandle, conversation_id: &str) {
  let _ = app.emit(
    "chat-conversation-title-updated",
    serde_json::json!({ "conversationId": conversation_id }),
  );
}

pub fn emit_title_generation_started(app: &AppHandle, conversation_id: &str) {
  let _ = app.emit(
    "chat-title-generation-started",
    serde_json::json!({ "conversationId": conversation_id }),
  );
}

pub fn emit_title_generation_ended(app: &AppHandle, conversation_id: &str) {
  let _ = app.emit(
    "chat-title-generation-ended",
    serde_json::json!({ "conversationId": conversation_id }),
  );
}

/// Mark dictation session kind + async LLM refinement (single entry point for voice sessions).
/// Interim `Dictation @ …` is not written; that label is only a settled fallback.
pub async fn finalize_voice_dictation_session(
  app: AppHandle,
  state: &AppState,
  conversation_id: &str,
) -> Result<String, std::io::Error> {
  mark_voice_dictation_session(state, conversation_id).await?;
  crate::dictation_timing::link_conversation(conversation_id);
  schedule_conversation_title_refinement(app, state.clone(), conversation_id.to_string());
  Ok(String::new())
}

/// Generation counter so a newer refine for the same conversation wins (user then assistant).
static TITLE_REFINE_GENERATION: Mutex<Option<std::collections::HashMap<String, u64>>> =
  Mutex::new(None);
static TITLE_REFINE_SEQ: AtomicU64 = AtomicU64::new(1);

fn next_title_refine_generation(conversation_id: &str) -> u64 {
  let gen = TITLE_REFINE_SEQ.fetch_add(1, Ordering::Relaxed);
  let mut guard = TITLE_REFINE_GENERATION.lock().unwrap();
  let map = guard.get_or_insert_with(std::collections::HashMap::new);
  map.insert(conversation_id.to_string(), gen);
  gen
}

fn is_current_title_refine_generation(conversation_id: &str, gen: u64) -> bool {
  let guard = TITLE_REFINE_GENERATION.lock().unwrap();
  guard
    .as_ref()
    .and_then(|m| m.get(conversation_id).copied())
    .map(|current| current == gen)
    .unwrap_or(false)
}

pub fn schedule_conversation_title_refinement(
  app: AppHandle,
  state: AppState,
  conversation_id: String,
) {
  spawn_title_generation(app, state, conversation_id, false);
}

/// Retitle because the user asked: replaces a typed or imported title too.
pub fn refresh_conversation_title(app: AppHandle, state: AppState, conversation_id: String) {
  spawn_title_generation(app, state, conversation_id, true);
}

fn spawn_title_generation(
  app: AppHandle,
  state: AppState,
  conversation_id: String,
  requested: bool,
) {
  if is_harness_e2e() {
    return;
  }
  let generation = next_title_refine_generation(&conversation_id);
  tauri::async_runtime::spawn(async move {
    let mut notified_start = false;
    let result: Result<(), String> = async {
      let messages = crate::memory::get_messages(&state, &conversation_id)
        .await
        .map_err(|e| e.to_string())?;
      let meta = crate::memory::get_conversation_meta_for_id(&state, &conversation_id)
        .await
        .map_err(|e| e.to_string())?;
      let Some(meta) = meta else {
        return Ok(());
      };
      if !requested && matches!(
        meta.title_source,
        Some(ConversationTitleSource::User) | Some(ConversationTitleSource::Imported)
      ) {
        return Ok(());
      }
      if !requested && !should_refine_conversation_title(&messages, meta.title.as_deref()) {
        return Ok(());
      }
      let context = build_context(&messages);
      if context.trim().is_empty() {
        return Ok(());
      }

      // Notify before the API key check so the UI shimmers for no-key fallback too.
      emit_title_generation_started(&app, &conversation_id);
      notified_start = true;

      let Ok(provider) = Provider::for_task(crate::llm::Task::Titles).await else {
        // Prefer a message snippet (or Dictation label) over a display-only empty-chat placeholder.
        apply_fallback_title_if_placeholder(
          &app,
          &state,
          &conversation_id,
          generation,
          &messages,
          &meta,
        )
        .await?;
        return Ok(());
      };

      // Match iOS: don't treat time placeholders as a real previous title.
      // A requested refresh omits it, or the model may answer UNCHANGED.
      let previous_title = meta
        .title
        .as_deref()
        .filter(|t| !requested && !t.trim().is_empty() && !is_time_placeholder_title(Some(t)));

      let timer = crate::dictation_timing::StepTimer::for_conversation(
        &conversation_id,
        "Title",
        provider.model(ModelTier::Small),
      );
      let raw_title = generate_thread_title(
        &provider,
        previous_title,
        &context,
      )
      .await
      .map_err(|e| e.to_string())?;
      timer.ok();
      let mut title = clean_title(raw_title.as_deref().unwrap_or(""));
      if title.is_empty() {
        // UNCHANGED / empty model output: keep an existing real title; only fall back
        // when storage is still untitled / time-placeholder.
        if !is_time_placeholder_title(meta.title.as_deref()) {
          return Ok(());
        }
        title = settled_fallback_title(&messages, &meta).unwrap_or_default();
      }
      if title.is_empty() {
        return Ok(());
      }

      if !is_current_title_refine_generation(&conversation_id, generation) {
        return Ok(());
      }

      crate::memory::patch_conversation_auto_title(&state, &conversation_id, &title)
        .await
        .map_err(|e| e.to_string())?;
      emit_conversation_title_updated(&app, &conversation_id);
      Ok(())
    }
    .await;

    if let Err(err) = result {
      eprintln!("[title] LLM title generation failed: {err}");
      // Best-effort local title so untitled threads don't stay pending forever.
      if let Ok(messages) = crate::memory::get_messages(&state, &conversation_id).await {
        if let Ok(Some(meta)) =
          crate::memory::get_conversation_meta_for_id(&state, &conversation_id).await
        {
          let _ = apply_fallback_title_if_placeholder(
            &app,
            &state,
            &conversation_id,
            generation,
            &messages,
            &meta,
          )
          .await;
        }
      }
    }
    // Always pair ended with started so the UI refcount cannot stick; superseded gens
    // still decrement, overlapping newer gens keep refcount > 0.
    if notified_start {
      emit_title_generation_ended(&app, &conversation_id);
    }
  });
}

#[cfg(test)]
mod tests {
  use super::*;

  fn msg(role: &str, content: &str) -> MessageRecord {
    MessageRecord {
      reasoning: None,
      role: role.into(),
      content: content.into(),
      tool_calls: None,
      timestamp: None,
      model: None,
      attachments: None,
    }
  }

  fn meta(title: Option<&str>, kind: Option<ConversationSessionKind>) -> ConversationMeta {
    ConversationMeta {
      title: title.map(str::to_string),
      created_at: 0,
      is_from_chat_gpt: None,
      chatgpt_id: None,
      is_from_claude: None,
      claude_id: None,
      title_source: None,
      session_kind: kind,
      has_assistant_reply: None,
      has_messages: None,
      chat_mode: None,
      coding_scope: None,
      dictation_reply_action: None,
    }
  }

  #[test]
  fn fallback_title_truncates_long_user_message() {
    let long = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda";
    let title = fallback_title_from_messages(&[msg("user", long)]).unwrap();
    assert!(title.chars().count() <= FALLBACK_TITLE_MAX_CHARS);
    assert!(title.starts_with("alpha"));
    assert!(!title.contains('"'));
  }

  #[test]
  fn fallback_title_uses_first_user_message() {
    let title = fallback_title_from_messages(&[
      msg("user", "Buy milk and eggs"),
      msg("assistant", "Sure"),
    ])
    .unwrap();
    assert_eq!(title, "Buy milk and eggs");
  }

  #[test]
  fn should_refine_on_first_user_only_placeholder() {
    assert!(should_refine_conversation_title(
      &[msg("user", "hello")],
      None
    ));
  }

  #[test]
  fn settled_fallback_prefers_message_snippet() {
    let title = settled_fallback_title(
      &[msg("user", "Buy milk")],
      &meta(None, Some(ConversationSessionKind::Dictation)),
    )
    .unwrap();
    assert_eq!(title, "Buy milk");
  }

  #[test]
  fn settled_fallback_uses_dictation_label_when_no_user_text() {
    let title = settled_fallback_title(
      &[msg("assistant", "hi")],
      &meta(None, Some(ConversationSessionKind::Dictation)),
    )
    .unwrap();
    assert!(title.starts_with("Dictation @ "));
  }
}
