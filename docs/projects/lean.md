# Lean Harness

Started 2026-12-05. A rework in place, not a new repo. The state before it is tagged `pre-lean`; check it out to see any surface this project removes.

## The model

Text comes in one way and gets reworked three ways.

- **In: dictation.** Fn dictation, Parakeet, Tidy, Clarify, paste, glossary and timing stay exactly as they work today. A typed first prompt is the other way in.
- **Compose.** A tool for refining a specific line of text. Getting from a raw dictation to Compose should take one step. Draws on `~/Projects/sentence`: one editable surface, alternatives tried in place, Clarity marks, Tighten.
- **Notes.** For capturing and expanding, not refining. Separate from Compose for now. Later, notes may borrow parts of Compose.
- **Images.** Possibly reworked as another way to transform the text, rather than a separate library.

## Open questions

Not decided. Answer these before building Compose.

1. Is a raw dictation something you can see in the app (a list of takes), or does it only exist on its way into Compose or a paste?
2. When a dictation goes to Compose, and Compose text goes to a note, is it copied or moved? Does the Compose version keep a link back to the dictation?
3. Does Compose keep its work (like Sentence's pads), or is it a short-lived editor that ends in copy or paste?
4. How do Compose and Notes sit together in the window and sidebar?
5. What does "rework into an image" mean in practice: an image generated from the text, or the text laid out as an image?
6. Does chat survive in any form, for example as asking about a note or a Compose draft?
7. iOS: companion (sync and contracts stay) or a standalone field recorder (most of sync can go)?

"Compose screen" already names the empty chat home (`ComposeHome.tsx`). Pick which one keeps the name before building.

## Size today

Non-test lines, CSS included, at `pre-lean`.

| Area | Renderer | Rust | Direction |
|---|---|---|---|
| Dictation | 1.4k | 6.0k | Keep as is |
| Providers / LLM | - | 2.1k | Keep |
| Notes and refine | 4.0k | 1.4k | Keep; refine moves toward Compose |
| Settings | 7.4k | 0.6k | Shrink to Voice, Models and keys, a little General |
| Chat | 8.6k | 2.2k | Depends on question 6 |
| Memory (conversation store, titles, search, Claude import) | - | 3.1k | Follows chat; search may carry over to notes |
| Images | 1.9k | 2.2k | Rework per question 5 |
| Sync | 0.6k | 3.2k | Depends on question 7 |
| Demo, layoutDebug, dev | 3.0k | - | Keep only what is still used |
| Sidebar, search, ui, browser shell | 6.8k | - | Keep, trimmed |

## UX inventory

Patterns already explored. Each row says where it lives at `pre-lean` so nothing is lost when its surface goes. Fill in the decision column as the model settles.

| Pattern | Where | Decision |
|---|---|---|
| Dictation controls: mic, wave, timer, cancel, finish, one set everywhere | `recording/DictationControls.tsx`, `DictationWave.tsx` | Keep |
| Floating pill when the take's surface is off screen | `recording/DictationPill.tsx` | Keep |
| Take pinned to its landing, keeps running across views | `recording/dictationTake.ts` | Keep; landings change to Compose and notes |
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
| Image canvas | `images/ImageCanvasView.tsx` | Depends on question 5 |

## Order of work

One slice and one commit each. Removals go first so the new surfaces are built on the lean base.

1. Answer the open questions above.
2. Design Compose in `npm run dev:browser`, starting from Sentence and the refine panel.
3. Remove what the answers rule out, smallest first. Chat and memory last: removing them touches the take's landings and the sidebar.
4. Build Compose as its own feature folder, `src/renderer/compose/`, and make it a landing for dictation.
5. Shrink Settings to what is left.
