//! Code sessions: one agent, one model, one folder. Several can run at once.
//!
//! Sessions stay on this Mac (`.harness/code/`, outside the sync scope), because
//! the folders they work in do.

mod pi;
mod sandbox;
mod workspace;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use crate::llm::ProviderKind;
use crate::memory::ToolCallRecord;

pub use pi::find_pi_binary;
use pi::{PiEvent, PiTurn};
use sandbox::{check_workspace, Sandbox};
pub use workspace::Workspace;

/// Custom address the preview loads from: `harness-code://<session id>/<path>`.
pub const PREVIEW_SCHEME: &str = "harness-code";
const NEW_TITLE: &str = "New code session";
const MAX_TITLE_CHARS: usize = 48;
const PI_MISSING: &str =
    "Pi is not installed. Run `npm install -g @earendil-works/pi-coding-agent`, then try again.";

const AGENT_NOTE: &str = "\n\n# Where you are running\n\nYou are running inside Harness, a Mac app. \
A sandbox lets you write only in the current folder and $TMPDIR, and blocks reading the rest of the home folder. \
\"Operation not permitted\" outside this folder is that sandbox: work within it, and say so if it stops the task. \
You cannot push to git remotes over SSH. Processes you leave running may be stopped when your turn ends. \
The person sees a preview of HTML pages and images in this folder, opened as files with no server, \
so prefer relative links and pages that work without a build when that suits the task.\n";

const OWN_SOURCE_NOTE: &str = "\n\n# You are editing the app you run in\n\n\
This is Harness Dev, running from its own source code. In that checkout the sandbox lets you change only `.css` files \
under `src/renderer`, because other edits restart or break the app and end your turn. That also rules out git commits, \
and the agent board there. If the task needs other files, don't work around it: say which changes are needed \
and that they have to be made from another app.\n";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeMessage {
    pub id: String,
    pub role: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub reasoning: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tool_calls: Vec<ToolCallRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TurnOutcome {
    Finished,
    Failed,
    Stopped,
    /// Harness quit during the turn.
    Interrupted,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnEnd {
    pub outcome: TurnOutcome,
    pub ended_at: i64,
}

impl TurnEnd {
    fn now(outcome: TurnOutcome) -> Option<Self> {
        Some(Self { outcome, ended_at: now_ms() })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeSession {
    pub id: String,
    pub title: String,
    pub created_at: i64,
    /// The agent's workspace; changes only between turns.
    pub folder: Option<String>,
    pub model: String,
    pub messages: Vec<CodeMessage>,
    #[serde(default, skip_deserializing)]
    pub working: bool,
    /// How the latest turn ended; none while one is running.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_turn: Option<TurnEnd>,
}

#[derive(Default)]
struct Inner {
    sessions: HashMap<String, CodeSession>,
    runs: HashMap<String, CancellationToken>,
    quitting: bool,
}

type Emit = Arc<dyn Fn(&str, Value) + Send + Sync>;

#[derive(Clone)]
pub struct CodeController {
    root: PathBuf,
    home: PathBuf,
    own_source: Option<PathBuf>,
    emit: Emit,
    inner: Arc<Mutex<Inner>>,
}

/// Pi's name for a provider and the variable it reads the key from.
fn pi_provider(kind: ProviderKind) -> Option<(&'static str, &'static str)> {
    match kind {
        ProviderKind::OpenAi => Some(("openai", "OPENAI_API_KEY")),
        ProviderKind::Claude => Some(("anthropic", "ANTHROPIC_API_KEY")),
        ProviderKind::Google => Some(("google", "GEMINI_API_KEY")),
        ProviderKind::Local => None,
    }
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn title_from_prompt(prompt: &str) -> String {
    let line = prompt.trim().lines().next().unwrap_or(NEW_TITLE);
    if line.chars().count() <= MAX_TITLE_CHARS {
        return line.to_string();
    }
    let cut: String = line.chars().take(MAX_TITLE_CHARS - 1).collect();
    format!("{}…", cut.trim_end())
}

impl CodeController {
    /// `root` holds the saved sessions. Every session on disk is loaded.
    pub fn new(root: PathBuf, home: PathBuf, emit: Emit) -> Self {
        let mut inner = Inner::default();
        let mut interrupted = Vec::new();
        for entry in std::fs::read_dir(root.join("sessions")).into_iter().flatten().flatten() {
            let Ok(raw) = std::fs::read_to_string(entry.path()) else { continue };
            let Ok(saved) = serde_json::from_str::<Value>(&raw) else { continue };
            let was_working = saved["working"] == true;
            let Ok(mut session) = serde_json::from_value::<CodeSession>(saved) else { continue };
            // The app quit during this reply.
            if let Some(last) = session.messages.last_mut() {
                if last.role == "assistant" && last.content.is_empty() {
                    last.content = "Stopped.".into();
                }
            }
            if was_working {
                session.last_turn = TurnEnd::now(TurnOutcome::Interrupted);
                interrupted.push(session.clone());
            }
            inner.sessions.insert(session.id.clone(), session);
        }
        let controller = Self { root, home, own_source: None, emit, inner: Arc::new(Mutex::new(inner)) };
        // Saved so the next launch doesn't count the same turn as interrupted again.
        for session in &interrupted {
            let _ = controller.save(session);
        }
        controller
    }

    /// Limits agents to styles in the checkout this app is running from.
    pub fn with_own_source(mut self, own_source: Option<PathBuf>) -> Self {
        self.own_source = own_source;
        self
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn run_dir(&self, id: &str) -> PathBuf {
        self.root.join("runs").join(id)
    }

    /// Called with the lock held, so saves land in order.
    fn save(&self, session: &CodeSession) -> Result<(), String> {
        let dir = self.root.join("sessions");
        let write = || -> std::io::Result<()> {
            std::fs::create_dir_all(&dir)?;
            let mut file = tempfile::NamedTempFile::new_in(&dir)?;
            serde_json::to_writer(&mut file, session)?;
            file.persist(dir.join(format!("{}.json", session.id)))?;
            Ok(())
        };
        write().map_err(|e| format!("Could not save this session: {e}"))
    }

    /// Changes a session, and saves and announces it. Errors if it was deleted.
    fn change(
        &self,
        id: &str,
        edit: impl FnOnce(&mut CodeSession) -> Result<(), String>,
    ) -> Result<CodeSession, String> {
        let mut inner = self.lock();
        let session = inner.sessions.get_mut(id).ok_or("This session was deleted.")?;
        edit(session)?;
        self.save(session)?;
        let session = session.clone();
        // Sent with the lock held, so a stream event can't overtake an older snapshot.
        (self.emit)("code-changed", json!(session));
        Ok(session)
    }

    fn get(&self, id: &str) -> Result<CodeSession, String> {
        self.lock().sessions.get(id).cloned().ok_or_else(|| "This session was deleted.".into())
    }

    fn sandbox(&self, session: &CodeSession) -> Result<Sandbox, String> {
        let folder = session.folder.as_deref().ok_or("Choose a folder first.")?;
        Sandbox::new(Path::new(folder), &self.run_dir(&session.id), &self.home, self.own_source.clone())
    }

    pub fn list(&self) -> Vec<CodeSession> {
        let mut sessions: Vec<_> = self.lock().sessions.values().cloned().collect();
        sessions.sort_by_key(|s| std::cmp::Reverse(s.created_at));
        sessions
    }

    /// A new session starts with the last one's folder and model.
    pub fn create(&self) -> Result<CodeSession, String> {
        let previous = self.list().into_iter().next();
        let session = CodeSession {
            id: uuid::Uuid::new_v4().to_string(),
            title: NEW_TITLE.into(),
            created_at: now_ms(),
            folder: previous
                .as_ref()
                .and_then(|s| s.folder.clone())
                .filter(|folder| check_workspace(Path::new(folder), &self.home).is_ok()),
            model: previous
                .map(|s| s.model)
                .filter(|model| crate::llm::hosted_provider_for_model(model).is_some())
                .unwrap_or_else(|| crate::llm::contract_models(ProviderKind::Claude).0.to_string()),
            messages: Vec::new(),
            working: false,
            last_turn: None,
        };
        let mut inner = self.lock();
        self.save(&session)?;
        inner.sessions.insert(session.id.clone(), session.clone());
        Ok(session)
    }

    /// Only for a folder the person picked in the system dialog or `use_folder`.
    pub fn set_folder(&self, id: &str, folder: &Path) -> Result<CodeSession, String> {
        let folder = check_workspace(folder, &self.home)?;
        let folder = folder.to_str().ok_or("This folder's name cannot be used.")?.to_string();
        self.change(id, |session| {
            if session.working {
                return Err("Stop the reply before changing folders.".into());
            }
            session.folder = Some(folder);
            Ok(())
        })
    }

    /// A folder another session already has, so the renderer cannot name a new one.
    pub fn use_folder(&self, id: &str, folder: &str) -> Result<CodeSession, String> {
        if !self.lock().sessions.values().any(|s| s.folder.as_deref() == Some(folder)) {
            return Err("Choose this folder from the dialog first.".into());
        }
        self.set_folder(id, Path::new(folder))
    }

    pub fn set_model(&self, id: &str, model: &str) -> Result<CodeSession, String> {
        if crate::llm::hosted_provider_for_model(model).is_none() {
            return Err(format!("{model} is not available for code sessions."));
        }
        self.change(id, |session| {
            session.model = model.to_string();
            Ok(())
        })
    }

    pub async fn workspace(&self, id: &str) -> Result<Workspace, String> {
        let session = self.get(id)?;
        if session.folder.is_none() {
            return Ok(Workspace::default());
        }
        Ok(workspace::read_workspace(&self.sandbox(&session)?).await)
    }

    fn folder(&self, id: &str) -> Option<PathBuf> {
        let folder = self.lock().sessions.get(id)?.folder.clone()?;
        check_workspace(Path::new(&folder), &self.home).ok()
    }

    pub fn preview_file(&self, id: &str, path: &str) -> Option<(Vec<u8>, &'static str)> {
        workspace::preview_file(&self.folder(id)?, path)
    }

    pub fn openable_file(&self, id: &str, path: &str) -> Option<PathBuf> {
        workspace::openable_file(&self.folder(id)?, path)
    }

    pub fn stop(&self, id: &str) {
        if let Some(run) = self.lock().runs.get(id) {
            run.cancel();
        }
    }

    pub fn stop_all(&self) {
        let mut inner = self.lock();
        inner.quitting = true;
        inner.runs.values().for_each(CancellationToken::cancel);
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        let mut inner = self.lock();
        if inner.sessions.remove(id).is_none() {
            return Ok(());
        }
        match std::fs::remove_file(self.root.join("sessions").join(format!("{id}.json"))) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
        match inner.runs.get(id) {
            // The run removes its own folder when it ends.
            Some(run) => run.cancel(),
            None => drop(std::fs::remove_dir_all(self.run_dir(id))),
        }
        Ok(())
    }

    /// Starts a turn and returns once it is under way.
    pub fn send(&self, id: &str, prompt: &str) -> Result<(), String> {
        let model = self.get(id)?.model;
        let kind = crate::llm::hosted_provider_for_model(&model)
            .ok_or_else(|| format!("{model} is no longer available. Pick another model."))?;
        let api_key = crate::credentials::resolve_provider_api_key(kind);
        if api_key.is_empty() {
            return Err(format!("{} Add it in Settings.", crate::llm::missing_key_message(kind)));
        }
        let binary = find_pi_binary().ok_or(PI_MISSING)?;
        self.start(id, prompt, binary, kind, api_key)
    }

    fn start(&self, id: &str, prompt: &str, binary: PathBuf, kind: ProviderKind, api_key: String) -> Result<(), String> {
        let prompt = prompt.trim().to_string();
        if prompt.is_empty() {
            return Err("Write a message first.".into());
        }
        let (provider, key_env) = pi_provider(kind).ok_or("Local models can't run code sessions yet.")?;
        let cancel = CancellationToken::new();
        let (session, sandbox) = {
            let mut inner = self.lock();
            if inner.runs.contains_key(id) {
                return Err("This session is already working.".into());
            }
            let session = inner.sessions.get_mut(id).ok_or("This session was deleted.")?;
            // Keep folder changes from racing with the sandbox's workspace selection.
            let sandbox = self.sandbox(session)?;
            write_agent_config(&sandbox, &self.home)?;
            let mut next = session.clone();
            if next.messages.is_empty() {
                next.title = title_from_prompt(&prompt);
            }
            next.working = true;
            next.last_turn = None;
            let message = |role: &str, content: String, model: Option<String>| CodeMessage {
                id: uuid::Uuid::new_v4().to_string(),
                role: role.into(),
                content,
                reasoning: String::new(),
                tool_calls: Vec::new(),
                model,
                timestamp: now_ms(),
            };
            next.messages.push(message("user", prompt.clone(), None));
            next.messages.push(message("assistant", String::new(), Some(next.model.clone())));
            self.save(&next)?;
            *session = next.clone();
            inner.runs.insert(id.to_string(), cancel.clone());
            (self.emit)("code-changed", json!(next));
            (next, sandbox)
        };

        let controller = self.clone();
        tauri::async_runtime::spawn(async move {
            let turn = PiTurn {
                binary,
                sandbox: &sandbox,
                session_id: &session.id,
                prompt: &prompt,
                provider,
                model: &session.model,
                key_env,
                api_key,
            };
            let workspace = sandbox.workspace.clone();
            let result = pi::run_turn(turn, |event| controller.apply(&session.id, &workspace, event), &cancel).await;
            controller.finish(&session.id, result.err(), cancel.is_cancelled());
        });
        Ok(())
    }

    fn apply(&self, id: &str, workspace: &Path, event: PiEvent) {
        let mut inner = self.lock();
        let Some(session) = inner.sessions.get_mut(id) else { return };
        let Some(reply) = session.messages.last_mut() else { return };
        let update = match event {
            PiEvent::Text(chunk) => {
                reply.content.push_str(&chunk);
                json!({ "sessionId": id, "text": chunk })
            }
            PiEvent::Reasoning(chunk) => {
                reply.reasoning.push_str(&chunk);
                json!({ "sessionId": id, "reasoning": chunk })
            }
            PiEvent::Tool { name, mut payload } => {
                let relative = payload["path"]
                    .as_str()
                    .and_then(|path| Path::new(path).strip_prefix(workspace).ok())
                    .map(|path| path.to_string_lossy().into_owned());
                if let Some(path) = relative {
                    payload["path"] = json!(path);
                }
                let call = ToolCallRecord { tool_name: name, payload: Some(payload) };
                reply.tool_calls.push(call.clone());
                let _ = self.save(session);
                json!({ "sessionId": id, "toolCall": call })
            }
            PiEvent::Dialog { .. } | PiEvent::Settled { .. } => return,
        };
        (self.emit)("code-stream", update);
    }

    fn finish(&self, id: &str, error: Option<String>, cancelled: bool) {
        let mut inner = self.lock();
        let outcome = match (&error, cancelled) {
            (_, true) if inner.quitting => TurnOutcome::Interrupted,
            (_, true) => TurnOutcome::Stopped,
            (Some(_), false) => TurnOutcome::Failed,
            (None, false) => TurnOutcome::Finished,
        };
        inner.runs.remove(id);
        let Some(session) = inner.sessions.get_mut(id) else {
            drop(inner);
            let _ = std::fs::remove_dir_all(self.run_dir(id));
            return;
        };
        session.working = false;
        session.last_turn = TurnEnd::now(outcome);
        if let Some(reply) = session.messages.last_mut() {
            if let Some(error) = error {
                let gap = if reply.content.is_empty() { "" } else { "\n\n" };
                reply.content.push_str(&format!("{gap}Something went wrong: {error}"));
            } else if reply.content.is_empty() {
                reply.content = "Stopped.".into();
            }
        }
        let _ = self.save(session);
        (self.emit)("code-changed", json!(session));
    }
}

/// Rewritten every turn, so edits to the rules apply and the agent can't leave settings behind.
fn write_agent_config(sandbox: &Sandbox, home: &Path) -> Result<(), String> {
    let agent = sandbox.run_dir.join("agent");
    let _ = std::fs::remove_dir_all(&agent);
    // Pi's own list can trail Harness's, and an id it does not know fails the turn.
    let model = |id: &str, max_tokens: u32| {
        json!({ "models": [{
            "id": id,
            "reasoning": true,
            "input": ["text", "image"],
            "contextWindow": 1_000_000,
            "maxTokens": max_tokens
        }] })
    };
    let models = json!({ "providers": {
        "anthropic": model("claude-fable-5-2", 128_000),
        "google": model("gemini-pro-latest", 65_536),
    } });
    let write = || -> std::io::Result<()> {
        std::fs::create_dir_all(&agent)?;
        let own_source = if sandbox.touches_own_source() { OWN_SOURCE_NOTE } else { "" };
        std::fs::write(agent.join("AGENTS.md"), workspace::personal_rules(home) + AGENT_NOTE + own_source)?;
        std::fs::write(agent.join("models.json"), models.to_string())
    };
    write().map_err(|e| format!("Could not prepare the agent: {e}"))
}

#[cfg(all(test, target_os = "macos"))]
mod tests;
