//! The writing-style file Clarify and Shorten follow (`transcription.styleFilePath`).
//!
//! The file lives wherever the user keeps it (for example a voice guide in a
//! preferences repo) and is read on each rewrite, so edits apply right away.

use std::path::PathBuf;

use serde::Serialize;

use crate::recording::transcript_cleanup::preferred_spellings_block;

/// Long guides are cut here so one file can't crowd out the transcript.
const MAX_STYLE_CHARS: usize = 12_000;

fn expand_home(path: &str) -> PathBuf {
    if path == "~" {
        return dirs::home_dir().unwrap_or_else(|| PathBuf::from(path));
    }
    if let Some(rest) = path.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(path)
}

/// Drop a leading YAML frontmatter block (`---` ... `---`).
fn strip_frontmatter(text: &str) -> &str {
    let trimmed = text.trim_start_matches('\u{feff}');
    let Some(rest) = trimmed.strip_prefix("---") else {
        return trimmed;
    };
    let Some(rest) = rest.strip_prefix('\n').or_else(|| rest.strip_prefix("\r\n")) else {
        return trimmed;
    };
    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        offset += line.len();
        if line.trim_end() == "---" {
            return &rest[offset..];
        }
    }
    trimmed
}

fn prepare(text: &str) -> Option<String> {
    let body = strip_frontmatter(text).trim();
    if body.is_empty() {
        return None;
    }
    Some(body.chars().take(MAX_STYLE_CHARS).collect())
}

fn style_path(settings: &serde_json::Value) -> Option<String> {
    settings
        .pointer("/transcription/styleFilePath")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// The style guide to give a rewrite, or `None` when unset, missing, or empty.
pub async fn load_writing_style(settings: &serde_json::Value) -> Option<String> {
    let path = style_path(settings)?;
    let text = tokio::fs::read_to_string(expand_home(&path)).await.ok()?;
    prepare(&text)
}

/// Adds the style guide, then the preferred spellings, to a rewrite's instructions.
/// Spellings go last, as in cleanup, so they read as the final word on names.
pub fn with_style_and_spellings(instructions: &str, style: Option<&str>, glossary: &[String]) -> String {
    let mut out = instructions.to_string();
    if let Some(style) = style {
        out.push_str("\n\nWriting style (write the way this guide describes):\n");
        out.push_str(style);
    }
    if let Some(block) = preferred_spellings_block(glossary) {
        out.push_str("\n\n");
        out.push_str(&block);
    }
    out
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WritingStyleStatus {
    /// `none` (no path), `loaded`, or `missing` (unreadable or empty).
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chars: Option<usize>,
}

/// Whether the style file at `path` can be read, and how much of it Clarify will use.
#[tauri::command(rename_all = "camelCase")]
pub async fn recording_writing_style_status(path: String) -> WritingStyleStatus {
    let path = path.trim();
    if path.is_empty() {
        return WritingStyleStatus { state: "none", chars: None };
    }
    match tokio::fs::read_to_string(expand_home(path)).await.ok().as_deref().and_then(prepare) {
        Some(style) => WritingStyleStatus { state: "loaded", chars: Some(style.chars().count()) },
        None => WritingStyleStatus { state: "missing", chars: None },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_leading_frontmatter() {
        let text = "---\nname: voice\ndescription: x\n---\n\n# Voice\nShort sentences.";
        assert_eq!(prepare(text).as_deref(), Some("# Voice\nShort sentences."));
    }

    #[test]
    fn keeps_text_without_frontmatter_or_with_an_unclosed_block() {
        assert_eq!(prepare("# Voice\nPlain.").as_deref(), Some("# Voice\nPlain."));
        assert_eq!(prepare("---\nno end").as_deref(), Some("---\nno end"));
    }

    #[test]
    fn caps_long_guides() {
        let long = "a".repeat(MAX_STYLE_CHARS + 500);
        assert_eq!(prepare(&long).unwrap().chars().count(), MAX_STYLE_CHARS);
    }

    #[test]
    fn empty_file_counts_as_missing() {
        assert!(prepare("---\nname: x\n---\n   \n").is_none());
    }

    #[tokio::test]
    async fn missing_or_unset_path_loads_nothing() {
        let unset = serde_json::json!({ "transcription": { "styleFilePath": "  " } });
        assert!(load_writing_style(&unset).await.is_none());
        let missing = serde_json::json!({ "transcription": { "styleFilePath": "/nonexistent/voice.md" } });
        assert!(load_writing_style(&missing).await.is_none());
        assert_eq!(recording_writing_style_status("/nonexistent/voice.md".into()).await.state, "missing");
        assert_eq!(recording_writing_style_status("".into()).await.state, "none");
    }

    #[test]
    fn expands_home() {
        let home = dirs::home_dir().unwrap();
        assert_eq!(expand_home("~/voice.md"), home.join("voice.md"));
        assert_eq!(expand_home("/abs/voice.md"), PathBuf::from("/abs/voice.md"));
    }
}
