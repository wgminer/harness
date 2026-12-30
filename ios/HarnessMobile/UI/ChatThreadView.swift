import SwiftUI
import UIKit

private enum ChatScrollAnchor {
    static let replying = "replying"
    static let streaming = "streaming"
}

struct ChatThreadView: View {
    let app: AppModel
    @ObservedObject private var chatService: ChatService
    let conversationId: String

    @StateObject private var scrollController = ChatScrollController()

    @State private var messages: [MessageRecord] = []
    @State private var streamingMessageTimestamp: Int64?
    @State private var streamingToolCalls: [ToolCallRecord] = []
    @State private var loadError: String?
    @State private var isLoadingThread = true
    @State private var scrollProxy: ScrollViewProxy?
    @State private var isDictationSession = false
    @State private var didAutoGenerateReply = false
    @State private var showRenameAlert = false
    @State private var renameDraft = ""
    @State private var showDeleteConfirm = false
    @State private var didInitialScrollToLiveEdge = false
    @State private var pendingImage: UIImage?
    @State private var showCamera = false
    @State private var conversationTitle = "Chat"
    @State private var streamingContent = ""
    @State private var lastLiveEdgeFollowAt = Date.distantPast
    @FocusState private var isChatInputFocused: Bool

    private let autofocusChatInput: Bool

    init(app: AppModel, conversationId: String) {
        self.app = app
        self.chatService = app.chatService
        self.conversationId = conversationId
        autofocusChatInput = false
    }

    private var isStreamingThisThread: Bool {
        chatService.isStreaming(conversationId: conversationId)
    }

    private var isAwaitingFirstToken: Bool {
        isStreamingThisThread && streamingMessageTimestamp == nil && streamingToolCalls.isEmpty
    }

    private var centerSingleMessage: Bool {
        isDictationSession
            && messages.count == 1
            && messages.first?.messageRole == .user
            && !isStreamingThisThread
            && !isAwaitingFirstToken
    }

    var body: some View {
        Group {
            if isLoadingThread && messages.isEmpty && loadError == nil {
                ProgressView()
                    .tint(HarnessPalette.textFaint)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(HarnessPalette.background.ignoresSafeArea())
            } else {
                threadScroll
            }
        }
        .background(HarnessPalette.background.ignoresSafeArea())
        .navigationTitle(conversationTitle)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button {
                        renameDraft = conversationTitle
                        showRenameAlert = true
                    } label: {
                        Label("Rename", systemImage: "pencil")
                    }
                    Button(role: .destructive) {
                        showDeleteConfirm = true
                    } label: {
                        Label("Delete", systemImage: "trash")
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .foregroundStyle(HarnessPalette.textMuted)
                }
                .accessibilityLabel("More")
            }
        }
        .alert("Rename conversation", isPresented: $showRenameAlert) {
            TextField("Title", text: $renameDraft)
            Button("Save") {
                renameConversation(title: renameDraft)
            }
            Button("Cancel", role: .cancel) {}
        }
        .confirmationDialog(
            "Delete conversation?",
            isPresented: $showDeleteConfirm,
            titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) {
                deleteConversation()
            }
        } message: {
            Text("Removes it from this phone now, and from your Mac on the next sync.")
        }
        .task(id: conversationId) {
            scrollController.reset()
            didInitialScrollToLiveEdge = false
            isLoadingThread = true
            await loadThread()
            if let pending = app.takePendingOutboundMessage(conversationId: conversationId) {
                await send(text: pending.text, imageJPEG: pending.imageJPEG)
            } else if app.takePendingAutoGenerateReply(conversationId: conversationId), !didAutoGenerateReply {
                didAutoGenerateReply = true
                await generateReply()
            }
        }
        .onChange(of: isStreamingThisThread) { _, sending in
            scrollController.onSendingChange(sending)
            if sending {
                followLiveEdgeIfPinned(animated: true)
            }
        }
        .onChange(of: streamingContent) { _, _ in
            followLiveEdgeIfPinned(animated: false)
        }
        .onChange(of: messages.count) { _, _ in
            followLiveEdgeIfPinned(animated: false)
        }
        .onChange(of: streamingToolCalls.count) { _, _ in
            // Keep the stacking tool card in view as calls arrive.
            followLiveEdgeIfPinned(animated: true)
        }
        .onDisappear {
            app.flushChatInputDrafts()
        }
        .alert(loadError ?? "", isPresented: .constant(loadError != nil)) {
            Button("OK") { loadError = nil }
        }
        .onReceive(NotificationCenter.default.publisher(for: .harnessDictationDelivered)) { note in
            guard (note.object as? String) == conversationId else { return }
            if let pending = app.takePendingOutboundMessage(conversationId: conversationId) {
                Task { await send(text: pending.text, imageJPEG: pending.imageJPEG) }
            }
        }
        .fullScreenCover(isPresented: $showCamera) {
            CameraPickerView(isPresented: $showCamera) { image in
                pendingImage = image
            }
            .ignoresSafeArea()
        }
    }

    private var threadScroll: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 24) {
                    ForEach(messages) { msg in
                        MessageRowView(
                            message: msg,
                            localDataDir: app.localDataDir,
                            isStreaming: false,
                            onOpenThread: { id in app.openThread(id: id) },
                            onAsk: msg.id == messages.last?.id && !isStreamingThisThread
                                ? { text in Task { await send(text: text) } }
                                : nil
                        )
                        .equatable()
                        .id(rowId(for: msg))
                    }

                    if streamingMessageTimestamp != nil {
                        AssistantMessageView(
                            content: streamingContent,
                            isStreaming: true,
                            toolCalls: streamingToolCalls,
                            onOpenThread: { id in app.openThread(id: id) }
                        )
                        .id(ChatScrollAnchor.streaming)
                    }
                    if isAwaitingFirstToken {
                        ReplyingIndicatorView()
                            .id(ChatScrollAnchor.replying)
                    }

                    ChatScrollBottomTracker()
                }
                .frame(maxWidth: 600)
                .frame(maxWidth: .infinity)
                // Centered landing (1:1 free-space split) — matches the New prompt screen.
                // Spacers do not expand inside a LazyVStack, so center via the frame instead.
                .frame(minHeight: centerSingleMessage ? minScrollHeight : nil, alignment: centerSingleMessage ? .center : .top)
                .padding(.horizontal, HarnessCorners.edgeInset)
                .padding(.top, 12)
                .padding(.bottom, 24)
            }
            .coordinateSpace(name: "chatScroll")
            .background(ChatScrollViewportTracker())
            .modifier(
                ChatScrollPreferenceHandlers(
                    controller: scrollController,
                    onContentBottomChange: { bottom in
                        guard !didInitialScrollToLiveEdge,
                              bottom > 0,
                              !centerSingleMessage,
                              !messages.isEmpty else { return }
                        didInitialScrollToLiveEdge = true
                        scrollToBottom(animated: false)
                    }
                )
            )
            // A centered dictation sits still, but an expanded transcript taller than the sheet must scroll.
            .scrollBounceBehavior(centerSingleMessage ? .basedOnSize : .automatic)
            .defaultScrollAnchor(.top)
            .scrollDismissesKeyboard(.interactively)
            .simultaneousGesture(
                DragGesture(minimumDistance: 12)
                    .onChanged { value in
                        if value.translation.height > 0 {
                            scrollController.onUserDraggedUp()
                        }
                    }
            )
            // On the scroll view, not its content, so the empty space under a short chat counts too.
            .contentShape(Rectangle())
            .simultaneousGesture(
                TapGesture().onEnded {
                    isChatInputFocused = false
                }
            )
            // The thread scrolls to its last line; the spacing keeps that line off the chat input.
            .safeAreaInset(edge: .bottom, spacing: 16) {
                chatInputDock
            }
            .onAppear {
                scrollProxy = proxy
                scrollToLiveEdgeOnOpen()
            }
        }
    }

    /// Messages load before the ScrollView mounts, so the `messages.count` follow fires with no proxy
    /// and the lazy bottom tracker never materializes. Jump to the newest message once mounted.
    private func scrollToLiveEdgeOnOpen() {
        guard !didInitialScrollToLiveEdge, !messages.isEmpty, !centerSingleMessage else { return }
        didInitialScrollToLiveEdge = true
        Task { @MainActor in
            scrollToBottom(animated: false)
        }
    }

    private var minScrollHeight: CGFloat {
        // Fill most of the viewport so the 1:1 spacers can place the transcript in the vertical center.
        UIScreen.main.bounds.height * 0.7
    }

    private var chatInputDock: some View {
        ChatInputView(
            conversationId: conversationId,
            isStreaming: isStreamingThisThread,
            autofocusOnAppear: autofocusChatInput,
            initialDraft: app.cachedChatInputDraft(conversationId: conversationId),
            pendingImage: pendingImage,
            onDraftChange: { app.cacheChatInputDraft($0, conversationId: conversationId) },
            onClearDraft: { app.clearChatInputDraft(conversationId: conversationId) },
            onClearPendingImage: { pendingImage = nil },
            onSend: { payload in Task { await send(text: payload.text, imageJPEG: payload.imageJPEG) } },
            onStop: { chatService.stop() },
            onDictate: { app.beginThreadDictation(conversationId: conversationId) },
            onCamera: { showCamera = true },
            isFocused: $isChatInputFocused
        )
        .chatInputDocked(keyboardUp: isChatInputFocused)
    }

    private func loadThread() async {
        let id = conversationId
        let dir = app.localDataDir
        isLoadingThread = true
        defer { isLoadingThread = false }
        do {
            let loadedMessages = try await Task.detached(priority: .userInitiated) {
                try ConversationStore.loadMessages(localDataDir: dir, conversationId: id)
            }.value
            messages = loadedMessages
            isDictationSession = (try? app.store.loadConversationMeta(conversationId: id))?.sessionKind == "dictation"
            refreshConversationTitle()
        } catch {
            loadError = error.localizedDescription
        }
    }

    private func refreshConversationTitle() {
        conversationTitle = app.store.conversations.first(where: { $0.id == conversationId })?.displayTitle
            ?? "Chat"
    }

    private func rowId(for message: MessageRecord) -> String {
        if message.timestamp == streamingMessageTimestamp {
            return ChatScrollAnchor.streaming
        }
        return message.id
    }

    private func reloadMessages() async {
        let id = conversationId
        let dir = app.localDataDir
        do {
            messages = try await Task.detached(priority: .userInitiated) {
                try ConversationStore.loadMessages(localDataDir: dir, conversationId: id)
            }.value
        } catch {
            loadError = error.localizedDescription
        }
    }

    /// Returns the timestamp to store the message under, so the saved row keeps the
    /// optimistic row's id and SwiftUI does not rebuild it when the thread reloads.
    /// Nil when the message is already on screen (and on disk).
    @discardableResult
    private func appendOptimisticUserMessage(_ text: String, attachments: [MessageAttachment]? = nil) -> Int64? {
        let record = MessageRecord(
            role: MessageRole.user.rawValue,
            content: text,
            timestamp: Int64(Date().timeIntervalSince1970 * 1000),
            model: nil,
            attachments: attachments
        )
        if messages.last?.content == text,
           messages.last?.messageRole == .user,
           messages.last?.attachments == attachments {
            return nil
        }
        messages.append(record)
        return record.timestamp
    }

    private func appendStreamingChunk(_ chunk: String) {
        guard !chunk.isEmpty else { return }
        streamingContent = ChatTemporalContext.stripSentAtPrefix(streamingContent + chunk)
        if streamingMessageTimestamp == nil {
            streamingMessageTimestamp = Int64(Date().timeIntervalSince1970 * 1000)
        }
    }

    private func appendStreamingToolCall(_ call: ToolCallRecord) {
        if streamingMessageTimestamp == nil {
            streamingMessageTimestamp = Int64(Date().timeIntervalSince1970 * 1000)
        }
        if let index = streamingToolCalls.firstIndex(where: { $0.callId == call.callId }) {
            streamingToolCalls[index] = call
        } else {
            streamingToolCalls.append(call)
        }
    }

    private func finishStreaming() {
        streamingMessageTimestamp = nil
        streamingContent = ""
        streamingToolCalls = []
    }

    private func commitStreamingToMessages() {
        guard let timestamp = streamingMessageTimestamp else { return }
        let content = ChatTemporalContext.stripSentAtPrefix(streamingContent)
        guard !content.isEmpty || !streamingToolCalls.isEmpty else {
            finishStreaming()
            return
        }
        let record = MessageRecord(
            role: MessageRole.assistant.rawValue,
            content: content,
            timestamp: timestamp,
            model: OpenAIModel.chat,
            toolCalls: streamingToolCalls.isEmpty ? nil : streamingToolCalls
        )
        if !messages.contains(where: { $0.timestamp == timestamp && $0.messageRole == .assistant }) {
            messages.append(record)
        }
        finishStreaming()
    }

    private func send(text: String, imageJPEG: Data? = nil) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty || imageJPEG != nil else { return }

        var attachments: [MessageAttachment]?
        if let imageJPEG {
            do {
                attachments = [try app.store.saveChatImageAttachment(
                    conversationId: conversationId,
                    jpegData: imageJPEG
                )]
            } catch {
                loadError = error.localizedDescription
                return
            }
        }

        let userTimestamp = appendOptimisticUserMessage(trimmed, attachments: attachments)
        finishStreaming()
        scrollController.pinForTurn()
        followLiveEdgeIfPinned(animated: true)

        do {
            try await chatService.send(
                conversationId: conversationId,
                userContent: trimmed,
                attachments: attachments,
                userTimestamp: userTimestamp
            ) { chunk in
                appendStreamingChunk(chunk)
            } onToolCall: { call in
                appendStreamingToolCall(call)
            }
            await reloadMessages()
            finishStreaming()
            refreshConversationTitle()
            await app.pushAfterChat()
        } catch is CancellationError {
            finishStreaming()
            await reloadMessages()
        } catch ChatServiceError.cancelled {
            finishStreaming()
            await reloadMessages()
        } catch {
            loadError = error.localizedDescription
            finishStreaming()
            await reloadMessages()
        }
    }

    private func generateReply() async {
        finishStreaming()
        scrollController.pinForTurn()
        followLiveEdgeIfPinned(animated: true)

        do {
            try await chatService.generateReply(conversationId: conversationId) { chunk in
                appendStreamingChunk(chunk)
            } onToolCall: { call in
                appendStreamingToolCall(call)
            }
            commitStreamingToMessages()
            refreshConversationTitle()
            await app.pushAfterChat()
        } catch is CancellationError {
            finishStreaming()
            await reloadMessages()
        } catch ChatServiceError.cancelled {
            finishStreaming()
            await reloadMessages()
        } catch {
            loadError = error.localizedDescription
            finishStreaming()
            await reloadMessages()
        }
    }

    private func followLiveEdgeIfPinned(animated: Bool) {
        guard scrollController.shouldFollow, !centerSingleMessage else { return }
        if !animated {
            let now = Date()
            if now.timeIntervalSince(lastLiveEdgeFollowAt) < 0.04 {
                return
            }
            lastLiveEdgeFollowAt = now
        }
        scrollToBottom(animated: animated)
    }

    private func scrollToBottom(animated: Bool) {
        guard let proxy = scrollProxy else { return }
        if centerSingleMessage { return }
        let targetId: String
        if streamingMessageTimestamp != nil {
            targetId = ChatScrollAnchor.streaming
        } else if isAwaitingFirstToken {
            targetId = ChatScrollAnchor.replying
        } else if let last = messages.last {
            targetId = rowId(for: last)
        } else {
            return
        }
        if animated {
            withAnimation(.easeOut(duration: 0.2)) {
                proxy.scrollTo(targetId, anchor: .bottom)
            }
        } else {
            proxy.scrollTo(targetId, anchor: .bottom)
        }
    }

    private func renameConversation(title: String) {
        do {
            try app.store.setUserTitle(conversationId: conversationId, title: title)
            refreshConversationTitle()
        } catch {
            loadError = error.localizedDescription
        }
    }

    private func deleteConversation() {
        do {
            HapticFeedback.warning()
            app.clearChatInputDraft(conversationId: conversationId)
            try app.deleteConversation(id: conversationId)
        } catch {
            loadError = error.localizedDescription
        }
    }
}

#Preview("Thread") {
    PreviewNavigationRoot {
        ChatThreadView(
            app: PreviewSupport.populatedApp(),
            conversationId: PreviewSupport.sampleConversationId
        )
    }
}
