//! Type a take's text at the cursor while it is being spoken.
//!
//! Partials from the speech helper re-transcribe all the audio so far, so
//! earlier words can still change. Each update is diffed word by word against
//! what's on screen: only changed words are replaced, by arrowing back to
//! them, deleting, typing the new word, and arrowing back to the end. On stop,
//! the final transcript is reconciled the same way. Keystrokes go to whatever
//! has focus. On when Settings > Voice > Type at cursor is on, for unfocused takes.

use std::sync::{Arc, Mutex};

use tokio::sync::mpsc;

/// Live updates leave corrections further back than this alone; the final
/// transcript still fixes them, so the cursor isn't sent far back mid-sentence.
const LIVE_REACH_CHARS: usize = 120;
/// Above this many token pairs the word diff falls back to a prefix edit.
const MAX_DIFF_CELLS: usize = 4_000_000;

/// Words and the whitespace between them, as separate tokens.
fn tokens(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut prev_space: Option<bool> = None;
    for (i, c) in text.char_indices() {
        let space = c.is_whitespace();
        if prev_space.is_some_and(|p| p != space) {
            out.push(&text[start..i]);
            start = i;
        }
        prev_space = Some(space);
    }
    if start < text.len() {
        out.push(&text[start..]);
    }
    out
}

/// One replacement: tokens `a` of the old text become tokens `b` of the new.
#[derive(Debug, PartialEq)]
struct Hunk {
    a: std::ops::Range<usize>,
    b: std::ops::Range<usize>,
}

/// Token-level diff (longest common subsequence), in order.
fn diff(old: &[&str], new: &[&str]) -> Vec<Hunk> {
    let (n, m) = (old.len(), new.len());
    if n.saturating_mul(m) > MAX_DIFF_CELLS {
        let common = old.iter().zip(new).take_while(|(a, b)| a == b).count();
        return vec![Hunk { a: common..n, b: common..m }];
    }
    // lcs[i][j] = LCS length of old[i..] and new[j..].
    let mut lcs = vec![0u32; (n + 1) * (m + 1)];
    let at = |i: usize, j: usize| i * (m + 1) + j;
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            lcs[at(i, j)] = if old[i] == new[j] {
                lcs[at(i + 1, j + 1)] + 1
            } else {
                lcs[at(i + 1, j)].max(lcs[at(i, j + 1)])
            };
        }
    }
    let mut hunks = Vec::new();
    let (mut i, mut j) = (0, 0);
    let (mut hi, mut hj) = (0, 0);
    while i < n || j < m {
        if i < n && j < m && old[i] == new[j] {
            if hi < i || hj < j {
                hunks.push(Hunk { a: hi..i, b: hj..j });
            }
            i += 1;
            j += 1;
            hi = i;
            hj = j;
        } else if j < m && (i == n || lcs[at(i, j + 1)] >= lcs[at(i + 1, j)]) {
            j += 1;
        } else {
            i += 1;
        }
    }
    if hi < n || hj < m {
        hunks.push(Hunk { a: hi..n, b: hj..m });
    }
    hunks
}

/// Keystrokes for one replacement, applied with the cursor at the old text's end.
#[derive(Debug, PartialEq)]
enum Key {
    Left(usize),
    Right(usize),
    Backspace(usize),
    Type(String),
}

/// Plan the keys that turn `typed` into `target`. With `reach`, changes that
/// start further than that from the end are skipped. Returns the keys and the
/// text that will be on screen afterwards.
fn plan(typed: &str, target: &str, reach: Option<usize>) -> (Vec<Key>, String) {
    let old = tokens(typed);
    let new = tokens(target);
    let chars = |t: &[&str]| t.iter().map(|s| s.chars().count()).sum::<usize>();
    let typed_len = chars(&old);
    let accepted: Vec<Hunk> = diff(&old, &new)
        .into_iter()
        .filter(|h| reach.is_none_or(|r| typed_len - chars(&old[..h.a.start]) <= r))
        .collect();

    // What ends up on screen: old tokens with the accepted hunks swapped in.
    let mut result = String::new();
    let mut i = 0;
    for h in &accepted {
        result.extend(old[i..h.a.start].iter().copied());
        result.extend(new[h.b.clone()].iter().copied());
        i = h.a.end;
    }
    result.extend(old[i..].iter().copied());

    // Apply right to left so earlier offsets stay put.
    let mut keys = Vec::new();
    let mut cursor = typed_len;
    for h in accepted.iter().rev() {
        let start = chars(&old[..h.a.start]);
        let end = chars(&old[..h.a.end]);
        if cursor > end {
            keys.push(Key::Left(cursor - end));
        }
        if end > start {
            keys.push(Key::Backspace(end - start));
        }
        let insert: String = new[h.b.clone()].concat();
        cursor = start + insert.chars().count();
        if !insert.is_empty() {
            keys.push(Key::Type(insert));
        }
    }
    let result_len = result.chars().count();
    if cursor < result_len {
        keys.push(Key::Right(result_len - cursor));
    }
    (keys, result)
}

#[derive(Default)]
struct Typer {
    typed: String,
}

impl Typer {
    fn sync(&mut self, target: &str, reach: Option<usize>) {
        let (keys, result) = plan(&self.typed, target, reach);
        for key in keys {
            match key {
                Key::Left(n) => keys::arrow(keys::LEFT, n),
                Key::Right(n) => keys::arrow(keys::RIGHT, n),
                Key::Backspace(n) => keys::backspace(n),
                Key::Type(text) => keys::type_text(&text),
            }
        }
        self.typed = result;
    }
}

pub struct CursorStream {
    typer: Arc<Mutex<Typer>>,
    task: tauri::async_runtime::JoinHandle<()>,
}

impl CursorStream {
    /// Returns the stream and the sender to hand `LiveTranscript::start`.
    pub fn start() -> (Self, mpsc::UnboundedSender<String>) {
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        let typer = Arc::new(Mutex::new(Typer::default()));
        let live_typer = typer.clone();
        let task = tauri::async_runtime::spawn(async move {
            while let Some(mut partial) = rx.recv().await {
                // Skip to the newest partial if several queued up.
                while let Ok(next) = rx.try_recv() {
                    partial = next;
                }
                let typer = live_typer.clone();
                let _ = tauri::async_runtime::spawn_blocking(move || {
                    typer.lock().unwrap().sync(&partial, Some(LIVE_REACH_CHARS));
                })
                .await;
            }
        });
        (Self { typer, task }, tx)
    }

    /// Stop live typing and make the field hold exactly `text`.
    pub async fn finish(self, text: String) {
        self.task.abort();
        let typer = self.typer;
        let _ = tauri::async_runtime::spawn_blocking(move || {
            typer.lock().unwrap().sync(&text, None);
        })
        .await;
    }

    /// Stop live typing; whatever was typed stays.
    pub fn abort(self) {
        self.task.abort();
    }
}

#[cfg(target_os = "macos")]
mod keys {
    use std::ffi::c_void;
    use std::time::Duration;

    const KVK_DELETE: u16 = 51;
    pub const LEFT: u16 = 123;
    pub const RIGHT: u16 = 124;
    const HID_EVENT_TAP: u32 = 0;
    const EVENT_SOURCE_HID_SYSTEM: i32 = 1;
    /// Apps drop or reorder long unicode strings in one event; send short runs.
    const UTF16_PER_EVENT: usize = 16;
    const KEY_GAP: Duration = Duration::from_millis(2);

    #[link(name = "ApplicationServices", kind = "framework")]
    unsafe extern "C" {
        fn CGEventSourceCreate(state_id: i32) -> *mut c_void;
        fn CGEventCreateKeyboardEvent(source: *mut c_void, key: u16, down: bool) -> *mut c_void;
        fn CGEventKeyboardSetUnicodeString(event: *mut c_void, len: usize, chars: *const u16);
        fn CGEventSetFlags(event: *mut c_void, flags: u64);
        fn CGEventPost(tap: u32, event: *mut c_void);
        fn CFRelease(cf: *const c_void);
    }

    fn post(key: u16, chars: Option<&[u16]>) {
        unsafe {
            let source = CGEventSourceCreate(EVENT_SOURCE_HID_SYSTEM);
            for down in [true, false] {
                let event = CGEventCreateKeyboardEvent(source, key, down);
                if event.is_null() {
                    continue;
                }
                // Fn may still read as held right after the stopping tap.
                CGEventSetFlags(event, 0);
                if let Some(chars) = chars {
                    CGEventKeyboardSetUnicodeString(event, chars.len(), chars.as_ptr());
                }
                CGEventPost(HID_EVENT_TAP, event);
                CFRelease(event);
            }
            if !source.is_null() {
                CFRelease(source);
            }
        }
        std::thread::sleep(KEY_GAP);
    }

    pub fn backspace(count: usize) {
        for _ in 0..count {
            post(KVK_DELETE, None);
        }
    }

    pub fn arrow(key: u16, count: usize) {
        for _ in 0..count {
            post(key, None);
        }
    }

    pub fn type_text(text: &str) {
        let units: Vec<u16> = text.encode_utf16().collect();
        for run in units.chunks(UTF16_PER_EVENT) {
            post(0, Some(run));
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod keys {
    pub const LEFT: u16 = 0;
    pub const RIGHT: u16 = 0;
    pub fn arrow(_key: u16, _count: usize) {}
    pub fn backspace(_count: usize) {}
    pub fn type_text(_text: &str) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    fn apply(typed: &str, keys: &[Key]) -> String {
        let mut text: Vec<char> = typed.chars().collect();
        let mut cursor = text.len();
        for key in keys {
            match key {
                Key::Left(n) => cursor -= n,
                Key::Right(n) => cursor += n,
                Key::Backspace(n) => {
                    text.drain(cursor - n..cursor);
                    cursor -= n;
                }
                Key::Type(s) => {
                    for c in s.chars() {
                        text.insert(cursor, c);
                        cursor += 1;
                    }
                }
            }
        }
        assert_eq!(cursor, text.len(), "cursor should end at the end");
        text.into_iter().collect()
    }

    #[test]
    fn tokens_split_words_and_spaces() {
        assert_eq!(tokens("so  this is"), vec!["so", "  ", "this", " ", "is"]);
        assert!(tokens("").is_empty());
    }

    #[test]
    fn appending_only_types_the_new_words() {
        let (keys, result) = plan("So this", "So this is it.", None);
        assert_eq!(keys, vec![Key::Type(" is it.".into())]);
        assert_eq!(result, "So this is it.");
    }

    #[test]
    fn a_changed_word_is_replaced_in_place() {
        let (keys, result) = plan("hello world how are", "Hello world how are you", None);
        assert_eq!(result, "Hello world how are you");
        assert_eq!(apply("hello world how are", &keys), result);
        assert!(keys.contains(&Key::Backspace(5)), "{keys:?}");
    }

    #[test]
    fn plans_reproduce_the_target() {
        for (typed, target) in [
            ("", "Hi there"),
            ("I went to the store", "I went to the store, then home."),
            ("their going to", "They're going to go"),
            ("one two three four", "one three four"),
            ("So this is", "So"),
        ] {
            let (keys, result) = plan(typed, target, None);
            assert_eq!(result, target);
            assert_eq!(apply(typed, &keys), target, "{typed:?} -> {target:?}");
        }
    }

    #[test]
    fn live_reach_leaves_far_back_changes_alone() {
        let typed = format!("teh {}", "word ".repeat(40));
        let target = format!("The {}more", "word ".repeat(40));
        let (keys, result) = plan(&typed, &target, Some(20));
        assert!(result.starts_with("teh "));
        assert!(result.ends_with("more"));
        assert_eq!(apply(&typed, &keys), result);
    }
}
