pub mod assistant_tools;
pub mod system_prompt;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::json;
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;

use crate::state::AppState;

mod stream;
mod todoist;
mod tool;
mod turn;

pub use turn::{
    ContextPreview, ContextPreviewMessage, ContextPreviewTool,
};

use stream::NoteStreamState;

/// One reply being written. Several conversations can have one at once.
#[derive(Default)]
pub(crate) struct ActiveTurn {
    pub(crate) cancel: CancellationToken,
    pub(crate) note_stream: Mutex<Option<NoteStreamState>>,
    /// UI-visible assistant text so far (for remount rehydrate).
    pub(crate) content: Mutex<String>,
    /// Reasoning summary so far; saved with the assistant message.
    pub(crate) reasoning: Mutex<String>,
}

#[derive(Clone)]
pub struct ChatController {
    pub(crate) app: AppHandle,
    pub(crate) state: AppState,
    /// Replies in progress, by conversation id.
    turns: Arc<Mutex<HashMap<String, Arc<ActiveTurn>>>>,
}

/// How long a deleted conversation's reply gets to wind down.
const STOP_WAIT: Duration = Duration::from_secs(3);

impl ChatController {
    pub fn new(app: AppHandle, state: AppState) -> Self {
        Self { app, state, turns: Arc::default() }
    }

    pub(crate) fn turn(&self, conversation_id: &str) -> Option<Arc<ActiveTurn>> {
        self.turns.lock().unwrap().get(conversation_id).cloned()
    }

    /// Starts tracking a reply. A conversation has one at a time, so an earlier one is stopped.
    pub(crate) fn begin_turn(&self, conversation_id: &str) -> Arc<ActiveTurn> {
        let turn = Arc::new(ActiveTurn::default());
        let mut turns = self.turns.lock().unwrap();
        if let Some(earlier) = turns.insert(conversation_id.to_string(), turn.clone()) {
            earlier.cancel.cancel();
        }
        self.emit_active_turns(&turns);
        turn
    }

    /// Leaves a newer reply in the same conversation alone.
    pub(crate) fn end_turn(&self, conversation_id: &str, turn: &Arc<ActiveTurn>) {
        let mut turns = self.turns.lock().unwrap();
        if turns.get(conversation_id).is_some_and(|current| Arc::ptr_eq(current, turn)) {
            turns.remove(conversation_id);
            self.emit_active_turns(&turns);
        }
    }

    fn emit_active_turns(&self, turns: &HashMap<String, Arc<ActiveTurn>>) {
        let ids: Vec<&String> = turns.keys().collect();
        let _ = self
            .app
            .emit("chat-active-turns-changed", json!({ "conversationIds": ids }));
    }

    pub fn stop(&self, conversation_id: &str) {
        if let Some(turn) = self.turn(conversation_id) {
            turn.cancel.cancel();
        }
    }

    /// Stops a reply and waits for it to finish saving, so a delete can't be undone by it.
    pub async fn stop_and_wait(&self, conversation_id: &str) {
        self.stop(conversation_id);
        let _ = tokio::time::timeout(STOP_WAIT, async {
            while self.turn(conversation_id).is_some() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await;
    }
}
