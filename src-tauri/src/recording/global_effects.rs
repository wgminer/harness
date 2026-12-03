//! Side effects from the global Fn recording state machine.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use tauri::{image::Image, AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::GlobalShortcutExt;

use crate::memory::title::finalize_voice_dictation_session;
use crate::recording::chime::{self, Chime};
use crate::recording::external_button::ExternalButton;
use crate::recording::dictation_index;
use crate::env_util::is_harness_e2e;
use crate::recording::global_capture::{NativeCapture, TARGET_SAMPLE_RATE};
use crate::recording::cursor_stream::CursorStream;
use crate::recording::speech_service::LiveTranscript;
use crate::recording::global_session::GlobalRecordingEffect;
use crate::memory::{append_message, create_conversation, AppendMessageMeta};
use crate::paths::{get_recordings_dir, resolve_bundled_resource};
use crate::recording::paste_target::PasteTarget;
use crate::recording::{paste_text_impl, transcribe_wav_bytes};
use crate::settings::get_settings;

use crate::recording::global::{cancel_active_recording, GlobalRecordingRuntime};

#[derive(Clone, Copy)]
pub enum TrayIconState {
    Ready,
    Recording,
    Processing,
}

fn tray_icon_file(state: TrayIconState) -> &'static str {
    match state {
        TrayIconState::Ready => "icon-tray.png",
        TrayIconState::Recording => "icon-tray-recording.png",
        TrayIconState::Processing => "icon-tray-processing.png",
    }
}

fn tray_title(state: TrayIconState) -> Option<&'static str> {
    match state {
        TrayIconState::Ready => None,
        TrayIconState::Recording => Some("REC"),
        TrayIconState::Processing => None,
    }
}

pub(crate) fn load_tray_image(file_name: &str) -> Option<Image<'static>> {
    let path = resolve_bundled_resource(file_name)?;
    Image::from_path(&path).ok()
}

fn apply_tray_state(tray: &tauri::tray::TrayIcon, state: TrayIconState) {
    let file_name = tray_icon_file(state);
    if let Some(icon) = load_tray_image(file_name) {
        let _ = tray.set_icon(Some(icon));
    }
    let title = tray_title(state).map(str::to_string).or_else(|| Some(String::new()));
    let _ = tray.set_title(title);
}

pub async fn set_tray_state(
    app: &AppHandle,
    runtime: &GlobalRecordingRuntime,
    state: TrayIconState,
) {
    ExternalButton::show_activity(app, state);
    let Some(tray_id) = runtime.tray_id.lock().await.clone() else {
        return;
    };
    let Some(tray) = app.tray_by_id(&tray_id) else {
        return;
    };
    apply_tray_state(&tray, state);
}

pub fn is_main_window_focused(app: &AppHandle) -> bool {
    if is_harness_e2e() {
        return true;
    }
    app.get_webview_window("main")
        .map(|w| w.is_focused().unwrap_or(false))
        .unwrap_or(false)
}

pub fn show_and_focus_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn emit_recording_error(app: &AppHandle, message: &str, recording_path: Option<&Path>) {
    emit_recording_error_payload(app, message, recording_path, false);
}

fn emit_recording_error_payload(
    app: &AppHandle,
    message: &str,
    recording_path: Option<&Path>,
    needs_accessibility: bool,
) {
    // Every failed take ends here, so the error cue covers transcription, empty, and paste failures.
    chime::play(Chime::Error);
    let mut payload = serde_json::json!({ "message": message });
    if let Some(path) = recording_path {
        payload["recordingPath"] = serde_json::json!(path.to_string_lossy());
    }
    if needs_accessibility {
        payload["needsAccessibility"] = serde_json::json!(true);
    }
    let _ = app.emit("global-recording-error", payload);
}

/// Cancel cue + event; every path that ends a take without a transcript goes through here.
pub(crate) fn emit_recording_cancelled(app: &AppHandle) {
    chime::play(Chime::Cancel);
    let _ = app.emit("global-recording-cancelled", serde_json::json!({}));
}

fn is_transcription_cancelled(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    lower.contains("cancelled") || lower.contains("canceled")
}

/// Poll native capture peaks and emit `global-recording-level` until capture ends.
fn spawn_recording_level_meter(app: AppHandle, runtime: Arc<GlobalRecordingRuntime>) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_millis(40));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            let level = {
                let Ok(guard) = runtime.capture.lock() else {
                    break;
                };
                match guard.as_ref() {
                    Some(cap) => cap.latest_level(),
                    None => break,
                }
            };
            let _ = app.emit(
                "global-recording-level",
                serde_json::json!({ "level": level }),
            );
            ExternalButton::show_level(&app, level);
        }
    });
}

async fn save_wav(wav: &[u8]) -> Option<PathBuf> {
    let dir = get_recordings_dir();
    if tokio::fs::create_dir_all(&dir).await.is_err() {
        return None;
    }
    let path = dir.join(format!("rec_{}.wav", chrono::Utc::now().timestamp_millis()));
    if tokio::fs::write(&path, wav).await.is_err() {
        return None;
    }
    Some(path)
}

/// Shorter Escape-cancelled takes are treated as misfires and dropped.
const MIN_KEPT_CANCELLED_TAKE_SECS: u32 = 2;

/// Escape during recording still archives the audio so an accidental cancel can be
/// recovered from the tray ("Retry Last Recording").
fn keep_cancelled_take(runtime: &Arc<GlobalRecordingRuntime>, cap: NativeCapture) {
    if is_harness_e2e() {
        cap.cancel();
        return;
    }
    let Ok(wav) = cap.stop() else {
        return;
    };
    // 16-bit mono WAV after a 44-byte header.
    let min_bytes = 44 + (TARGET_SAMPLE_RATE * 2 * MIN_KEPT_CANCELLED_TAKE_SECS) as usize;
    if wav.len() < min_bytes {
        return;
    }
    let runtime = runtime.clone();
    tauri::async_runtime::spawn(async move {
        if let Some(path) = save_wav(&wav).await {
            runtime.remember_recording(path);
        }
    });
}

async fn recording_flag(runtime: &GlobalRecordingRuntime, key: &str) -> bool {
    let settings = get_settings(&runtime.app_state.write_chains).await;
    settings
        .get("recording")
        .and_then(|v| v.get(key))
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
}

async fn deliver_unfocused(
    app: &AppHandle,
    app_state: &crate::state::AppState,
    text: &str,
    recording_path: Option<&Path>,
    paste_target_pid: Option<i32>,
) -> Result<(String, PasteTarget), String> {
    // Save before pasting so a blocked paste (no Accessibility) never loses the transcript.
    let conversation_id = save_unfocused(app, app_state, text, recording_path).await?;
    let mut paste_timer = crate::dictation_timing::StepTimer::start("Paste", "");
    let target = paste_text_impl(app, text, paste_target_pid).await?;
    paste_timer.set_detail(target.label());
    paste_timer.ok();
    Ok((conversation_id, target))
}

/// Keep an unfocused take as its own conversation.
async fn save_unfocused(
    app: &AppHandle,
    app_state: &crate::state::AppState,
    text: &str,
    recording_path: Option<&Path>,
) -> Result<String, String> {
    let conversation_id = create_conversation(app_state)
        .await
        .map_err(|e| e.to_string())?;
    append_message(
        app_state,
        &conversation_id,
        "user",
        text,
        Some(AppendMessageMeta {
            reasoning: None,
            tool_calls: None,
            timestamp: Some(chrono::Utc::now().timestamp_millis()),
            model: None,
        }),
    )
    .await
    .map_err(|e| e.to_string())?;
    finalize_voice_dictation_session(app.clone(), app_state, &conversation_id)
        .await
        .map_err(|e| e.to_string())?;
    if let Some(path) = recording_path {
        let _ = dictation_index::link(&conversation_id, path);
    }
    Ok(conversation_id)
}

/// Run stop/transcribe pipeline; `existing_path` skips re-saving when retrying.
/// `clarify` rewrites the take more clearly instead of the usual cleanup.
pub async fn run_stop_pipeline_from_path(
    app: AppHandle,
    runtime: Arc<GlobalRecordingRuntime>,
    was_focused: bool,
    wav: Vec<u8>,
    live: Option<LiveTranscript>,
    cursor: Option<CursorStream>,
    existing_path: Option<PathBuf>,
    paste_target_pid: Option<i32>,
    clarify: bool,
) {
    let audio_ms = crate::dictation_timing::wav_duration_ms(&wav);
    if let Some(cursor) = cursor {
        crate::dictation_timing::track(
            audio_ms,
            cursor_pipeline(app, runtime, wav, live, cursor, existing_path),
        )
        .await;
        return;
    }
    crate::dictation_timing::track(
        audio_ms,
        stop_pipeline(app, runtime, was_focused, wav, live, existing_path, paste_target_pid, clarify),
    )
    .await;
}

/// Prototype stop path for a take typed at the cursor: reconcile what was typed
/// with the raw transcript. No cleanup pass, since rewriting typed text would
/// mean erasing it; no paste, since the text is already there.
async fn cursor_pipeline(
    app: AppHandle,
    runtime: Arc<GlobalRecordingRuntime>,
    wav: Vec<u8>,
    live: Option<LiveTranscript>,
    cursor: CursorStream,
    existing_path: Option<PathBuf>,
) {
    *runtime.transcribing.lock().await = true;
    register_escape_cancel(&app, &runtime);
    set_tray_state(&app, &runtime, TrayIconState::Processing).await;

    let recording_path = match existing_path {
        Some(path) => Some(path),
        None => save_wav(&wav).await,
    };
    if let Some(ref path) = recording_path {
        runtime.remember_recording(path.clone());
    }

    let (cancel_tx, mut cancel_rx) = tokio::sync::watch::channel(false);
    *runtime.transcription_cancel.lock().await = Some(cancel_tx);
    let result = crate::recording::speech::transcribe_take(&wav, live, &mut cancel_rx).await;
    *runtime.transcription_cancel.lock().await = None;
    let still_running = *runtime.transcribing.lock().await;

    match result.map(|t| t.trim().to_string()) {
        Ok(text) if still_running && !text.is_empty() => {
            let timer = crate::dictation_timing::StepTimer::start("Type at cursor", "");
            cursor.finish(text.clone()).await;
            timer.ok();
            crate::recording::word_count::add_words_dictated(&text);
            runtime.remember_transcript(text.clone());
            match save_unfocused(&app, &runtime.app_state, &text, recording_path.as_deref()).await {
                Ok(conversation_id) => {
                    chime::play(Chime::Done);
                    ExternalButton::show_success(&app);
                    let _ = app.emit(
                        "global-transcript-delivered",
                        serde_json::json!({ "conversationId": conversation_id }),
                    );
                }
                Err(err) => emit_recording_error(&app, &err, recording_path.as_deref()),
            }
        }
        Ok(_) if !still_running => cursor.abort(),
        Ok(_) => {
            cursor.abort();
            emit_recording_error(&app, "No speech was detected in the recording.", recording_path.as_deref());
        }
        Err(err) => {
            cursor.abort();
            if is_transcription_cancelled(&err) {
                if still_running {
                    emit_recording_cancelled(&app);
                }
            } else {
                emit_recording_error(&app, &err, recording_path.as_deref());
            }
        }
    }

    *runtime.transcribing.lock().await = false;
    unregister_escape(&app, &runtime);
    set_tray_state(&app, &runtime, TrayIconState::Ready).await;
}

async fn stop_pipeline(
    app: AppHandle,
    runtime: Arc<GlobalRecordingRuntime>,
    was_focused: bool,
    wav: Vec<u8>,
    live: Option<LiveTranscript>,
    existing_path: Option<PathBuf>,
    paste_target_pid: Option<i32>,
    clarify: bool,
) {
    *runtime.transcribing.lock().await = true;
    register_escape_cancel(&app, &runtime);
    set_tray_state(&app, &runtime, TrayIconState::Processing).await;

    let recording_path = match existing_path {
        Some(path) => Some(path),
        None => save_wav(&wav).await,
    };
    if let Some(ref path) = recording_path {
        runtime.remember_recording(path.clone());
    }

    let mut payload = serde_json::json!({});
    if let Some(ref path) = recording_path {
        payload["recordingPath"] = serde_json::json!(path.to_string_lossy());
    }
    let _ = app.emit("global-recording-transcribing", payload);

    let (cancel_tx, mut cancel_rx) = tokio::sync::watch::channel(false);
    *runtime.transcription_cancel.lock().await = Some(cancel_tx);

    let app_state = runtime.app_state.clone();
    let result = transcribe_wav_bytes(&app_state, &wav, live, &mut cancel_rx, clarify).await;
    *runtime.transcription_cancel.lock().await = None;

    // Escape may have already cleared transcribing + emitted cancelled.
    if !*runtime.transcribing.lock().await {
        unregister_escape(&app, &runtime);
        set_tray_state(&app, &runtime, TrayIconState::Ready).await;
        return;
    }

    let text = match result {
        Ok(t) => t.trim().to_string(),
        Err(err) => {
            if is_transcription_cancelled(&err) {
                *runtime.transcribing.lock().await = false;
                unregister_escape(&app, &runtime);
                emit_recording_cancelled(&app);
                set_tray_state(&app, &runtime, TrayIconState::Ready).await;
                return;
            }
            emit_recording_error(&app, &err, recording_path.as_deref());
            *runtime.transcribing.lock().await = false;
            unregister_escape(&app, &runtime);
            set_tray_state(&app, &runtime, TrayIconState::Ready).await;
            return;
        }
    };

    if text.is_empty() {
        emit_recording_error(
            &app,
            "No speech was detected in the recording.",
            recording_path.as_deref(),
        );
        *runtime.transcribing.lock().await = false;
        unregister_escape(&app, &runtime);
        set_tray_state(&app, &runtime, TrayIconState::Ready).await;
        return;
    }

    runtime.remember_transcript(text.clone());

    if was_focused {
        chime::play(Chime::Done);
        ExternalButton::show_success(&app);
        let _ = app.emit("global-transcript-ready", serde_json::json!({ "text": text }));
    } else {
        match deliver_unfocused(
            &app,
            &app_state,
            &text,
            recording_path.as_deref(),
            paste_target_pid,
        )
        .await {
            Ok((conversation_id, target)) => {
                // A softer cue when there was no field: the text is on the clipboard instead.
                chime::play(if target == PasteTarget::NoField { Chime::Copied } else { Chime::Done });
                ExternalButton::show_success(&app);
                let _ = app.emit(
                    "global-transcript-delivered",
                    serde_json::json!({ "conversationId": conversation_id }),
                );
            }
            Err(err) => {
                let needs_accessibility = cfg!(target_os = "macos")
                    && !crate::system::macos_accessibility_is_trusted();
                emit_recording_error_payload(
                    &app,
                    &err,
                    recording_path.as_deref(),
                    needs_accessibility,
                );
                *runtime.transcribing.lock().await = false;
                unregister_escape(&app, &runtime);
                set_tray_state(&app, &runtime, TrayIconState::Ready).await;
                return;
            }
        }
    }

    *runtime.transcribing.lock().await = false;
    unregister_escape(&app, &runtime);
    set_tray_state(&app, &runtime, TrayIconState::Ready).await;
}

pub async fn run_recording_effects(
    app: &AppHandle,
    runtime: &Arc<GlobalRecordingRuntime>,
    effects: Vec<GlobalRecordingEffect>,
) {
    for effect in effects {
        match effect {
            GlobalRecordingEffect::StartRecording => {
                if !runtime.is_frontend_ready().await {
                    eprintln!(
                        "[Harness] global recording start skipped — frontend not ready yet"
                    );
                    runtime.reset_fn_state().await;
                    continue;
                }

                let capture_result = if is_harness_e2e() {
                    Ok(())
                } else if let Some(cap) = ExternalButton::start_mic(app) {
                    *runtime.capture.lock().unwrap() = Some(cap);
                    Ok(())
                } else if !crate::recording::mic_permission::request_microphone_access(app).await {
                    Err(crate::recording::mic_permission::MICROPHONE_PERMISSION_DENIED_MESSAGE.to_string())
                } else {
                    NativeCapture::start().map(|cap| {
                        *runtime.capture.lock().unwrap() = Some(cap);
                    })
                };

                match capture_result {
                    Ok(()) => {
                        // Snapshot now — bring-to-front / tray clicks must not flip the paste path.
                        let focused = is_main_window_focused(app);
                        *runtime.started_focused.lock().await = focused;
                        // Typing at the cursor rules out bringing Harness forward: the keys would land here.
                        let type_at_cursor =
                            cfg!(target_os = "macos") && !focused && recording_flag(runtime, "typeAtCursor").await;
                        let bring_to_front = !focused
                            && !type_at_cursor
                            && recording_flag(runtime, "bringToFrontOnBackgroundDictation").await;
                        let partials = if type_at_cursor {
                            let (cursor, tx) = CursorStream::start();
                            *runtime.cursor.lock().unwrap() = Some(cursor);
                            Some(tx)
                        } else {
                            None
                        };
                        let source = runtime.capture.lock().unwrap().as_ref().map(|c| c.live_source());
                        if let Some((samples, rate)) = source {
                            *runtime.live.lock().unwrap() = Some(LiveTranscript::start(samples, rate, partials));
                        }
                        #[cfg(target_os = "macos")]
                        {
                            *runtime.paste_target_pid.lock().await = if focused {
                                None
                            } else {
                                crate::recording::macos_paste::frontmost_foreign_pid(app)
                            };
                        }
                        #[cfg(not(target_os = "macos"))]
                        {
                            *runtime.paste_target_pid.lock().await = None;
                        }
                        eprintln!(
                            "[Harness:recording] start focused={} paste_pid={:?}",
                            focused,
                            *runtime.paste_target_pid.lock().await
                        );
                        if bring_to_front {
                            show_and_focus_main(app);
                        }
                        register_escape_cancel(app, runtime);
                        chime::play(Chime::Start);
                        let _ = app.emit(
                            "global-recording-started",
                            serde_json::json!({ "focused": focused }),
                        );
                        if !is_harness_e2e() {
                            spawn_recording_level_meter(app.clone(), runtime.clone());
                        }
                        set_tray_state(app, runtime, TrayIconState::Recording).await;
                    }
                    Err(err) => {
                        runtime.reset_fn_state().await;
                        emit_recording_error(app, &err, None);
                        set_tray_state(app, runtime, TrayIconState::Ready).await;
                    }
                }
            }
            GlobalRecordingEffect::StopRecording { clarify } => {
                // Keep Escape registered through transcription.
                let was_focused = *runtime.started_focused.lock().await;
                let paste_target_pid = *runtime.paste_target_pid.lock().await;
                eprintln!(
                    "[Harness:recording] stop started_focused={} paste_pid={:?} clarify={}",
                    was_focused, paste_target_pid, clarify
                );
                chime::play(Chime::Stop);
                let _ = app.emit("global-recording-stopped", serde_json::json!({}));
                set_tray_state(app, runtime, TrayIconState::Processing).await;
                if was_focused {
                    show_and_focus_main(app);
                }

                let live = runtime.live.lock().unwrap().take();
                let cursor = runtime.cursor.lock().unwrap().take();
                let wav_result = if is_harness_e2e() {
                    Ok(Vec::new())
                } else {
                    match runtime.capture.lock().unwrap().take() {
                        Some(cap) => cap.stop(),
                        None => Err("Recording was not active.".into()),
                    }
                };

                let runtime_arc = runtime.clone();
                let app_clone = app.clone();
                match wav_result {
                    Ok(wav) => {
                        tauri::async_runtime::spawn(async move {
                            run_stop_pipeline_from_path(
                                app_clone,
                                runtime_arc,
                                was_focused,
                                wav,
                                live,
                                cursor,
                                None,
                                paste_target_pid,
                                clarify,
                            )
                            .await;
                        });
                    }
                    Err(err) => {
                        if let Some(live) = live {
                            live.cancel();
                        }
                        if let Some(cursor) = cursor {
                            cursor.abort();
                        }
                        unregister_escape(app, runtime);
                        emit_recording_error(app, &err, None);
                        set_tray_state(app, runtime, TrayIconState::Ready).await;
                    }
                }
            }
            GlobalRecordingEffect::CancelRecording => {
                unregister_escape(app, runtime);
                if let Some(live) = runtime.live.lock().unwrap().take() {
                    live.cancel();
                }
                if let Some(cursor) = runtime.cursor.lock().unwrap().take() {
                    cursor.abort();
                }
                let cancelled = runtime.capture.lock().unwrap().take();
                if let Some(cap) = cancelled {
                    keep_cancelled_take(runtime, cap);
                }
                emit_recording_cancelled(app);
                set_tray_state(app, runtime, TrayIconState::Ready).await;
            }
        }
    }
}

pub fn register_escape_cancel(app: &AppHandle, runtime: &GlobalRecordingRuntime) {
    if *runtime.escape_registered.lock().unwrap() {
        return;
    }
    *runtime.escape_registered.lock().unwrap() = true;
    let app_for_handler = app.clone();
    let _ = app.global_shortcut().on_shortcut(
        tauri_plugin_global_shortcut::Shortcut::new(None, tauri_plugin_global_shortcut::Code::Escape),
        move |_app, _shortcut, event| {
            if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                let app = app_for_handler.clone();
                tauri::async_runtime::spawn(async move {
                    if let Some(state) = app.try_state::<Arc<GlobalRecordingRuntime>>() {
                        cancel_active_recording(&app, &state).await;
                    }
                });
            }
        },
    );
}

pub fn unregister_escape(app: &AppHandle, runtime: &GlobalRecordingRuntime) {
    if !*runtime.escape_registered.lock().unwrap() {
        return;
    }
    *runtime.escape_registered.lock().unwrap() = false;
    let _ = app.global_shortcut().unregister(tauri_plugin_global_shortcut::Shortcut::new(
        None,
        tauri_plugin_global_shortcut::Code::Escape,
    ));
}
