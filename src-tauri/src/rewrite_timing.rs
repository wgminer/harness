//! How long recent rewrites (Clarify, Shorten, Structure) took, for speed checks.
//! Local only: `.harness/rewrite-timings.json` sits outside every sync scope and
//! holds no text, only its length.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

const TIMINGS_FILE: &str = "rewrite-timings.json";
const MAX_REWRITES: usize = 50;

/// Held while the file is read and rewritten.
static FILE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RewriteTiming {
    /// Unix ms.
    started_at: u64,
    name: String,
    model: String,
    /// Characters in the text being rewritten.
    chars: usize,
    duration_ms: u64,
    ok: bool,
}

/// Times one rewrite. Records on drop, as failed unless `ok()` was called.
pub struct RewriteTimer {
    entry: RewriteTiming,
    started: Instant,
}

impl RewriteTimer {
    pub fn start(name: &str, model: String, text: &str) -> Self {
        let started_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        Self {
            entry: RewriteTiming {
                started_at,
                name: name.to_string(),
                model,
                chars: text.chars().count(),
                duration_ms: 0,
                ok: false,
            },
            started: Instant::now(),
        }
    }

    pub fn ok(mut self) {
        self.entry.ok = true;
    }
}

impl Drop for RewriteTimer {
    fn drop(&mut self) {
        self.entry.duration_ms = self.started.elapsed().as_millis() as u64;
        if !cfg!(test) {
            record(&timings_path(), self.entry.clone());
        }
    }
}

fn timings_path() -> PathBuf {
    crate::paths::get_local_data_dir().join(TIMINGS_FILE)
}

/// Adds `entry` to the file, newest first, keeping the latest `MAX_REWRITES`.
fn record(path: &Path, entry: RewriteTiming) {
    let Ok(_guard) = FILE_LOCK.lock() else { return };
    let mut list: Vec<RewriteTiming> = std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    list.insert(0, entry);
    list.truncate(MAX_REWRITES);
    if let Ok(json) = serde_json::to_string(&list) {
        let _ = std::fs::write(path, json);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_newest_rewrites_first() {
        let path = std::env::temp_dir().join(format!("rewrite-timings-{}.json", uuid::Uuid::new_v4()));
        for i in 0..MAX_REWRITES + 2 {
            let timer = RewriteTimer::start("Clarify", format!("m{i}"), "héllo");
            record(&path, timer.entry.clone());
        }
        let list: Vec<RewriteTiming> = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let _ = std::fs::remove_file(&path);
        assert_eq!(list.len(), MAX_REWRITES);
        assert_eq!(list[0].model, format!("m{}", MAX_REWRITES + 1));
        assert_eq!(list[0].chars, 5);
        assert!(!list[0].ok);
    }
}
