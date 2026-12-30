import Foundation

enum ChatServiceError: LocalizedError {
    case cancelled

    var errorDescription: String? {
        switch self {
        case .cancelled:
            return nil
        }
    }
}

@MainActor
final class ChatService: ObservableObject {
    @Published private(set) var streamingConversationId: String?

    var isStreaming: Bool { streamingConversationId != nil }

    private var userStoppedStream = false

    private let store: ConversationStore
    private var client: OpenAIClient?
    private var clientKey: String?
    /// The client running the current stream. `refreshClient` can swap `client` mid-stream
    /// (sync, reply-action lookup); Stop must still reach the one that is streaming.
    private var streamingClient: OpenAIClient?
    /// Fires when a stream ends, so work held back while streaming (sync) can run.
    var onStreamingEnded: (() -> Void)?
    private var titleRefinementTasks: [String: Task<Void, Never>] = [:]

    init(store: ConversationStore) {
        self.store = store
    }

    func refreshClient() {
        guard let key = KeychainStore.loadAPIKey(), !key.isEmpty else {
            client = nil
            clientKey = nil
            return
        }
        // Same key: keep the client, so an in-flight stream and its cancel handle stay put.
        guard key != clientKey || client == nil else { return }
        client = OpenAIClient(apiKey: key)
        clientKey = key
    }

    func isStreaming(conversationId: String) -> Bool {
        streamingConversationId == conversationId
    }

    private func beginStreaming(conversationId: String, client: OpenAIClient) {
        streamingConversationId = conversationId
        streamingClient = client
        userStoppedStream = false
    }

    private func endStreaming() {
        let wasStreaming = streamingConversationId != nil
        streamingConversationId = nil
        streamingClient = nil
        if wasStreaming {
            DiagnosticsLog.mark("chat.done")
            onStreamingEnded?()
        }
    }

    private func throwIfStopped() throws {
        if userStoppedStream {
            userStoppedStream = false
            throw ChatServiceError.cancelled
        }
    }

    /// Loads history and recent-chat context off the main actor so Send
    /// does not freeze the UI while reading dozens of message JSON files.
    func buildMessages(conversationId: String) async throws -> [ChatCompletionMessage] {
        let dir = store.localDataDir
        return try await Task.detached(priority: .userInitiated) {
            try Self.assembleMessages(localDataDir: dir, conversationId: conversationId)
        }.value
    }

    nonisolated private static func assembleMessages(
        localDataDir: URL,
        conversationId: String
    ) throws -> [ChatCompletionMessage] {
        let history = try ConversationStore.loadMessages(
            localDataDir: localDataDir,
            conversationId: conversationId
        )
        let recentConversationsBlock = try RecentConversations.buildBlock(
            localDataDir: localDataDir,
            excludeConversationId: conversationId
        )
        let systemPromptSettings = SystemPromptSettings.defaults
        let includeWebSearch = AssistantToolDefinitions.hasTavilyApiKey(in: localDataDir)
        let system = systemPromptSettings.assembledSystemPrompt(
            recentConversationsBlock: recentConversationsBlock,
            temporalContext: ChatTemporalContext.temporalContextBlock(),
            platform: .ios,
            includeWebSearch: includeWebSearch,
            includeTodoist: KeychainStore.hasTodoistToken
        )

        var messages: [ChatCompletionMessage] = [ChatCompletionMessage(role: "system", content: system)]
        for record in history {
            let content = ChatTemporalContext.annotateMessageContentForModel(
                record.content,
                timestampMs: record.timestamp
            )
            if let attachments = record.attachments, !attachments.isEmpty {
                var parts: [ChatCompletionContentPart] = []
                if !content.isEmpty {
                    parts.append(.text(content))
                }
                for attachment in attachments where attachment.mimeType.hasPrefix("image/") {
                    let url = LocalDataLayout.fileURL(
                        in: localDataDir,
                        relativePath: attachment.relativePath
                    )
                    if let data = try? Data(contentsOf: url), !data.isEmpty {
                        parts.append(.imageJPEG(data))
                    }
                }
                if parts.isEmpty {
                    messages.append(ChatCompletionMessage(role: record.role, content: content))
                } else {
                    messages.append(ChatCompletionMessage(role: record.role, contentParts: parts))
                }
            } else {
                messages.append(ChatCompletionMessage(role: record.role, content: content))
            }
        }
        return messages
    }

    func send(
        conversationId: String,
        userContent: String,
        imageJPEG: Data? = nil,
        attachments: [MessageAttachment]? = nil,
        userTimestamp: Int64? = nil,
        onStreamChunk: @escaping (String) -> Void,
        onToolCall: @escaping (ToolCallRecord) -> Void
    ) async throws {
        guard let client else { throw OpenAIError.missingAPIKey }
        let trimmed = userContent.trimmingCharacters(in: .whitespacesAndNewlines)
        var resolvedAttachments = attachments
        if resolvedAttachments == nil, let imageJPEG {
            resolvedAttachments = [try store.saveChatImageAttachment(
                conversationId: conversationId,
                jpegData: imageJPEG
            )]
        }
        guard !trimmed.isEmpty || resolvedAttachments != nil else { return }

        DiagnosticsLog.mark("chat.send")
        beginStreaming(conversationId: conversationId, client: client)
        defer { endStreaming() }

        try appendMessage(
            conversationId: conversationId,
            role: .user,
            content: trimmed,
            attachments: resolvedAttachments,
            timestamp: userTimestamp
        )
        let apiMessages = try await buildMessages(conversationId: conversationId)

        let result = try await client.streamChatWithTools(
            messages: apiMessages,
            tools: AssistantToolDefinitions.openAITools(in: store.localDataDir),
            executeTool: makeToolExecutor(conversationId: conversationId, onToolCall: onToolCall),
            onChunk: onStreamChunk
        )
        try throwIfStopped()
        try finishAssistantTurn(conversationId: conversationId, result: result)
    }

    /// Stream assistant reply without adding a new user message.
    func generateReply(
        conversationId: String,
        onStreamChunk: @escaping (String) -> Void,
        onToolCall: @escaping (ToolCallRecord) -> Void
    ) async throws {
        guard let client else { throw OpenAIError.missingAPIKey }
        DiagnosticsLog.mark("chat.reply")
        beginStreaming(conversationId: conversationId, client: client)
        defer { endStreaming() }

        let apiMessages = try await buildMessages(conversationId: conversationId)
        let result = try await client.streamChatWithTools(
            messages: apiMessages,
            tools: AssistantToolDefinitions.openAITools(in: store.localDataDir),
            executeTool: makeToolExecutor(conversationId: conversationId, onToolCall: onToolCall),
            onChunk: onStreamChunk
        )
        try throwIfStopped()
        try finishAssistantTurn(conversationId: conversationId, result: result)
    }

    private func finishAssistantTurn(
        conversationId: String,
        result: ChatCompletionResult
    ) throws {
        try appendMessage(
            conversationId: conversationId,
            role: .assistant,
            content: ChatTemporalContext.stripSentAtPrefix(result.content),
            model: OpenAIModel.chat,
            toolCalls: result.toolCalls.isEmpty ? nil : result.toolCalls
        )
        scheduleTitleRefinement(conversationId: conversationId)
    }

    private func makeToolExecutor(
        conversationId: String,
        onToolCall: @escaping (ToolCallRecord) -> Void
    ) -> (String, [String: Any]) async throws -> String {
        { [weak self] name, args in
            guard let self else {
                return #"{"error":"Chat unavailable"}"#
            }
            DiagnosticsLog.mark("chat.tool.\(name)")
            let toolResult: String
            if ChatToolDefinitions.toolNames.contains(name) {
                toolResult = try await AssistantTools.execute(
                    name: name,
                    args: args,
                    store: self.store,
                    excludeConversationId: conversationId
                )
            } else {
                toolResult = #"{"error":"Unknown tool: \(name)"}"#
            }
            if AssistantToolDefinitions.trackedToolNames.contains(name),
               let payload = self.parseJSONObject(toolResult) {
                onToolCall(ToolCallRecord(toolName: name, payload: payload))
            }
            return toolResult
        }
    }

    private func parseJSONObject(_ raw: String) -> [String: Any]? {
        guard let data = raw.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return nil }
        return json
    }

    /// Mirrors desktop `appendMessageIn`: schedule title LLM after each user message.
    private func appendMessage(
        conversationId: String,
        role: MessageRole,
        content: String,
        model: String? = nil,
        toolCalls: [ToolCallRecord]? = nil,
        attachments: [MessageAttachment]? = nil,
        timestamp: Int64? = nil
    ) throws {
        try store.appendMessage(
            conversationId: conversationId,
            role: role,
            content: content,
            model: model,
            toolCalls: toolCalls,
            attachments: attachments,
            timestamp: timestamp
        )
        if role == .user {
            scheduleTitleRefinement(conversationId: conversationId)
        }
    }

    func scheduleTitleRefinement(conversationId: String) {
        titleRefinementTasks[conversationId]?.cancel()
        titleRefinementTasks[conversationId] = Task {
            defer { titleRefinementTasks[conversationId] = nil }
            guard let client else { return }
            do {
                let messages = try store.loadMessages(conversationId: conversationId)
                let map = try store.loadConversationMeta(conversationId: conversationId)
                guard let meta = map else { return }
                if meta.titleSource == "user" || meta.titleSource == "imported" { return }
                guard ConversationTitlePolicy.shouldRefine(messages: messages, title: meta.title) else { return }

                let context = ConversationTitlePolicy.buildContext(messages: messages)
                guard !context.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }

                let previousTitle: String? = {
                    let t = meta.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                    if t.isEmpty || ConversationTitlePolicy.isTimePlaceholderTitle(meta.title) { return nil }
                    return t
                }()

                guard let rawTitle = try await client.generateThreadTitle(
                    previousTitle: previousTitle,
                    context: context
                ), !rawTitle.isEmpty else { return }

                try store.patchConversationMeta(
                    conversationId: conversationId,
                    title: rawTitle,
                    titleSource: "auto"
                )
            } catch {
                // Title generation is best-effort; chat already succeeded.
            }
        }
    }

    func ensureDictationReplyAction(conversationId: String) async -> String {
        refreshClient()
        if let cached = try? store.loadConversationMeta(conversationId: conversationId)?
            .dictationReplyAction?.trimmingCharacters(in: .whitespacesAndNewlines), !cached.isEmpty {
            return DictationSuggestedPrompts.clampAction(cached)
        }
        let transcript = MessageRecord.dictationTranscript(
            (try? store.loadMessages(conversationId: conversationId)) ?? []
        )
        let action: String
        if let client {
            action = (try? await client.classifyDictationReplyAction(transcript: transcript))
                ?? DictationSuggestedPrompts.runAction
        } else {
            action = DictationSuggestedPrompts.runAction
        }
        let clamped = DictationSuggestedPrompts.clampAction(action)
        try? store.patchConversationMeta(conversationId: conversationId, dictationReplyAction: clamped)
        return clamped
    }

    func stop() {
        userStoppedStream = true
        (streamingClient ?? client)?.cancel()
        endStreaming()
    }
}
