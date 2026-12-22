import SwiftUI

/// The app's front door: a bare circle that starts a recording and becomes the recording visual.
/// Everything else (captures, chats, tasks, settings) lives in the list, one swipe up.
struct CaptureHomeView: View {
    /// Not observed: sync and setup churn on `AppModel` must not rebuild the capture surface.
    let app: AppModel
    /// True while a home capture is in flight (recording, transcribing, or failed).
    let isCapturing: Bool
    var onOpenList: () -> Void

    /// The take that just saved, held on screen until the user picks what comes next.
    @State private var review: CaptureReview?
    @State private var organizing = false
    @State private var organizeError: String?

    var body: some View {
        GeometryReader { proxy in
            content(centerShift: CaptureRing.centerShift(proxy.safeAreaInsets))
        }
    }

    private func content(centerShift: CGFloat) -> some View {
        ZStack {
            HarnessPalette.background.ignoresSafeArea()

            if isCapturing {
                DictationRecordingSheet(
                    app: app,
                    mode: .createSession,
                    style: .immersive,
                    isPresented: capturingBinding,
                    onConversationCreated: { conversationId in
                        app.dismissDictation()
                        showReview(conversationId: conversationId)
                    }
                )
                .transition(.opacity)
            } else if let review {
                CaptureReviewView(
                    transcript: review.transcript,
                    onClose: closeReview,
                    onRecordAgain: startCapture,
                    onAsk: { ask(conversationId: review.conversationId) },
                    onOpen: { open(conversationId: review.conversationId) },
                    organizing: organizing,
                    organizeError: organizeError,
                    onOrganize: { organize(review) }
                )
                .transition(.opacity)
            } else {
                idle(centerShift: centerShift)
                    .transition(.opacity)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .animation(.easeOut(duration: 0.18), value: isCapturing)
        .animation(.easeOut(duration: 0.18), value: review)
        .onChange(of: isCapturing) { _, capturing in
            // A new take (button or lock screen link) replaces the one under review.
            if capturing { review = nil }
        }
    }

    private var capturingBinding: Binding<Bool> {
        Binding(
            get: { isCapturing },
            set: { if !$0 { app.dismissDictation() } }
        )
    }

    private func idle(centerShift: CGFloat) -> some View {
        // Only the circle records; the rest of the screen is inert so a stray tap cannot start a take.
        Color.clear
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 24).onEnded { value in
                    if value.translation.height < -60 { openList() }
                }
            )
            .overlay {
                Button(action: startCapture) {
                    Circle()
                        .stroke(HarnessPalette.textStrong, lineWidth: CaptureRing.lineWidth)
                        .frame(width: CaptureRing.radius * 2, height: CaptureRing.radius * 2)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .offset(y: centerShift)
                .accessibilityLabel("Record")
            }
            .overlay(alignment: .bottom) {
                Button(action: openList) {
                    // Points the way the swipe goes: the list sits above the capture screen.
                    Image(systemName: "chevron.up")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(HarnessPalette.textMuted)
                        .frame(width: 72, height: 56)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Show list")
                .padding(.bottom, 12)
            }
    }

    private func openList() {
        HapticFeedback.light()
        onOpenList()
    }

    private func startCapture() {
        HapticFeedback.medium()
        review = nil
        app.beginCreateSessionDictation()
    }

    private func showReview(conversationId: String) {
        let dir = app.localDataDir
        Task {
            let messages = (try? await Task.detached(priority: .userInitiated) {
                try ConversationStore.loadMessages(localDataDir: dir, conversationId: conversationId)
            }.value) ?? []
            let transcript = messages.first(where: { $0.messageRole == .user })?.content ?? ""
            // A new take may have started while the transcript loaded.
            guard app.activeDictation == nil else { return }
            organizeError = nil
            review = CaptureReview(conversationId: conversationId, transcript: transcript)
        }
    }

    private func closeReview() {
        review = nil
    }

    /// Ask, but the reply is the organized transcript: one plain completion, saved as the
    /// assistant message so it stays with the capture.
    private func organize(_ take: CaptureReview) {
        organizing = true
        organizeError = nil
        Task {
            defer { organizing = false }
            do {
                let organized = try await TranscriptOrganizer.organize(transcript: take.transcript)
                // A new take or a close while organizing means the user moved on.
                guard review == take else { return }
                try app.store.appendMessage(
                    conversationId: take.conversationId,
                    role: .assistant,
                    content: organized,
                    model: OpenAIModel.transcriptCleanup
                )
                review = nil
                app.openThread(id: take.conversationId)
            } catch {
                guard review == take else { return }
                organizeError = error.localizedDescription
            }
        }
    }

    /// Opens the thread and has the model answer the transcript.
    private func ask(conversationId: String) {
        review = nil
        app.markPendingAutoGenerateReply(conversationId: conversationId)
        app.openThread(id: conversationId)
    }

    private func open(conversationId: String) {
        HapticFeedback.light()
        review = nil
        app.openThread(id: conversationId)
    }
}

private struct CaptureReview: Equatable {
    let conversationId: String
    let transcript: String
}

/// Stop control while recording: a ring around a stop square, in thumb reach.
struct CaptureShutter: View {
    static let bottomInset: CGFloat = 46
    static let diameter: CGFloat = 84

    var body: some View {
        ZStack {
            Circle()
                .strokeBorder(HarnessPalette.textStrong, lineWidth: 4)
                .frame(width: Self.diameter, height: Self.diameter)
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .fill(HarnessPalette.recording)
                .frame(width: 32, height: 32)
        }
        .contentShape(Circle())
    }
}

#Preview("Ready") {
    CaptureHomeView(
        app: PreviewSupport.emptyApp(syncNotConfigured: false, needsAPIKey: false),
        isCapturing: false,
        onOpenList: {}
    )
}
