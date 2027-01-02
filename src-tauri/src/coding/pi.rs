//! One coding turn through Pi (`pi --mode rpc`), confined by `sandbox`.
//!
//! Pi owns the agent loop, the tools, and the model's history. Harness sends the
//! prompt and reads Pi's JSONL events. One child process per turn, resumed by session id.

use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio_util::sync::CancellationToken;

use super::sandbox::{Sandbox, SEARCH_DIRS};

/// How long Pi gets to wind down after an abort before the child is killed.
const ABORT_GRACE: Duration = Duration::from_millis(if cfg!(test) { 1500 } else { 5000 });

#[derive(Debug, PartialEq)]
pub(super) enum PiEvent {
    Text(String),
    Reasoning(String),
    /// A finished tool call.
    Tool { name: String, payload: Value },
    /// A dialog from a Pi extension that needs an answer before Pi continues.
    Dialog { id: String },
    /// Pi has no more automatic work for this prompt.
    Settled { error: Option<String> },
}

/// Folds Pi's session events into the pieces a session renders.
#[derive(Default)]
pub(super) struct PiTurnState {
    has_text: bool,
    break_pending: bool,
    tool_args: HashMap<String, Value>,
    last_error: Option<String>,
}

impl PiTurnState {
    pub fn apply(&mut self, record: &Value) -> Vec<PiEvent> {
        let str_at = |key: &str| record.get(key).and_then(|v| v.as_str()).unwrap_or("");
        match str_at("type") {
            "message_start" => {
                if message_role(record) == "assistant" {
                    // Text after a tool round reads as a new paragraph, not a run-on.
                    self.break_pending = self.has_text;
                    self.last_error = None;
                }
                Vec::new()
            }
            "message_update" => {
                let Some(event) = record.get("assistantMessageEvent") else {
                    return Vec::new();
                };
                let delta = event.get("delta").and_then(|v| v.as_str()).unwrap_or("");
                if delta.is_empty() {
                    return Vec::new();
                }
                match event.get("type").and_then(|v| v.as_str()) {
                    Some("text_delta") => {
                        let mut out = Vec::new();
                        if self.break_pending {
                            self.break_pending = false;
                            out.push(PiEvent::Text("\n\n".into()));
                        }
                        self.has_text = true;
                        out.push(PiEvent::Text(delta.to_string()));
                        out
                    }
                    Some("thinking_delta") => vec![PiEvent::Reasoning(delta.to_string())],
                    _ => Vec::new(),
                }
            }
            "message_end" => {
                let message = record.get("message");
                let stop = message
                    .and_then(|m| m.get("stopReason"))
                    .and_then(|v| v.as_str());
                if message_role(record) == "assistant" && stop == Some("error") {
                    let detail = message
                        .and_then(|m| m.get("errorMessage"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("The model request failed.");
                    self.last_error = Some(detail.to_string());
                }
                Vec::new()
            }
            "tool_execution_start" => {
                if let Some(args) = record.get("args") {
                    self.tool_args
                        .insert(str_at("toolCallId").to_string(), args.clone());
                }
                Vec::new()
            }
            "tool_execution_end" => {
                let args = self
                    .tool_args
                    .remove(str_at("toolCallId"))
                    .unwrap_or_else(|| json!({}));
                vec![PiEvent::Tool {
                    name: str_at("toolName").to_string(),
                    payload: tool_payload(&args, record),
                }]
            }
            "response" => {
                let failed = record.get("success").and_then(|v| v.as_bool()) == Some(false);
                if failed && str_at("command") == "prompt" {
                    let detail = match str_at("error") {
                        "" => "Pi rejected the prompt.",
                        other => other,
                    };
                    return vec![PiEvent::Settled {
                        error: Some(detail.to_string()),
                    }];
                }
                Vec::new()
            }
            "extension_ui_request" => {
                let is_dialog = matches!(str_at("method"), "select" | "confirm" | "input" | "editor");
                match (is_dialog, str_at("id")) {
                    (true, id) if !id.is_empty() => vec![PiEvent::Dialog { id: id.to_string() }],
                    _ => Vec::new(),
                }
            }
            "agent_settled" => vec![PiEvent::Settled {
                error: self.last_error.take(),
            }],
            _ => Vec::new(),
        }
    }
}

fn message_role(record: &Value) -> &str {
    record
        .get("message")
        .and_then(|m| m.get("role"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
}

fn tool_payload(args: &Value, end: &Value) -> Value {
    let mut payload = serde_json::Map::new();
    for key in ["path", "command", "pattern"] {
        if let Some(value) = args.get(key).and_then(|v| v.as_str()) {
            payload.insert(key.into(), json!(value));
        }
    }
    if end.get("isError").and_then(|v| v.as_bool()) == Some(true) {
        payload.insert("isError".into(), json!(true));
    }
    Value::Object(payload)
}

/// `HARNESS_PI_BIN` wins; otherwise the first `pi` in the folders the sandbox can read.
pub fn find_pi_binary() -> Option<PathBuf> {
    if let Some(explicit) = std::env::var_os("HARNESS_PI_BIN") {
        let path = PathBuf::from(explicit);
        return path.is_file().then_some(path);
    }
    SEARCH_DIRS
        .iter()
        .map(|dir| PathBuf::from(dir).join("pi"))
        .find(|candidate| candidate.is_file())
}

pub(super) struct PiTurn<'a> {
    pub binary: PathBuf,
    pub sandbox: &'a Sandbox,
    pub session_id: &'a str,
    pub prompt: &'a str,
    /// Pi's name for the provider. Without it, Pi may match the model to another one.
    pub provider: &'static str,
    pub model: &'a str,
    pub key_env: &'static str,
    pub api_key: String,
}

/// Pi only resumes a conversation in the folder it started in, and otherwise begins an empty one.
/// After a folder change, point the saved conversation at the new folder so the agent remembers it.
fn move_history(sandbox: &Sandbox, session_id: &str) -> Result<(), String> {
    let dir = sandbox.run_dir.join("sessions");
    let header = |path: &Path| -> Option<(Value, String)> {
        let raw = std::fs::read_to_string(path).ok()?;
        let (first, rest) = raw.split_once('\n')?;
        let header: Value = serde_json::from_str(first).ok()?;
        (header["type"] == "session" && header["id"] == session_id).then(|| (header, rest.to_string()))
    };
    let newest = std::fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        // The agent can write here; a link could point at a file it may not read.
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "jsonl"))
        // Names start with the time the conversation began.
        .max();
    let Some((path, (mut header, rest))) = newest.and_then(|path| header(&path).map(|found| (path, found))) else {
        return Ok(());
    };
    let workspace = json!(sandbox.workspace);
    if header["cwd"] == workspace {
        return Ok(());
    }
    header["cwd"] = workspace;
    let write = || -> std::io::Result<()> {
        let mut file = tempfile::NamedTempFile::new_in(&dir)?;
        write!(file, "{header}\n{rest}")?;
        file.persist(&path)?;
        Ok(())
    };
    write().map_err(|e| format!("Could not bring the conversation to the new folder: {e}"))
}

/// Run one prompt and report its events. A stopped turn ends without an error.
pub(super) async fn run_turn(
    turn: PiTurn<'_>,
    mut on_event: impl FnMut(PiEvent),
    cancel: &CancellationToken,
) -> Result<(), String> {
    move_history(turn.sandbox, turn.session_id)?;
    let run_dir = &turn.sandbox.run_dir;
    let mut cmd = turn.sandbox.command(&turn.binary)?;
    cmd.args(["--mode", "rpc", "--no-approve"])
        .arg("--session-dir")
        .arg(run_dir.join("sessions"))
        .args(["--session-id", turn.session_id])
        .args(["--provider", turn.provider, "--model", turn.model])
        .env("PI_CODING_AGENT_DIR", run_dir.join("agent"))
        .env("PI_SKIP_VERSION_CHECK", "1")
        .env("PI_TELEMETRY", "0")
        .env(turn.key_env, &turn.api_key)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = cmd.spawn().map_err(|e| format!("Could not start Pi: {e}"))?;
    let mut stdin = child.stdin.take();
    let stdout = child.stdout.take().expect("piped stdout");
    let mut stderr = child.stderr.take().expect("piped stderr");
    let stderr_task = tokio::spawn(async move {
        let mut raw = Vec::new();
        let _ = stderr.read_to_end(&mut raw).await;
        String::from_utf8_lossy(&raw).into_owned()
    });

    // A failed write means Pi already exited; the read loop below reports why.
    let prompt = json!({ "id": "prompt", "type": "prompt", "message": turn.prompt });
    let _ = send_record(&mut stdin, &prompt).await;

    let mut state = PiTurnState::default();
    let mut outcome: Option<Option<String>> = None;
    let mut abort_deadline: Option<tokio::time::Instant> = None;
    // Split on LF only; Pi's JSON strings may hold other Unicode line separators.
    let mut records = BufReader::new(stdout).split(b'\n');

    while outcome.is_none() {
        let deadline = abort_deadline.unwrap_or_else(|| tokio::time::Instant::now() + ABORT_GRACE);
        tokio::select! {
            _ = cancel.cancelled(), if abort_deadline.is_none() => {
                let _ = send_record(&mut stdin, &json!({ "type": "abort" })).await;
                abort_deadline = Some(tokio::time::Instant::now() + ABORT_GRACE);
            }
            _ = tokio::time::sleep_until(deadline), if abort_deadline.is_some() => break,
            next = records.next_segment() => {
                let Ok(Some(raw)) = next else { break };
                let Ok(record) = serde_json::from_slice::<Value>(&raw) else { continue };
                for event in state.apply(&record) {
                    match event {
                        PiEvent::Dialog { id } => {
                            // There is no approval UI; decline so Pi never hangs.
                            let reply = json!({ "type": "extension_ui_response", "id": id, "cancelled": true });
                            let _ = send_record(&mut stdin, &reply).await;
                        }
                        PiEvent::Settled { error } => outcome = Some(error),
                        event => on_event(event),
                    }
                }
            }
        }
    }

    // Closing stdin asks Pi to shut down in an orderly way.
    drop(stdin);
    let unresponsive = outcome.is_none() && abort_deadline.is_some();
    if unresponsive || tokio::time::timeout(ABORT_GRACE, child.wait()).await.is_err() {
        let _ = child.kill().await;
    }

    if cancel.is_cancelled() {
        return Ok(());
    }
    match outcome {
        Some(None) => Ok(()),
        Some(Some(error)) => Err(error),
        None => {
            // A process the agent left running can hold stderr open, so don't wait on it long.
            let stderr_text = match tokio::time::timeout(Duration::from_secs(1), stderr_task).await {
                Ok(Ok(text)) => text,
                _ => String::new(),
            };
            let detail: String = {
                let trimmed = stderr_text.trim();
                let skip = trimmed.chars().count().saturating_sub(600);
                trimmed.chars().skip(skip).collect()
            };
            Err(if detail.is_empty() {
                "Pi exited before finishing.".into()
            } else {
                format!("Pi exited before finishing: {detail}")
            })
        }
    }
}

async fn send_record(stdin: &mut Option<tokio::process::ChildStdin>, record: &Value) -> std::io::Result<()> {
    let Some(pipe) = stdin.as_mut() else {
        return Ok(());
    };
    let mut line = record.to_string();
    line.push('\n');
    pipe.write_all(line.as_bytes()).await?;
    pipe.flush().await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn apply_all(records: &[Value]) -> Vec<PiEvent> {
        let mut state = PiTurnState::default();
        records.iter().flat_map(|r| state.apply(r)).collect()
    }

    fn text_delta(delta: &str) -> Value {
        json!({
            "type": "message_update",
            "assistantMessageEvent": { "type": "text_delta", "contentIndex": 0, "delta": delta }
        })
    }

    fn assistant_start() -> Value {
        json!({ "type": "message_start", "message": { "role": "assistant", "content": [] } })
    }

    #[test]
    fn streams_text_and_thinking_deltas() {
        let events = apply_all(&[
            assistant_start(),
            json!({
                "type": "message_update",
                "assistantMessageEvent": { "type": "thinking_delta", "contentIndex": 0, "delta": "hm" }
            }),
            text_delta("Hello "),
            text_delta("there"),
        ]);
        assert_eq!(
            events,
            vec![
                PiEvent::Reasoning("hm".into()),
                PiEvent::Text("Hello ".into()),
                PiEvent::Text("there".into()),
            ]
        );
    }

    #[test]
    fn separates_text_written_after_a_tool_round() {
        let events = apply_all(&[
            assistant_start(),
            text_delta("Reading."),
            assistant_start(),
            text_delta("Done."),
        ]);
        assert_eq!(
            events,
            vec![
                PiEvent::Text("Reading.".into()),
                PiEvent::Text("\n\n".into()),
                PiEvent::Text("Done.".into()),
            ]
        );
    }

    #[test]
    fn reports_a_finished_tool_with_what_it_acted_on() {
        let events = apply_all(&[
            json!({
                "type": "tool_execution_start",
                "toolCallId": "call_1",
                "toolName": "bash",
                "args": { "command": "npm test" }
            }),
            json!({ "type": "tool_execution_end", "toolCallId": "call_1", "toolName": "bash", "isError": true }),
        ]);
        assert_eq!(
            events,
            vec![PiEvent::Tool {
                name: "bash".into(),
                payload: json!({ "command": "npm test", "isError": true }),
            }]
        );
    }

    #[test]
    fn settles_with_the_error_only_when_no_retry_recovered() {
        let failed = json!({
            "type": "message_end",
            "message": { "role": "assistant", "stopReason": "error", "errorMessage": "401" }
        });
        let settled = json!({ "type": "agent_settled", "aborted": false });

        let events = apply_all(&[assistant_start(), failed.clone(), settled.clone()]);
        assert_eq!(events, vec![PiEvent::Settled { error: Some("401".into()) }]);

        let recovered = apply_all(&[
            assistant_start(),
            failed,
            assistant_start(),
            text_delta("ok"),
            settled,
        ]);
        assert_eq!(
            recovered,
            vec![PiEvent::Text("ok".into()), PiEvent::Settled { error: None }]
        );
    }

    #[test]
    fn rejected_prompt_settles_with_its_error() {
        let events = apply_all(&[json!({
            "id": "prompt",
            "type": "response",
            "command": "prompt",
            "success": false,
            "error": "No model selected"
        })]);
        assert_eq!(
            events,
            vec![PiEvent::Settled { error: Some("No model selected".into()) }]
        );
    }

    #[test]
    fn only_blocking_dialogs_need_an_answer() {
        let events = apply_all(&[
            json!({ "type": "extension_ui_request", "id": "a", "method": "notify" }),
            json!({ "type": "extension_ui_request", "id": "b", "method": "confirm" }),
        ]);
        assert_eq!(events, vec![PiEvent::Dialog { id: "b".into() }]);
    }
}
