# Lean Harness

Started 2026-12-05. A rework in place, not a new repo. The state before it is tagged `pre-lean`; check it out to see any surface this project removes.

## The model

A **prompt** is the root: a piece of text that came in, dictated or typed. Everything else is made from a prompt.

```
         ┌─> Chat     (the prompt opens a conversation)
         ├─> Image    (the prompt generates an image)
Prompt ──┼─> Compose  (the prompt is refined into a draft)
         └─> Note     (the prompt is copied into a note)
```

- **Prompts come in by dictation or typing.** Fn dictation, Parakeet, Tidy, Clarify, paste, glossary and timing stay exactly as they work today. A **take** is still the recording itself, one Fn press through to its transcript; every take produces a prompt. A typed prompt has no take.
- **Compose** refines a specific line of text into a draft. Getting from a prompt to Compose takes one step. Draws on `~/Projects/sentence`: one editable surface, alternatives tried in place, Clarity marks, Tighten.
- **Notes** are for capturing and expanding, not refining. Separate from Compose for now. Later, notes may borrow parts of Compose.
- **Chat and images** stop being places you go first. They are things you do with a prompt.

## Decisions

Answered by Will on 2026-12-05.

1. **The root is called a prompt.** "Take" stays as the internal term for the recording. Entry was tried and dropped. The code already uses "prompt" for model instructions (system prompt, `clarifyPrompt`, suggested prompts), so code for the new object needs a name that doesn't collide.
2. **Prompts are visible.** They show up in a list you can browse and open into any destination.
3. **Copy, with a link.** Sending a prompt somewhere, or a draft to a note, copies the text. The prompt stays as it was, and the copy remembers where it came from.
4. **Compose keeps drafts**, like Sentence's pads.
5. **One mixed list in the sidebar.** Prompts, drafts, notes and conversations sit in one list ordered by time, each marked by kind as today.
6. **Images are generated from text.** An image is generated from a prompt or a draft.
7. **Chat stays** as a surface for now, started from a prompt.
8. **iOS is decided later.** Sync and the shared contracts stay untouched during the desktop rework.
9. **Fn dictation that pastes into another app still creates a prompt.** Nothing about Fn dictation itself changes.

Add **prompt** to [the glossary](../glossary.md) when it ships, not before.

## Open questions

- **The refining tool's name.** "Compose" is a working name; "Compose screen" already names the empty chat home (`ComposeHome.tsx`). Editor was considered and is too broad.
- **Whether the tool's saved work needs its own name.** "Draft" is a placeholder from these notes, not a decision.
- **Can a draft go to chat or an image too, or only a prompt?** Any text to any destination is simpler to explain; prompts only is simpler to build.

## Size today

Non-test lines, CSS included, at `pre-lean`.

| Area | Renderer | Rust | Direction |
|---|---|---|---|
| Dictation | 1.4k | 6.0k | Keep as is |
| Providers / LLM | - | 2.1k | Keep |
| Notes and refine | 4.0k | 1.4k | Keep; refine moves toward Compose |
| Settings | 7.4k | 0.6k | Shrink to Voice, Models and keys, a little General |
| Chat | 8.6k | 2.2k | Keep for now |
| Memory (conversation store, titles, search, Claude import) | - | 3.1k | Keep with chat |
| Images | 1.9k | 2.2k | Rework: generate from a prompt or draft |
| Sync | 0.6k | 3.2k | Untouched until iOS is decided |
| Demo, layoutDebug, dev | 3.0k | - | Keep only what is still used |
| Sidebar, search, ui, browser shell | 6.8k | - | Keep, trimmed |

## UX inventory

Patterns already explored. Each row says where it lives at `pre-lean` so nothing is lost when its surface goes. Fill in the decision column as the model settles.

| Pattern | Where | Decision |
|---|---|---|
| Dictation controls: mic, wave, timer, cancel, finish, one set everywhere | `recording/DictationControls.tsx`, `DictationWave.tsx` | Keep |
| Floating pill when the take's surface is off screen | `recording/DictationPill.tsx` | Keep |
| Take pinned to its landing, keeps running across views | `recording/dictationTake.ts` | Keep; a take now produces a prompt, which may open in Compose or a note |
| Dictate over a selection to edit it | notes editor, commit `eb25460` | Keep; likely belongs in Compose |
| Refine panel: alternatives and Tighten, compared across providers | `notes/NoteRefinePanel.tsx`, `useNoteRefine.ts`, `src-tauri/src/notes/refine.rs`, commit `e15ebae` | Move toward Compose |
| Note right-click menu | `notes/NoteContextMenu.tsx` | |
| Sticky note windows | `notes/stickyWindow.ts`, `stickyNote.css`, `src-tauri/src/notes/sticky.rs` | |
| Note templates | `settings/NotesTemplatesTab.tsx`, `shared/writing.ts` | |
| Note print | `shared/notePrint.ts`, `src-tauri/src/notes/print.rs` | |
| Note width control | `notes/useNoteWidth.ts` | |
| Composer rim | `chat/composerRim/` (with its jig) | |
| Typed placeholder | `chat/useTypedPlaceholder.ts` | |
| Stream reveal hold and wait ticker | `chat/streamRevealHold.ts`, `streamWaitTicker.ts`, `streamEndScheduling.ts` | Candidate for Clarify streaming into Compose |
| Chat scroll controller | `chat/scroll/` | |
| Pasted text, note excerpt, document and attachment cards | `chat/PastedTextCard.tsx`, `NoteExcerptCard.tsx`, `DocumentCard.tsx`, `AttachmentCard.tsx` | |
| Dictation suggested prompt chips | `chat/DictationSuggestedPromptChips.tsx` | |
| Header quote on the empty compose screen | `chat/ComposeHome.tsx`, `shared/headerQuote.ts` | |
| Time-of-day background | `shared/timeOfDayBackground.ts` | |
| Animated sidebar and library arrivals | `sidebar/sidebar.css`, `sidebar/useLibraryArrivals.ts` | |
| Search palette | `search/SearchPalette.tsx` | |
| Menus, modals, tooltips, Storybook stories | `ui/` | Keep |
| Dictation timing timeline | `settings/dictationTimeline.ts`, `DictationTimingBody.tsx` | Keep |
| Spelling suggestions from recent dictations | `settings/SpellingSuggestions.tsx`, `src-tauri/src/recording/glossary_suggest.rs` | Keep |
| Image canvas | `images/ImageCanvasView.tsx` | Rework around generating from a prompt or draft |

## Order of work

One slice and one commit each. Removals go first so the new surfaces are built on the lean base.

1. Settle the open questions.
2. Design Compose in `npm run dev:browser`, starting from Sentence and the refine panel.
3. Remove what the decisions rule out (demo and debug surfaces, unused Settings), smallest first.
4. Add prompts to the sidebar list, then build Compose as its own feature folder and make it a landing for dictation.
5. Shrink Settings to what is left.
