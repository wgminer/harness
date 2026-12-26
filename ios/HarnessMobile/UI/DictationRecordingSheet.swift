import SwiftUI

enum DictationRecordingMode: Equatable {
    /// Home record button or record-on-launch: save the take as a dictation session.
    case createSession
    /// Record button on the review screen: add the take to the capture under review.
    case appendToSession(conversationId: String)
    /// Chat input mic: send transcript into an existing conversation.
    case sendToConversation(conversationId: String)
}

enum DictationRecordingStyle {
    /// Modal sheet with navigation chrome; used from a thread's chat input.
    case sheet
    /// Chromeless, drawn straight onto the capture home so recording starts with no transition.
    case immersive
}

private enum DictationRecordingPhase: Equatable {
    /// The mic is opening. No timer yet: a clock sitting at zero reads as broken.
    case starting
    /// The mic is live.
    case recording
    case processing
    case failed(DictationFailure)
}

/// What the failed screen says. The raw error text read as a generic "Something went wrong"
/// with the real cause buried below it; this names the cause in the headline instead.
struct DictationFailure: Equatable {
    var title: String
    var detail: String?
    /// The fix is a permission, so Settings is the main action and retrying is secondary.
    var needsSettings = false

    static func from(_ error: Error) -> DictationFailure {
        switch error {
        case OnDeviceTranscriberError.permissionDenied:
            return DictationFailure(
                title: "Speech recognition is off",
                detail: "Turn it on in Settings to transcribe on this phone.",
                needsSettings: true
            )
        case AudioRecorderError.permissionDenied:
            return DictationFailure(
                title: "Microphone access is off",
                detail: "Turn it on in Settings to record.",
                needsSettings: true
            )
        case OnDeviceTranscriberError.recognizerUnavailable:
            return DictationFailure(
                title: "Can't transcribe this language here",
                detail: "On-device recognition isn't available for it."
            )
        case OnDeviceTranscriberError.emptyTranscript:
            return DictationFailure(title: "No speech heard", detail: nil)
        case AudioRecorderError.interrupted:
            return DictationFailure(title: "Recording stopped", detail: "The microphone was interrupted.")
        default:
            return DictationFailure(title: "Couldn't transcribe", detail: error.localizedDescription)
        }
    }

    static func validation(_ failure: RecordingCaptureValidation.Failure) -> DictationFailure {
        switch failure {
        case .noSpeechDetected:
            return DictationFailure(title: "No speech heard", detail: "Try again closer to the mic.")
        case .tooShort:
            return DictationFailure(title: "Too short", detail: "Hold a bit longer, then stop.")
        case .missingFile:
            return DictationFailure(title: "Recording wasn't saved", detail: nil)
        }
    }
}

struct DictationRecordingSheet: View {
    /// Not observed — AppModel publishes sync/setup churn that must not rebuild the sheet.
    let app: AppModel
    @ObservedObject private var recordingSession: RecordingSessionManager
    let mode: DictationRecordingMode
    let style: DictationRecordingStyle
    @Binding var isPresented: Bool
    var onConversationCreated: (String) -> Void = { _ in }
    var onTranscriptSent: (String) -> Void = { _ in }

    @State private var phase: DictationRecordingPhase = .starting
    @State private var savedAudioURL: URL?
    @State private var didAutoStart = false
    /// Invalidates in-flight stop/transcribe work when the user cancels.
    @State private var operationGeneration = 0
    /// Latch so only one stop path (button / Live Activity / max duration) owns the stop.
    @State private var isStopping = false
    @State private var showFailedRecordingShareSheet = false

    init(
        app: AppModel,
        mode: DictationRecordingMode,
        style: DictationRecordingStyle = .sheet,
        isPresented: Binding<Bool>,
        onConversationCreated: @escaping (String) -> Void = { _ in },
        onTranscriptSent: @escaping (String) -> Void = { _ in }
    ) {
        self.app = app
        self.recordingSession = app.recordingSession
        self.mode = mode
        self.style = style
        self._isPresented = isPresented
        self.onConversationCreated = onConversationCreated
        self.onTranscriptSent = onTranscriptSent
    }

    private var recorder: AudioRecorder { recordingSession.recorder }

    private var canStop: Bool { phase == .recording && !isStopping }

    var body: some View {
        Group {
            switch style {
            case .sheet:
                sheetChrome
                    .presentationBackground(HarnessPalette.background)
                    .interactiveDismissDisabled(isRecordingOrProcessing)
            case .immersive:
                immersiveChrome
            }
        }
        .sheet(isPresented: $showFailedRecordingShareSheet) {
            if let savedAudioURL {
                ActivityShareSheet(items: [savedAudioURL])
            }
        }
        .task {
            guard !didAutoStart else { return }
            didAutoStart = true
            await startRecording()
        }
        .onChange(of: recordingSession.liveActivityStopRequested) { _, requested in
            guard requested else { return }
            recordingSession.acknowledgeLiveActivityStopRequest()
            Task { await stopAndTranscribe() }
        }
        .onDisappear {
            operationGeneration += 1
            app.dictationService.cancel()
            if case .failed = phase, let url = savedAudioURL {
                try? FileManager.default.removeItem(at: url)
            }
        }
    }

    private var sheetChrome: some View {
        NavigationStack {
            VStack(spacing: 24) {
                switch phase {
                case .starting, .recording:
                    Spacer()
                    recordingContent
                    DictationCaptureWatchdog(recorder: recorder, onUnexpectedEnd: handleUnexpectedEnd)
                    Spacer()
                case .processing:
                    centeredStatus { processingContent }
                case .failed(let failure):
                    failedContent(failure)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .padding(.bottom, 32)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(HarnessPalette.background.ignoresSafeArea())
            .navigationTitle(navigationTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                // While starting or recording, the x beside the stop button is the cancel; a second one up here was a duplicate.
                if phase != .starting, phase != .recording {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") {
                            Task { await cancelAndDismiss() }
                        }
                        .foregroundStyle(HarnessPalette.textMuted)
                    }
                }
            }
        }
    }

    /// No navigation bar, no sheet: timer and ridgeline straight on the page background.
    private var immersiveChrome: some View {
        GeometryReader { proxy in
            immersiveLayout(insets: proxy.safeAreaInsets)
        }
    }

    private func immersiveLayout(insets: EdgeInsets) -> some View {
        ZStack {
            switch phase {
            case .starting:
                // The circle that was just tapped stays put and spins until the waveform replaces it.
                CaptureStartingRing()
                    .offset(y: CaptureRing.centerShift(insets))
            case .recording:
                // Centered on the physical screen, so the ring lands exactly on the idle circle.
                CaptureVisualizer(recorder: recorder)
                    .frame(maxWidth: .infinity)
                    .frame(height: 380)
                    .offset(y: CaptureRing.centerShift(insets))
                    .background {
                        DictationCaptureWatchdog(recorder: recorder, onUnexpectedEnd: handleUnexpectedEnd)
                    }
            case .processing:
                immersiveStatus("Transcribing…")
            case .failed(let failure):
                failedContent(failure)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .overlay(alignment: .top) {
            if phase == .starting {
                DelayedStatus { immersiveStatus("Starting…") }
                    .frame(height: Self.timerHeight)
                    .padding(.top, timerTopPadding(insets: insets))
            } else if phase == .recording {
                DictationElapsedLabel(
                    recorder: recorder,
                    font: .system(size: 52, weight: .light),
                    onMaxDuration: {
                        Task { await stopAndTranscribe() }
                    }
                )
                .frame(height: Self.timerHeight)
                .padding(.top, timerTopPadding(insets: insets))
            }
        }
        .overlay(alignment: .bottom) {
            // All controls share one row at the bottom, in thumb reach.
            ZStack {
                if phase == .starting || phase == .recording {
                    Button {
                        HapticFeedback.success()
                        Task { await stopAndTranscribe() }
                    } label: {
                        CaptureShutter()
                    }
                    .buttonStyle(.plain)
                    .disabled(!canStop)
                    .opacity(canStop ? 1 : 0.5)
                    .accessibilityLabel("Stop and save")
                }
                HStack {
                    Button {
                        HapticFeedback.warning()
                        Task { await cancelAndDismiss() }
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(HarnessPalette.textMuted)
                            .frame(width: 56, height: 56)
                            .background(Circle().fill(HarnessPalette.control))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(phase == .recording ? "Discard recording" : "Close")
                    Spacer()
                }
                .padding(.horizontal, 32)
            }
            .frame(height: CaptureShutter.diameter)
            .padding(.bottom, CaptureShutter.bottomInset)
        }
    }

    private static let timerHeight: CGFloat = 62

    /// Puts the timer as far from the top of the screen as the stop control is from the bottom.
    private func timerTopPadding(insets: EdgeInsets) -> CGFloat {
        let footerCenter = insets.bottom + CaptureShutter.bottomInset + CaptureShutter.diameter / 2
        return max(8, footerCenter - insets.top - Self.timerHeight / 2)
    }

    private func immersiveStatus(_ text: String) -> some View {
        Text(text)
            .font(.title3)
            .foregroundStyle(HarnessPalette.textMuted)
    }

    private func handleUnexpectedEnd() {
        guard phase == .recording, !isStopping else { return }
        DiagnosticsLog.mark("dictation.interrupted")
        if savedAudioURL == nil {
            savedAudioURL = recorder.consumePreservedRecordingURL()
        }
        phase = .failed(.from(AudioRecorderError.interrupted))
        Task { await recordingSession.endRecordingSession() }
    }

    private func centeredStatus<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        VStack {
            Spacer()
            content()
                .padding(.horizontal, 28)
            Spacer()
        }
    }

    private var isRecordingOrProcessing: Bool {
        switch phase {
        case .recording, .processing, .starting:
            return true
        default:
            return false
        }
    }

    private var navigationTitle: String {
        switch phase {
        case .starting, .recording, .processing:
            return ""
        default:
            return "Dictate"
        }
    }

    private var recordingContent: some View {
        VStack(spacing: 36) {
            // Elapsed leaf observes AudioRecorder.
            VStack(spacing: 12) {
                HStack(spacing: 8) {
                    Circle()
                        .fill(phase == .recording ? HarnessPalette.recording : HarnessPalette.textFaint)
                        .frame(width: 7, height: 7)
                        .accessibilityHidden(true)
                    Text(phase == .recording ? "Recording" : "Starting…")
                        .font(.subheadline)
                        .foregroundStyle(HarnessPalette.textMuted)
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel(phase == .recording ? "Recording" : "Starting")

                DictationElapsedLabel(
                    recorder: recorder,
                    onMaxDuration: {
                        Task { await stopAndTranscribe() }
                    }
                )
                // Holds its space so nothing shifts when the clock appears.
                .opacity(phase == .recording ? 1 : 0)
                .accessibilityHidden(phase != .recording)
            }

            HStack(spacing: 28) {
                Button {
                    HapticFeedback.warning()
                    Task { await cancelAndDismiss() }
                } label: {
                    HarnessIconButtonLabel(systemName: "xmark", size: 56, glyphSize: 17)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Cancel recording")

                Button {
                    HapticFeedback.success()
                    Task { await stopAndTranscribe() }
                } label: {
                    HarnessIconButtonLabel(systemName: "checkmark", role: .primary, size: 96, glyphSize: 30)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Stop and transcribe")
                .disabled(!canStop)
                .opacity(canStop ? 1 : 0.45)
            }
            .padding(.horizontal, 28)
        }
    }

    private var processingContent: some View {
        VStack(spacing: 16) {
            ProgressView()
                .controlSize(.large)
                .tint(HarnessPalette.textFaint)
            Text("Transcribing…")
                .font(.subheadline)
                .foregroundStyle(HarnessPalette.textMuted)
        }
    }

    private var canUseWhisper: Bool {
        savedAudioURL != nil && app.dictationService.hasWhisperAPIKey
    }

    private func failedContent(_ failure: DictationFailure) -> some View {
        let hasRecording = savedAudioURL != nil
        return VStack(spacing: 28) {
            VStack(spacing: 8) {
                Text(failure.title)
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(HarnessPalette.textStrong)
                if let detail = failure.detail {
                    Text(detail)
                        .font(.body)
                        .foregroundStyle(HarnessPalette.textMuted)
                }
                if let savedAudioURL {
                    Button {
                        revealInFiles(savedAudioURL)
                    } label: {
                        Text("Your recording is saved.")
                            .font(.subheadline)
                            .underline()
                            .foregroundStyle(HarnessPalette.textMuted)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Shows the recording in Files")
                }
            }
            .multilineTextAlignment(.center)

            VStack(spacing: 10) {
                if failure.needsSettings {
                    FailedActionButton("Open Settings", role: .primary) {
                        if let url = URL(string: UIApplication.openSettingsURLString) {
                            UIApplication.shared.open(url)
                        }
                    }
                    if hasRecording {
                        FailedActionButton("Try again") {
                            Task { await retryTranscription() }
                        }
                    }
                } else if hasRecording {
                    FailedActionButton("Try again", role: .primary) {
                        Task { await retryTranscription() }
                    }
                    if canUseWhisper {
                        FailedActionButton("Use Whisper") {
                            Task { await transcribeWithWhisper() }
                        }
                    }
                }
            }
            .frame(maxWidth: 260)

            HStack(spacing: 28) {
                if hasRecording {
                    Button("Share recording") {
                        showFailedRecordingShareSheet = true
                    }
                }
                Button("Record again") {
                    recordAgainAfterFailure()
                }
            }
            .font(.subheadline)
            .foregroundStyle(HarnessPalette.textMuted)
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 32)
    }

    /// Documents is exposed to Files (UIFileSharingEnabled), so the shareddocuments scheme opens
    /// Files at the recording itself. Falls back to the share sheet if Files can't be opened.
    private func revealInFiles(_ url: URL) {
        // absoluteString keeps the path percent-encoded; only the scheme changes.
        let filesString = url.absoluteString.replacingOccurrences(of: "file://", with: "shareddocuments://")
        guard url.isFileURL, let filesURL = URL(string: filesString) else {
            showFailedRecordingShareSheet = true
            return
        }
        UIApplication.shared.open(filesURL) { opened in
            if !opened { showFailedRecordingShareSheet = true }
        }
    }

    private func recordAgainAfterFailure() {
        if let savedAudioURL {
            try? FileManager.default.removeItem(at: savedAudioURL)
        }
        savedAudioURL = nil
        showFailedRecordingShareSheet = false
        didAutoStart = false
        Task { await startRecording() }
    }

    private func startRecording() async {
        isStopping = false
        phase = .starting

        DiagnosticsLog.mark("dictation.start")
        do {
            _ = try await recordingSession.beginRecordingSession()
            // Cancel may have completed between start returning and this resume.
            guard recorder.isRecording else {
                if isPresented {
                    isPresented = false
                }
                return
            }
            withAnimation(.easeOut(duration: 0.18)) { phase = .recording }
            // Distinct from the mic-open tap: confirms the session is actually live.
            HapticFeedback.medium()
        } catch is CancellationError {
            // Cancelled mid-start; session manager already tore down. Avoid a stuck "Starting…" UI
            // if cancellation came from task teardown rather than the Cancel button.
            if isPresented {
                isPresented = false
            }
        } catch {
            phase = .failed(.from(error))
        }
    }

    private func stopAndTranscribe() async {
        guard phase == .recording, !isStopping else {
            return
        }
        isStopping = true
        DiagnosticsLog.mark("dictation.stop")
        recordingSession.beginStopBackgroundWork()
        defer { recordingSession.endStopBackgroundWork() }
        let generation = operationGeneration
        let peakLevel = recorder.peakLevelDuringSession
        let elapsedSeconds = TimeInterval(recorder.elapsedMs) / 1000.0
        // Closing the audio session can take a while; move on now so the clock doesn't sit frozen.
        phase = .processing

        do {
            let url = try await recorder.stop()
            await recordingSession.endRecordingSession()
            guard generation == operationGeneration else { return }
            savedAudioURL = url

            let failure = RecordingCaptureValidation.validate(
                url: url,
                peakLevelDuringSession: peakLevel,
                // Prefer wall-clock elapsed — AVURLAsset.duration can be nil right after finalize.
                duration: elapsedSeconds > 0 ? elapsedSeconds : nil
            )
            if let failure {
                phase = .failed(.validation(failure))
                return
            }

            await transcribeSavedAudio()
        } catch {
            await recordingSession.endRecordingSession()
            guard generation == operationGeneration else { return }
            // A losing concurrent stop must not overwrite the winner's UI with a failure.
            if case AudioRecorderError.notRecording = error {
                return
            }
            phase = .failed(.from(error))
        }
    }

    private func retryTranscription() async {
        guard let savedAudioURL else {
            await startRecording()
            return
        }
        phase = .processing
        await transcribeSavedAudio(reusing: savedAudioURL, engine: .onDevice)
    }

    private func transcribeWithWhisper() async {
        guard let savedAudioURL else { return }
        phase = .processing
        await transcribeSavedAudio(reusing: savedAudioURL, engine: .whisper)
    }

    private func transcribeSavedAudio(
        reusing url: URL? = nil,
        engine: TranscriptionEngine = .onDevice
    ) async {
        guard let audioURL = url ?? savedAudioURL else {
            phase = .failed(DictationFailure(title: "Recording wasn't saved", detail: nil))
            return
        }
        let generation = operationGeneration
        DiagnosticsLog.mark("dictation.transcribe.\(engine == .whisper ? "whisper" : "onDevice")")

        do {
            let transcript: String
            switch engine {
            case .onDevice:
                transcript = try await app.dictationService.transcribeRecording(at: audioURL)
            case .whisper:
                transcript = try await app.dictationService.transcribeRecordingWithWhisper(at: audioURL)
            }
            // Cancel / dismiss while transcribing must not commit a conversation afterwards.
            guard generation == operationGeneration else {
                return
            }
            DiagnosticsLog.mark("dictation.save")
            switch mode {
            case .createSession:
                let conversationId = try app.createDictationConversation(
                    userMessage: transcript,
                    recordingURL: audioURL
                )
                // Deliver before dismissing: the isPresented setter clears `activeDictation`,
                // which the delivery callbacks still need.
                onConversationCreated(conversationId)
                isPresented = false
            case .appendToSession(let target):
                let conversationId = try app.appendToDictationConversation(
                    id: target,
                    userMessage: transcript,
                    recordingURL: audioURL
                )
                onConversationCreated(conversationId)
                isPresented = false
            case .sendToConversation(let conversationId):
                try DictationRecordingIndex.link(conversationId: conversationId, recordingURL: audioURL)
                onTranscriptSent(transcript)
                isPresented = false
            }
        } catch is CancellationError {
            guard generation == operationGeneration else { return }
            phase = .failed(DictationFailure(title: "Transcription cancelled", detail: nil))
        } catch {
            guard generation == operationGeneration else { return }
            phase = .failed(.from(error))
        }
    }

    private func cancelAndDismiss() async {
        DiagnosticsLog.mark("dictation.cancel")
        operationGeneration += 1
        app.dictationService.cancel()
        await recordingSession.cancelRecordingSession()
        if let url = savedAudioURL {
            try? FileManager.default.removeItem(at: url)
            savedAudioURL = nil
        }
        isPresented = false
    }
}

private enum DictationElapsedFormatting {
    static func string(ms: Int) -> String {
        let clamped = max(0, ms)
        let totalSeconds = clamped / 1000
        let minutes = totalSeconds / 60
        let seconds = totalSeconds % 60
        let tenths = (clamped % 1000) / 100
        return String(format: "%d:%02d.%d", minutes, seconds, tenths)
    }
}

/// Observes capture drops from interruption / media-reset without rebuilding on elapsed ticks.
private struct DictationCaptureWatchdog: View {
    let recorder: AudioRecorder
    var onUnexpectedEnd: () -> Void
    @State private var isRecording = false

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
            .onAppear { isRecording = recorder.isRecording }
            .onReceive(recorder.$isRecording) { recording in
                let wasRecording = isRecording
                isRecording = recording
                guard wasRecording, !recording else { return }
                // Read intentionalStop from the recorder object at callback time —
                // a SwiftUI `let expectRecordingEnd` can still be stale here.
                guard !recorder.intentionalStop else { return }
                onUnexpectedEnd()
            }
    }
}

/// The idle record circle turned into a spinner while the microphone opens.
private struct CaptureStartingRing: View {
    @State private var spinning = false

    var body: some View {
        ZStack {
            Circle()
                .stroke(HarnessPalette.textStrong.opacity(0.18), lineWidth: CaptureRing.lineWidth)
            Circle()
                .trim(from: 0, to: 0.28)
                .stroke(
                    HarnessPalette.textStrong,
                    style: StrokeStyle(lineWidth: CaptureRing.lineWidth, lineCap: .round)
                )
                .rotationEffect(.degrees(spinning ? 270 : -90))
        }
        .frame(width: CaptureRing.radius * 2, height: CaptureRing.radius * 2)
        .onAppear {
            withAnimation(.linear(duration: 0.9).repeatForever(autoreverses: false)) { spinning = true }
        }
        .accessibilityHidden(true)
    }
}

/// Appears only if the wait is long enough to notice, so a fast start doesn't flash text.
private struct DelayedStatus<Content: View>: View {
    @ViewBuilder var content: Content
    @State private var isVisible = false

    var body: some View {
        content
            .opacity(isVisible ? 1 : 0)
            .task {
                try? await Task.sleep(nanoseconds: 350_000_000)
                guard !Task.isCancelled else { return }
                withAnimation(.easeOut(duration: 0.18)) { isVisible = true }
            }
    }
}

private struct DictationElapsedLabel: View {
    let recorder: AudioRecorder
    var font: Font = .system(size: 44, weight: .light)
    var color: Color = HarnessPalette.text
    var onMaxDuration: () -> Void
    @State private var elapsedMs = 0
    /// Elapsed keeps ticking past the limit; fire the stop exactly once.
    @State private var didFireMaxDuration = false

    var body: some View {
        Text(DictationElapsedFormatting.string(ms: elapsedMs))
            .font(font)
            .monospacedDigit()
            .foregroundStyle(color)
            .accessibilityLabel("Recording duration")
            .accessibilityValue(DictationElapsedFormatting.string(ms: elapsedMs))
            .onAppear { elapsedMs = recorder.elapsedMs }
            .onReceive(recorder.$elapsedMs) { ms in
                elapsedMs = ms
                if ms >= Int(RecordingStorage.maxRecordingDuration * 1000), !didFireMaxDuration {
                    didFireMaxDuration = true
                    onMaxDuration()
                }
            }
    }
}

#Preview("Recording") {
    DictationRecordingSheet(
        app: PreviewSupport.emptyApp(syncNotConfigured: false, needsAPIKey: false),
        mode: .createSession,
        isPresented: .constant(true),
        onConversationCreated: { _ in }
    )
}

/// Full-width capsule in the app's own fills: accent-tinted for the main action, neutral otherwise.
private struct FailedActionButton: View {
    enum Role { case primary, secondary }

    let title: String
    let role: Role
    let action: () -> Void

    init(_ title: String, role: Role = .secondary, action: @escaping () -> Void) {
        self.title = title
        self.role = role
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.body.weight(.medium))
                .foregroundStyle(HarnessPalette.textStrong)
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(
                    Capsule().fill(role == .primary ? HarnessPalette.primaryFill : HarnessPalette.control)
                )
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}
