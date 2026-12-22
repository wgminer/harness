import SwiftUI

/// The pause after a take: the saved transcript, and a choice of what happens next.
/// Record again, hand the transcript to the model (as is, or organized into bullets), or close back to the circle.
/// The capture is already saved; nothing here can lose it.
struct CaptureReviewView: View {
    let transcript: String
    var onClose: () -> Void
    var onRecordAgain: () -> Void
    var onAsk: () -> Void
    var onOpen: () -> Void
    /// Organize is a kind of Ask: the organized text becomes the thread's reply.
    var organizing = false
    var organizeError: String?
    var onOrganize: () -> Void = {}

    var body: some View {
        GeometryReader { proxy in
            layout(insets: proxy.safeAreaInsets)
        }
    }

    private func layout(insets: EdgeInsets) -> some View {
        VStack(spacing: 0) {
            ScrollView {
                Text(transcript.isEmpty ? "No words were picked up." : transcript)
                    .font(.body)
                    .foregroundStyle(transcript.isEmpty ? HarnessPalette.textMuted : HarnessPalette.textStrong)
                    .frame(maxWidth: 600, alignment: .leading)
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, 24)
                    .padding(.top, 24)
                    .padding(.bottom, 16)
                    .contentShape(Rectangle())
                    .onTapGesture(perform: onOpen)
                    .accessibilityAddTraits(.isButton)
                    .accessibilityHint("Opens the transcript")
            }
            .scrollBounceBehavior(.basedOnSize)

            if !transcript.isEmpty {
                organizeStrip
                    .padding(.bottom, 20)
            }

            controls
                .frame(height: CaptureShutter.diameter)
                .padding(.bottom, CaptureShutter.bottomInset)
        }
    }

    private var organizeStrip: some View {
        VStack(spacing: 8) {
            Button {
                HapticFeedback.light()
                onOrganize()
            } label: {
                HStack(spacing: 6) {
                    if organizing {
                        ProgressView().controlSize(.mini)
                    }
                    Text(organizing ? "Organizing" : "Organize")
                }
                .font(.subheadline.weight(.medium))
                .foregroundStyle(HarnessPalette.text)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(Capsule(style: .continuous).strokeBorder(HarnessPalette.hairline, lineWidth: 1))
            }
            .buttonStyle(.plain)
            .disabled(organizing)

            if let organizeError {
                Text(organizeError)
                    .font(.footnote)
                    .foregroundStyle(HarnessPalette.textMuted)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 32)
            }
        }
        .accessibilityIdentifier("capture-organize")
    }

    /// Same row as the recording controls, so the stop button becomes the record-again button.
    private var controls: some View {
        ZStack {
            Button {
                HapticFeedback.medium()
                onRecordAgain()
            } label: {
                RecordAgainShutter()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("New recording")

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
private struct RecordAgainShutter: View {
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
        onRecordAgain: {},
        onAsk: {},
        onOpen: {}
    )
    .background(HarnessPalette.background)
    .preferredColorScheme(.dark)
}
