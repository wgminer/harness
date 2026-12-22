import SwiftUI

/// The pause after a take: the saved transcript, and a choice of what happens next.
/// Record again, hand the transcript to the model, organize it into bullets, or close back to the circle.
/// The capture is already saved; nothing here can lose it.
struct CaptureReviewView: View {
    let transcript: String
    var onClose: () -> Void
    var onRecordAgain: () -> Void
    var onAsk: () -> Void
    var onOpen: () -> Void

    /// Organize output stays on this screen for review and copying; it is not saved anywhere.
    @State private var organized: String?
    @State private var showingOrganized = false
    @State private var organizing = false
    @State private var organizeError: String?

    var body: some View {
        GeometryReader { proxy in
            layout(insets: proxy.safeAreaInsets)
        }
    }

    private func layout(insets: EdgeInsets) -> some View {
        VStack(spacing: 0) {
            ScrollView {
                shownText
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

    @ViewBuilder
    private var shownText: some View {
        if showingOrganized, let organized {
            HarnessMarkdownView(content: organized)
        } else {
            Text(transcript.isEmpty ? "No words were picked up." : transcript)
                .font(.body)
                .foregroundStyle(transcript.isEmpty ? HarnessPalette.textMuted : HarnessPalette.textStrong)
        }
    }

    /// One enclosed pill: Organize, then an Original / Organized switch with Copy once there is a result.
    private var organizeStrip: some View {
        VStack(spacing: 8) {
            HStack(spacing: 0) {
                if organized == nil {
                    stripButton(organizing ? "Organizing" : "Organize", selected: false, action: runOrganize)
                        .disabled(organizing)
                } else {
                    stripButton("Original", selected: !showingOrganized) { showingOrganized = false }
                    stripDivider
                    stripButton("Organized", selected: showingOrganized) { showingOrganized = true }
                    stripDivider
                    Button {
                        HapticFeedback.light()
                        UIPasteboard.general.string = showingOrganized ? organized : transcript
                    } label: {
                        Image(systemName: "doc.on.doc")
                            .font(.subheadline)
                            .foregroundStyle(HarnessPalette.text)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Copy")
                }
            }
            .background(Capsule(style: .continuous).strokeBorder(HarnessPalette.hairline, lineWidth: 1))
            .clipShape(Capsule(style: .continuous))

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

    private func stripButton(_ label: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button {
            HapticFeedback.light()
            action()
        } label: {
            HStack(spacing: 6) {
                if organizing, organized == nil {
                    ProgressView().controlSize(.mini)
                }
                Text(label)
            }
            .font(.subheadline.weight(.medium))
            .foregroundStyle(selected ? HarnessPalette.textStrong : HarnessPalette.text)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(selected ? HarnessPalette.control : Color.clear)
        }
        .buttonStyle(.plain)
    }

    private var stripDivider: some View {
        Rectangle()
            .fill(HarnessPalette.hairline)
            .frame(width: 1, height: 20)
    }

    private func runOrganize() {
        organizing = true
        organizeError = nil
        Task {
            do {
                let result = try await TranscriptOrganizer.organize(transcript: transcript)
                organized = result
                showingOrganized = true
            } catch {
                organizeError = error.localizedDescription
            }
            organizing = false
        }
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
