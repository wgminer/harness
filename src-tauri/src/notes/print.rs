use std::sync::Mutex;

use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::oneshot;

const PREVIEW_WIDTH: f64 = 680.0;
const PREVIEW_HEIGHT: f64 = 800.0;

/// Opens the document in a preview window and shows the print dialog on it.
/// The window stays open because the macOS dialog is a sheet attached to it.
pub async fn print_html(
    app: &AppHandle,
    html: &str,
    job_name: Option<&str>,
) -> Result<(), String> {
    let label = format!("note-print-{}", uuid::Uuid::new_v4());
    let data_url = format!(
        "data:text/html;charset=utf-8,{}",
        urlencoding::encode(html)
    );
    let parsed_url = data_url
        .parse()
        .map_err(|e: url::ParseError| e.to_string())?;

    let (tx, rx) = oneshot::channel();
    let tx = Mutex::new(Some(tx));
    let title = job_name
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or("Note");

    WebviewWindowBuilder::new(app, &label, WebviewUrl::External(parsed_url))
        .title(title)
        .inner_size(PREVIEW_WIDTH, PREVIEW_HEIGHT)
        .on_page_load(move |window, payload| {
            if !matches!(payload.event(), PageLoadEvent::Finished) {
                return;
            }
            if let Some(tx) = tx.lock().ok().and_then(|mut slot| slot.take()) {
                // Called from Rust because `window.print()` on macOS goes through
                // Tauri IPC, which this window has no capability for.
                let _ = tx.send(window.print().map_err(|e| e.to_string()));
            }
        })
        .build()
        .map_err(|e| e.to_string())?;

    rx.await
        .map_err(|_| "The print window closed before the note loaded".to_string())?
}

#[tauri::command(rename_all = "camelCase")]
pub async fn notes_print(
    app: AppHandle,
    html: String,
    job_name: Option<String>,
) -> Result<serde_json::Value, String> {
    print_html(&app, &html, job_name.as_deref()).await?;
    Ok(serde_json::json!({ "success": true }))
}
