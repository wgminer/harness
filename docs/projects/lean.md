# Lean Harness

Started 2026-12-05. A rework in place, not a new repo. The state before it is tagged `pre-lean`; check it out to see any surface this project removes.

## The model

A **prompt** is the root: a piece of text that came in, dictated or typed. Everything else is made from a prompt.

```
         ┌─> Chat     (the prompt opens a conversation)
         ├─> Image    (the prompt generates an image)
Prompt ──┼─> Composer (the prompt is refined into a draft)
         └─> Note     (the prompt is copied into a note)
```

- **Prompts come in by dictation or typing.** Fn dictation, Parakeet, Tidy, Clarify, paste, glossary and timing stay exactly as they work today. A **take** is still the recording itself, one Fn press through to its transcript; every take produces a prompt. A typed prompt has no take.
- **Composer** refines a specific line of text into a draft. Getting from a prompt to the Composer takes one step. Draws on `~/Projects/sentence`: one editable surface, whole-text rewrites previewed in place, saved versions. Word alternatives were tried and removed 2026-12-11.
- **Notes** are for capturing and expanding, not refining. Separate from the Composer for now. Later, notes may borrow parts of it.
- **Chat and images** stop being places you go first. They are things you do with a prompt.

## Decisions

Answered by Will on 2026-12-05.

1. **The root is called a prompt.** "Take" stays as the internal term for the recording. Entry was tried and dropped. The code already uses "prompt" for model instructions (system prompt, `clarifyPrompt`, suggested prompts), so code for the new object needs a name that doesn't collide.
2. **Prompts are visible.** They show up in a list you can browse and open into any destination.
3. **Copy, with a link.** Sending a prompt somewhere, or a draft to a note, copies the text. The prompt stays as it was, and the copy remembers where it came from.
4. **The Composer keeps drafts**, like Sentence's pads.
5. **One mixed list in the sidebar.** Prompts, drafts, notes and conversations sit in one list ordered by time, each marked by kind as today.
6. **Images are generated from text.** An image is generated from a prompt or a draft.
7. **Chat stays** as a surface for now, started from a prompt.
8. **iOS is decided later.** Sync and the shared contracts stay untouched during the desktop rework.
9. **Fn dictation that pastes into another app still creates a prompt.** Nothing about Fn dictation itself changes.
10. **The refining tool is the Composer.** The two things that use the name today are renamed: the chat composer becomes the **chat input**, and the compose screen (the empty home, `ComposeHome.tsx`) becomes **New prompt**, since typing there creates a prompt. The composer rim becomes the **input rim**. Editor and Refine were considered.
11. **The Composer is the only refine tool.** The notes refine panel (alternatives, Tighten, voice edits over a selection) and the older Ask AI and Fix spelling actions are removed from the product, UI and backend. Notes keep Cut, Copy, Paste and Ask in chat.

Add **prompt** to [the glossary](../glossary.md) when it ships, not before.

## Open questions

- **Whether the tool's saved work needs its own name.** "Draft" is a placeholder from these notes, not a decision.
- **Can a draft go to chat or an image too, or only a prompt?** Any text to any destination is simpler to explain; prompts only is simpler to build.

## Size today

Non-test lines, CSS included, at `pre-lean`.

| Area | Renderer | Rust | Direction |
|---|---|---|---|
| Dictation | 1.4k | 6.0k | Keep as is |
| Providers / LLM | - | 2.1k | Keep |
| Notes | 4.0k | 1.4k | Keep; refine removed, the Composer is the only refine tool |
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
| Take pinned to its landing, keeps running across views | `recording/dictationTake.ts` | Keep; a take now produces a prompt, which may open in the Composer or a note |
| Dictate over a selection to edit it | notes editor, commit `eb25460` | Removed from notes 2026-12-05; candidate for the Composer |
| Refine panel: alternatives and Tighten, compared across providers | `notes/NoteRefinePanel.tsx`, `useNoteRefine.ts`, `src-tauri/src/notes/refine.rs`, commit `e15ebae` | Removed from notes 2026-12-05, with Ask AI and Fix spelling; Tighten now serves the Composer; alternatives were removed 2026-12-11 |
| Note right-click menu | `notes/NoteContextMenu.tsx` | Keep: Cut, Copy, Paste, Ask in chat |
| Sticky note windows | `notes/stickyWindow.ts`, `stickyNote.css`, `src-tauri/src/notes/sticky.rs` | |
| Note templates | `settings/NotesTemplatesTab.tsx`, `shared/writing.ts` | |
| Note print | `shared/notePrint.ts`, `src-tauri/src/notes/print.rs` | |
| Note width control | `notes/useNoteWidth.ts` | |
| Composer rim (becomes the input rim) | `chat/composerRim/` (with its jig) | Keep |
| Typed placeholder | `chat/useTypedPlaceholder.ts` | |
| Stream reveal hold and wait ticker | `chat/streamRevealHold.ts`, `streamWaitTicker.ts`, `streamEndScheduling.ts` | Candidate for Clarify streaming into the Composer |
| Chat scroll controller | `chat/scroll/` | |
| Pasted text, note excerpt, document and attachment cards | `chat/PastedTextCard.tsx`, `NoteExcerptCard.tsx`, `DocumentCard.tsx`, `AttachmentCard.tsx` | |
| Dictation suggested prompt chips | `chat/DictationSuggestedPromptChips.tsx` | Removed on desktop 2026-12-11, with the model call that picked one; a fixed Ask in chat button replaces them. iOS keeps its own. |
| Header quote on the empty compose screen (becomes New prompt) | `chat/ComposeHome.tsx`, `shared/headerQuote.ts` | |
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
2. **Done 2026-12-05.** Rename the chat composer to chat input, the compose screen to New prompt, and the composer rim to input rim, in code, iOS and the glossary. Stored names were kept so existing data still loads: the `openToComposeOnLaunch` setting, the iOS draft keys `harness.composeDraft` and `harness.composerDraftCache`, and the rim's localStorage keys. The textarea inside the chat input, which already used the class `chat-input`, is now `chat-input-field`. The inventory below still lists `pre-lean` paths.
3. Design the Composer in `npm run dev:browser`, starting from Sentence and the refine panel.
4. Remove what the decisions rule out (demo and debug surfaces, unused Settings), smallest first.
5. Add prompts to the sidebar list, then build the Composer as its own feature folder and make it a landing for dictation. **Landing done 2026-12-05:** a dictation with no reply opens in the Composer, its reply pills in the bottom strip, and edits save into the dictation's own text (Will chose this over keeping the original). The dev Composer page and the Open in Composer button were removed.
6. Shrink Settings to what is left.
