//! Per-conversation terminal sessions.

use std::path::PathBuf;

use serde_json::Value;
use tauri::{command, AppHandle, State};

use crate::terminal::TerminalRuntime;

use super::map_err;

/// Terminals open in the home folder.
fn terminal_cwd() -> PathBuf {
    dirs::home_dir().unwrap_or_else(|| PathBuf::from("/"))
}

#[command(rename_all = "camelCase")]
pub async fn terminal_open(
    app: AppHandle,
    terminals: State<'_, TerminalRuntime>,
    conversation_id: String,
    cols: u16,
    rows: u16,
) -> Result<Value, String> {
    let cwd = terminal_cwd();
    let snapshot = terminals.open(&app, &conversation_id, &cwd, cols, rows)?;
    serde_json::to_value(snapshot).map_err(map_err)
}

#[command(rename_all = "camelCase")]
pub fn terminal_write(
    terminals: State<'_, TerminalRuntime>,
    conversation_id: String,
    data: String,
) -> Result<(), String> {
    terminals.write(&conversation_id, &data)
}

#[command(rename_all = "camelCase")]
pub fn terminal_resize(
    terminals: State<'_, TerminalRuntime>,
    conversation_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    terminals.resize(&conversation_id, cols, rows)
}

#[command(rename_all = "camelCase")]
pub fn terminal_close(terminals: State<'_, TerminalRuntime>, conversation_id: String) {
    terminals.close(&conversation_id);
}
