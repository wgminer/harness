//! Pure state machine for global Fn recording: single tap toggles recording on/off; Escape cancels.
//! Holding Shift on the tap that stops a recording asks for Clarify.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SessionMode {
    None,
    Recording,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FnRecordingState {
    pub session: SessionMode,
    pub tap_down_ms: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FnEdge {
    Down,
    Up,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GlobalRecordingEffect {
    StartRecording,
    /// `clarify`: rewrite the take more clearly instead of the usual cleanup.
    StopRecording { clarify: bool },
    CancelRecording,
}

pub fn create_initial_fn_recording_state() -> FnRecordingState {
    FnRecordingState {
        session: SessionMode::None,
        tap_down_ms: None,
    }
}

pub fn reduce_fn_edge(
    state: FnRecordingState,
    phase: FnEdge,
    ms: i64,
    shift: bool,
) -> (FnRecordingState, Vec<GlobalRecordingEffect>) {
    match phase {
        FnEdge::Down => reduce_down(state, ms),
        FnEdge::Up => reduce_up(state, ms, shift),
    }
}

fn reduce_down(
    state: FnRecordingState,
    ms: i64,
) -> (FnRecordingState, Vec<GlobalRecordingEffect>) {
    (
        FnRecordingState {
            tap_down_ms: Some(ms),
            ..state
        },
        Vec::new(),
    )
}

fn reduce_up(
    state: FnRecordingState,
    _ms: i64,
    shift: bool,
) -> (FnRecordingState, Vec<GlobalRecordingEffect>) {
    if state.tap_down_ms.is_none() {
        return (state, Vec::new());
    }

    match state.session {
        SessionMode::None => (
            FnRecordingState {
                session: SessionMode::Recording,
                tap_down_ms: None,
            },
            vec![GlobalRecordingEffect::StartRecording],
        ),
        SessionMode::Recording => (
            FnRecordingState {
                session: SessionMode::None,
                tap_down_ms: None,
            },
            vec![GlobalRecordingEffect::StopRecording { clarify: shift }],
        ),
    }
}

pub fn reduce_escape(state: FnRecordingState) -> (FnRecordingState, Vec<GlobalRecordingEffect>) {
    if state.session != SessionMode::Recording {
        return (state, Vec::new());
    }
    (
        create_initial_fn_recording_state(),
        vec![GlobalRecordingEffect::CancelRecording],
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const T0: i64 = 1_000_000;

    #[test]
    fn single_tap_starts_recording() {
        let s0 = create_initial_fn_recording_state();
        let (s1, e1) = reduce_fn_edge(s0, FnEdge::Down, T0, false);
        assert!(e1.is_empty());
        assert_eq!(s1.session, SessionMode::None);

        let (s2, e2) = reduce_fn_edge(s1, FnEdge::Up, T0 + 50, false);
        assert_eq!(e2, vec![GlobalRecordingEffect::StartRecording]);
        assert_eq!(s2.session, SessionMode::Recording);
    }

    #[test]
    fn next_tap_stops_recording() {
        let (s, _) = reduce_fn_edge(
            reduce_fn_edge(create_initial_fn_recording_state(), FnEdge::Down, T0, false).0,
            FnEdge::Up,
            T0 + 50,
            false,
        );
        let (s, _) = reduce_fn_edge(s, FnEdge::Down, T0 + 100, false);
        let (s, effects) = reduce_fn_edge(s, FnEdge::Up, T0 + 150, false);
        assert_eq!(effects, vec![GlobalRecordingEffect::StopRecording { clarify: false }]);
        assert_eq!(s.session, SessionMode::None);
    }

    #[test]
    fn shift_on_the_stopping_tap_asks_for_clarify() {
        let (s, _) = reduce_fn_edge(create_initial_fn_recording_state(), FnEdge::Down, T0, false);
        let (s, _) = reduce_fn_edge(s, FnEdge::Up, T0 + 50, false);
        let (s, _) = reduce_fn_edge(s, FnEdge::Down, T0 + 100, true);
        let (s, effects) = reduce_fn_edge(s, FnEdge::Up, T0 + 150, true);
        assert_eq!(effects, vec![GlobalRecordingEffect::StopRecording { clarify: true }]);
        assert_eq!(s.session, SessionMode::None);
    }

    #[test]
    fn shift_on_the_starting_tap_is_a_normal_start() {
        let (s, _) = reduce_fn_edge(create_initial_fn_recording_state(), FnEdge::Down, T0, true);
        let (s, effects) = reduce_fn_edge(s, FnEdge::Up, T0 + 50, true);
        assert_eq!(effects, vec![GlobalRecordingEffect::StartRecording]);
        assert_eq!(s.session, SessionMode::Recording);
    }

    #[test]
    fn up_without_down_does_nothing() {
        let (s, effects) = reduce_fn_edge(create_initial_fn_recording_state(), FnEdge::Up, T0, false);
        assert!(effects.is_empty());
        assert_eq!(s.session, SessionMode::None);
    }

    #[test]
    fn escape_cancels_from_recording() {
        let (s, _) = reduce_fn_edge(
            reduce_fn_edge(create_initial_fn_recording_state(), FnEdge::Down, T0, false).0,
            FnEdge::Up,
            T0 + 10,
            false,
        );
        let (s, effects) = reduce_escape(s);
        assert_eq!(effects, vec![GlobalRecordingEffect::CancelRecording]);
        assert_eq!(s.session, SessionMode::None);
    }
}
