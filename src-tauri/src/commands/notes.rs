//! Notes and sticky note windows.

use serde_json::Value;
use tauri::{command, AppHandle, State};

use crate::notes::refine::{self, RefineInput};
use crate::notes::sticky::{
    open_sticky_window, pop_in_sticky, set_sticky_pinned, set_sticky_title, StickyWindowEntry,
};
use crate::notes::{
    create_note_linked, delete_note, list_notes, read_note, save_note_with, show_note_in_folder,
    SaveNoteOptions,
};
use crate::state::AppState;

use super::map_err;

#[command(rename_all = "camelCase")]
pub async fn notes_list(state: State<'_, AppState>) -> Result<Value, String> {
    let notes = list_notes(&state).await.map_err(map_err)?;
    serde_json::to_value(notes).map_err(map_err)
}

#[command(rename_all = "camelCase")]
pub async fn notes_create(
    state: State<'_, AppState>,
    title: Option<String>,
    content: Option<String>,
    conversation_id: Option<String>,
) -> Result<Value, String> {
    let note = create_note_linked(
        &state,
        title.as_deref(),
        content.as_deref().unwrap_or(""),
        conversation_id.as_deref(),
    )
    .await
    .map_err(map_err)?;
    serde_json::to_value(note).map_err(map_err)
}

#[command(rename_all = "camelCase")]
pub async fn notes_read(state: State<'_, AppState>, id: String) -> Result<Value, String> {
    let note = read_note(&state, &id).await.map_err(map_err)?;
    serde_json::to_value(note).map_err(map_err)
}

#[command(rename_all = "camelCase")]
pub async fn notes_save(
    state: State<'_, AppState>,
    id: String,
    content: String,
    expected_updated_at: Option<i64>,
) -> Result<Value, String> {
    let options = SaveNoteOptions {
        expected_updated_at,
        ..Default::default()
    };
    let note = save_note_with(&state, &id, &content, options)
        .await
        .map_err(map_err)?;
    serde_json::to_value(note).map_err(map_err)
}

#[command(rename_all = "camelCase")]
pub async fn notes_delete(state: State<'_, AppState>, id: String) -> Result<Value, String> {
    let list = delete_note(&state, &id).await.map_err(map_err)?;
    serde_json::to_value(list).map_err(map_err)
}

#[command(rename_all = "camelCase")]
pub async fn notes_show_in_folder(id: String) -> Result<(), String> {
    show_note_in_folder(&id).await.map_err(map_err)
}

fn refine_input(input: Value) -> Result<RefineInput, String> {
    serde_json::from_value(input).map_err(map_err)
}

#[command(rename_all = "camelCase")]
pub async fn notes_alternatives(input: Value) -> Result<Value, String> {
    let options = refine::alternatives(&refine_input(input)?).await?;
    serde_json::to_value(options).map_err(map_err)
}

#[command(rename_all = "camelCase")]
pub async fn notes_tighten(input: Value) -> Result<Value, String> {
    let options = refine::tighten(&refine_input(input)?).await?;
    serde_json::to_value(options).map_err(map_err)
}

/// Composer: the whole text organized into markdown lists and short paragraphs.
#[command(rename_all = "camelCase")]
pub async fn notes_structure(input: Value) -> Result<Value, String> {
    let options = refine::structure(&refine_input(input)?).await?;
    serde_json::to_value(options).map_err(map_err)
}

/// Composer: the whole text said more clearly, in the writing style, with
/// preferred spellings. The same rewrite as Clarify on a dictation.
#[command(rename_all = "camelCase")]
pub async fn notes_clarify(input: Value) -> Result<Value, String> {
    let input = refine_input(input)?;
    let settings = crate::settings::read_settings_snapshot().await;
    let text = crate::recording::clarify::clarify_text(&settings, input.selected_text.trim()).await?;
    serde_json::to_value(vec![refine::RefineOption { text, label: None, sentence: None }]).map_err(map_err)
}

#[command(rename_all = "camelCase")]
pub async fn notes_open_sticky(
    app: AppHandle,
    state: State<'_, AppState>,
    note_id: String,
) -> Result<StickyWindowEntry, String> {
    open_sticky_window(&app, &state, &note_id, None).await
}

#[command(rename_all = "camelCase")]
pub async fn notes_set_sticky_pinned(
    app: AppHandle,
    note_id: String,
    pinned: bool,
) -> Result<(), String> {
    set_sticky_pinned(&app, &note_id, pinned)
}

#[command(rename_all = "camelCase")]
pub async fn notes_set_sticky_title(
    app: AppHandle,
    note_id: String,
    title: String,
) -> Result<(), String> {
    set_sticky_title(&app, &note_id, &title)
}

#[command(rename_all = "camelCase")]
pub async fn notes_pop_in_sticky(app: AppHandle, note_id: String) -> Result<(), String> {
    pop_in_sticky(&app, &note_id)
}
