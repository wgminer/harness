//! Owns global Fn hotkey session + menu bar tray + native capture pipeline.

use std::path::PathBuf;
use std::sync::{Arc, Mutex as StdMutex};

use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State,
};
use tokio::sync::Mutex;

use serde_json::Value;

use crate::env_util::{app_display_name, is_global_hotkey_disabled, is_harness_e2e};
#[cfg(target_os = "macos")]
use crate::recording::fn_tap::{FnTapCallbacks, FnTapMonitor};
use crate::recording::global_capture::NativeCapture;
use crate::recording::speech_service::LiveTranscript;
use crate::recording::global_effects::{
    emit_recording_cancelled, load_tray_image, run_recording_effects, run_stop_pipeline_from_path,
    set_tray_state, show_and_focus_main, unregister_escape, TrayIconState,
};
use crate::recording::global_session::{
    create_initial_fn_recording_state, reduce_escape, reduce_fn_edge, FnEdge, FnRecordingState,
    SessionMode,
};
use crate::state::AppState;
use crate::settings::get_settings;
use crate::storage::WriteChains;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FnMonitorHealth {
    Stopped,
    Running,
    AccessibilityDenied,
}

pub struct GlobalRecordingRuntime {
    pub(crate) app_state: AppState,
    fn_state: Mutex<FnRecordingState>,
    hotkey_active: Mutex<bool>,
    frontend_ready: Mutex<bool>,
    monitor_health: Mutex<FnMonitorHealth>,
    #[cfg(target_os = "macos")]
    fn_tap: Mutex<Option<Arc<FnTapMonitor>>>,
    pub(crate) tray_id: Mutex<Option<String>>,
    session_lock: Mutex<()>,
    pub(crate) escape_registered: StdMutex<bool>,
    pub(crate) transcribing: Mutex<bool>,
    pub(crate) transcription_cancel: Mutex<Option<tokio::sync::watch::Sender<bool>>>,
    pub(crate) capture: StdMutex<Option<NativeCapture>>,
    /// Transcribes the current take while it records.
    pub(crate) live: StdMutex<Option<LiveTranscript>>,
    /// Prototype: types the current take at the cursor as it's spoken.
    pub(crate) cursor: StdMutex<Option<crate::recording::cursor_stream::CursorStream>>,
    /// Focus at *start* (not stop). Stop-time focus is wrong after bring-to-front.
    pub(crate) started_focused: Mutex<bool>,
    /// Frontmost foreign app when an unfocused take began — paste target after transcribe.
    pub(crate) paste_target_pid: Mutex<Option<i32>>,
    /// Most recent saved take (including Escape-cancelled ones) — tray "Retry Last Recording".
    last_recording: StdMutex<Option<PathBuf>>,
    /// Most recent successful transcript — tray "Copy Last Transcript".
    last_transcript: StdMutex<Option<String>>,
    tray_recovery_items: StdMutex<Option<TrayRecoveryItems>>,
}

struct TrayRecoveryItems {
    copy_transcript: MenuItem<tauri::Wry>,
    retry_recording: MenuItem<tauri::Wry>,
}

impl GlobalRecordingRuntime {
    pub fn new(app_state: AppState) -> Self {
        Self {
            app_state,
            fn_state: Mutex::new(create_initial_fn_recording_state()),
            hotkey_active: Mutex::new(false),
            frontend_ready: Mutex::new(false),
            monitor_health: Mutex::new(FnMonitorHealth::Stopped),
            #[cfg(target_os = "macos")]
            fn_tap: Mutex::new(None),
            tray_id: Mutex::new(None),
            session_lock: Mutex::new(()),
            escape_registered: StdMutex::new(false),
            transcribing: Mutex::new(false),
            transcription_cancel: Mutex::new(None),
            capture: StdMutex::new(None),
            live: StdMutex::new(None),
            cursor: StdMutex::new(None),
            started_focused: Mutex::new(true),
            paste_target_pid: Mutex::new(None),
            last_recording: StdMutex::new(None),
            last_transcript: StdMutex::new(None),
            tray_recovery_items: StdMutex::new(None),
        }
    }

    pub(crate) fn remember_recording(&self, path: PathBuf) {
        *self.last_recording.lock().unwrap() = Some(path);
        self.refresh_tray_recovery_items();
    }

    pub(crate) fn remember_transcript(&self, text: String) {
        *self.last_transcript.lock().unwrap() = Some(text);
        self.refresh_tray_recovery_items();
    }

    fn refresh_tray_recovery_items(&self) {
        let has_transcript = self.last_transcript.lock().unwrap().is_some();
        let has_recording = self.last_recording.lock().unwrap().is_some();
        if let Some(items) = self.tray_recovery_items.lock().unwrap().as_ref() {
            let _ = items.copy_transcript.set_enabled(has_transcript);
            let _ = items.retry_recording.set_enabled(has_recording);
        }
    }

    pub(crate) async fn reset_fn_state(&self) {
        *self.fn_state.lock().await = create_initial_fn_recording_state();
    }

    pub(crate) async fn is_frontend_ready(&self) -> bool {
        *self.frontend_ready.lock().await
    }

    fn session_mode_label(&self) -> &'static str {
        match self.fn_state.try_lock().map(|s| s.session) {
            Ok(SessionMode::Recording) => "recording",
            _ => "idle",
        }
    }
}

pub(crate) async fn dispatch_fn_edge(
    app: &AppHandle,
    runtime: &Arc<GlobalRecordingRuntime>,
    phase: &str,
    ms: i64,
    shift: bool,
) {
    let _guard = runtime.session_lock.lock().await;

    if *runtime.transcribing.lock().await {
        eprintln!("[Harness:recording] Fn tap ignored — transcription in progress");
        return;
    }

    let edge = if phase == "down" {
        FnEdge::Down
    } else {
        FnEdge::Up
    };
    let state = *runtime.fn_state.lock().await;
    let (next, effects) = reduce_fn_edge(state, edge, ms, shift);
    *runtime.fn_state.lock().await = next;
    eprintln!(
        "[Harness:recording] fn {:?} -> session {:?}",
        edge, next.session
    );
    run_recording_effects(app, runtime, effects).await;
}

pub(crate) async fn cancel_active_recording(
    app: &AppHandle,
    runtime: &Arc<GlobalRecordingRuntime>,
) {
    let _guard = runtime.session_lock.lock().await;

    if *runtime.transcribing.lock().await {
        cancel_global_transcription_inner(app, runtime).await;
        return;
    }

    let state = *runtime.fn_state.lock().await;
    if state.session == SessionMode::None {
        return;
    }
    let (next, effects) = reduce_escape(state);
    *runtime.fn_state.lock().await = next;
    run_recording_effects(app, runtime, effects).await;
}

/// Abort in-flight global transcription (Escape during Transcribing…).
async fn cancel_global_transcription_inner(app: &AppHandle, runtime: &GlobalRecordingRuntime) {
    if let Some(tx) = runtime.transcription_cancel.lock().await.take() {
        let _ = tx.send(true);
    }
    *runtime.transcribing.lock().await = false;
    unregister_escape(app, runtime);
    emit_recording_cancelled(app);
    set_tray_state(app, runtime, TrayIconState::Ready).await;
}

#[cfg(target_os = "macos")]
async fn start_fn_monitor(app: AppHandle, runtime: Arc<GlobalRecordingRuntime>) {
    if is_harness_e2e() || is_global_hotkey_disabled() {
        return;
    }

    let mut guard = runtime.fn_tap.lock().await;
    if guard.is_some() {
        return;
    }

    *runtime.monitor_health.lock().await = if crate::system::macos_accessibility_is_trusted() {
        FnMonitorHealth::Running
    } else {
        FnMonitorHealth::AccessibilityDenied
    };

    let app_edge = app.clone();
    let runtime_edge = runtime.clone();
    let callbacks = FnTapCallbacks {
        on_edge: Arc::new(move |phase, ms, shift| {
            let phase = phase.to_string();
            let app = app_edge.clone();
            let runtime = runtime_edge.clone();
            tauri::async_runtime::spawn(async move {
                dispatch_fn_edge(&app, &runtime, &phase, ms, shift).await;
            });
        }),
    };
    *guard = Some(FnTapMonitor::start(&app, callbacks));
}

#[cfg(not(target_os = "macos"))]
async fn start_fn_monitor(_app: AppHandle, _runtime: Arc<GlobalRecordingRuntime>) {}

async fn start_fn_monitor_if_ready(app: AppHandle, runtime: Arc<GlobalRecordingRuntime>) {
    if !*runtime.frontend_ready.lock().await {
        return;
    }
    if !*runtime.hotkey_active.lock().await {
        return;
    }
    start_fn_monitor(app, runtime).await;
}

async fn stop_fn_monitor(runtime: &GlobalRecordingRuntime) {
    #[cfg(target_os = "macos")]
    {
        if let Some(monitor) = runtime.fn_tap.lock().await.take() {
            // NSEvent::removeMonitor must run on the AppKit main thread.
            let _ = tokio::task::spawn_blocking(move || monitor.dispose()).await;
        }
    }
    *runtime.monitor_health.lock().await = FnMonitorHealth::Stopped;
}

/// Live Accessibility check that also repairs the Fn monitor. An NSEvent global monitor
/// installed before access was granted never receives events, so relabeling it "running"
/// would be a false positive: reinstall it instead. Every trust check goes through here.
pub(crate) async fn reconcile_accessibility(
    app: &AppHandle,
    runtime: &Arc<GlobalRecordingRuntime>,
) -> bool {
    let trusted = crate::system::macos_accessibility_is_trusted();
    let installed_untrusted =
        *runtime.monitor_health.lock().await == FnMonitorHealth::AccessibilityDenied;
    if trusted && installed_untrusted {
        stop_fn_monitor(runtime).await;
        start_fn_monitor(app.clone(), runtime.clone()).await;
    }
    trusted
}

async fn destroy_tray(app: &AppHandle, runtime: &Arc<GlobalRecordingRuntime>) {
    stop_fn_monitor(runtime).await;
    cancel_active_recording(app, runtime).await;
    unregister_escape(app, runtime);
    if let Some(id) = runtime.tray_id.lock().await.take() {
        if let Some(tray) = app.tray_by_id(&id) {
            let _ = tray.set_visible(false);
        }
    }
}

async fn start_tray_and_monitor(app: AppHandle, runtime: Arc<GlobalRecordingRuntime>) {
    if !cfg!(target_os = "macos") || is_harness_e2e() {
        return;
    }

    {
        let mut hotkey_active = runtime.hotkey_active.lock().await;
        if *hotkey_active {
            return;
        }
        *hotkey_active = true;
    }

    let tray_icon = load_tray_image("icon-tray.png").unwrap_or_else(|| {
        Image::from_bytes(include_bytes!("../../icons/icon.png")).expect("default tray icon")
    });

    let show_item = MenuItem::with_id(&app, "show", "Show Harness", true, None::<&str>)
        .expect("show menu item");
    let copy_item =
        MenuItem::with_id(&app, "copy-last-transcript", "Copy Last Transcript", false, None::<&str>)
            .expect("copy menu item");
    let retry_item =
        MenuItem::with_id(&app, "retry-last-recording", "Retry Last Recording", false, None::<&str>)
            .expect("retry menu item");
    let separator = PredefinedMenuItem::separator(&app).expect("menu separator");
    let menu = Menu::with_items(&app, &[&copy_item, &retry_item, &separator, &show_item])
        .expect("tray menu");
    *runtime.tray_recovery_items.lock().unwrap() = Some(TrayRecoveryItems {
        copy_transcript: copy_item,
        retry_recording: retry_item,
    });
    runtime.refresh_tray_recovery_items();

    let tray_id = "harness-global-recording".to_string();
    let _tray = TrayIconBuilder::with_id(&tray_id)
        .icon(tray_icon)
        .tooltip(app_display_name())
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_and_focus_main(app),
            "copy-last-transcript" => copy_last_transcript(app),
            "retry-last-recording" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    retry_last_recording(&app).await;
                });
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_and_focus_main(tray.app_handle());
            }
        })
        .build(&app)
        .expect("tray icon");

    *runtime.tray_id.lock().await = Some(tray_id);
}

pub fn global_fn_hotkey_enabled_from_recording(recording: &Value) -> bool {
    recording
        .get("globalFnHotkey")
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

pub fn global_fn_hotkey_enabled(settings: &Value) -> bool {
    settings
        .get("recording")
        .map(global_fn_hotkey_enabled_from_recording)
        .unwrap_or(true)
}

pub async fn apply_global_fn_hotkey_setting(
    app: AppHandle,
    runtime: Arc<GlobalRecordingRuntime>,
    user_enabled: bool,
) {
    let should_enable = user_enabled && !is_global_hotkey_disabled();

    if should_enable {
        if !*runtime.hotkey_active.lock().await {
            start_tray_and_monitor(app.clone(), runtime.clone()).await;
        }
        start_fn_monitor_if_ready(app, runtime).await;
        return;
    }

    if *runtime.hotkey_active.lock().await {
        destroy_tray(&app, &runtime).await;
        *runtime.hotkey_active.lock().await = false;
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalRecordingStatus {
    pub monitor_health: String,
    pub frontend_ready: bool,
    pub hotkey_active: bool,
    pub session_mode: String,
    pub capture_backend: String,
    pub microphone_permission: String,
}

#[tauri::command(rename_all = "camelCase")]
pub async fn recording_get_global_status(
    app: AppHandle,
    runtime: State<'_, Arc<GlobalRecordingRuntime>>,
) -> Result<GlobalRecordingStatus, String> {
    reconcile_accessibility(&app, runtime.inner()).await;
    let health = *runtime.monitor_health.lock().await;
    let monitor_health = match health {
        FnMonitorHealth::Stopped => "stopped",
        FnMonitorHealth::Running => "running",
        FnMonitorHealth::AccessibilityDenied => "accessibility_denied",
    }
    .to_string();
    let session_mode = if *runtime.transcribing.lock().await {
        "transcribing".to_string()
    } else {
        runtime.session_mode_label().to_string()
    };
    Ok(GlobalRecordingStatus {
        monitor_health,
        frontend_ready: *runtime.frontend_ready.lock().await,
        hotkey_active: *runtime.hotkey_active.lock().await,
        session_mode,
        capture_backend: "cpal".to_string(),
        microphone_permission: crate::recording::mic_permission::microphone_permission_status()
            .as_str()
            .to_string(),
    })
}

#[tauri::command(rename_all = "camelCase")]
pub async fn recording_signal_frontend_ready(
    app: AppHandle,
    runtime: State<'_, Arc<GlobalRecordingRuntime>>,
) -> Result<(), String> {
    *runtime.frontend_ready.lock().await = true;
    start_fn_monitor_if_ready(app, runtime.inner().clone()).await;
    Ok(())
}

/// Re-run transcription on a saved wav. `focused` lands in the composer; otherwise
/// the transcript pastes back into `paste_target_pid`.
async fn retry_recording(
    app: AppHandle,
    runtime: Arc<GlobalRecordingRuntime>,
    path: PathBuf,
    focused: bool,
    paste_target_pid: Option<i32>,
) -> Result<(), String> {
    if *runtime.transcribing.lock().await {
        return Err("Transcription already in progress.".into());
    }
    let wav = tokio::fs::read(&path)
        .await
        .map_err(|e| format!("Could not read recording: {e}"))?;
    tauri::async_runtime::spawn(async move {
        run_stop_pipeline_from_path(app, runtime, focused, wav, None, None, Some(path), paste_target_pid, false)
            .await;
    });
    Ok(())
}

/// Retry from the failed overlay / focused error chip.
#[tauri::command(rename_all = "camelCase")]
pub async fn recording_retry_global_transcription(
    app: AppHandle,
    runtime: State<'_, Arc<GlobalRecordingRuntime>>,
    path: String,
    focused: Option<bool>,
) -> Result<(), String> {
    let runtime = runtime.inner().clone();
    let focused = focused.unwrap_or(false);
    let paste_target_pid = if focused {
        None
    } else {
        *runtime.paste_target_pid.lock().await
    };
    retry_recording(app, runtime, PathBuf::from(path), focused, paste_target_pid).await
}

fn copy_last_transcript(app: &AppHandle) {
    let Some(runtime) = app.try_state::<Arc<GlobalRecordingRuntime>>() else {
        return;
    };
    let Some(text) = runtime.last_transcript.lock().unwrap().clone() else {
        return;
    };
    if let Err(err) = arboard::Clipboard::new().and_then(|mut c| c.set_text(text)) {
        eprintln!("[Harness:recording] copy last transcript failed: {err}");
    }
}

/// Tray retry: deliver wherever the user is now (composer if Harness is focused,
/// else paste into the frontmost app).
async fn retry_last_recording(app: &AppHandle) {
    let Some(runtime) = app.try_state::<Arc<GlobalRecordingRuntime>>() else {
        return;
    };
    let runtime = runtime.inner().clone();
    let Some(path) = runtime.last_recording.lock().unwrap().clone() else {
        return;
    };
    let focused = crate::recording::global_effects::is_main_window_focused(app);
    #[cfg(target_os = "macos")]
    let paste_target_pid = if focused {
        None
    } else {
        crate::recording::macos_paste::frontmost_foreign_pid(app)
    };
    #[cfg(not(target_os = "macos"))]
    let paste_target_pid = None;
    if focused {
        let _ = app.emit("global-recording-retrying", serde_json::json!({}));
    }
    if let Err(err) = retry_recording(app.clone(), runtime, path, focused, paste_target_pid).await {
        eprintln!("[Harness:recording] retry last recording failed: {err}");
    }
}

/// Cancel in-flight global transcription (also triggered by Escape).
#[tauri::command(rename_all = "camelCase")]
pub async fn recording_cancel_global_transcription(
    app: AppHandle,
    runtime: State<'_, Arc<GlobalRecordingRuntime>>,
) -> Result<(), String> {
    let _guard = runtime.session_lock.lock().await;
    if !*runtime.transcribing.lock().await {
        return Ok(());
    }
    cancel_global_transcription_inner(&app, &runtime).await;
    Ok(())
}

/// Cancel active global recording or in-flight transcription (composer Cancel / Escape).
#[tauri::command(rename_all = "camelCase")]
pub async fn recording_cancel_global_session(
    app: AppHandle,
    runtime: State<'_, Arc<GlobalRecordingRuntime>>,
) -> Result<(), String> {
    cancel_active_recording(&app, &runtime).await;
    Ok(())
}

/// Stop an active global recording (composer checkmark while Fn is mirrored).
#[tauri::command(rename_all = "camelCase")]
pub async fn recording_stop_global_recording(
    app: AppHandle,
    runtime: State<'_, Arc<GlobalRecordingRuntime>>,
) -> Result<(), String> {
    let _guard = runtime.session_lock.lock().await;
    if *runtime.transcribing.lock().await {
        return Ok(());
    }
    let state = *runtime.fn_state.lock().await;
    if state.session != SessionMode::Recording {
        return Ok(());
    }
    *runtime.fn_state.lock().await = create_initial_fn_recording_state();
    run_recording_effects(
        &app,
        &runtime,
        vec![crate::recording::global_session::GlobalRecordingEffect::StopRecording { clarify: false }],
    )
    .await;
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub async fn e2e_inject_fn_event(
    runtime: State<'_, Arc<GlobalRecordingRuntime>>,
    app: AppHandle,
    phase: String,
    ms: Option<i64>,
) -> Result<(), String> {
    if !is_harness_e2e() {
        return Ok(());
    }
    let timestamp = ms.unwrap_or_else(|| chrono::Utc::now().timestamp_millis());
    dispatch_fn_edge(&app, &runtime, &phase, timestamp, false).await;
    Ok(())
}

pub async fn register_global_recording(
    app: AppHandle,
    runtime: Arc<GlobalRecordingRuntime>,
    chains: &WriteChains,
) {
    if !cfg!(target_os = "macos") && !is_harness_e2e() {
        eprintln!("Harness: global Fn recording is only available on macOS.");
        return;
    }

    let settings = get_settings(chains).await;
    let enabled = global_fn_hotkey_enabled(&settings);
    apply_global_fn_hotkey_setting(app, runtime, enabled).await;
}

pub fn init_global_recording_runtime(app_state: AppState) -> Arc<GlobalRecordingRuntime> {
    Arc::new(GlobalRecordingRuntime::new(app_state))
}
