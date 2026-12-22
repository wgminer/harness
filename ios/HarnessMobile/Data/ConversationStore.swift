import Foundation

@MainActor
final class ConversationStore: ObservableObject {
    @Published private(set) var conversations: [ConversationListItem] = []
    @Published private(set) var hasLocalEdits = false

    /// Fired after local synced content is written (not after sync pulls).
    var onContentChanged: (() -> Void)?

    let localDataDir: URL

    /// Decoded `conversations.json`, reused while the file on disk is unchanged. The library
    /// can hold thousands of rows, so decoding it for every metadata read hitches the UI.
    private var cachedMap: [String: ConversationMeta]?
    private var cachedMapFingerprint: MapFingerprint?

    private struct MapFingerprint: Equatable {
        let modified: Date?
        let size: Int
    }

    /// Map writes queued on `diskQueue` that have not landed. While any are pending, the
    /// in-memory map is newer than the file, so reads trust it instead of the file.
    private var pendingMapWrites = 0

    /// Every conversations.json and messages file write runs here, in order, so the main
    /// thread never encodes or writes the library. Disk readers wait on it first (see
    /// `waitForPendingWrites`) so they never see a file older than memory.
    nonisolated static let diskQueue: DispatchQueue = {
        let queue = DispatchQueue(label: "harness.conversation-store.disk", qos: .userInitiated)
        queue.setSpecific(key: diskQueueKey, value: true)
        return queue
    }()

    private nonisolated static let diskQueueKey = DispatchSpecificKey<Bool>()

    /// Blocks until queued writes land. Call it before reading store files from disk; it
    /// returns at once when already on the queue, so queued work can read without deadlocking.
    nonisolated static func waitForPendingWrites() {
        guard DispatchQueue.getSpecific(key: diskQueueKey) == nil else { return }
        diskQueue.sync {}
    }

    /// Async form for sync and other main-actor callers that must not block.
    nonisolated static func flushPendingWrites() async {
        await withCheckedContinuation { continuation in
            diskQueue.async { continuation.resume() }
        }
    }

    init(localDataDir: URL) {
        self.localDataDir = localDataDir
    }

    func reload() throws {
        let map = try loadConversationMapRaw()
        conversations = Self.sidebarItems(from: map) { id in
            Self.sidebarMessageProbe(localDataDir: localDataDir, conversationId: id)
        }
    }

    /// Off-main sidebar rebuild for sync / refresh paths that must not hitch the UI.
    func reloadAsync() async throws {
        let dir = localDataDir
        let items = try await Task.detached(priority: .userInitiated) {
            let map = try Self.loadConversationMapRaw(localDataDir: dir)
            return Self.sidebarItems(from: map) { id in
                Self.sidebarMessageProbe(localDataDir: dir, conversationId: id)
            }
        }.value
        conversations = items
    }

    /// Single-pass bootstrap: optionally prune empties / backfill `hasMessages`, then publish sidebar.
    func loadSidebarConversations(pruningEmpty: Bool) throws {
        var map = try loadConversationMapRaw()
        if pruningEmpty {
            map = try pruneMapInPlace(map)
        }
        conversations = Self.sidebarItems(from: map) { id in
            Self.sidebarMessageProbe(localDataDir: localDataDir, conversationId: id)
        }
    }

    /// Deletes message-less conversations and backfills `hasMessages` for existing threads.
    @discardableResult
    func pruneEmptyConversations() throws -> Int {
        let before = try loadConversationMapRaw()
        let after = try pruneMapInPlace(before)
        return before.count - after.count
    }

    /// Disk-only sidebar load for off-main bootstrap. Returns items and whether the map was rewritten.
    nonisolated static func bootstrapSidebar(
        localDataDir: URL,
        pruningEmpty: Bool
    ) throws -> (conversations: [ConversationListItem], removedEmptyCount: Int) {
        var map = try loadConversationMapRaw(localDataDir: localDataDir)
        var removed = 0
        if pruningEmpty {
            let result = try pruneConversationMap(map, localDataDir: localDataDir)
            map = result.map
            removed = result.removed
            if result.changed {
                try saveConversationMap(map, localDataDir: localDataDir)
            }
        }
        let items = sidebarItems(from: map) { id in
            Self.sidebarMessageProbe(localDataDir: localDataDir, conversationId: id)
        }
        return (items, removed)
    }

    func applyBootstrapConversations(_ items: [ConversationListItem]) {
        conversations = items
    }

    private func pruneMapInPlace(_ map: [String: ConversationMeta]) throws -> [String: ConversationMeta] {
        let result = try Self.pruneConversationMap(map, localDataDir: localDataDir)
        if result.changed {
            try saveConversationMap(result.map)
        }
        return result.map
    }

    private nonisolated static func pruneConversationMap(
        _ map: [String: ConversationMeta],
        localDataDir: URL
    ) throws -> (map: [String: ConversationMeta], changed: Bool, removed: Int) {
        var map = map
        var removed = 0
        var changed = false

        for (id, meta) in map {
            if meta.hasMessages == true {
                continue
            }
            let messages = try loadMessages(localDataDir: localDataDir, conversationId: id)
            if messages.isEmpty {
                map.removeValue(forKey: id)
                let messagesPath = LocalDataLayout.fileURL(
                    in: localDataDir,
                    relativePath: LocalDataLayout.messagesPath(conversationId: id)
                )
                if FileManager.default.fileExists(atPath: messagesPath.path) {
                    try? FileManager.default.removeItem(at: messagesPath)
                }
                DictationRecordingIndex.unlink(conversationId: id)
                removed += 1
                changed = true
                continue
            }
            if meta.hasMessages != true {
                var updated = meta
                updated.hasMessages = true
                map[id] = updated
                changed = true
            }
        }

        return (map, changed, removed)
    }

    private nonisolated static func sidebarItems(
        from map: [String: ConversationMeta],
        messageCount: (String) -> Int
    ) -> [ConversationListItem] {
        map
            .compactMap { id, meta -> ConversationListItem? in
                if meta.hasMessages == true {
                    return ConversationListItem(
                        id: id,
                        title: meta.title,
                        createdAt: meta.createdAt,
                        hasAssistantReply: meta.hasAssistantReply ?? false,
                        hasMessages: true
                    )
                }
                let count = messageCount(id)
                guard ConversationListItem.isSidebarVisible(meta: meta, messageCount: count) else {
                    return nil
                }
                return ConversationListItem(
                    id: id,
                    title: meta.title,
                    createdAt: meta.createdAt,
                    hasAssistantReply: meta.hasAssistantReply ?? false,
                    hasMessages: count > 0
                )
            }
            .sorted { $0.createdAt > $1.createdAt }
    }

    func loadConversationMeta(conversationId: String) throws -> ConversationMeta? {
        try loadConversationMapRaw()[conversationId]
    }

    func loadMessages(conversationId: String) throws -> [MessageRecord] {
        try Self.loadMessages(localDataDir: localDataDir, conversationId: conversationId)
    }

    nonisolated static func loadMessages(localDataDir: URL, conversationId: String) throws -> [MessageRecord] {
        waitForPendingWrites()
        let path = LocalDataLayout.fileURL(in: localDataDir, relativePath: LocalDataLayout.messagesPath(conversationId: conversationId))
        guard FileManager.default.fileExists(atPath: path.path) else { return [] }
        let data = try LocalDataLayout.readRegularFileData(at: path)
        return try JSONDecoder().decode([MessageRecord].self, from: data)
    }

    func saveMessages(conversationId: String, messages: [MessageRecord]) throws {
        enqueueMessagesWrite(conversationId: conversationId) { _ in messages }
    }

    /// Reads, transforms, and writes one messages file on `diskQueue`, after earlier writes.
    private func enqueueMessagesWrite(
        conversationId: String,
        transform: @escaping @Sendable ([MessageRecord]) -> [MessageRecord]
    ) {
        let dir = localDataDir
        Self.diskQueue.async {
            do {
                let current = try Self.loadMessages(localDataDir: dir, conversationId: conversationId)
                try LocalDataLayout.ensureDirectories(at: dir)
                let path = LocalDataLayout.fileURL(in: dir, relativePath: LocalDataLayout.messagesPath(conversationId: conversationId))
                try JSONEncoder().encode(transform(current)).write(to: path, options: .atomic)
            } catch {
                Self.recordWriteFailure("messages", error)
            }
        }
        notifyContentChanged()
    }

    private nonisolated static func recordWriteFailure(_ file: String, _ error: Error) {
        DiagnosticsLog.record(.saveFailed, detail: "\(file): \(error.localizedDescription)")
    }

    @discardableResult
    func createConversation() throws -> String {
        try LocalDataLayout.ensureDirectories(at: localDataDir)
        let id = generateId(prefix: "conv")
        let meta = ConversationMeta(
            title: nil,
            createdAt: Int64(Date().timeIntervalSince1970 * 1000),
            sessionKind: "chat",
            hasAssistantReply: nil,
            hasMessages: nil,
            titleSource: nil,
            dictationReplyAction: nil
        )
        try updateMap { $0[id] = meta }
        try saveMessages(conversationId: id, messages: [])
        // Empty chats stay off the sidebar until they have messages — skip full reload.
        return id
    }

    /// Creates a dictation session with the transcribed user message already stored.
    @discardableResult
    func createDictationConversation(userMessage: String, recordingURL: URL? = nil) throws -> String {
        try LocalDataLayout.ensureDirectories(at: localDataDir)
        let id = generateId(prefix: "conv")
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let title = ConversationTitlePolicy.voiceDictationTitle()
        let meta = ConversationMeta(
            title: title,
            createdAt: now,
            sessionKind: "dictation",
            hasAssistantReply: false,
            hasMessages: true,
            titleSource: "auto",
            dictationReplyAction: nil
        )
        try updateMap { $0[id] = meta }
        let record = MessageRecord(
            role: MessageRole.user.rawValue,
            content: userMessage,
            timestamp: now,
            model: nil
        )
        try saveMessages(conversationId: id, messages: [record])
        if let recordingURL {
            try DictationRecordingIndex.link(conversationId: id, recordingURL: recordingURL)
        }
        upsertSidebarItem(
            conversationId: id,
            meta: meta,
            hasMessages: true
        )
        return id
    }

    func patchConversationMeta(
        conversationId: String,
        title: String? = nil,
        titleSource: String? = nil,
        dictationReplyAction: String? = nil
    ) throws {
        guard var meta = try loadConversationMapRaw()[conversationId] else { return }
        if dictationReplyAction == nil, meta.titleSource == "user" || meta.titleSource == "imported" {
            return
        }
        if let title {
            if meta.titleSource == "user" || meta.titleSource == "imported" { return }
            meta.title = title
        }
        if let titleSource { meta.titleSource = titleSource }
        if let dictationReplyAction {
            meta.dictationReplyAction = dictationReplyAction
        }
        let updated = meta
        try updateMap { $0[conversationId] = updated }
        upsertSidebarItem(
            conversationId: conversationId,
            meta: meta,
            hasMessages: meta.hasMessages == true
        )
    }

    func saveChatImageAttachment(conversationId: String, jpegData: Data) throws -> MessageAttachment {
        let attachmentId = UUID().uuidString.lowercased()
        let relativePath = LocalDataLayout.chatAttachmentPath(
            conversationId: conversationId,
            attachmentId: attachmentId
        )
        try LocalDataLayout.ensureDirectories(at: localDataDir)
        let url = LocalDataLayout.fileURL(in: localDataDir, relativePath: relativePath)
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try jpegData.write(to: url, options: .atomic)
        LocalAttachmentIndex.insert(relativePath)
        return MessageAttachment(id: attachmentId, mimeType: "image/jpeg", relativePath: relativePath)
    }

    func appendMessage(
        conversationId: String,
        role: MessageRole,
        content: String,
        model: String? = nil,
        toolCalls: [ToolCallRecord]? = nil,
        attachments: [MessageAttachment]? = nil,
        timestamp: Int64? = nil
    ) throws {
        let record = MessageRecord(
            role: role.rawValue,
            content: content,
            timestamp: timestamp ?? Int64(Date().timeIntervalSince1970 * 1000),
            model: model,
            toolCalls: toolCalls,
            attachments: attachments
        )
        enqueueMessagesWrite(conversationId: conversationId) { $0 + [record] }
        guard var meta = try loadConversationMapRaw()[conversationId] else { return }
        var mapDirty = false
        if meta.hasMessages != true {
            meta.hasMessages = true
            mapDirty = true
        }
        if role == .assistant, meta.hasAssistantReply != true {
            meta.hasAssistantReply = true
            mapDirty = true
        }
        if mapDirty {
            let updated = meta
            try updateMap { $0[conversationId] = updated }
        }
        upsertSidebarItem(conversationId: conversationId, meta: meta, hasMessages: true)
    }

    func loadTavilyApiKey() throws -> String? {
        let path = LocalDataLayout.fileURL(in: localDataDir, relativePath: LocalDataLayout.settingsFile)
        guard FileManager.default.fileExists(atPath: path.path) else { return nil }
        let data = try LocalDataLayout.readRegularFileData(at: path)
        guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let search = json["search"] as? [String: Any],
              let key = search["tavilyApiKey"] as? String,
              !key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else { return nil }
        return key
    }

    func loadSettingsOpenAIKey() throws -> String? {
        let path = LocalDataLayout.fileURL(in: localDataDir, relativePath: LocalDataLayout.settingsFile)
        guard FileManager.default.fileExists(atPath: path.path) else { return nil }
        let data = try LocalDataLayout.readRegularFileData(at: path)
        guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let openai = json["openai"] as? [String: Any],
              let key = openai["apiKey"] as? String,
              !key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else { return nil }
        return key
    }

    /// `contentChanged` is false for a no-op sync, where the saved baseline is still current
    /// and re-reading every messages file to rebuild it would be wasted work.
    func markSynced(revision: String, contentChanged: Bool = true) {
        hasLocalEdits = false
        UserDefaults.standard.set(revision, forKey: SyncEngine.lastSyncedRevisionKey)
        if contentChanged || !PendingSyncTracker.hasBaseline {
            saveSyncedBaselineInBackground()
        }
    }

    /// A local write happened: flag the pending upload without re-hashing the library.
    func markLocalEdits() {
        guard UserDefaults.standard.string(forKey: SyncEngine.lastSyncedContentRevisionKey)?.isEmpty == false else {
            return
        }
        if !hasLocalEdits { hasLocalEdits = true }
    }

    func setUserTitle(conversationId: String, title: String) throws {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        guard var meta = try loadConversationMapRaw()[conversationId] else { return }
        meta.title = trimmed
        meta.titleSource = "user"
        let updated = meta
        try updateMap { $0[conversationId] = updated }
        upsertSidebarItem(
            conversationId: conversationId,
            meta: meta,
            hasMessages: meta.hasMessages == true
        )
    }

    func deleteConversation(id: String) throws {
        guard try loadConversationMapRaw()[id] != nil else { return }
        try updateMap { $0.removeValue(forKey: id) }

        let messagesPath = LocalDataLayout.fileURL(
            in: localDataDir,
            relativePath: LocalDataLayout.messagesPath(conversationId: id)
        )
        Self.diskQueue.async {
            if FileManager.default.fileExists(atPath: messagesPath.path) {
                try? FileManager.default.removeItem(at: messagesPath)
            }
        }
        DictationRecordingIndex.unlink(conversationId: id)
        conversations.removeAll { $0.id == id }
    }

    func clearLocalEditsFlag() {
        hasLocalEdits = false
        saveSyncedBaselineInBackground()
    }

    /// Reconcile the pending-upload flag with the last synced content revision.
    func refreshPendingSyncState() async {
        let dir = localDataDir
        let localRevision: String
        do {
            localRevision = try await Task.detached(priority: .utility) {
                ConversationStore.waitForPendingWrites()
                return try BundleCodec.computeRevision(
                    localDataDir: dir,
                    scopes: SyncScopes.userContentScopes,
                    fallbackDir: PassthroughStore(localDataDir: dir).filesDir
                )
            }.value
        } catch {
            return
        }
        guard let lastRevision = UserDefaults.standard.string(forKey: SyncEngine.lastSyncedContentRevisionKey),
              !lastRevision.isEmpty
        else {
            hasLocalEdits = false
            return
        }
        hasLocalEdits = localRevision != lastRevision
    }

    func setHasLocalEditsForPreview(_ value: Bool) {
        hasLocalEdits = value
    }

    func snapshotConversations() throws -> [String: ConversationSnapshot] {
        try Self.snapshotConversations(localDataDir: localDataDir)
    }

    private func saveSyncedBaselineInBackground() {
        let dir = localDataDir
        Task.detached(priority: .utility) {
            guard let snapshot = try? Self.snapshotConversations(localDataDir: dir) else { return }
            PendingSyncTracker.saveBaseline(snapshot)
        }
    }

    nonisolated static func snapshotConversations(localDataDir: URL) throws -> [String: ConversationSnapshot] {
        let map = try loadConversationMapRaw(localDataDir: localDataDir)
        var snapshots: [String: ConversationSnapshot] = [:]
        for (id, meta) in map {
            let messageCount = Self.lightweightMessageCount(localDataDir: localDataDir, conversationId: id)
            snapshots[id] = ConversationSnapshot(
                id: id,
                title: meta.title,
                createdAt: meta.createdAt,
                hasAssistantReply: meta.hasAssistantReply ?? false,
                messageCount: messageCount
            )
        }
        return snapshots
    }

    private func notifyContentChanged() {
        onContentChanged?()
    }

    /// Cheap sidebar visibility probe: avoid decoding full message JSON (and SHA-256 ids).
    nonisolated static func sidebarMessageProbe(localDataDir: URL, conversationId: String) -> Int {
        let path = LocalDataLayout.fileURL(
            in: localDataDir,
            relativePath: LocalDataLayout.messagesPath(conversationId: conversationId)
        )
        guard FileManager.default.fileExists(atPath: path.path) else { return 0 }
        guard let size = try? FileManager.default.attributesOfItem(atPath: path.path)[.size] as? NSNumber else {
            return 0
        }
        // Empty array encodes as "[]" (2 bytes).
        return size.intValue > 2 ? 1 : 0
    }

    /// Message count without constructing `MessageRecord` (skips per-message SHA-256).
    nonisolated static func lightweightMessageCount(localDataDir: URL, conversationId: String) -> Int {
        let path = LocalDataLayout.fileURL(
            in: localDataDir,
            relativePath: LocalDataLayout.messagesPath(conversationId: conversationId)
        )
        guard FileManager.default.fileExists(atPath: path.path),
              let data = try? LocalDataLayout.readRegularFileData(at: path),
              let json = try? JSONSerialization.jsonObject(with: data) as? [Any]
        else {
            return 0
        }
        return json.count
    }

    // MARK: - Private

    func loadConversationMapRaw() throws -> [String: ConversationMeta] {
        if pendingMapWrites > 0, let cachedMap {
            return cachedMap
        }
        // Sync pulls and the off-main bootstrap write the file directly, so trust the cache
        // only while the file's size and modification date still match.
        let fingerprint = conversationMapFingerprint()
        if let cachedMap, cachedMapFingerprint == fingerprint {
            return cachedMap
        }
        let map = try Self.loadConversationMapRaw(localDataDir: localDataDir)
        cachedMap = map
        cachedMapFingerprint = fingerprint
        return map
    }

    private func conversationMapFingerprint() -> MapFingerprint? {
        Self.conversationMapFingerprint(localDataDir: localDataDir)
    }

    private nonisolated static func conversationMapFingerprint(localDataDir: URL) -> MapFingerprint? {
        let path = LocalDataLayout.fileURL(in: localDataDir, relativePath: LocalDataLayout.conversationsFile)
        guard let attributes = try? FileManager.default.attributesOfItem(atPath: path.path) else { return nil }
        return MapFingerprint(
            modified: attributes[.modificationDate] as? Date,
            size: (attributes[.size] as? NSNumber)?.intValue ?? 0
        )
    }

    nonisolated static func loadConversationMapRaw(localDataDir: URL) throws -> [String: ConversationMeta] {
        waitForPendingWrites()
        let path = LocalDataLayout.fileURL(in: localDataDir, relativePath: LocalDataLayout.conversationsFile)
        guard FileManager.default.fileExists(atPath: path.path) else { return [:] }
        let data: Data
        do {
            data = try LocalDataLayout.readRegularFileData(at: path)
        } catch let error as LocalDataLayoutError {
            throw error
        }
        if data.isEmpty { return [:] }

        do {
            return try JSONDecoder().decode([String: ConversationMeta].self, from: data)
        } catch {
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw LocalDataLayoutError.invalidConversationsFormat(error.localizedDescription)
            }
            var map: [String: ConversationMeta] = [:]
            for (id, value) in json {
                guard let meta = ConversationMeta.fromDesktopJSONObject(value) else { continue }
                map[id] = meta
            }
            if map.isEmpty, !json.isEmpty {
                throw LocalDataLayoutError.invalidConversationsFormat("entries are not conversation objects")
            }
            return map
        }
    }

    /// Whole-map write that waits for queued writes; only the prune paths use it.
    private func saveConversationMap(_ map: [String: ConversationMeta]) throws {
        Self.waitForPendingWrites()
        try Self.saveConversationMap(map, localDataDir: localDataDir)
        cachedMap = map
        cachedMapFingerprint = conversationMapFingerprint()
        notifyContentChanged()
    }

    /// Applies `change` to the map in memory now, and to the file on `diskQueue`. The queued
    /// copy re-reads the file first, so a sync pull that landed in between is kept, not overwritten.
    private func updateMap(_ change: @escaping @Sendable (inout [String: ConversationMeta]) -> Void) throws {
        var map = try loadConversationMapRaw()
        change(&map)
        cachedMap = map
        pendingMapWrites += 1
        let dir = localDataDir
        Self.diskQueue.async { [weak self] in
            var written: [String: ConversationMeta]?
            do {
                var onDisk = try Self.loadConversationMapRaw(localDataDir: dir)
                change(&onDisk)
                try Self.saveConversationMap(onDisk, localDataDir: dir)
                written = onDisk
            } catch {
                Self.recordWriteFailure("conversations.json", error)
            }
            let fingerprint = Self.conversationMapFingerprint(localDataDir: dir)
            // main.async keeps completions in queue order, which Task hops do not promise.
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    self?.finishMapWrite(written, fingerprint: fingerprint)
                }
            }
        }
        notifyContentChanged()
    }

    private func finishMapWrite(_ written: [String: ConversationMeta]?, fingerprint: MapFingerprint?) {
        pendingMapWrites -= 1
        guard pendingMapWrites == 0 else { return }
        // The last write holds every change plus anything a pull wrote meanwhile.
        cachedMap = written
        cachedMapFingerprint = written == nil ? nil : fingerprint
    }

    private nonisolated static func saveConversationMap(_ map: [String: ConversationMeta], localDataDir: URL) throws {
        try LocalDataLayout.ensureDirectories(at: localDataDir)
        let path = LocalDataLayout.fileURL(in: localDataDir, relativePath: LocalDataLayout.conversationsFile)
        let data = try JSONEncoder().encode(map)
        try data.write(to: path, options: .atomic)
    }

    private func generateId(prefix: String) -> String {
        let suffix = String(UUID().uuidString.prefix(8).lowercased())
        return "\(prefix)_\(Int64(Date().timeIntervalSince1970 * 1000))_\(suffix)"
    }

    /// Patch a single sidebar row without decoding the full conversation library.
    private func upsertSidebarItem(
        conversationId: String,
        meta: ConversationMeta,
        hasMessages: Bool
    ) {
        let messageCount = hasMessages ? 1 : 0
        guard ConversationListItem.isSidebarVisible(meta: meta, messageCount: messageCount) else {
            conversations.removeAll { $0.id == conversationId }
            return
        }
        let item = ConversationListItem(
            id: conversationId,
            title: meta.title,
            createdAt: meta.createdAt,
            hasAssistantReply: meta.hasAssistantReply ?? false,
            hasMessages: hasMessages
        )
        if let index = conversations.firstIndex(where: { $0.id == conversationId }) {
            guard conversations[index] != item else { return }
            conversations[index] = item
        } else {
            conversations.append(item)
            conversations.sort { $0.createdAt > $1.createdAt }
        }
    }
}
