# Harness glossary

Shared vocabulary for product and agent conversations. Prefer these terms over near-synonyms when talking about the app.

## Identity

| Term | Meaning |
|---|---|
| **Harness** | The product: a personal, offline-first place around a language model (voice, notes, chat). |
| **Harness Dev** | Dev build (`npm run dev`): separate Dock name + data dir; credentials, sync, and audio are not split from installed. |
| **Desktop** | Tauri app (Rust + React) — primary client. |
| **Browser / Harness Web** | Debug shell: the desktop React chat UI in a regular browser (`npm run dev:browser`). localStorage only; not a shipped client. |
| **Harness Mobile / iOS** | Native companion: capture + Q&A + sync — not desktop parity. |

## Surfaces

A **surface** is a specific part of the app — typically a UI screen or focused interaction area (e.g. chat UI, dictation screen, notes, settings), not a platform/client.

### Important distinction

| Term | Meaning |
|---|---|
| **Chat UI** | The conversation surface: message thread, chat input, chat modes, streaming replies. |
| **Dictation screen** | The voice-capture / transcription chrome: one set of controls (`DictationControls`) everywhere. Idle shows a mic; recording shows wave, timer, cancel, finish; transcribing shows “Transcribing…” and cancel. It sits inline on the take's surface (chat input, note toolbar), or in a floating pill when that surface is off screen. Distinct from the chat UI even when dictation lands in a conversation. |

## Core objects

| Term | Meaning |
|---|---|
| **Conversation** | A chat thread: messages over time, optional title, optional chat mode. |
| **Message** | One turn (`user` / `assistant` / `system`) plus optional attachments, tool calls, model, timestamp. |
| **Note** | Markdown document in the notes store; editable in the writing surface; can receive AI edit proposals. |
| **Image** | Image library / attachment object, distinct from notes. |

## Chat & cognition

| Term | Meaning |
|---|---|
| **System prompt** | Assembled instructions for a request: shared contract + platform overlay + recent-conversations and temporal blocks. |
| **Context / context preview** | What actually goes to the model for a turn (prompt layers, selected memories, messages, tools) — the legible surface of a request. |
| **Tools** | Model-callable functions from the tools contract. Schemas sit beside the prompt, not inside it. |
| **Streaming** | Incremental assistant output (and related UI flush batching). |
| **Provider / model** | Where completions come from (OpenAI API or OpenAI-compatible local, e.g. Ollama). |

## Voice

| Term | Meaning |
|---|---|
| **Dictation** | Speech → text on device (Parakeet on macOS, Apple Speech on iOS). Often enters through the **dictation screen**, then may continue in the **chat UI**. |
| **Take** | One dictation, from mic or Fn, start to transcript. There is only ever one. It is pinned to a **landing** (a note or a conversation) when it starts and keeps running if you change views. The text goes into the landing: at the caret in a note, into the draft in a chat input. |
| **Fn dictation / global hotkey** | Background Fn shortcut (needs Accessibility); optional bring-to-front. |
| **Transcript cleanup** | Optional post-pass via OpenAI to polish dictation. |
| **Preferred spellings** | Canonical names/terms injected into cleanup (close variants included). Applied only when cleanup runs. |
| **Recording** | Captured audio; local-only under shared `~/Library/Application Support/Harness/Recordings/` (Dev + Dist; not synced). |

## Notes & writing

| Term | Meaning |
|---|---|
| **Writing surface** | Notes editor UI. |
| **Template** | Seed title/body for new notes (Blank + user templates). |

## Sync & data

| Term | Meaning |
|---|---|
| **App data / profile root** | On-disk home (`~/Library/Application Support/Harness` or `…/Harness Dev`). |
| **Profile layout** | `Conversations/` (one JSON per conversation) and `Notes/` (one Markdown file per note) at the profile root; everything else (`app-state` indexes, settings, sync state) in hidden `.harness/`. Synced files keep the older `app-state/messages_*` / `app-state/notes/*` paths. |
| **Sync (R2)** | Optional Cloudflare R2 backup/sync of app-state + settings across devices. |
| **Sync index** | Remote list of every synced file by content hash (`manifest.json` points at it). Each file is its own object, so a sync moves only what changed. The older format was one bundle; both apps still read it and upgrade it. |
| **Handoff** | Harness is used on one device at a time: sync sends when you leave a device and fetches when you arrive at one. No polling. |
| **Sync pairing / QR** | Desktop→iOS setup for shared R2 credentials. |
| **Conflict review** | UI when sync pulls diverge from local. |
| **Credentials** | Secrets in OS credential store (not plain settings JSON). |
| **Setup gap / setup notice** | First-run or missing config (API key required on desktop; R2 / Accessibility recommended). |

## Principles & engineering

| Term | Meaning |
|---|---|
| **Personal / portable / legible / exploratory** | README principles — opinionated, leave-with-your-data, see context assembly, learning lab. |
| **Offline-first** | Local store is source of truth; sync is optional. |
| **Contract** | Shared JSON under `resources/contracts/` — single source across TS/Rust/Swift. |
| **Parity test** | Test that fails when mirrored clients or contracts drift (IPC names, versions, etc.). |

## Easy to muddy

- **Chat UI ≠ dictation screen** — voice capture/transcription UI vs the conversation thread/chat input.
- **Surface ≠ Desktop/iOS** — a surface is a part of the app UI; Desktop and Mobile are clients.
- **Harness vs Harness Dev** — display name + data folder only; not a separate sync identity.
- **Browser / Harness Web ≠ Desktop** — same React chat UI for local debugging; localStorage, no Tauri, not a shipped client.
