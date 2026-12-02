//! On-device transcription with Parakeet through the `HarnessSpeech` helper.
//!
//! The model needs a one-time download (about 450 MB), which runs in the
//! background (`HarnessSpeech --prepare`). It starts at launch, so a dictation
//! only waits on it on a brand-new install. Once it's on disk, the model stays
//! loaded in a long-lived helper (`speech_service`).

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tokio::process::Command as TokioCommand;
use uuid::Uuid;

use crate::dictation_timing::StepTimer;
use crate::paths::{get_speech_models_dir, resolve_bundled_resource};

pub const HARNESS_SPEECH_BINARY: &str = "HarnessSpeech";

const EXIT_EMPTY_TRANSCRIPT: i32 = 4;
const EXIT_AUDIO_NOT_READY: i32 = 5;
const EXIT_MODELS_NOT_READY: i32 = 6;

pub const MODEL_DOWNLOADING_MESSAGE: &str =
    "The speech model is still downloading. Try again in a minute.";

pub fn get_harness_speech_path() -> PathBuf {
    resolve_bundled_resource(HARNESS_SPEECH_BINARY)
        .unwrap_or_else(|| PathBuf::from("resources").join(HARNESS_SPEECH_BINARY))
}

pub fn harness_speech_exe() -> Result<PathBuf, String> {
    if !cfg!(target_os = "macos") {
        return Err("On-device speech transcription is only available on macOS.".into());
    }
    let exe = get_harness_speech_path();
    if !exe.exists() {
        return Err(format!(
            "HarnessSpeech helper not found at {}. Run npm run build:speech-helper (see BUILD.md).",
            exe.display()
        ));
    }
    Ok(exe)
}

/// Helper CLI args shared by every mode: where the model lives.
pub fn helper_args() -> Vec<String> {
    vec![
        "--models-dir".into(),
        get_speech_models_dir().to_string_lossy().into_owned(),
    ]
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    /// `ready` | `missing` | `downloading` | `failed`
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

enum PrepareState {
    Idle,
    Downloading,
    Failed(String),
}

static PREPARE: Mutex<PrepareState> = Mutex::new(PrepareState::Idle);

fn helper_command(exe: &Path, mode: &str) -> TokioCommand {
    let mut cmd = TokioCommand::new(exe);
    cmd.arg(mode)
        .args(helper_args())
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped());
    cmd
}

/// Whether the model is on disk, or being fetched right now.
pub async fn model_status(exe: &Path) -> ModelStatus {
    {
        let state = PREPARE.lock().unwrap();
        match &*state {
            PrepareState::Downloading => return ModelStatus { state: "downloading", error: None },
            PrepareState::Failed(err) => {
                return ModelStatus { state: "failed", error: Some(err.clone()) };
            }
            PrepareState::Idle => {}
        }
    }
    match helper_command(exe, "--check").output().await {
        Ok(out) if out.status.success() => ModelStatus { state: "ready", error: None },
        Ok(out) if out.status.code() == Some(EXIT_MODELS_NOT_READY) => {
            ModelStatus { state: "missing", error: None }
        }
        Ok(out) => ModelStatus {
            state: "failed",
            error: Some(String::from_utf8_lossy(&out.stderr).trim().to_string()),
        },
        Err(err) => ModelStatus { state: "failed", error: Some(err.to_string()) },
    }
}

/// Start the one-time download + compile in the background. No-op while one runs.
pub fn start_prepare(exe: &Path) {
    {
        let mut state = PREPARE.lock().unwrap();
        if matches!(*state, PrepareState::Downloading) {
            return;
        }
        *state = PrepareState::Downloading;
    }
    let mut cmd = helper_command(exe, "--prepare");
    tauri::async_runtime::spawn(async move {
        let next = match cmd.output().await {
            Ok(out) if out.status.success() => {
                crate::recording::speech_service::warm();
                PrepareState::Idle
            }
            Ok(out) => {
                let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                PrepareState::Failed(if stderr.is_empty() {
                    format!("Speech model download failed (exit {:?}).", out.status.code())
                } else {
                    stderr
                })
            }
            Err(err) => PrepareState::Failed(err.to_string()),
        };
        *PREPARE.lock().unwrap() = next;
    });
}

/// At launch: fetch the model if it isn't on disk yet, otherwise load it.
pub async fn prepare_or_warm() {
    let Ok(exe) = harness_speech_exe() else { return };
    match model_status(&exe).await.state {
        "missing" => start_prepare(&exe),
        "ready" => crate::recording::speech_service::warm(),
        _ => {}
    }
}

fn map_exit_code(code: Option<i32>, stderr: &str) -> String {
    let stderr = stderr.trim();
    match code {
        Some(EXIT_MODELS_NOT_READY) => MODEL_DOWNLOADING_MESSAGE.into(),
        _ if !stderr.is_empty() => stderr.to_string(),
        Some(EXIT_EMPTY_TRANSCRIPT) => "No speech was detected in the recording.".into(),
        Some(EXIT_AUDIO_NOT_READY) => {
            "The recording file is not ready yet. Try again in a moment.".into()
        }
        other => format!("Speech transcription failed (exit {:?}).", other),
    }
}

pub(crate) enum SpeechRunError {
    Cancelled,
    /// The model is not on disk yet (helper exit 6).
    ModelsNotReady,
    Failed(String),
}

impl From<SpeechRunError> for String {
    fn from(err: SpeechRunError) -> String {
        match err {
            SpeechRunError::Cancelled => "Transcription cancelled.".into(),
            SpeechRunError::ModelsNotReady => MODEL_DOWNLOADING_MESSAGE.into(),
            SpeechRunError::Failed(message) => message,
        }
    }
}

async fn run_helper(
    exe: &Path,
    wav_path: &Path,
    cancel: &mut tokio::sync::watch::Receiver<bool>,
) -> Result<String, SpeechRunError> {
    let child = TokioCommand::new(exe)
        .arg(wav_path)
        .args(helper_args())
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| SpeechRunError::Failed(e.to_string()))?;

    let output = tokio::select! {
        _ = cancel.changed() => return Err(SpeechRunError::Cancelled),
        result = child.wait_with_output() => result.map_err(|e| SpeechRunError::Failed(e.to_string()))?,
    };

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    match output.status.code() {
        Some(EXIT_EMPTY_TRANSCRIPT) => Ok(String::new()),
        Some(EXIT_MODELS_NOT_READY) => Err(SpeechRunError::ModelsNotReady),
        Some(0) if !stdout.is_empty() => Ok(stdout),
        Some(0) => Err(SpeechRunError::Failed(if stderr.trim().is_empty() {
            "Speech transcription returned no transcript.".into()
        } else {
            stderr.trim().to_string()
        })),
        code => Err(SpeechRunError::Failed(map_exit_code(code, &stderr))),
    }
}

/// Transcribe a WAV on device. Starts the model download when it's missing.
pub async fn transcribe_wav(
    audio: &[u8],
    cancel: &mut tokio::sync::watch::Receiver<bool>,
) -> Result<String, String> {
    let exe = harness_speech_exe()?;
    let wav_path = std::env::temp_dir().join(format!("harness-speech-{}.wav", Uuid::new_v4()));
    tokio::fs::write(&wav_path, audio).await.map_err(|e| e.to_string())?;

    let timer = StepTimer::start("Transcribe", "Parakeet");
    let mut result = crate::recording::speech_service::transcribe_file(&wav_path, cancel).await;
    if let Err(SpeechRunError::Failed(err)) = &result {
        eprintln!("Speech service failed; running the helper once instead. {err}");
        result = run_helper(&exe, &wav_path, cancel).await;
    }
    match &result {
        Ok(_) => timer.ok(),
        Err(SpeechRunError::Cancelled) => timer.cancelled(),
        Err(SpeechRunError::ModelsNotReady) => start_prepare(&exe),
        Err(SpeechRunError::Failed(_)) => {}
    }

    let _ = tokio::fs::remove_file(&wav_path).await;
    result.map_err(String::from)
}

/// Transcribe a finished take: the live transcript when there is one, else the WAV.
pub async fn transcribe_take(
    audio: &[u8],
    live: Option<crate::recording::speech_service::LiveTranscript>,
    cancel: &mut tokio::sync::watch::Receiver<bool>,
) -> Result<String, String> {
    let Some(live) = live else {
        return transcribe_wav(audio, cancel).await;
    };
    let timer = StepTimer::start("Transcribe", "Parakeet, live");
    match live.finish(cancel).await {
        Ok(text) if !text.trim().is_empty() => {
            timer.ok();
            Ok(text)
        }
        Err(SpeechRunError::Cancelled) => {
            timer.cancelled();
            Err(SpeechRunError::Cancelled.into())
        }
        // Empty or failed live text: the full recording is the source of truth.
        _ => {
            drop(timer);
            transcribe_wav(audio, cancel).await
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_model_reads_as_downloading() {
        assert_eq!(map_exit_code(Some(EXIT_MODELS_NOT_READY), "anything"), MODEL_DOWNLOADING_MESSAGE);
    }

    #[test]
    fn helper_stderr_wins_over_generic_messages() {
        assert_eq!(map_exit_code(Some(1), " Boom \n"), "Boom");
        assert_eq!(
            map_exit_code(Some(EXIT_EMPTY_TRANSCRIPT), ""),
            "No speech was detected in the recording."
        );
        assert_eq!(map_exit_code(Some(9), ""), "Speech transcription failed (exit Some(9)).");
    }
}
