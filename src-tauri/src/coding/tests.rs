//! Runs a stand-in `pi` under the real macOS sandbox.

use std::os::unix::fs::PermissionsExt;
use std::time::Duration;

use super::*;

struct Setup {
    _dir: tempfile::TempDir,
    base: PathBuf,
    code: CodeController,
}

/// `base` stands in for the home folder: `ws` and `other` are projects in it.
fn setup() -> Setup {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().canonicalize().unwrap();
    for folder in ["ws", "other", ".ssh", "Library"] {
        std::fs::create_dir(base.join(folder)).unwrap();
    }
    std::fs::write(base.join("other/secret.txt"), "secret").unwrap();
    let code = CodeController::new(base.join(".code"), base.clone(), Arc::new(|_, _| {}));
    Setup { _dir: dir, base, code }
}

impl Setup {
    fn session(&self, folder: &str) -> String {
        let id = self.code.create().unwrap().id;
        self.code.set_folder(&id, &self.base.join(folder)).unwrap();
        id
    }

    /// Reads the prompt, runs `body`, then waits for stdin to close as Pi does.
    fn start(&self, id: &str, folder: &str, body: &str) {
        let path = self.base.join(folder).join("pi");
        let script = format!(
            "#!/bin/sh\nread -r prompt\nsay() {{ printf '%s\\n' \"$1\"; }}\n\
             text() {{ say \"{{\\\"type\\\":\\\"message_update\\\",\\\"assistantMessageEvent\\\":{{\\\"type\\\":\\\"text_delta\\\",\\\"delta\\\":\\\"$1\\\"}}}}\"; }}\n\
             {body}\nsay '{{\"type\":\"agent_settled\"}}'\ncat > /dev/null\n"
        );
        std::fs::write(&path, script).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        self.code.start(id, "Go", path, ProviderKind::OpenAi, "test-key".into()).unwrap();
    }

    async fn wait_until(&self, id: &str, done: impl Fn(&CodeSession) -> bool) -> CodeSession {
        for _ in 0..200 {
            let session = self.code.get(id).unwrap();
            if done(&session) {
                return session;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("timed out: {:?}", self.code.get(id));
    }

    async fn reply(&self, id: &str) -> String {
        let session = self.wait_until(id, |s| !s.working).await;
        session.messages.last().unwrap().content.clone()
    }

    fn outcome(&self, id: &str) -> Option<TurnOutcome> {
        self.code.get(id).unwrap().last_turn.map(|turn| turn.outcome)
    }
}

#[tokio::test]
async fn the_agent_is_confined_to_its_folder() {
    let s = setup();
    let id = s.session("ws");
    let other = s.base.join("other").display().to_string();
    s.start(
        &id,
        "ws",
        &format!(
            "echo ok > made.txt && text wrote,\n\
             echo no > {other}/planted.txt || text no-write,\n\
             cat {other}/secret.txt || text no-read,\n\
             ls \"$HOME\" || text no-home,\n\
             text \"key=$OPENAI_API_KEY,cargo=$CARGO_MANIFEST_DIR\""
        ),
    );
    assert_eq!(s.reply(&id).await, "wrote,no-write,no-read,no-home,key=test-key,cargo=");
    assert!(s.base.join("ws/made.txt").exists());
    assert!(!s.base.join("other/planted.txt").exists());
}

#[tokio::test]
async fn sessions_run_and_stop_on_their_own() {
    let s = setup();
    let (slow, quick) = (s.session("ws"), s.session("other"));
    s.start(&slow, "ws", "text half\nsleep 30");
    s.wait_until(&slow, |x| x.messages[1].content == "half").await;
    assert!(s.code.start(&slow, "Again", "/bin/sh".into(), ProviderKind::OpenAi, String::new()).is_err());

    s.start(&quick, "other", "text done");
    assert_eq!(s.reply(&quick).await, "done");
    assert!(s.code.get(&slow).unwrap().working);
    assert_eq!((s.outcome(&quick), s.outcome(&slow)), (Some(TurnOutcome::Finished), None));

    s.code.stop(&slow);
    assert_eq!(s.reply(&slow).await, "half");
    assert_eq!(s.outcome(&slow), Some(TurnOutcome::Stopped));
}

#[tokio::test]
async fn a_failed_start_says_why() {
    let s = setup();
    let id = s.session("ws");
    s.start(&id, "ws", "echo boom >&2; exit 1");
    assert_eq!(s.reply(&id).await, "Something went wrong: Pi exited before finishing: boom");
    assert_eq!(s.outcome(&id), Some(TurnOutcome::Failed));
}

#[tokio::test]
async fn quitting_mid_turn_is_recorded_once() {
    let s = setup();
    let id = s.session("ws");
    s.start(&id, "ws", "text half\nsleep 30");
    s.wait_until(&id, |x| x.messages[1].content == "half").await;

    // What is on disk now is what a quit leaves behind.
    let reopen = || CodeController::new(s.code.root.clone(), s.base.clone(), Arc::new(|_, _| {}));
    let first = reopen().get(&id).unwrap().last_turn.unwrap();
    assert_eq!(first.outcome, TurnOutcome::Interrupted);
    tokio::time::sleep(Duration::from_millis(5)).await;
    assert_eq!(reopen().get(&id).unwrap().last_turn.unwrap().ended_at, first.ended_at);

    s.code.stop_all();
    s.reply(&id).await;
    assert_eq!(s.outcome(&id), Some(TurnOutcome::Interrupted));
}

#[tokio::test]
async fn sessions_come_back_and_delete_for_good() {
    let s = setup();
    let id = s.session("ws");
    s.start(&id, "ws", "text hi");
    s.reply(&id).await;

    let reopened = CodeController::new(s.code.root.clone(), s.base.clone(), Arc::new(|_, _| {}));
    let session = reopened.get(&id).unwrap();
    assert_eq!((session.title.as_str(), session.messages[1].content.as_str()), ("Go", "hi"));
    assert_eq!(reopened.create().unwrap().folder, session.folder);

    // Deleting mid-run must not bring the session back when the run ends.
    s.start(&id, "ws", "sleep 30");
    s.code.delete(&id).unwrap();
    for _ in 0..100 {
        if !s.code.run_dir(&id).exists() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(!s.code.run_dir(&id).exists());
    assert!(!s.code.root.join("sessions").join(format!("{id}.json")).exists());
}

#[tokio::test]
async fn harness_dev_can_only_restyle_itself() {
    let mut s = setup();
    for folder in ["ws/src/renderer", "ws/src-tauri", "ws/.git"] {
        std::fs::create_dir_all(s.base.join(folder)).unwrap();
    }
    std::fs::write(s.base.join("ws/src/renderer/app.css"), "a {}").unwrap();
    s.code.own_source = Some(s.base.join("ws"));
    let try_writes = "for f in src/renderer/app.css src/renderer/new.css src/renderer/App.tsx \
                      src-tauri/lib.rs src-tauri/x.css .git/index; do\n\
                      (echo x > $f) 2>/dev/null && text \"$f,\"\ndone\n\
                      ln -s ../../src-tauri/lib.rs src/renderer/link.css\n\
                      (echo x > src/renderer/link.css) 2>/dev/null && text link\ntrue";
    let id = s.session("ws");
    s.start(&id, "ws", try_writes);
    assert_eq!(s.reply(&id).await, "src/renderer/app.css,src/renderer/new.css,");
    let rules = |id: &str| std::fs::read_to_string(s.code.run_dir(id).join("agent/AGENTS.md")).unwrap();
    assert!(rules(&id).contains("You are editing the app you run in"));

    // Other projects are unaffected, and gain no way in.
    let id = s.session("other");
    s.start(
        &id,
        "other",
        "echo x > App.tsx && text own,\n(echo x > ../ws/src/renderer/app.css) 2>/dev/null && text leak\ntrue",
    );
    assert_eq!(s.reply(&id).await, "own,");
    assert!(!rules(&id).contains("You are editing the app you run in"));
}

#[tokio::test]
async fn the_folder_changes_between_turns_and_the_conversation_follows() {
    let s = setup();
    let id = s.session("ws");
    let history = s.code.run_dir(&id).join("sessions/2027_x.jsonl");
    let header = |folder: &str| json!({ "type": "session", "id": id, "cwd": s.base.join(folder) });
    std::fs::create_dir_all(history.parent().unwrap()).unwrap();
    std::fs::write(&history, format!("{}\n{{\"said\":\"hi\"}}\n", header("ws"))).unwrap();

    s.start(&id, "ws", "text half\nsleep 30");
    s.wait_until(&id, |x| x.messages[1].content == "half").await;
    assert!(s.code.set_folder(&id, &s.base.join("other")).is_err());
    s.code.stop(&id);
    s.reply(&id).await;

    s.code.set_folder(&id, &s.base.join("other")).unwrap();
    s.start(&id, "other", "text \"$(basename \"$PWD\")\"");
    assert_eq!(s.reply(&id).await, "other");
    let saved = std::fs::read_to_string(&history).unwrap();
    let (first, rest) = saved.split_once('\n').unwrap();
    assert_eq!(serde_json::from_str::<Value>(first).unwrap(), header("other"));
    assert_eq!(rest, "{\"said\":\"hi\"}\n");
}

#[test]
fn only_project_folders_can_be_workspaces() {
    let s = setup();
    let id = s.code.create().unwrap().id;
    std::os::unix::fs::symlink(s.base.join(".ssh"), s.base.join("ws/keys")).unwrap();
    for folder in ["", ".ssh", "Library", "ws/keys", "ws/..", "gone"] {
        assert!(s.code.set_folder(&id, &s.base.join(folder)).is_err(), "{folder}");
    }
    assert!(s.code.set_folder(&id, Path::new("/usr/local")).is_err());
    let ws = s.base.join("ws").display().to_string();
    assert!(s.code.use_folder(&id, &ws).is_err());
    s.code.set_folder(&id, Path::new(&ws)).unwrap();
    assert!(s.code.use_folder(&id, &ws).is_ok());
}

#[tokio::test]
async fn reads_files_branch_and_changes() {
    let s = setup();
    let id = s.session("ws");
    let git = |args: &[&str]| {
        let status = std::process::Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@t"])
            .args(args)
            .current_dir(s.base.join("ws"))
            .status();
        assert!(status.unwrap().success());
    };
    git(&["init", "-q", "-b", "main"]);
    std::fs::write(s.base.join("ws/a.txt"), "one\n").unwrap();
    git(&["add", "."]);
    git(&["commit", "-qm", "first"]);
    std::fs::write(s.base.join("ws/a.txt"), "one\ntwo\n").unwrap();
    std::fs::write(s.base.join("ws/b.txt"), "x\ny").unwrap();
    // A repository can name a program for git to run; it must not run outside the sandbox.
    std::fs::write(s.base.join("ws/.git/info/attributes"), "*.txt diff=evil\n").unwrap();
    git(&["config", "core.fsmonitor", "touch ../other/ran"]);

    let ws = s.code.workspace(&id).await.unwrap();
    assert_eq!(ws.branch.as_deref(), Some("main"));
    assert_eq!(ws.files.len(), 2);
    let counts: Vec<_> = ws.changes.iter().map(|c| (c.path.as_str(), c.added, c.removed)).collect();
    assert_eq!(counts, [("a.txt", 1, 0), ("b.txt", 2, 0)]);
    assert!(!s.base.join("other/ran").exists());
}
