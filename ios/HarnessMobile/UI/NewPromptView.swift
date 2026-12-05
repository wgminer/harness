import SwiftUI
import UIKit

struct NewPromptView: View {
    /// Not observed — AppModel sync/setup publishes must not rebuild New prompt chrome.
    let app: AppModel
    var onConversationCreated: (String) -> Void

    @State private var sendError: String?
    @State private var pendingImage: UIImage?
    @State private var showCamera = false
    @FocusState private var isChatInputFocused: Bool
    @Environment(\.dismiss) private var dismiss

    init(app: AppModel, onConversationCreated: @escaping (String) -> Void = { _ in }) {
        self.app = app
        self.onConversationCreated = onConversationCreated
    }

    var body: some View {
        NavigationStack {
            HarnessPalette.background
                .ignoresSafeArea()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            .navigationTitle("New Chat")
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
            startsExpanded: true,
            allowsCollapse: false,
            initialDraft: app.newPromptDraft,
            pendingImage: pendingImage,
            onDraftChange: { app.cacheNewPromptDraft($0) },
            onClearDraft: { app.clearNewPromptDraft() },
            onClearPendingImage: { pendingImage = nil },
            onSend: { payload in Task { await sendFirstMessage(payload) } },
            onStop: { app.chatService.stop() },
            onDictate: { startNewPromptDictation() },
            onCamera: { showCamera = true },
            isFocused: $isChatInputFocused
        )
        .padding(.horizontal, BottomBarMetrics.horizontalInset)
        .padding(.bottom, BottomBarMetrics.bottomInset)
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

    private func startNewPromptDictation() {
        do {
            let id = try app.store.createConversation()
            app.beginThreadDictation(conversationId: id)
            onConversationCreated(id)
        } catch {
            sendError = error.localizedDescription
        }
    }
}

#Preview("New prompt") {
    NewPromptView(app: PreviewSupport.emptyApp(syncNotConfigured: false, needsAPIKey: false))
}
