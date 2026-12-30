import SwiftUI

/// The pause after a take: the saved transcript, and a choice of what happens next.
/// Record more onto it, hand it to the model, or close back to the circle.
/// The capture is already saved; nothing here can lose it.
struct CaptureReviewView: View {
    let transcript: String
    var onClose: () -> Void
    var onRecordMore: () -> Void
    var onAsk: () -> Void
    var onOpen: () -> Void

    var body: some View {
        GeometryReader { proxy in
            layout(insets: proxy.safeAreaInsets)
        }
    }

    private func layout(insets: EdgeInsets) -> some View {
        VStack(spacing: 0) {
            GeometryReader { viewport in
                ScrollView {
                    transcriptText
                        .userMessageCardSurface()
                        .onTapGesture(perform: onOpen)
                        .accessibilityAddTraits(.isButton)
                        .accessibilityHint("Opens the transcript")
                        .frame(maxWidth: 600)
                        .frame(maxWidth: .infinity)
                        // Same side inset as a message in a chat thread.
                        .padding(.horizontal, HarnessCorners.edgeInset)
                        .padding(.vertical, 24)
                        // Centered like a dictation on desktop; a transcript taller than the space scrolls from the top.
                        .frame(minHeight: viewport.size.height)
                }
                .scrollBounceBehavior(.basedOnSize)
            }

            controls
                .frame(height: CaptureShutter.diameter)
                .padding(.bottom, CaptureShutter.bottomInset)
        }
    }

    @ViewBuilder
    private var transcriptText: some View {
        if transcript.isEmpty {
            Text("No words were picked up.")
                .font(.body)
                .foregroundStyle(HarnessPalette.textMuted)
        } else {
            Text(transcript)
                .userMessageTextStyle()
        }
    }

    /// Same row as the recording controls, so the stop button becomes the record-more button.
    private var controls: some View {
        ZStack {
            Button {
                HapticFeedback.medium()
                onRecordMore()
            } label: {
                RecordMoreShutter()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Record more")

            HStack {
                Button {
                    HapticFeedback.light()
                    onClose()
                } label: {
                    HarnessIconButtonLabel(systemName: "xmark", size: 56, glyphSize: 18)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Done")

                Spacer()

                Button {
                    HapticFeedback.success()
                    onAsk()
                } label: {
                    HarnessIconButtonLabel(systemName: "arrow.up", role: .primary, size: 56, glyphSize: 20)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Send to chat")
            }
            .padding(.horizontal, 32)
        }
    }
}

/// The shutter in its ready state: a ring around a record dot.
private struct RecordMoreShutter: View {
    var body: some View {
        ZStack {
            Circle()
                .strokeBorder(HarnessPalette.textStrong, lineWidth: 4)
                .frame(width: CaptureShutter.diameter, height: CaptureShutter.diameter)
            Circle()
                .fill(HarnessPalette.recording)
                .frame(width: 56, height: 56)
        }
        .contentShape(Circle())
    }
}

#Preview("Review") {
    CaptureReviewView(
        transcript: "Remind me to call the landlord about the heater, and draft a note to Sam about Thursday.",
        onClose: {},
        onRecordMore: {},
        onAsk: {},
        onOpen: {}
    )
    .background(HarnessPalette.background)
    .preferredColorScheme(.dark)
}
