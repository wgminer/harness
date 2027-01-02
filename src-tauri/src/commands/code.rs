//! Code sessions and the files their preview shows.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use tauri::http::{Request, Response, StatusCode};
use tauri::{command, AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::coding::{CodeController, CodeSession, Workspace};

use super::map_err;

pub fn new_controller(app: &AppHandle) -> CodeController {
    let emitter = app.clone();
    CodeController::new(
        crate::paths::get_local_data_dir().join("code"),
        dirs::home_dir().unwrap_or_default(),
        Arc::new(move |event, payload| {
            let _ = emitter.emit(event, payload);
        }),
    )
    .with_own_source(own_source())
}

/// The checkout Harness Dev was built from. An installed app has none.
fn own_source() -> Option<PathBuf> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent()?;
    (crate::env_util::is_harness_dev() && root.is_dir()).then(|| root.to_path_buf())
}

/// Serves one workspace file to the preview frame.
pub fn preview_response(app: &AppHandle, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let uri = request.uri();
    let path = urlencoding::decode(uri.path().trim_start_matches('/')).unwrap_or_default();
    let file = uri
        .host()
        .zip(app.try_state::<CodeController>())
        .and_then(|(id, code)| code.preview_file(id, &path));
    let builder = Response::builder()
        // The frame has its own opaque origin, so module scripts and fonts need this to load.
        .header("Access-Control-Allow-Origin", "*")
        .header("Cache-Control", "no-store");
    let response = match file {
        Some((bytes, kind)) => builder.header("Content-Type", kind).body(bytes),
        None => builder
            .status(StatusCode::NOT_FOUND)
            .header("Content-Type", "text/plain; charset=utf-8")
            .body(b"This file is not in the folder.".to_vec()),
    };
    response.unwrap_or_default()
}

#[command(rename_all = "camelCase")]
pub fn code_list(code: State<'_, CodeController>) -> Vec<CodeSession> {
    code.list()
}

#[command(rename_all = "camelCase")]
pub fn code_create(code: State<'_, CodeController>) -> Result<CodeSession, String> {
    code.create()
}

/// Opens the folder dialog. `None` when it is dismissed.
#[command(rename_all = "camelCase")]
pub async fn code_choose_folder(
    app: AppHandle,
    code: State<'_, CodeController>,
    id: String,
) -> Result<Option<CodeSession>, String> {
    let picked = app.dialog().file().set_title("Choose a project folder").blocking_pick_folder();
    let Some(picked) = picked else {
        return Ok(None);
    };
    code.set_folder(&id, &picked.into_path().map_err(map_err)?).map(Some)
}

#[command(rename_all = "camelCase")]
pub fn code_use_folder(code: State<'_, CodeController>, id: String, folder: String) -> Result<CodeSession, String> {
    code.use_folder(&id, &folder)
}

#[command(rename_all = "camelCase")]
pub fn code_set_model(code: State<'_, CodeController>, id: String, model: String) -> Result<CodeSession, String> {
    code.set_model(&id, &model)
}

#[command(rename_all = "camelCase")]
pub async fn code_send(code: State<'_, CodeController>, id: String, text: String) -> Result<(), String> {
    code.send(&id, &text)
}

#[command(rename_all = "camelCase")]
pub fn code_stop(code: State<'_, CodeController>, id: String) {
    code.stop(&id);
}

#[command(rename_all = "camelCase")]
pub fn code_delete(code: State<'_, CodeController>, id: String) -> Result<(), String> {
    code.delete(&id)
}

#[command(rename_all = "camelCase")]
pub async fn code_get_workspace(code: State<'_, CodeController>, id: String) -> Result<Workspace, String> {
    code.workspace(&id).await
}

#[command(rename_all = "camelCase")]
pub fn code_open_file(app: AppHandle, code: State<'_, CodeController>, id: String, path: String) -> Result<(), String> {
    let file = code.openable_file(&id, &path).ok_or("This file can't be opened.")?;
    app.opener()
        .open_path(file.to_string_lossy(), None::<&str>)
        .map_err(map_err)
}
