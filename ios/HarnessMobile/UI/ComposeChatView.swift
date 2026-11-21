import SwiftUI
import UIKit

struct ComposeChatView: View {
    /// Not observed — AppModel sync/setup publishes must not rebuild compose chrome.
    let app: AppModel
    var onConversationCreated: (String) -> Void

    @State private var sendError: String?
    @State private var pendingImage: UIImage?
    @State private var showCamera = false
    @FocusState private var isComposerFocused: Bool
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
                composerDock
            }
        }
        .alert("Could not start chat", isPresented: .constant(sendError != nil)) {
            Button("OK") { sendError = nil }
        } message: {
            Text(sendError ?? "")
        }
        .presentationBackground(HarnessPalette.background)
        .onDisappear {
            app.flushComposerDrafts()
        }
        .onAppear {
            isComposerFocused = true
        }
        .fullScreenCover(isPresented: $showCamera) {
            CameraPickerView(isPresented: $showCamera) { image in
                pendingImage = image
            }
            .ignoresSafeArea()
        }
    }

    private var composerDock: some View {
        ChatComposerView(
            conversationId: "compose",
            isStreaming: false,
            autofocusOnAppear: true,
            startsExpanded: true,
            allowsCollapse: false,
            initialDraft: app.composeDraft,
            pendingImage: pendingImage,
            onDraftChange: { app.cacheComposeDraft($0) },
            onClearDraft: { app.clearComposeDraft() },
            onClearPendingImage: { pendingImage = nil },
            onSend: { payload in Task { await sendFirstMessage(payload) } },
            onStop: { app.chatService.stop() },
            onDictate: { startComposeDictation() },
            onCamera: { showCamera = true },
            isFocused: $isComposerFocused
        )
        .padding(.horizontal, BottomBarMetrics.horizontalInset)
        .padding(.bottom, BottomBarMetrics.bottomInset)
    }

    private func sendFirstMessage(_ payload: ComposerSendPayload) async {
        do {
            let id = try app.store.createConversation()
            app.queueOutboundMessage(
                conversationId: id,
                text: payload.text,
                imageJPEG: payload.imageJPEG
            )
            pendingImage = nil
            app.clearComposeDraft()
            onConversationCreated(id)
        } catch {
            sendError = error.localizedDescription
        }
    }

    private func startComposeDictation() {
        do {
            let id = try app.store.createConversation()
            app.beginThreadDictation(conversationId: id)
            onConversationCreated(id)
        } catch {
            sendError = error.localizedDescription
        }
    }
}

#Preview("Compose") {
    ComposeChatView(app: PreviewSupport.emptyApp(syncNotConfigured: false, needsAPIKey: false))
}
