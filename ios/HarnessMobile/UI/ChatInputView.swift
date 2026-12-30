import SwiftUI
import UIKit

private enum ChatInputLayout {
    static let pendingThumbnailSize: CGFloat = 72
    static let buttonSize: CGFloat = 44
    static let glyphSize: CGFloat = 18
    /// Gap from the buttons to the edge; keeps them clear of the corner curve.
    static let buttonInset: CGFloat = 14
    static let textInset: CGFloat = 24
}

/// Chat input for chat threads and the New chat sheet: text on top, camera and send or mic below.
struct ChatInputView: View {
    let conversationId: String
    let isStreaming: Bool
    let autofocusOnAppear: Bool
    let initialDraft: String
    let pendingImage: UIImage?
    let onDraftChange: (String) -> Void
    let onClearDraft: () -> Void
    let onClearPendingImage: () -> Void
    let onSend: (ChatInputSendPayload) -> Void
    let onStop: () -> Void
    let onDictate: (() -> Void)?
    let onCamera: (() -> Void)?

    @FocusState.Binding var isFocused: Bool

    @State private var draft = ""

    init(
        conversationId: String,
        isStreaming: Bool,
        autofocusOnAppear: Bool,
        initialDraft: String,
        pendingImage: UIImage? = nil,
        onDraftChange: @escaping (String) -> Void,
        onClearDraft: @escaping () -> Void,
        onClearPendingImage: @escaping () -> Void = {},
        onSend: @escaping (ChatInputSendPayload) -> Void,
        onStop: @escaping () -> Void,
        onDictate: (() -> Void)? = nil,
        onCamera: (() -> Void)? = nil,
        isFocused: FocusState<Bool>.Binding
    ) {
        self.conversationId = conversationId
        self.isStreaming = isStreaming
        self.autofocusOnAppear = autofocusOnAppear
        self.initialDraft = initialDraft
        self.pendingImage = pendingImage
        self.onDraftChange = onDraftChange
        self.onClearDraft = onClearDraft
        self.onClearPendingImage = onClearPendingImage
        self.onSend = onSend
        self.onStop = onStop
        self.onDictate = onDictate
        self.onCamera = onCamera
        self._isFocused = isFocused
        _draft = State(initialValue: initialDraft)
    }

    private var canSend: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || pendingImage != nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let pendingImage {
                pendingImageRow(pendingImage)
                    .padding(.horizontal, ChatInputLayout.textInset)
                    .padding(.top, 20)
            }

            TextField(
                "",
                text: $draft,
                prompt: Text(isStreaming ? "Replying…" : "Write a message…")
                    .foregroundStyle(HarnessPalette.textFaint),
                axis: .vertical
            )
            // A long draft folds away when you go back to reading.
            .lineLimit(1 ... (isFocused ? 8 : 2))
            .focused($isFocused)
            .font(.body)
            .foregroundStyle(HarnessPalette.text)
            .textFieldStyle(.plain)
            .frame(maxWidth: .infinity, alignment: .leading)
            .disabled(isStreaming)
            .padding(.horizontal, ChatInputLayout.textInset)
            .padding(.top, pendingImage == nil ? 18 : 12)
            .padding(.bottom, 14)

            HStack(spacing: 12) {
                if let onCamera, !isStreaming {
                    roundButton("camera", label: "Take photo") {
                        HapticFeedback.light()
                        onCamera()
                    }
                }

                Spacer(minLength: 0)

                if isStreaming {
                    roundButton("stop.fill", label: "Stop") {
                        HapticFeedback.medium()
                        onStop()
                    }
                } else if canSend {
                    roundButton("arrow.up", role: .primary, label: "Send message", action: submitDraft)
                } else if let onDictate {
                    roundButton("mic", role: .primary, label: "Dictate") {
                        HapticFeedback.medium()
                        onDictate()
                    }
                }
            }
            .padding(.horizontal, ChatInputLayout.buttonInset)
            .padding(.bottom, ChatInputLayout.buttonInset)
        }
        .chatInputSurface(keyboardUp: isFocused)
        .onTapGesture {
            if !isStreaming { isFocused = true }
        }
        .onChange(of: isStreaming) { _, streaming in
            if streaming { isFocused = false }
        }
        .onChange(of: draft) { _, newValue in
            onDraftChange(newValue)
        }
        .onAppear {
            guard autofocusOnAppear else { return }
            DispatchQueue.main.async { isFocused = true }
        }
    }

    private func roundButton(
        _ systemName: String,
        role: HarnessIconButtonLabel.Role = .neutral,
        label: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HarnessIconButtonLabel(
                systemName: systemName,
                role: role,
                size: ChatInputLayout.buttonSize,
                glyphSize: ChatInputLayout.glyphSize
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private func pendingImageRow(_ image: UIImage) -> some View {
        ZStack(alignment: .topTrailing) {
            Image(uiImage: image)
                .resizable()
                .scaledToFill()
                .frame(width: ChatInputLayout.pendingThumbnailSize, height: ChatInputLayout.pendingThumbnailSize)
                .clipShape(RoundedRectangle(cornerRadius: HarnessCorners.card, style: .continuous))

            Button {
                HapticFeedback.light()
                onClearPendingImage()
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .font(.system(size: 20))
                    .symbolRenderingMode(.palette)
                    .foregroundStyle(.white, Color.black.opacity(0.55))
            }
            .buttonStyle(.plain)
            .offset(x: 6, y: -6)
            .accessibilityLabel("Remove photo")
        }
    }

    private func submitDraft() {
        let trimmed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let jpeg = pendingImage.flatMap { ChatImageNormalizer.jpegData(from: $0) }
        guard !trimmed.isEmpty || jpeg != nil else { return }
        HapticFeedback.light()
        isFocused = false
        draft = ""
        onClearDraft()
        onClearPendingImage()
        onSend(ChatInputSendPayload(text: trimmed, imageJPEG: jpeg))
    }
}

private struct ChatInputPreviewHost: View {
    var isStreaming = false
    var draft = ""
    @FocusState private var isFocused: Bool

    var body: some View {
        VStack {
            Spacer()
            ChatInputView(
                conversationId: "preview",
                isStreaming: isStreaming,
                autofocusOnAppear: false,
                initialDraft: draft,
                onDraftChange: { _ in },
                onClearDraft: {},
                onSend: { _ in },
                onStop: {},
                onDictate: {},
                onCamera: {},
                isFocused: $isFocused
            )
            .chatInputDocked(keyboardUp: isFocused)
        }
        .background(HarnessPalette.background)
    }
}

#Preview("Chat input") { ChatInputPreviewHost() }
#Preview("Chat input with draft") { ChatInputPreviewHost(draft: "Remind me to call the landlord about the heater") }
#Preview("Chat input while replying") { ChatInputPreviewHost(isStreaming: true) }
