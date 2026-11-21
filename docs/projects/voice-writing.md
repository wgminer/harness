# Voice writing

Plan written 2026-11-21 for desktop 0.10.8. Not yet on the [roadmap](../../ROADMAP.md); see "Open decisions".

**Status (2026-11-21):** slices 1 to 7 are built on branch `voice-writing`, one commit each. Lint, typecheck, the JS suite and `cargo test --lib` pass. Nothing has been run in the app yet, and the iOS tests for the Clarify rename have not been run. Slice 0 (switching to Parakeet) is still Will's. Two things differ from the plan below: Clarify has its own pane in Settings > Voice (the spellings block only shows while cleanup is on), and the new IPC commands live next to the other recording commands in `src-tauri/src/recording/` rather than in `commands/`.

Harness is a voice tool first. Will dictates, Harness tidies the transcript and pastes it. When a dictation needs real editing, he takes it to Claude and asks for a clearer version. The goal of this project is to make that second step happen inside Harness, in his writing style, so the trip to Claude stops.

## Two kinds of cleanup

These are different jobs and must stay separate in code, settings, and copy.

| | Tidy | Clarify |
|---|---|---|
| When | Every dictation, automatically | Only when Will asks for it |
| Job | Remove filler and false starts, fix punctuation and spellings | Say what was dictated more clearly, ready to share |
| May reword or reorder | No | Yes |
| Model | Small tier, reasoning off | Chat tier |
| Writing style applied | No | Yes |
| Exists today | Yes: Settings > Voice > Clean up | Partly: the Cleanup reply action in the dictation screen |

Will confirmed the names Tidy and Clarify on 2026-11-21. In the UI today the automatic pass is called "Clean up" and the reply action is "Cleanup", which is one name for two things. Slice 1 renames the reply action to Clarify.

## What usage showed

From the installed app's data on 2026-11-21 (about 2,300 dictations).

- **Dictation is the product.** 340 to 485 dictations a month since June, on weekdays. Chat fell from 96 conversations in July to 4 in November.
- **Dictations are short work messages.** Median 44 words. "Slack" appears 327 times in 1,376 recent dictations, with colleagues' names.
- **Reply actions are not used.** Proofread was suggested on 265 dictations and run on 3. By the time the action shows, the text is already pasted somewhere else. Clarify has to be reachable from the keyboard at dictation time.
- **Tidy works.** Dictations with leftover filler fell from 87 of 339 in August to 13 of 229 in November.
- **The wait is the Tidy call.** Last five dictations: transcribe 0.7 to 5.0 s (Apple Speech), Tidy 1.2 to 3.8 s (`gpt-6-luna`), paste 0.13 s.
- **Parakeet is faster and already downloaded.** On nine real recordings it took 0.3 to 1.5 s, including one of 3.8 minutes. The engine setting is still Apple Speech. Accuracy was not compared.
- **The glossary is empty.** The cost shows in the transcripts: "Sockbot" 12 times against "Slackbot" 38, "Dream Force", "Slack Force", "BlockKit" and "Block Kit" both.
- **Only five timings are kept**, so there is little data to judge speed work.

## Rules for whoever builds this

Read [AGENTS.md](../../AGENTS.md) first. In addition:

- One slice per branch, one commit per slice. Branch from `main` once `notes-dictation-feedback` is merged; until then branch from `notes-dictation-feedback`.
- Do not run `npm run dev` or `npm run build`. Do not bump the version. Ask Will to test using the "Will tests" steps in each slice.
- Before committing: `npm run lint && npm run typecheck && npm test`, and `cargo test --lib` from `src-tauri/` if Rust changed.
- No emojis in code, comments, or docs. Avoid new console logging.
- `recording.rs` is 780 lines and `sync.rs` is over the limit. Put new Rust code in a child module, not in those files.
- If a slice turns out to need something this doc did not expect, stop and write down what you found. Do not widen the slice.

Do the slices in order. Slices 1 to 3 are the point of the project. Slices 4 to 7 are independent of each other.

---

## Slice 0: switch to Parakeet (no code)

Will sets Settings > Voice > engine to Parakeet and uses it for a week. If accuracy is worse than Apple Speech, switch back and note it here.

---

## Slice 1: Clarify prompt and the reply action rename

**Goal:** one Rust function that clarifies a transcript, and the dictation reply action called Clarify.

**Steps**

1. Add `clarifyPrompt` to [`resources/contracts/transcriptCleanup.json`](../../resources/contracts/transcriptCleanup.json). Draft:

   > Rewrite this dictation so it says the same thing clearly, ready to send. Cut filler, false starts, repeats, and hedges that add nothing. Fix run-ons and reorder sentences when that helps. Keep the speaker's meaning, facts, names, and tone. Keep it in the first person. Never make it longer than the original. Do not add greetings, sign-offs, headings, or bullet points unless the speaker asked for them. Do not add new information.

   iOS also loads this file. Check that the Swift decoder ignores the new key (or add it there) and that the iOS contract tests still pass.
2. New module `src-tauri/src/recording/clarify.rs` with `pub async fn clarify_transcript(settings: &Value, text: &str) -> Result<String, String>`.
   - Use `crate::llm::complete` with `ModelTier::Chat`, `reasoning_effort: crate::openai::CHAT_REASONING_EFFORT`, `json: false`.
   - System prompt: the same "you are a transcript editor, not a chatbot" base that Tidy uses, then `clarifyPrompt`, then the preferred spellings (reuse `resolve_glossary` and `append_preferred_spellings` from `recording/transcript_cleanup.rs`).
   - Wrap the transcript in the same `<<<TRANSCRIPT>>>` / `<<<END>>>` markers Tidy uses. The marker constants and `looks_like_chatbot_reply` / `resolve_cleanup_output` live in `recording.rs`; make them `pub(crate)` and reuse them, do not copy them.
   - Time it with `StepTimer::start("Clarify", model)`.
   - On error or a chatbot-style reply, return the input text unchanged.
3. Rename the reply action `Cleanup` to `Clarify` in [`dictationSuggestedPrompts.json`](../../resources/contracts/dictationSuggestedPrompts.json), `src/shared/dictationSuggestedPrompts.ts`, the Rust and Swift readers, and their tests. Commit `340878e` did this rename from Proofread; follow the same file list. In `systemPrompt.json` change "A cleanup makes spoken text clear..." to "A clarify makes spoken text clear...".
4. Dictations already tagged `Cleanup` or `Proofread` fall back to Run. That is the existing behaviour for unknown words; confirm it with a test.

**Done when:** unit tests cover the prompt builder (spellings included, markers present) and the fallback to the original text. `clarify_transcript` has no caller yet.

**Will tests:** nothing to test until slice 2.

---

## Slice 2: Clarify from the keyboard

**Goal:** Will stops a recording with Shift held and the clarified text is pasted. This is the slice that replaces the trip to Claude.

**Gesture (confirmed by Will):** a recording is started and stopped by tapping Fn. If Shift is down when the stopping tap is released, the dictation is clarified. Plain Fn stays exactly as it is.

**Steps**

1. `src-tauri/src/recording/fn_tap.rs`: in `handle_fn_event`, read `event.modifierFlags().contains(NSEventModifierFlags::Shift)` and pass it with the edge. Change `FnTapCallbacks.on_edge` to `Fn(&str, i64, bool)`.
2. `src-tauri/src/recording/global_session.rs`: `reduce_fn_edge` takes the shift flag. Change the effect to `StopRecording { clarify: bool }`. Shift is only read on the Up edge that stops a recording; it never affects starting. Add reducer tests for both cases.
3. `src-tauri/src/recording/global.rs`: `dispatch_fn_edge` gains the flag. The external button, external trigger, in-app stop, and e2e callers (`external_button.rs`, `external_trigger.rs`, `global.rs` lines near 532 and 549) pass `false`.
4. `src-tauri/src/recording/global_effects.rs`: carry `clarify` from the `StopRecording` arm through `run_stop_pipeline_from_path` and `stop_pipeline` into the transcription call.
5. When `clarify` is true, run transcribe then `clarify_transcript` on the raw transcript, and skip Tidy. One model call, not two. When false, nothing changes.
6. Clarify needs a provider key even if Tidy is switched off. With no provider, paste the raw transcript, as Tidy does today.
7. The saved dictation message holds the clarified text, since that is what was pasted. The recording is still linked, so Retry Last Recording still works.

**Done when:** reducer tests pass; a plain Fn dictation produces the same steps in Settings > Status as before; a Shift+Fn dictation shows a Clarify step and no Cleanup step.

**Will tests**

1. Dictate a rambling 30 seconds into Slack and stop with plain Fn. The result should read like today.
2. Dictate the same thing and stop with Shift+Fn. The pasted text should be shorter and clearer, with the same facts.
3. Start a recording with Shift held by accident. It should behave like a normal start.
4. Say whether Shift+Fn is comfortable. If not, the fallback gesture is a double tap of Fn to stop.

---

## Slice 3: writing style for Clarify

**Goal:** Clarify writes the way Will writes, using the voice file in his preferences repo as the single source.

**Steps**

1. New setting `transcription.styleFilePath` (string, default empty). Follow the Setting checklist in AGENTS.md: `Settings` and `DEFAULT_SETTINGS` in `src/shared/types.ts`, `default_settings()` in `src-tauri/src/settings.rs`.
2. UI in `src/renderer/settings/VoiceSettingsTab.tsx`, in the Clean up pane below the glossary: a "Writing style" row with a path field and a one-line status ("Loaded, 8,545 characters" or "File not found"). Helper copy: "A file describing how you write. Used when you clarify a dictation." Follow the settings UI rules: no all-caps labels, no numbered labels.
3. In `clarify.rs`, if the path is set, read the file on each call. Expand a leading `~`. Strip YAML frontmatter (a leading block between `---` lines). Cap at 12,000 characters. Append it to the system prompt under a "Writing style" heading, after the clarify prompt and before the spellings.
4. If the file is missing or unreadable, clarify without it. Do not fail the dictation.
5. Do not add the style file to Tidy. It would slow every dictation and make Tidy rewrite.

**Done when:** tests cover frontmatter stripping, the cap, and the missing-file path.

**Will tests:** set the path to `~/Projects/preferences/skills/voice/skill.md`. Clarify three real dictations with and without it and compare. The setting syncs with other settings; the path means nothing on iOS, which is fine because iOS does not clarify.

---

## Slice 4: keep 50 timings

**Goal:** enough data to judge speed.

In `src-tauri/src/dictation_timing.rs` change `MAX_DICTATIONS` from 5 to 50. Check that Settings > Status still shows only the most recent few; if it renders the whole list, cap what it shows at 5. Update any test that assumes 5.

**Will tests:** after a few days, Status still looks the same.

---

## Slice 5: suggested spellings

**Goal:** fill the glossary from Will's own dictations. This is the lightweight memory for a voice tool: spellings and style, in plain files, with no nightly job.

**Steps**

1. New IPC command `transcription:suggestGlossary`. Follow the IPC checklist in AGENTS.md (handler in `src-tauri/src/commands/`, `generate_handler!`, `HarnessAPI`, `desktopAdapter.ts`, a stub in `browserAdapter.ts` that returns an empty list).
2. Put the logic in a new `src-tauri/src/recording/glossary_suggest.rs`. Read the first user message of each dictation conversation from the last 90 days. Count capitalized terms that are not at the start of a sentence, including two-word names ("Block Kit"). Keep terms seen 5 or more times, drop ones already in the glossary, return the top 30 with counts. No model call.
3. UI in the Voice tab under the glossary field: a "Suggested" row of chips, each with the term and its count. Clicking one adds it to the glossary. Load suggestions when the pane opens, not on app start.
4. Will resolves variants himself: if both "Sockbot" and "Slackbot" show, he adds the right one.

**Done when:** tests cover the counting on fixture text (sentence starts ignored, two-word names kept, existing terms dropped).

**Will tests:** open Settings > Voice. The suggestions should include Slackbot, Salesforce, Block Kit, and the colleagues he mentions most.

---

## Slice 6: tell a paste from a copy by sound

**Goal:** a different, neutral cue when the transcript was copied but there was no text field to paste into.

Harness always posts Cmd+V and always plays the Done chime. It does not know whether the paste landed.

**Steps**

1. In `src-tauri/src/recording/macos_paste.rs` add a check that returns `Some(true)`, `Some(false)`, or `None` for "the focused element in the target app accepts text". Use the Accessibility API: `AXUIElementCreateApplication(pid)`, the `AXFocusedUIElement` attribute, then treat it as a text target if its role is `AXTextField`, `AXTextArea`, `AXComboBox`, or `AXSearchField`, or if `AXSelectedTextRange` is settable. Any AX error is `None`.
2. Still post Cmd+V in every case. This slice changes the sound only.
3. Add `Chime::Copied` in `src-tauri/src/recording/chime.rs`: one soft note, for example `(523.0, 0.14)`. It must not sound like `Error` or `Cancel`. Add it to `Chime::parse`.
4. In `global_effects.rs`, play `Copied` instead of `Done` only on `Some(false)`. `Some(true)` and `None` play `Done`.
5. Record the result as the Paste step's detail in dictation timings ("field", "no field", "unknown"), so the miss rate becomes visible.

**Risk:** Slack, Claude, and other Electron apps often do not expose their text fields to Accessibility. If those come back `None`, the slice is harmless there. If they come back `Some(false)` while a field is focused, the cue is wrong and the slice should be reverted, keeping only step 5.

**Will tests:** dictate into Slack, Claude, a browser text box, Notes, and with Finder focused. Only Finder should give the new sound. Report what the Paste step shows in Status for each.

---

## Slice 7: Fix spelling on the small model

**Goal:** the note selection menu's Fix spelling returns quickly.

In `src-tauri/src/notes.rs`, `propose_note_spell_check` goes through `note_completion`, which uses the Chat tier with reasoning on and `json: true` while the prompt asks for plain text. Give the spell check its own call with `ModelTier::Cleanup`, `reasoning_effort: crate::openai::SMALL_MODEL_REASONING_EFFORT`, and `json: false`. Leave `propose_note_edit` alone.

**Will tests:** select a paragraph with typos in a note and run Fix spelling. It should come back faster than before and change only the mistakes.

---

## Not in this plan

- **Streaming transcription.** With Parakeet under a second, it would save little. Revisit only if slice 0 fails.
- **Skipping Tidy on short dictations.** It would bring filler back.
- **A voice file for Tidy.** See slice 3.
- **Sentence-style clarity marks in notes.** Worth considering after Clarify is in daily use.
- **Tasks, images, and the coding agent.** Left as they are.

## Open decisions

1. **The reply-action classifier.** Every dictation makes a model call to pick a reply action that is used on about 1% of them. Options: keep it, run it only when a dictation is opened in the app, or replace it with a fixed row of actions. Decide after Clarify from the keyboard has been in use for two weeks.
2. **Roadmap.** `ROADMAP.md` still names the coding agent and sleep memory as the two big bets. If this project is now the main line, the roadmap should say so.
