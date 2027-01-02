//! Runs a program that can only write in one workspace folder and its own run folder.
//!
//! Uses macOS `sandbox-exec`, which child processes cannot leave. If the profile
//! cannot be applied, `sandbox-exec` exits without starting the program.

use std::path::{Path, PathBuf};

use tokio::process::Command;

const SANDBOX_EXEC: &str = "/usr/bin/sandbox-exec";
const PROFILE: &str = include_str!("sandbox.sb");
/// Added after the main profile, so these rules win.
const READ_ONLY: &str = "\n(deny file-write*)\n(allow file-write* (literal \"/dev/null\"))\n(deny network*)\n";

/// Only in Harness Dev: `tauri dev` restarts the app, and the turn with it, when Rust changes,
/// and a half-finished edit to a script breaks the window. Styles reload in place.
const OWN_SOURCE: &str = r#"
(deny file-write* (subpath (param "OWN_SOURCE")))
(allow file-write* (require-all
  (subpath (param "WORKSPACE"))
  (subpath (string-append (param "OWN_SOURCE") "/src/renderer"))
  (regex #"\.css$")))
"#;

/// Apple's `/usr/bin/git` is a launcher that writes outside the sandbox, so the real one comes first.
pub(super) const SEARCH_DIRS: [&str; 7] = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/Library/Developer/CommandLineTools/usr/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
];
/// Developer tools under the home folder that the profile lets the agent read.
const HOME_TOOL_DIRS: [&str; 2] = [".cargo/bin", ".bun/bin"];

pub(super) struct Sandbox {
    pub workspace: PathBuf,
    /// Pi's config and history, temp files, and package caches for one session.
    pub run_dir: PathBuf,
    pub home: PathBuf,
    /// The checkout this app is running from, where only styles can change.
    pub own_source: Option<PathBuf>,
}

impl Sandbox {
    /// Paths are resolved here because the sandbox matches real paths, not links.
    pub fn new(
        workspace: &Path,
        run_dir: &Path,
        home: &Path,
        own_source: Option<PathBuf>,
    ) -> Result<Self, String> {
        for sub in ["agent", "sessions", "tmp", "cache"] {
            std::fs::create_dir_all(run_dir.join(sub))
                .map_err(|e| format!("Could not create the session folder: {e}"))?;
        }
        let real = |path: &Path| {
            path.canonicalize()
                .map_err(|e| format!("Could not open {}: {e}", path.display()))
        };
        Ok(Self {
            workspace: check_workspace(workspace, home)?,
            run_dir: real(run_dir)?,
            home: real(home)?,
            own_source: own_source.map(|path| real(&path)).transpose()?,
        })
    }

    /// Whether the workspace holds, or sits in, the checkout this app is running from.
    pub fn touches_own_source(&self) -> bool {
        self.own_source
            .as_ref()
            .is_some_and(|own| self.workspace.starts_with(own) || own.starts_with(&self.workspace))
    }

    pub fn command(&self, program: &Path) -> Result<Command, String> {
        self.build(program, "")
    }

    /// For Harness's own look at a workspace: repository config can name programs to run.
    pub fn read_only_command(&self, program: &Path) -> Result<Command, String> {
        self.build(program, READ_ONLY)
    }

    fn build(&self, program: &Path, extra_rules: &str) -> Result<Command, String> {
        if !cfg!(target_os = "macos") || !Path::new(SANDBOX_EXEC).is_file() {
            return Err("Code sessions need the macOS sandbox, which is not available here.".into());
        }
        let skills = skills_dir(&self.home);
        let mut cmd = Command::new(SANDBOX_EXEC);
        for (name, path) in [
            ("WORKSPACE", &self.workspace),
            ("RUN_DIR", &self.run_dir),
            ("HOME", &self.home),
            ("SKILLS", &skills),
        ] {
            let path = path.to_str().ok_or("This folder's name cannot be used.")?;
            cmd.arg("-D").arg(format!("{name}={path}"));
        }
        let mut profile = PROFILE.to_string();
        if let Some(own) = &self.own_source {
            let path = own.to_str().ok_or("This folder's name cannot be used.")?;
            cmd.arg("-D").arg(format!("OWN_SOURCE={path}"));
            profile.push_str(OWN_SOURCE);
        }
        profile.push_str(extra_rules);
        cmd.arg("-p").arg(profile).arg(program);

        let search = SEARCH_DIRS
            .iter()
            .map(PathBuf::from)
            .chain(HOME_TOOL_DIRS.iter().map(|dir| self.home.join(dir)));
        let cache = self.run_dir.join("cache");
        // Start from nothing so Harness's own secrets never reach the agent.
        cmd.env_clear()
            .env("PATH", std::env::join_paths(search).map_err(|e| e.to_string())?)
            .env("HOME", &self.home)
            .env("USER", std::env::var_os("USER").unwrap_or_default())
            .env("LANG", "en_US.UTF-8")
            .env("SHELL", "/bin/zsh")
            .env("TMPDIR", self.run_dir.join("tmp"))
            .env("XDG_CACHE_HOME", &cache)
            .env("npm_config_cache", cache.join("npm"))
            .env("CARGO_HOME", cache.join("cargo"))
            .current_dir(&self.workspace);
        Ok(cmd)
    }
}

pub(super) fn skills_dir(home: &Path) -> PathBuf {
    let dir = home.join(".agents/skills");
    dir.canonicalize().unwrap_or(dir)
}

/// The real path of a folder an agent may own, or why it can't be one.
pub(super) fn check_workspace(folder: &Path, home: &Path) -> Result<PathBuf, String> {
    let folder = folder
        .canonicalize()
        .map_err(|_| format!("{} is no longer there.", folder.display()))?;
    let home = home.canonicalize().map_err(|e| e.to_string())?;
    if !folder.is_dir() {
        return Err("Choose a folder.".into());
    }
    if let Ok(inside) = folder.strip_prefix(&home) {
        let top = inside.components().next().map(|c| c.as_os_str().to_string_lossy().into_owned());
        return match top.as_deref() {
            None => Err("Choose a folder inside your home folder, not the whole thing.".into()),
            Some(name) if name == "Library" || name.starts_with('.') => {
                Err("That folder holds app data and keys. Choose a project folder.".into())
            }
            Some(_) => Ok(folder),
        };
    }
    // An external drive's own root is too broad, like the home folder.
    let on_drive = folder.strip_prefix("/Volumes").is_ok_and(|rest| rest.components().count() > 1);
    if on_drive {
        Ok(folder)
    } else {
        Err("Choose a project folder inside your home folder.".into())
    }
}
