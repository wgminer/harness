//! One long-lived `HarnessSpeech --serve` process that keeps Parakeet loaded.
//!
//! Spawning the helper per take meant loading the model every time: about 0.3 s
//! when CoreML's compiled-model cache is warm, and about 15 s when it isn't (after
//! a helper rebuild, an app update, or the OS clearing the cache). The service
//! loads once at launch, so takes only pay for inference.
//!
//! Protocol: one JSON object per line each way; see `Server.swift`. The helper
//! exits when its stdin closes, so it never outlives Harness.

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex as StdMutex};
use std::time::Duration;

use base64::Engine as _;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{mpsc, oneshot, watch, Mutex};
use uuid::Uuid;

use crate::recording::speech::{harness_speech_exe, helper_args, start_prepare, SpeechRunError};

/// First load can include CoreML's one-time compile.
const LOAD_TIMEOUT: Duration = Duration::from_secs(120);
/// A take's tail is at most one 11 s window; a stuck helper gets replaced.
const FINISH_TIMEOUT: Duration = Duration::from_secs(20);
/// How often captured audio is forwarded during a take.
const PUMP_INTERVAL: Duration = Duration::from_millis(200);

#[derive(Debug, Deserialize)]
struct Reply {
    id: String,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    partial: Option<String>,
}

type Pending = Arc<StdMutex<HashMap<String, oneshot::Sender<Reply>>>>;

struct Helper {
    stdin: ChildStdin,
    pending: Pending,
    alive: Arc<AtomicBool>,
    _child: Child,
}

static HELPER: Mutex<Option<Helper>> = Mutex::const_new(None);

/// Takes that asked for partial text, by take id.
static PARTIALS: LazyLock<StdMutex<HashMap<String, mpsc::UnboundedSender<String>>>> =
    LazyLock::new(|| StdMutex::new(HashMap::new()));

fn spawn_helper(exe: &Path) -> Result<Helper, String> {
    let mut child = Command::new(exe)
        .arg("--serve")
        .args(helper_args())
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("Could not start the speech helper: {e}"))?;
    let stdin = child.stdin.take().ok_or("Speech helper has no stdin.")?;
    let stdout = child.stdout.take().ok_or("Speech helper has no stdout.")?;

    let pending: Pending = Arc::new(StdMutex::new(HashMap::new()));
    let alive = Arc::new(AtomicBool::new(true));
    let (reader_pending, reader_alive) = (pending.clone(), alive.clone());
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(reply) = serde_json::from_str::<Reply>(&line) else { continue };
            // Partials share the take's id but never answer its finish request.
            if let Some(partial) = reply.partial {
                if let Some(tx) = PARTIALS.lock().unwrap().get(&reply.id) {
                    let _ = tx.send(partial);
                }
                continue;
            }
            if let Some(tx) = reader_pending.lock().unwrap().remove(&reply.id) {
                let _ = tx.send(reply);
            }
        }
        reader_alive.store(false, Ordering::SeqCst);
        // Dropping the senders fails every waiting request.
        reader_pending.lock().unwrap().clear();
    });

    Ok(Helper { stdin, pending, alive, _child: child })
}

/// Write one request line, starting the helper if it isn't running. With
/// `reply_id`, registers for the reply first so a fast answer isn't missed.
async fn write(request: &Value, reply_id: Option<&str>) -> Result<Option<oneshot::Receiver<Reply>>, String> {
    let mut guard = HELPER.lock().await;
    if !guard.as_ref().is_some_and(|h| h.alive.load(Ordering::SeqCst)) {
        *guard = Some(spawn_helper(&harness_speech_exe()?)?);
    }
    let helper = guard.as_mut().expect("helper just started");
    let rx = reply_id.map(|id| {
        let (tx, rx) = oneshot::channel();
        helper.pending.lock().unwrap().insert(id.to_string(), tx);
        rx
    });
    let mut line = serde_json::to_vec(request).map_err(|e| e.to_string())?;
    line.push(b'\n');
    if let Err(err) = helper.stdin.write_all(&line).await {
        *guard = None;
        return Err(format!("Speech helper stopped: {err}"));
    }
    Ok(rx)
}

/// Stop the helper; the next request starts a fresh one.
async fn restart() {
    *HELPER.lock().await = None;
}

async fn request(
    request: Value,
    id: &str,
    timeout: Duration,
    cancel: Option<&mut watch::Receiver<bool>>,
) -> Result<String, SpeechRunError> {
    let rx = write(&request, Some(id))
        .await
        .map_err(SpeechRunError::Failed)?
        .expect("reply registered");
    let wait = tokio::time::timeout(timeout, rx);
    let outcome = match cancel {
        Some(cancel) => tokio::select! {
            _ = cancel.changed() => return Err(SpeechRunError::Cancelled),
            r = wait => r,
        },
        None => wait.await,
    };
    let reply = match outcome {
        Ok(Ok(reply)) => reply,
        Ok(Err(_)) => return Err(SpeechRunError::Failed("Speech helper stopped.".into())),
        Err(_) => {
            restart().await;
            return Err(SpeechRunError::Failed("Speech helper stopped responding.".into()));
        }
    };
    match (reply.text, reply.error) {
        (Some(text), _) => Ok(text),
        (None, Some(_)) if reply.code.as_deref() == Some("modelsNotReady") => {
            Err(SpeechRunError::ModelsNotReady)
        }
        (None, Some(err)) => Err(SpeechRunError::Failed(err)),
        (None, None) => Ok(String::new()),
    }
}

fn note_models_missing(err: &SpeechRunError) {
    if matches!(err, SpeechRunError::ModelsNotReady) {
        if let Ok(exe) = harness_speech_exe() {
            start_prepare(&exe);
        }
    }
}

/// Load the model in the background so the next take only pays for inference.
pub fn warm() {
    tauri::async_runtime::spawn(async {
        let id = Uuid::new_v4().to_string();
        let req = json!({ "op": "load", "id": id });
        // A load reply carries `ok`, not `text`; both read as success here.
        if let Err(err) = request(req, &id, LOAD_TIMEOUT, None).await {
            note_models_missing(&err);
        }
    });
}

/// Transcribe a WAV on disk with the loaded model.
pub(crate) async fn transcribe_file(
    path: &Path,
    cancel: &mut watch::Receiver<bool>,
) -> Result<String, SpeechRunError> {
    let id = Uuid::new_v4().to_string();
    let req = json!({ "op": "file", "id": id, "path": path.to_string_lossy() });
    let result = request(req, &id, LOAD_TIMEOUT, Some(cancel)).await;
    if let Err(err) = &result {
        note_models_missing(err);
    }
    result
}

/// Transcribes a take while it's being recorded. Audio is forwarded every
/// 200 ms, so when the take stops only the last moment is left to process.
pub struct LiveTranscript {
    id: String,
    stop: watch::Sender<bool>,
    pump: tauri::async_runtime::JoinHandle<()>,
}

impl LiveTranscript {
    /// `samples` is the capture's mono buffer at `sample_rate`; it only grows.
    /// With `partials`, text-so-far arrives there while the take records.
    pub fn start(
        samples: Arc<StdMutex<Vec<f32>>>,
        sample_rate: u32,
        partials: Option<mpsc::UnboundedSender<String>>,
    ) -> Self {
        let id = Uuid::new_v4().to_string();
        let wants_partials = partials.is_some();
        if let Some(tx) = partials {
            PARTIALS.lock().unwrap().insert(id.clone(), tx);
        }
        let (stop, stop_rx) = watch::channel(false);
        let pump = tauri::async_runtime::spawn(pump(id.clone(), samples, sample_rate, wants_partials, stop_rx));
        Self { id, stop, pump }
    }

    /// Call after the capture has stopped: sends what's left, then waits for the text.
    pub(crate) async fn finish(self, cancel: &mut watch::Receiver<bool>) -> Result<String, SpeechRunError> {
        let _ = self.stop.send(true);
        let _ = self.pump.await;
        PARTIALS.lock().unwrap().remove(&self.id);
        let req = json!({ "op": "finish", "id": self.id });
        request(req, &self.id, FINISH_TIMEOUT, Some(cancel)).await
    }

    pub fn cancel(self) {
        let _ = self.stop.send(true);
        PARTIALS.lock().unwrap().remove(&self.id);
        let id = self.id;
        tauri::async_runtime::spawn(async move {
            let _ = write(&json!({ "op": "cancel", "id": id }), None).await;
        });
    }
}

async fn pump(
    id: String,
    samples: Arc<StdMutex<Vec<f32>>>,
    sample_rate: u32,
    partials: bool,
    mut stop: watch::Receiver<bool>,
) {
    let start = json!({ "op": "start", "id": id, "sampleRate": sample_rate, "partials": partials });
    if write(&start, None).await.is_err() {
        return;
    }
    let mut sent = 0usize;
    let mut tick = tokio::time::interval(PUMP_INTERVAL);
    loop {
        let stopping = tokio::select! {
            _ = tick.tick() => false,
            _ = stop.changed() => true,
        };
        let chunk: Vec<f32> = match samples.lock() {
            Ok(buf) if buf.len() > sent => buf[sent..].to_vec(),
            _ => Vec::new(),
        };
        sent += chunk.len();
        if !chunk.is_empty() {
            let pcm = base64::engine::general_purpose::STANDARD.encode(f32_le_bytes(&chunk));
            if write(&json!({ "op": "audio", "id": id, "pcm": pcm }), None).await.is_err() {
                return;
            }
        }
        if stopping {
            return;
        }
    }
}

fn f32_le_bytes(samples: &[f32]) -> Vec<u8> {
    samples.iter().flat_map(|s| s.to_le_bytes()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn samples_encode_little_endian() {
        assert_eq!(f32_le_bytes(&[1.0]), 1.0_f32.to_le_bytes().to_vec());
        assert_eq!(f32_le_bytes(&[0.5, -0.5]).len(), 8);
    }

    #[test]
    fn reply_parses_text_and_errors() {
        let ok: Reply = serde_json::from_str(r#"{"id":"a","text":"hi"}"#).unwrap();
        assert_eq!(ok.text.as_deref(), Some("hi"));
        let err: Reply =
            serde_json::from_str(r#"{"id":"b","error":"x","code":"modelsNotReady"}"#).unwrap();
        assert_eq!(err.code.as_deref(), Some("modelsNotReady"));
        let loaded: Reply = serde_json::from_str(r#"{"id":"c","ok":true}"#).unwrap();
        assert!(loaded.text.is_none() && loaded.error.is_none());
    }
}

