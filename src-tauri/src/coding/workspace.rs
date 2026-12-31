//! What a session's folder holds: files, branch, and changes. Reads only.

use std::collections::{BTreeMap, VecDeque};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use serde::Serialize;

use super::sandbox::{skills_dir, Sandbox};

/// Folders that are built or downloaded, never written by hand.
const SKIP_FOLDERS: [&str; 9] = [
    ".git", "node_modules", "target", ".next", ".venv", "__pycache__", "DerivedData", "Pods", ".turbo",
];
const MAX_FILES: usize = 5000;
const MAX_UNTRACKED: usize = 500;
const MAX_COUNTED_BYTES: u64 = 1_000_000;
const MAX_PREVIEW_BYTES: u64 = 100_000_000;
const GIT_TIMEOUT: Duration = Duration::from_secs(15);
const RULES_FILE: &str = ".claude/CLAUDE.md";

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Change {
    pub path: String,
    pub added: usize,
    pub removed: usize,
}

#[derive(Debug, Serialize)]
pub struct Instruction {
    pub label: String,
    pub file: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub files: Vec<String>,
    /// The folder has more files than are listed.
    pub truncated: bool,
    pub branch: Option<String>,
    /// Uncommitted changes; empty when the folder is not a git repository.
    pub changes: Vec<Change>,
    pub instructions: Vec<Instruction>,
    pub skills: Vec<String>,
}

pub(super) async fn read_workspace(sandbox: &Sandbox) -> Workspace {
    let root = sandbox.workspace.clone();
    let listing = tokio::task::spawn_blocking(move || list_files(&root));
    let (branch, changes, listing) = tokio::join!(branch(sandbox), changes(sandbox), listing);
    let (files, truncated) = listing.unwrap_or_default();
    Workspace {
        files,
        truncated,
        branch,
        changes,
        instructions: instructions(sandbox),
        skills: skills(&sandbox.home),
    }
}

/// Breadth first, so a cut-off listing still shows the top of the project. Links are left out.
fn list_files(root: &Path) -> (Vec<String>, bool) {
    let mut files = Vec::new();
    let mut folders = VecDeque::from([root.to_path_buf()]);
    while let Some(folder) = folders.pop_front() {
        let Ok(entries) = std::fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if kind.is_dir() {
                if !SKIP_FOLDERS.contains(&name.as_ref()) {
                    folders.push_back(entry.path());
                }
            } else if kind.is_file() && name != ".DS_Store" {
                if files.len() == MAX_FILES {
                    return (files, true);
                }
                if let Ok(path) = entry.path().strip_prefix(root) {
                    files.push(path.to_string_lossy().into_owned());
                }
            }
        }
    }
    (files, false)
}

async fn git(sandbox: &Sandbox, args: &[&str]) -> Option<String> {
    let mut cmd = sandbox.read_only_command(Path::new("/usr/bin/env")).ok()?;
    cmd.args(["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false"])
        .args(args)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    let output = tokio::time::timeout(GIT_TIMEOUT, cmd.output()).await.ok()?.ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

async fn branch(sandbox: &Sandbox) -> Option<String> {
    let name = git(sandbox, &["symbolic-ref", "--short", "-q", "HEAD"]).await?;
    Some(name.trim().to_string()).filter(|name| !name.is_empty())
}

async fn changes(sandbox: &Sandbox) -> Vec<Change> {
    let (tracked, untracked) = tokio::join!(
        git(sandbox, &["diff", "HEAD", "--numstat", "-z", "--no-renames", "--no-ext-diff", "--no-textconv"]),
        git(sandbox, &["ls-files", "--others", "--exclude-standard", "-z"]),
    );
    let mut changes: BTreeMap<String, Change> = parse_numstat(&tracked.unwrap_or_default())
        .into_iter()
        .map(|change| (change.path.clone(), change))
        .collect();
    for path in untracked.unwrap_or_default().split('\0').filter(|p| !p.is_empty()).take(MAX_UNTRACKED) {
        let added = count_lines(&sandbox.workspace, path);
        changes.insert(path.into(), Change { path: path.into(), added, removed: 0 });
    }
    changes.into_values().collect()
}

fn parse_numstat(raw: &str) -> Vec<Change> {
    raw.split('\0')
        .filter_map(|line| {
            let mut parts = line.splitn(3, '\t');
            // Binary files count as "-".
            let added = parts.next()?.parse().unwrap_or(0);
            let removed = parts.next()?.parse().unwrap_or(0);
            Some(Change { path: parts.next()?.to_string(), added, removed })
        })
        .collect()
}

fn count_lines(root: &Path, path: &str) -> usize {
    match read_file(root, path, MAX_COUNTED_BYTES) {
        Some(bytes) if !bytes.contains(&0) => {
            let ends = bytes.iter().filter(|b| **b == b'\n').count();
            ends + usize::from(bytes.last().is_some_and(|b| *b != b'\n'))
        }
        _ => 0,
    }
}

/// The file an address points at, if it is a plain path inside `root`.
fn join_inside(root: &Path, path: &str) -> Option<PathBuf> {
    let path = Path::new(path);
    path.components()
        .all(|c| matches!(c, Component::Normal(_)))
        .then(|| root.join(path))
}

/// Reads a workspace file. The agent can add links and swap them at any time, so the
/// check is on the file that was opened, not on the path that was asked for.
fn read_file(root: &Path, path: &str, max_bytes: u64) -> Option<Vec<u8>> {
    use std::io::Read;
    use std::os::unix::fs::OpenOptionsExt;

    // Non-blocking, so a named pipe can't hang the reader.
    let file = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NONBLOCK)
        .open(join_inside(root, path)?)
        .ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.len() > max_bytes || !opened_path(&file)?.starts_with(root) {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(max_bytes).read_to_end(&mut bytes).ok()?;
    Some(bytes)
}

#[cfg(target_os = "macos")]
fn opened_path(file: &std::fs::File) -> Option<PathBuf> {
    use std::os::fd::AsRawFd;
    use std::os::unix::ffi::OsStringExt;

    let mut buffer = vec![0u8; libc::PATH_MAX as usize];
    // SAFETY: F_GETPATH writes a null-terminated path of at most PATH_MAX bytes.
    let status = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, buffer.as_mut_ptr()) };
    if status == -1 {
        return None;
    }
    buffer.truncate(buffer.iter().position(|b| *b == 0)?);
    Some(PathBuf::from(std::ffi::OsString::from_vec(buffer)))
}

/// The app only ships on macOS; this keeps the check real in CI, which runs on Linux.
#[cfg(not(target_os = "macos"))]
fn opened_path(file: &std::fs::File) -> Option<PathBuf> {
    use std::os::fd::AsRawFd;

    std::fs::read_link(format!("/proc/self/fd/{}", file.as_raw_fd())).ok()
}

/// A file for the preview and its content type.
pub(super) fn preview_file(root: &Path, path: &str) -> Option<(Vec<u8>, &'static str)> {
    Some((read_file(root, path, MAX_PREVIEW_BYTES)?, content_type(path)))
}

fn extension(path: &str) -> String {
    Path::new(path)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn content_type(path: &str) -> &'static str {
    match extension(path).as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "mp4" => "video/mp4",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "wasm" => "application/wasm",
        "pdf" => "application/pdf",
        "txt" | "md" | "csv" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// The real path of a page or image to open in another app; never anything that could run.
pub(super) fn openable_file(root: &Path, path: &str) -> Option<PathBuf> {
    let viewable = matches!(
        extension(path).as_str(),
        "html" | "htm" | "svg" | "png" | "jpg" | "jpeg" | "gif" | "webp" | "avif" | "pdf"
    );
    let real = join_inside(root, path)?.canonicalize().ok()?;
    (viewable && real.is_file() && real.starts_with(root) && extension(&real.to_string_lossy()) == extension(path))
        .then_some(real)
}

fn instructions(sandbox: &Sandbox) -> Vec<Instruction> {
    let mut found = Vec::new();
    if sandbox.home.join(RULES_FILE).is_file() {
        found.push(Instruction { label: "Your rules".into(), file: format!("~/{RULES_FILE}") });
    }
    // Pi reads the first of these it finds.
    if let Some(file) = ["AGENTS.md", "CLAUDE.md"].iter().find(|f| sandbox.workspace.join(f).is_file()) {
        found.push(Instruction { label: "Project rules".into(), file: file.to_string() });
    }
    found
}

fn skills(home: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(skills_dir(home)) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.path().join("SKILL.md").is_file())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

/// The person's global rules as one text. Pi does not follow `@~/file` lines, so they are filled in.
pub(super) fn personal_rules(home: &Path) -> String {
    let rules = std::fs::read_to_string(home.join(RULES_FILE)).unwrap_or_default();
    rules
        .lines()
        .map(|line| {
            line.strip_prefix("@~/")
                .and_then(|path| std::fs::read_to_string(home.join(path.trim())).ok())
                .unwrap_or_else(|| line.to_string())
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_files_that_really_live_in_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let root = base.join("ws");
        std::fs::create_dir_all(root.join("css")).unwrap();
        std::fs::write(base.join("secret.html"), "secret").unwrap();
        std::fs::write(root.join("css/a.css"), "a").unwrap();
        std::os::unix::fs::symlink(base.join("secret.html"), root.join("link.html")).unwrap();
        std::os::unix::fs::symlink(&base, root.join("up")).unwrap();

        assert_eq!(preview_file(&root, "css/a.css"), Some((b"a".to_vec(), "text/css; charset=utf-8")));
        for path in ["link.html", "up/secret.html", "../secret.html", "/etc/hosts", "css", "none.html"] {
            assert_eq!(preview_file(&root, path), None, "{path}");
            assert_eq!(openable_file(&root, path), None, "{path}");
        }
        assert_eq!(list_files(&root), (vec!["css/a.css".to_string()], false));
    }

    #[test]
    fn opens_pages_but_not_programs() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        for name in ["a.html", "run.command"] {
            std::fs::write(root.join(name), "x").unwrap();
        }
        std::os::unix::fs::symlink(root.join("run.command"), root.join("b.html")).unwrap();
        assert!(openable_file(&root, "a.html").is_some());
        assert_eq!(openable_file(&root, "run.command"), None);
        assert_eq!(openable_file(&root, "b.html"), None);
    }

    #[test]
    fn parses_numstat() {
        assert_eq!(
            parse_numstat("3\t1\tsrc/a b.ts\0-\t-\tlogo.png\0"),
            vec![
                Change { path: "src/a b.ts".into(), added: 3, removed: 1 },
                Change { path: "logo.png".into(), added: 0, removed: 0 },
            ]
        );
    }

    #[test]
    fn fills_in_linked_rules() {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(home.path().join(".claude")).unwrap();
        std::fs::write(home.path().join(RULES_FILE), "Be brief.\n@~/facts.md\n@~/gone.md").unwrap();
        std::fs::write(home.path().join("facts.md"), "Likes tea.").unwrap();
        assert_eq!(personal_rules(home.path()), "Be brief.\nLikes tea.\n@~/gone.md");
    }
}
