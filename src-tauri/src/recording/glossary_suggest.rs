//! Suggested preferred spellings, counted from the user's own recent dictations.
//!
//! No model call: names and terms are words capitalized mid-sentence, kept when
//! they recur and are not usually written in lowercase.

use std::collections::{HashMap, HashSet};

use serde::Serialize;
use tauri::State;

use crate::memory::{get_memory_dir, load_conversations_in, load_messages_in, ConversationSessionKind};
use crate::state::AppState;

const LOOKBACK_DAYS: i64 = 90;
const MIN_COUNT: usize = 5;
const MAX_SUGGESTIONS: usize = 30;

/// Capitalized for grammar, not because they are names.
const IGNORED: &[&str] = &["I", "I'm", "I've", "I'll", "I'd", "OK", "Okay"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlossarySuggestion {
    pub term: String,
    pub count: usize,
}

fn is_capitalized(word: &str) -> bool {
    word.chars().next().is_some_and(|c| c.is_uppercase()) && word.chars().count() >= 2
}

/// Short all-caps words (UI, API, DM) come out of transcription spelled right already.
fn is_short_acronym(term: &str) -> bool {
    term.chars().count() <= 3 && term.chars().all(|c| c.is_uppercase() || c.is_ascii_digit())
}

/// Words with surrounding punctuation trimmed, each flagged when it starts a sentence.
fn words(text: &str) -> Vec<(String, bool, bool)> {
    let mut out = Vec::new();
    let mut sentence_start = true;
    let text = text.replace('\u{2019}', "'");
    for raw in text.split_whitespace() {
        let word: String = raw
            .trim_matches(|c: char| !c.is_alphanumeric() && c != '\'')
            .trim_end_matches("'s")
            .to_string();
        let ends_sentence = raw.ends_with(['.', '!', '?', ':']) || raw.ends_with(".\"");
        // A comma or other mid-sentence mark breaks a run of names ("Kyle, Dan").
        let breaks_run = ends_sentence || raw.ends_with([',', ';', ')']);
        if !word.is_empty() {
            out.push((word, sentence_start, breaks_run));
        }
        sentence_start = ends_sentence;
    }
    out
}

/// Count names and terms across `texts`, dropping ones already in `existing`.
pub fn count_terms(texts: &[String], existing: &[String]) -> Vec<GlossarySuggestion> {
    let mut capitalized: HashMap<String, usize> = HashMap::new();
    let mut lowercase: HashMap<String, usize> = HashMap::new();
    for text in texts {
        let mut run: Vec<String> = Vec::new();
        let flush = |run: &mut Vec<String>, counts: &mut HashMap<String, usize>| {
            if (1..=2).contains(&run.len()) {
                *counts.entry(run.join(" ")).or_default() += 1;
            }
            run.clear();
        };
        for (word, starts_sentence, breaks_run) in words(text) {
            if !is_capitalized(&word) {
                *lowercase.entry(word.to_lowercase()).or_default() += 1;
                flush(&mut run, &mut capitalized);
                continue;
            }
            if starts_sentence || IGNORED.contains(&word.as_str()) {
                flush(&mut run, &mut capitalized);
            } else {
                run.push(word);
            }
            if breaks_run {
                flush(&mut run, &mut capitalized);
            }
        }
        flush(&mut run, &mut capitalized);
    }

    let known: HashSet<String> = existing.iter().map(|t| t.to_lowercase()).collect();
    let mut out: Vec<GlossarySuggestion> = capitalized
        .into_iter()
        .filter(|(term, count)| {
            *count >= MIN_COUNT
                && !is_short_acronym(term)
                && !known.contains(&term.to_lowercase())
                // "Spec" mid-sentence a few times but "spec" most of the time is not a name.
                && lowercase.get(&term.to_lowercase()).copied().unwrap_or(0) < *count
        })
        .map(|(term, count)| GlossarySuggestion { term, count })
        .collect();
    out.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.term.cmp(&b.term)));
    out.truncate(MAX_SUGGESTIONS);
    out
}

/// First message of each dictation from the last 90 days.
async fn recent_dictation_texts(state: &AppState) -> Vec<String> {
    let memory_dir = get_memory_dir();
    let cutoff = chrono::Utc::now().timestamp_millis() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000;
    let conversations = load_conversations_in(state, &memory_dir).await;
    let mut texts = Vec::new();
    for (id, meta) in conversations {
        if meta.created_at < cutoff || meta.session_kind != Some(ConversationSessionKind::Dictation) {
            continue;
        }
        let messages = load_messages_in(state, &memory_dir, &id).await;
        if let Some(first) = messages.into_iter().find(|m| m.role == "user") {
            texts.push(first.content);
        }
    }
    texts
}

/// Spellings worth adding to the glossary, most frequent first.
#[tauri::command(rename_all = "camelCase")]
pub async fn recording_suggest_glossary(state: State<'_, AppState>) -> Result<Vec<GlossarySuggestion>, String> {
    let settings = crate::settings::get_settings(&state.write_chains).await;
    let existing = crate::recording::transcript_cleanup::resolve_glossary(settings.get("transcription"));
    let texts = recent_dictation_texts(&state).await;
    Ok(count_terms(&texts, &existing))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(lines: &[&str], times: usize) -> Vec<String> {
        lines.iter().flat_map(|l| std::iter::repeat_n(l.to_string(), times)).collect()
    }

    fn terms(found: &[GlossarySuggestion]) -> Vec<&str> {
        found.iter().map(|s| s.term.as_str()).collect()
    }

    #[test]
    fn counts_mid_sentence_names_and_two_word_names() {
        let found = count_terms(&texts(&["Ask Kyle to check the Block Kit layout in Slack."], 5), &[]);
        assert_eq!(terms(&found), vec!["Block Kit", "Kyle", "Slack"]);
        assert!(found.iter().all(|s| s.count == 5));
    }

    #[test]
    fn ignores_sentence_starts_and_the_pronoun() {
        let found = count_terms(&texts(&["Then I told him. Maybe we wait."], 6), &[]);
        assert!(found.is_empty(), "{found:?}");
    }

    #[test]
    fn commas_split_lists_of_names() {
        let found = count_terms(&texts(&["send it to Kyle, Dan and Justin"], 5), &[]);
        assert_eq!(terms(&found), vec!["Dan", "Justin", "Kyle"]);
    }

    #[test]
    fn drops_rare_terms_existing_terms_and_mostly_lowercase_words() {
        let mut input = texts(&["the Slackbot replied in Slack"], 5);
        input.extend(texts(&["ping Miguel about it"], 4));
        input.extend(texts(&["write the Spec now"], 5));
        input.extend(texts(&["the spec is late"], 6));
        let found = count_terms(&input, &["slack".into()]);
        assert_eq!(terms(&found), vec!["Slackbot"]);
    }

    #[test]
    fn skips_short_acronyms_and_curly_contractions() {
        let found = count_terms(&texts(&["so I\u{2019}m fixing the UI for the API in GitHub"], 5), &[]);
        assert_eq!(terms(&found), vec!["GitHub"]);
    }

    #[test]
    fn possessives_count_as_the_name() {
        let found = count_terms(&texts(&["read Kyle's notes"], 5), &[]);
        assert_eq!(terms(&found), vec!["Kyle"]);
    }
}
