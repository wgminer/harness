import SwiftUI
import UIKit

struct NewPromptView: View {
    /// Not observed — AppModel sync/setup publishes must not rebuild New prompt chrome.
    let app: AppModel
    var onConversationCreated: (String) -> Void
    var onDictate: () -> Void

    @State private var sendError: String?
    @State private var pendingImage: UIImage?
    @State private var showCamera = false
    @FocusState private var isChatInputFocused: Bool
    @Environment(\.dismiss) private var dismiss

    init(
        app: AppModel,
        onConversationCreated: @escaping (String) -> Void = { _ in },
        onDictate: @escaping () -> Void = {}
    ) {
        self.app = app
        self.onConversationCreated = onConversationCreated
        self.onDictate = onDictate
    }

    var body: some View {
        NavigationStack {
            HarnessPalette.background
                .ignoresSafeArea()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .onTapGesture { isChatInputFocused = false }
            .navigationTitle("New chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .foregroundStyle(HarnessPalette.textMuted)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                chatInputDock
            }
        }
        .alert("Could not start chat", isPresented: .constant(sendError != nil)) {
            Button("OK") { sendError = nil }
        } message: {
            Text(sendError ?? "")
        }
        .presentationBackground(HarnessPalette.background)
        .onDisappear {
            app.flushChatInputDrafts()
        }
        .onAppear {
            isChatInputFocused = true
        }
        .fullScreenCover(isPresented: $showCamera) {
            CameraPickerView(isPresented: $showCamera) { image in
                pendingImage = image
            }
            .ignoresSafeArea()
        }
    }

    private var chatInputDock: some View {
        ChatInputView(
            conversationId: "compose",
            isStreaming: false,
            autofocusOnAppear: true,
            initialDraft: app.newPromptDraft,
            pendingImage: pendingImage,
            onDraftChange: { app.cacheNewPromptDraft($0) },
            onClearDraft: { app.clearNewPromptDraft() },
            onClearPendingImage: { pendingImage = nil },
            onSend: { payload in Task { await sendFirstMessage(payload) } },
            onStop: { app.chatService.stop() },
            onDictate: onDictate,
            onCamera: { showCamera = true },
            isFocused: $isChatInputFocused
        )
        .chatInputDocked(keyboardUp: isChatInputFocused)
    }

    private func sendFirstMessage(_ payload: ChatInputSendPayload) async {
        do {
            let id = try app.store.createConversation()
            app.queueOutboundMessage(
                conversationId: id,
                text: payload.text,
                imageJPEG: payload.imageJPEG
            )
            pendingImage = nil
            app.clearNewPromptDraft()
            onConversationCreated(id)
        } catch {
            sendError = error.localizedDescription
        }
    }
}

#Preview("New prompt") {
    NewPromptView(app: PreviewSupport.emptyApp(syncNotConfigured: false, needsAPIKey: false))
}
