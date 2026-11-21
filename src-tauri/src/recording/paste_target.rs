//! What a dictation paste landed on, so the done cue can tell a paste from a copy.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PasteTarget {
    /// The focused element in the target app accepts text.
    Field,
    /// Something is focused but it does not take text (Finder, a list, the desktop).
    NoField,
    /// Accessibility could not say; many Electron apps do not expose their fields.
    Unknown,
}

impl PasteTarget {
    /// Detail for the Paste step in dictation timings.
    pub fn label(self) -> &'static str {
        match self {
            PasteTarget::Field => "field",
            PasteTarget::NoField => "no field",
            PasteTarget::Unknown => "unknown",
        }
    }
}
