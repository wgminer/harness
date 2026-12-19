use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::Emitter;
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

use crate::memory::title::schedule_conversation_title_refinement;
use crate::llm::{ChatClient, ModelTier, Provider};
use crate::env_util::is_harness_e2e;
use crate::memory::{append_message, AppendMessageMeta, ToolCallRecord};
use crate::notes;
use crate::openai::{
    map_http_cancel, tool_error_result, ChatMessageParam,
};

use super::tool::{
    finalize_tool_calls_with_note_stream, finalize_tool_calls_with_note_stream_metadata,
    message_content_for_turn, strip_note_content_from_tool_calls,
};
use super::ChatController;

/// Saved when a turn finishes with no text and no tool results, so it never looks stuck.
const EMPTY_REPLY_TEXT: &str = "The model returned an empty reply. Try sending that again.";

const HARNESS_E2E_ASSISTANT_REPLY: &str = "Harness E2E assistant reply.";

#[derive(Debug, Clone)]
pub(crate) struct NoteStreamState {
    pub note_id: String,
    pub title: String,
    pub summary: String,
    pub body: String,
    pub routing_active: bool,
}

impl ChatController {
    pub async fn stop(&self) {
        {
            let guard = self.cancel_token.lock().await;
            if let Some(token) = guard.as_ref() {
                token.cancel();
            }
        }
    }

    /// The model a turn runs on; Pi coding turns and e2e runs use OpenAI's.
    pub(crate) fn chat_model_label(provider: Option<&Provider>) -> String {
        provider
            .map(|p| p.model(ModelTier::Chat))
            .unwrap_or_else(crate::openai::openai_chat_model)
    }

    fn harness_e2e_stream_delay_ms() -> u64 {
        std::env::var("HARNESS_E2E_STREAM_MS")
            .ok()
            .and_then(|raw| raw.parse::<u64>().ok())
            .filter(|ms| *ms > 0)
            .unwrap_or(0)
    }

    pub(crate) fn emit_stream_chunk(&self, conversation_id: &str, chunk: &str) {
        let _ = self.app.emit(
            "chat-stream-chunk",
            json!({ "conversationId": conversation_id, "chunk": chunk }),
        );
    }

    pub(crate) fn emit_reasoning_chunk(&self, conversation_id: &str, chunk: &str) {
        if chunk.is_empty() {
            return;
        }
        self.active_stream_reasoning.lock().unwrap().push_str(chunk);
        let _ = self.app.emit(
            "chat-stream-reasoning",
            json!({ "conversationId": conversation_id, "chunk": chunk }),
        );
    }

    pub(crate) fn emit_stream_end(&self, conversation_id: &str) {
        let _ = self.app.emit(
            "chat-stream-end",
            json!({ "conversationId": conversation_id }),
        );
    }

    pub(crate) fn emit_tool_panel_update(
        &self,
        conversation_id: &str,
        tool_name: &str,
        payload: Value,
    ) {
        let _ = self.app.emit(
            "chat-tool-panel-update",
            json!({
                "conversationId": conversation_id,
                "toolName": tool_name,
                "payload": payload
            }),
        );
    }

    pub(crate) fn emit_note_stream_open(
        &self,
        conversation_id: &str,
        note_id: &str,
        title: &str,
        summary: &str,
    ) {
        let _ = self.app.emit(
            "chat-note-stream-open",
            json!({
                "conversationId": conversation_id,
                "noteId": note_id,
                "title": title,
                "summary": summary,
            }),
        );
    }

    pub(crate) fn emit_note_stream_chunk(&self, conversation_id: &str, note_id: &str, chunk: &str) {
        let _ = self.app.emit(
            "chat-note-stream-chunk",
            json!({
                "conversationId": conversation_id,
                "noteId": note_id,
                "chunk": chunk,
            }),
        );
    }

    pub(crate) fn emit_note_stream_close(&self, conversation_id: &str, note_id: &str) {
        let _ = self.app.emit(
            "chat-note-stream-close",
            json!({
                "conversationId": conversation_id,
                "noteId": note_id,
            }),
        );
    }

    /// Route streamed text to the chat bubble or active note stream UI.
    fn emit_ui_text_chunk(&self, conversation_id: &str, chunk: &str) {
        if chunk.is_empty() {
            return;
        }
        let guard = self.note_stream.lock().unwrap();
        if let Some(stream) = guard.as_ref() {
            if stream.routing_active {
                let note_id = stream.note_id.clone();
                drop(guard);
                self.emit_note_stream_chunk(conversation_id, &note_id, chunk);
                return;
            }
        }
        drop(guard);
        // Keep a copy for remount rehydrate.
        if let Ok(mut content) = self.active_stream_content.try_lock() {
            content.push_str(chunk);
        }
        self.emit_stream_chunk(conversation_id, chunk);
    }

    pub async fn get_active_turn(&self) -> Value {
        let live_cid = self.active_stream_conversation.lock().await.clone();
        if let Some(cid) = live_cid {
            let content = self.active_stream_content.lock().await.clone();
            let reasoning = self.active_stream_reasoning.lock().unwrap().clone();
            return json!({
                "conversationId": cid,
                "hasActiveStream": true,
                "content": content,
                "reasoning": reasoning,
            });
        }


        json!({
            "conversationId": null,
            "hasActiveStream": false,
            "content": "",
        })
    }

    pub(crate) async fn stream_assistant_reply(
        &self,
        conversation_id: &str,
        messages: Vec<ChatMessageParam>,
    ) -> Result<(), String> {
        if is_harness_e2e() {
            return self.stream_e2e_reply(conversation_id).await;
        }

        let provider = Provider::for_task(crate::llm::Task::Chat).await?;

        let cancel = CancellationToken::new();
        {
            let mut guard = self.cancel_token.lock().await;
            *guard = Some(cancel.clone());
        }
        {
            let mut guard = self.active_stream_conversation.lock().await;
            *guard = Some(conversation_id.to_string());
        }
        {
            let mut guard = self.active_stream_content.lock().await;
            *guard = String::new();
        }
        *self.note_stream.lock().unwrap() = None;
        self.active_stream_reasoning.lock().unwrap().clear();

        let model_label = Self::chat_model_label(Some(&provider));

        let tool_calls_this_turn = Arc::new(Mutex::new(Vec::<ToolCallRecord>::new()));

        let client = ChatClient::new(&provider).map_err(|e| e.to_string())?;
        let conversation_id_owned = conversation_id.to_string();
        let controller = self.clone();
        let tool_calls_cb = tool_calls_this_turn.clone();

        let tools = crate::openai::tools_for_request();

        let stream_result = client
            .send_message_with_tools(
                messages,
                tools,
                |chunk| {
                    let mut guard = controller.note_stream.lock().unwrap();
                    if let Some(stream) = guard.as_mut() {
                        if stream.routing_active {
                            stream.body.push_str(chunk);
                            let note_id = stream.note_id.clone();
                            drop(guard);
                            controller.emit_note_stream_chunk(&conversation_id_owned, &note_id, chunk);
                            return;
                        }
                    }
                    drop(guard);
                    controller.emit_ui_text_chunk(&conversation_id_owned, chunk);
                },
                |chunk| controller.emit_reasoning_chunk(&conversation_id_owned, chunk),
                {
                    let controller = controller.clone();
                    let conversation_id = conversation_id_owned.clone();
                    let tool_calls_cb = tool_calls_cb.clone();
                    move |name, args| {
                        let controller = controller.clone();
                        let conversation_id = conversation_id.clone();
                        let tool_calls_cb = tool_calls_cb.clone();
                        async move {
                            match controller.execute_tool(&name, args, &conversation_id).await
                            {
                                Ok(result) => {
                                    if let Some(payload) = super::tool::tool_record_payload(&name, &result) {
                                        tool_calls_cb.lock().await.push(ToolCallRecord {
                                            tool_name: name,
                                            payload: Some(payload),
                                        });
                                    }
                                    result
                                }
                                Err(err) => tool_error_result(err),
                            }
                        }
                    }
                },
                &cancel,
            )
            .await;

        let tool_records = tool_calls_this_turn.lock().await.clone();
        self.finalize_assistant_stream(
            conversation_id,
            &model_label,
            stream_result,
            tool_records,
        )
        .await
    }

    async fn finalize_assistant_stream(
        &self,
        conversation_id: &str,
        model_label: &str,
        stream_result: Result<String, crate::openai::OpenAIError>,
        mut tool_calls_this_turn: Vec<ToolCallRecord>,
    ) -> Result<(), String> {
        let stream_state = self.note_stream.lock().unwrap().take();
        if let Some(ref stream) = stream_state {
            self.emit_note_stream_close(conversation_id, &stream.note_id);
        }

        let captured_content = stream_result.as_ref().ok().cloned().unwrap_or_default();
        let reasoning = std::mem::take(&mut *self.active_stream_reasoning.lock().unwrap());
        let reasoning = (!reasoning.trim().is_empty()).then_some(reasoning);
        if let Some(ref stream) = stream_state {
            if !stream.body.is_empty() {
                let body = notes::ensure_leading_note_h1(&stream.body, &stream.title);
                let options = notes::SaveNoteOptions {
                    conversation_id: Some(conversation_id),
                    ..Default::default()
                };
                if let Ok(note) =
                    notes::save_note_with(&self.state, &stream.note_id, &body, options).await
                {
                    tool_calls_this_turn =
                        finalize_tool_calls_with_note_stream(tool_calls_this_turn, stream, &note);
                } else {
                    tool_calls_this_turn =
                        finalize_tool_calls_with_note_stream_metadata(tool_calls_this_turn, stream);
                }
            } else {
                tool_calls_this_turn =
                    finalize_tool_calls_with_note_stream_metadata(tool_calls_this_turn, stream);
            }
        } else {
            tool_calls_this_turn = strip_note_content_from_tool_calls(tool_calls_this_turn);
        }

        let mut did_append_assistant = false;
        match stream_result {
            Ok(content) => {
                let mut message_content = message_content_for_turn(
                    stream_state.as_ref(),
                    &tool_calls_this_turn,
                    &content,
                );
                if message_content.trim().is_empty() && tool_calls_this_turn.is_empty() {
                    message_content = EMPTY_REPLY_TEXT.to_string();
                }
                append_message(
                    &self.state,
                    conversation_id,
                    "assistant",
                    &message_content,
                    Some(AppendMessageMeta {
                        reasoning: reasoning.clone(),
                        timestamp: Some(chrono::Utc::now().timestamp_millis()),
                        model: Some(model_label.to_string()),
                        tool_calls: if tool_calls_this_turn.is_empty() {
                            None
                        } else {
                            Some(tool_calls_this_turn)
                        },
                    }),
                )
                .await
                .map_err(|e| e.to_string())?;
                did_append_assistant = true;
            }
            Err(err) => {
                let is_abort = map_http_cancel(&err);
                if !captured_content.is_empty() || !tool_calls_this_turn.is_empty() {
                    let message_content = if let Some(ref stream) = stream_state {
                        stream.summary.clone()
                    } else if captured_content.is_empty() {
                        if is_abort {
                            "Stopped.".to_string()
                        } else {
                            format!("Something went wrong: {err}")
                        }
                    } else {
                        message_content_for_turn(None, &tool_calls_this_turn, &captured_content)
                    };
                    append_message(
                        &self.state,
                        conversation_id,
                        "assistant",
                        &message_content,
                        Some(AppendMessageMeta {
                            reasoning: reasoning.clone(),
                            timestamp: Some(chrono::Utc::now().timestamp_millis()),
                            model: Some(model_label.to_string()),
                            tool_calls: if tool_calls_this_turn.is_empty() {
                                None
                            } else {
                                Some(tool_calls_this_turn)
                            },
                        }),
                    )
                    .await
                    .map_err(|e| e.to_string())?;
                    did_append_assistant = true;
                } else if !is_abort {
                    append_message(
                        &self.state,
                        conversation_id,
                        "assistant",
                        &format!("Something went wrong: {err}"),
                        Some(AppendMessageMeta {
                            reasoning: None,
                            timestamp: Some(chrono::Utc::now().timestamp_millis()),
                            model: Some(model_label.to_string()),
                            tool_calls: None,
                        }),
                    )
                    .await
                    .map_err(|e| e.to_string())?;
                    did_append_assistant = true;
                }
                self.emit_stream_end(conversation_id);
                self.clear_active_stream_state().await;
                if did_append_assistant {
                    schedule_conversation_title_refinement(
                        self.app.clone(),
                        self.state.clone(),
                        conversation_id.to_string(),
                    );
                }
                if !is_abort {
                    return Err(err.to_string());
                }
                return Ok(());
            }
        }

        self.emit_stream_end(conversation_id);
        self.clear_active_stream_state().await;

        if did_append_assistant {
            schedule_conversation_title_refinement(
                self.app.clone(),
                self.state.clone(),
                conversation_id.to_string(),
            );
        }

        Ok(())
    }

    async fn clear_active_stream_state(&self) {
        {
            let mut guard = self.cancel_token.lock().await;
            *guard = None;
        }
        {
            let mut guard = self.active_stream_conversation.lock().await;
            *guard = None;
        }
        {
            let mut guard = self.active_stream_content.lock().await;
            *guard = String::new();
        }
        self.active_stream_reasoning.lock().unwrap().clear();
    }

    async fn stream_e2e_reply(&self, conversation_id: &str) -> Result<(), String> {
        let model_label = Self::chat_model_label(None);
        let synthetic = HARNESS_E2E_ASSISTANT_REPLY;
        let stream_delay_ms = Self::harness_e2e_stream_delay_ms();
        let cancel = CancellationToken::new();
        {
            let mut guard = self.cancel_token.lock().await;
            *guard = Some(cancel.clone());
        }
        let mut emitted = String::new();
        if stream_delay_ms == 0 {
            emitted = synthetic.to_string();
            self.emit_stream_chunk(conversation_id, &emitted);
        } else {
            for chunk in split_into_word_chunks(synthetic) {
                if cancel.is_cancelled() {
                    break;
                }
                emitted.push_str(&chunk);
                self.emit_stream_chunk(conversation_id, &chunk);
                tokio::time::sleep(Duration::from_millis(stream_delay_ms)).await;
            }
        }

        if !emitted.is_empty() {
            append_message(
                &self.state,
                conversation_id,
                "assistant",
                &emitted,
                Some(AppendMessageMeta {
                    reasoning: None,
                    timestamp: Some(chrono::Utc::now().timestamp_millis()),
                    model: Some(model_label),
                    tool_calls: None,
                }),
            )
            .await
            .map_err(|e| e.to_string())?;
            schedule_conversation_title_refinement(
                self.app.clone(),
                self.state.clone(),
                conversation_id.to_string(),
            );
        }

        self.emit_stream_end(conversation_id);

        {
            let mut guard = self.cancel_token.lock().await;
            *guard = None;
        }
        Ok(())
    }
}

pub(crate) fn activate_note_stream_from_payload(
    controller: &ChatController,
    conversation_id: &str,
    payload: &Value,
) {
    if payload.get("attachedToMessage").and_then(|v| v.as_bool()) != Some(true) {
        return;
    }
    let Some(note) = payload.get("note") else {
        return;
    };
    let Some(note_id) = note.get("id").and_then(|v| v.as_str()) else {
        return;
    };
    let title = note
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let summary = payload
        .get("summary")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if summary.trim().is_empty() {
        return;
    }
    let content = note
        .get("content")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if !notes::is_title_only_note_content(content) {
        return;
    }

    let mut guard = controller.note_stream.lock().unwrap();
    if guard.is_some() {
        return;
    }
    *guard = Some(NoteStreamState {
        note_id: note_id.to_string(),
        title: title.clone(),
        summary: summary.clone(),
        body: String::new(),
        routing_active: true,
    });
    controller.emit_note_stream_open(conversation_id, note_id, &title, &summary);
}


fn split_into_word_chunks(content: &str) -> Vec<String> {
    let parts: Vec<&str> = content.split_whitespace().collect();
    let len = parts.len();
    if len <= 1 {
        return vec![content.to_string()];
    }
    parts
        .into_iter()
        .enumerate()
        .map(|(idx, word)| {
            if idx + 1 < len {
                format!("{word} ")
            } else {
                word.to_string()
            }
        })
        .collect()
}
