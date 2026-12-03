//! Prototype: type a take's text at the cursor while it is being spoken.
//!
//! Partials from the speech helper are re-transcriptions of the take so far, so
//! earlier words can still change. Only the stable part (all but the last word)
//! is typed live; each update backspaces to where it differs and types the rest.
//! On stop, the final transcript is reconciled the same way, so the field ends
//! up holding exactly the raw transcript. Keystrokes go to whatever has focus.
//!
//! Dev builds only for now (`HARNESS_DEV=1`), for unfocused Fn and button takes.

use std::sync::{Arc, Mutex};

use tokio::sync::mpsc;

/// A live update that would erase more than this is skipped; the final
/// transcript still reconciles everything.
const MAX_LIVE_BACKSPACES: usize = 24;

/// What to type for a partial: every word but the last, which is often cut off.
fn stable_prefix(partial: &str) -> String {
    let words: Vec<&str> = partial.split_whitespace().collect();
    if words.len() < 2 {
        return String::new();
    }
    let mut out = words[..words.len() - 1].join(" ");
    out.push(' ');
    out
}

/// Backspaces and text that turn `typed` into `target`.
fn edit(typed: &str, target: &str) -> (usize, String) {
    let common = typed
        .chars()
        .zip(target.chars())
        .take_while(|(a, b)| a == b)
        .count();
    let deletes = typed.chars().count() - common;
    (deletes, target.chars().skip(common).collect())
}

#[derive(Default)]
struct Typer {
    typed: String,
}

impl Typer {
    fn sync(&mut self, target: &str, max_deletes: Option<usize>) {
        let (deletes, insert) = edit(&self.typed, target);
        if deletes == 0 && insert.is_empty() {
            return;
        }
        if max_deletes.is_some_and(|max| deletes > max) {
            return;
        }
        keys::backspace(deletes);
        keys::type_text(&insert);
        self.typed = target.to_string();
    }
}

pub struct CursorStream {
    typer: Arc<Mutex<Typer>>,
    task: tauri::async_runtime::JoinHandle<()>,
}

impl CursorStream {
    /// Dev builds only while this is a prototype.
    pub fn enabled() -> bool {
        cfg!(target_os = "macos") && crate::env_util::is_harness_dev()
    }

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
                let target = stable_prefix(&partial);
                let _ = tauri::async_runtime::spawn_blocking(move || {
                    typer.lock().unwrap().sync(&target, Some(MAX_LIVE_BACKSPACES));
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

    pub fn type_text(text: &str) {
        let units: Vec<u16> = text.encode_utf16().collect();
        for run in units.chunks(UTF16_PER_EVENT) {
            post(0, Some(run));
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod keys {
    pub fn backspace(_count: usize) {}
    pub fn type_text(_text: &str) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_prefix_holds_back_the_last_word() {
        assert_eq!(stable_prefix("hello"), "");
        assert_eq!(stable_prefix("hello wor"), "hello ");
        assert_eq!(stable_prefix(" so this is "), "so this ");
    }

    #[test]
    fn edit_backspaces_to_the_first_difference() {
        assert_eq!(edit("", "Hi there"), (0, "Hi there".into()));
        assert_eq!(edit("hello ", "Hello, world"), (6, "Hello, world".into()));
        assert_eq!(edit("So this ", "So this is it."), (0, "is it.".into()));
        assert_eq!(edit("So this is ", "So this"), (4, String::new()));
    }
}
