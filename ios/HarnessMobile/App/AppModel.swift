import Foundation
import SwiftUI
import UIKit

enum ChatRoute: Hashable {
    case thread(id: String)
}

enum ActiveDictation: Equatable {
    case createSession
    case sendToConversation(String)
}

extension Notification.Name {
    static let harnessDictationDelivered = Notification.Name("harness.dictationDelivered")
}

struct PendingOutboundMessage {
    let text: String
    let imageJPEG: Data?
}

struct ChatInputSendPayload {
    let text: String
    let imageJPEG: Data?
}

enum ChatInputDraftStorage {
    static let newPromptDraftKey = HarnessStorageKeys.newPromptDraft
    static let threadDraftsKey = HarnessStorageKeys.threadDrafts
    static var userDefaults: UserDefaults = .standard

    static func loadNewPromptDraft() -> String {
        userDefaults.string(forKey: newPromptDraftKey) ?? ""
    }

    static func saveNewPromptDraft(_ draft: String) {
        let trimmed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            userDefaults.removeObject(forKey: newPromptDraftKey)
        } else {
            userDefaults.set(draft, forKey: newPromptDraftKey)
        }
    }

    static func loadThreadDrafts() -> [String: String] {
        guard let data = userDefaults.data(forKey: threadDraftsKey),
              let drafts = try? JSONDecoder().decode([String: String].self, from: data) else {
            return [:]
        }
        return drafts
    }

    static func saveThreadDrafts(_ drafts: [String: String]) {
        if drafts.isEmpty {
            userDefaults.removeObject(forKey: threadDraftsKey)
        } else if let data = try? JSONEncoder().encode(drafts) {
            userDefaults.set(data, forKey: threadDraftsKey)
        }
    }
}

@MainActor
final class AppModel: ObservableObject {
    static let lastSuccessfulSyncAtKey = HarnessStorageKeys.lastSuccessfulSyncAt
    static let setupNoticeDismissedKey = HarnessStorageKeys.setupNoticeDismissed

    /// Start recording as soon as the app cold-launches. Off unless the user turns it on.
    static var recordOnLaunch: Bool {
        get { UserDefaults.standard.object(forKey: HarnessStorageKeys.recordOnLaunch) as? Bool ?? false }
        set { UserDefaults.standard.set(newValue, forKey: HarnessStorageKeys.recordOnLaunch) }
    }

    @Published var syncStatus = SyncStatusSnapshot(kind: .idle, title: "", detail: nil, occurredAt: nil)
    @Published var isSyncing = false
    var newPromptDraft = ""
    private var pendingOutboundMessages: [String: PendingOutboundMessage] = [:]
    private var chatInputDraftCache: [String: String] = [:]
    @Published var syncNotConfigured = false
    @Published var needsAPIKey = false
    @Published var showSetupNotice = false
    @Published private(set) var setupNoticeDismissed = false
    @Published var lastSuccessfulSyncAt: Date?
    @Published private(set) var hasCompletedInitialLoad = false
    @Published var activeDictation: ActiveDictation? {
        didSet {
            // A sync held back by a capture runs once the capture is over.
            if activeDictation == nil { runDeferredSyncIfIdle() }
        }
    }
    /// Edits made during a capture or a streaming reply wait to sync until it is over: a merge
    /// landing mid-stream reloads the thread under it. Arriving on the capture home does not wait.
    private var syncDeferredByForegroundWork = false

    let localDataDir: URL
    let store: ConversationStore
    let syncEngine: SyncEngine
    let chatService: ChatService
    let dictationService: DictationService
    let recordingSession: RecordingSessionManager

    /// Owned by `ContentView`; route changes must not publish through `AppModel`.
    weak var chatRouter: ChatRouter?

    private var pendingAutoGenerateReply: Set<String> = []
    private var didBootstrap = false

    init(localDataSubpath: String = "local-data") {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        localDataDir = docs.appendingPathComponent(localDataSubpath, isDirectory: true)
        store = ConversationStore(localDataDir: localDataDir)
        syncEngine = SyncEngine(localDataDir: localDataDir)
        chatService = ChatService(store: store)
        dictationService = DictationService(localDataDir: localDataDir)
        recordingSession = RecordingSessionManager()
        syncEngine.store = store
        lastSuccessfulSyncAt = UserDefaults.standard.object(forKey: Self.lastSuccessfulSyncAtKey) as? Date
        setupNoticeDismissed = UserDefaults.standard.bool(forKey: Self.setupNoticeDismissedKey)
        newPromptDraft = ChatInputDraftStorage.loadNewPromptDraft()
        chatInputDraftCache = ChatInputDraftStorage.loadThreadDrafts()
        wireContentChangeHandlers()
        chatService.onStreamingEnded = { [weak self] in self?.runDeferredSyncIfIdle() }
    }

    private var isBusyWithForegroundWork: Bool {
        activeDictation != nil || chatService.isStreaming
    }

    private func runDeferredSyncIfIdle() {
        guard syncDeferredByForegroundWork, !isBusyWithForegroundWork else { return }
        syncDeferredByForegroundWork = false
        scheduleSyncAfterLocalChange()
    }

    private static let autoSyncDelayNs: UInt64 = 2_500_000_000
    /// iOS gives little time after leaving, so a reply or transcript that lands then goes right out.
    private static let backgroundSyncDelayNs: UInt64 = 200_000_000
    /// Waits between further looks after arriving, in case the Mac was still sending.
    private static let arrivalRecheckDelaysNs: [UInt64] = [5_000_000_000, 10_000_000_000, 15_000_000_000]
    private static let draftPersistDelayNs: UInt64 = 300_000_000
    /// Skip Control Center flickers; still require a real background.

    private var scheduledSyncTask: Task<Void, Never>?
    private var arrivalRecheckTask: Task<Void, Never>?
    private var threadDraftPersistTask: Task<Void, Never>?
    private var newPromptDraftPersistTask: Task<Void, Never>?
    private var syncBackgroundTask: UIBackgroundTaskIdentifier = .invalid
    private var didEnterBackground = false
    @Published private(set) var hasScheduledSync = false
    /// What is waiting to upload, in plain language. Filled by `refreshPendingChangesDetail()`.
    @Published private(set) var pendingChangesDetail: String?

    private func wireContentChangeHandlers() {
        let onLocalContentChanged: () -> Void = { [weak self] in
            self?.store.markLocalEdits()
            self?.scheduleSyncAfterLocalChange()
        }
        store.onContentChanged = onLocalContentChanged
    }

    func scheduleSyncAfterLocalChange() {
        guard R2SettingsStore.isConfigured else { return }
        scheduledSyncTask?.cancel()
        hasScheduledSync = true
        let delay = didEnterBackground ? Self.backgroundSyncDelayNs : Self.autoSyncDelayNs
        scheduledSyncTask = Task { [weak self] in
            do {
                try await Task.sleep(nanoseconds: delay)
            } catch {
                await self?.clearScheduledSync()
                return
            }
            guard !Task.isCancelled else {
                await self?.clearScheduledSync()
                return
            }
            // Detach from `scheduledSyncTask` first: `performSync` cancels it, which would
            // otherwise cancel this very task and abort the R2 requests mid-flight.
            await self?.clearScheduledSync()
            await self?.performSync()
        }
    }

    private func clearScheduledSync() {
        hasScheduledSync = false
        scheduledSyncTask = nil
    }

    /// Orange/red dot on the settings gear — only real upload backlog or sync errors.
    var settingsAttentionColor: Color? {
        if syncStatus.showsAttentionDot {
            return .red
        }
        if showsPendingUploadAttention {
            return .orange
        }
        return nil
    }

    var showsPendingUploadAttention: Bool {
        store.hasLocalEdits && !isSyncing && !hasScheduledSync
    }

    func queueOutboundMessage(conversationId: String, text: String, imageJPEG: Data? = nil) {
        pendingOutboundMessages[conversationId] = PendingOutboundMessage(text: text, imageJPEG: imageJPEG)
    }

    func hasPendingOutboundMessage(conversationId: String) -> Bool {
        pendingOutboundMessages[conversationId] != nil
    }

    func takePendingOutboundMessage(conversationId: String) -> PendingOutboundMessage? {
        pendingOutboundMessages.removeValue(forKey: conversationId)
    }

    func markPendingAutoGenerateReply(conversationId: String) {
        pendingAutoGenerateReply.insert(conversationId)
    }

    func takePendingAutoGenerateReply(conversationId: String) -> Bool {
        pendingAutoGenerateReply.remove(conversationId) != nil
    }

    func cachedChatInputDraft(conversationId: String) -> String {
        chatInputDraftCache[conversationId] ?? ""
    }

    func cacheChatInputDraft(_ draft: String, conversationId: String) {
        let trimmed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            chatInputDraftCache.removeValue(forKey: conversationId)
        } else {
            chatInputDraftCache[conversationId] = draft
        }
        scheduleThreadDraftPersist()
    }

    func clearChatInputDraft(conversationId: String) {
        chatInputDraftCache.removeValue(forKey: conversationId)
        threadDraftPersistTask?.cancel()
        ChatInputDraftStorage.saveThreadDrafts(chatInputDraftCache)
    }

    func cacheNewPromptDraft(_ draft: String) {
        newPromptDraft = draft
        scheduleNewPromptDraftPersist()
    }

    func clearNewPromptDraft() {
        newPromptDraft = ""
        newPromptDraftPersistTask?.cancel()
        ChatInputDraftStorage.saveNewPromptDraft("")
    }

    func flushChatInputDrafts() {
        threadDraftPersistTask?.cancel()
        newPromptDraftPersistTask?.cancel()
        ChatInputDraftStorage.saveThreadDrafts(chatInputDraftCache)
        ChatInputDraftStorage.saveNewPromptDraft(newPromptDraft)
    }

    private func scheduleThreadDraftPersist() {
        threadDraftPersistTask?.cancel()
        threadDraftPersistTask = Task { [weak self] in
            do {
                try await Task.sleep(nanoseconds: Self.draftPersistDelayNs)
            } catch {
                return
            }
            guard !Task.isCancelled, let self else { return }
            ChatInputDraftStorage.saveThreadDrafts(self.chatInputDraftCache)
        }
    }

    private func scheduleNewPromptDraftPersist() {
        newPromptDraftPersistTask?.cancel()
        newPromptDraftPersistTask = Task { [weak self] in
            do {
                try await Task.sleep(nanoseconds: Self.draftPersistDelayNs)
            } catch {
                return
            }
            guard !Task.isCancelled, let self else { return }
            ChatInputDraftStorage.saveNewPromptDraft(self.newPromptDraft)
        }
    }

    func openThread(id: String) {
        chatRouter?.openThread(id: id)
    }

    func beginCreateSessionDictation() {
        activeDictation = .createSession
    }

    /// A record deep link: start a capture unless one is already running, in front of the list.
    func beginCaptureFromLink() {
        guard activeDictation == nil else { return }
        chatRouter?.listOpen = false
        beginCreateSessionDictation()
    }

    func beginThreadDictation(conversationId: String) {
        activeDictation = .sendToConversation(conversationId)
    }

    func dismissDictation() {
        let abandonedThreadId: String?
        if case .sendToConversation(let id) = activeDictation {
            abandonedThreadId = id
        } else {
            abandonedThreadId = nil
        }
        activeDictation = nil
        if let abandonedThreadId {
            discardIfEmpty(conversationId: abandonedThreadId)
        }
    }

    /// New Chat → mic → cancel would otherwise strand the user in a blank thread.
    private func discardIfEmpty(conversationId id: String) {
        guard !hasPendingOutboundMessage(conversationId: id),
              ConversationStore.sidebarMessageProbe(localDataDir: localDataDir, conversationId: id) == 0
        else { return }
        try? deleteConversation(id: id)
    }

    func finishThreadDictation(transcript: String) {
        guard case .sendToConversation(let conversationId) = activeDictation else {
            activeDictation = nil
            return
        }
        queueOutboundMessage(conversationId: conversationId, text: transcript)
        activeDictation = nil
        NotificationCenter.default.post(name: .harnessDictationDelivered, object: conversationId)
        openThread(id: conversationId)
    }

    func bootstrap() async {
        // A rebuilt scene re-runs ContentView's task. Bootstrap prunes empty conversations,
        // which would delete a New Chat thread still waiting on its dictation.
        guard !didBootstrap else { return }
        didBootstrap = true
        // When recording on launch, open the recorder before the list loads; capture does not depend on it.
        // Skipped while the mic prompt or the setup notice would get in the way.
        refreshSetupFlags()
        let setupNoticePending = !setupNoticeDismissed && (needsAPIKey || syncNotConfigured)
        if Self.recordOnLaunch, !setupNoticePending, recordingSession.hasRecordPermission {
            beginCreateSessionDictation()
        }
        let dir = localDataDir
        try? LocalDataLayout.ensureDirectories(at: dir)
        try? LocalDataLayout.ensureConversationsFile(at: dir)
        do {
            let sidebar = try await Task.detached(priority: .userInitiated) {
                try ConversationStore.bootstrapSidebar(localDataDir: dir, pruningEmpty: true)
            }.value
            store.applyBootstrapConversations(sidebar.conversations)
        } catch {
            syncStatus = SyncStatusSnapshot(
                kind: .error,
                title: "Could not load conversations",
                detail: error.localizedDescription,
                occurredAt: Date()
            )
        }
        hasCompletedInitialLoad = true
        chatService.refreshClient()
        refreshSetupFlags()
        maybePresentSetupNotice()

        // Warm mic category once after first paint path — not on every list/New prompt/thread appear.
        Task(priority: .utility) { [weak self] in
            try? await Task.sleep(nanoseconds: 300_000_000)
            guard !Task.isCancelled else { return }
            self?.recordingSession.prepareForDictation()
        }

        Task(priority: .utility) { [weak self] in
            await self?.store.refreshPendingSyncState()
        }

        await syncOnArrival()
    }

    func refreshSetupFlags() {
        syncNotConfigured = !R2SettingsStore.isConfigured
        needsAPIKey = KeychainStore.loadAPIKey() == nil
    }

    func maybePresentSetupNotice() {
        guard !setupNoticeDismissed else { return }
        if needsAPIKey || syncNotConfigured {
            showSetupNotice = true
        }
    }

    func dismissSetupNotice() {
        setupNoticeDismissed = true
        UserDefaults.standard.set(true, forKey: Self.setupNoticeDismissedKey)
        showSetupNotice = false
    }

    func markEnteredBackground() {
        didEnterBackground = true
        flushChatInputDrafts()
        arrivalRecheckTask?.cancel()
        beginSyncBackgroundTaskIfNeeded()
        // Send now, so the Mac has it by the time you get there.
        if store.hasLocalEdits || hasScheduledSync {
            Task { await performSync() }
        }
    }

    /// Sync after a real background, not Control Center `.inactive` flickers.
    func syncOnForeground() async {
        guard didEnterBackground else { return }
        didEnterBackground = false
        await syncOnArrival()
    }

    private func syncOnArrival() async {
        guard R2SettingsStore.isConfigured else { return }
        arrivalRecheckTask?.cancel()
        await performSync(arriving: true)
        guard !didEnterBackground else { return }
        arrivalRecheckTask = Task { [weak self] in
            for delay in Self.arrivalRecheckDelaysNs {
                try? await Task.sleep(nanoseconds: delay)
                guard !Task.isCancelled else { return }
                await self?.performSync(arriving: true)
            }
        }
    }

    func markInitialLoadCompleteForPreviews() {
        hasCompletedInitialLoad = true
    }

    private let syncGate = SerialSyncGate()

    /// Serializes overlapping triggers (pull-to-refresh, foreground, debounced edits)
    /// so two syncs never merge into the same local files at once.
    /// `arriving` syncs run under a new capture, which writes nothing until it finishes.
    func performSync(forcePull: Bool = false, arriving: Bool = false) async {
        guard R2SettingsStore.isConfigured else {
            syncNotConfigured = true
            return
        }
        let capturingOnArrival = arriving && activeDictation == .createSession && !chatService.isStreaming
        if isBusyWithForegroundWork, !capturingOnArrival {
            syncDeferredByForegroundWork = true
            return
        }
        await syncGate.run { await self.runSync(forcePull: forcePull) }
    }

    private func runSync(forcePull: Bool) async {
        DiagnosticsLog.mark("sync")
        defer { DiagnosticsLog.mark("sync.done") }
        scheduledSyncTask?.cancel()
        clearScheduledSync()
        isSyncing = true
        beginSyncBackgroundTaskIfNeeded()
        defer {
            isSyncing = false
            endSyncBackgroundTaskIfNeeded()
        }

        do {
            // The bundle is built from the files, so queued store writes must land first.
            await ConversationStore.flushPendingWrites()
            let outcome = try await syncEngine.syncNow(forcePull: forcePull)
            applyOutcome(outcome)
            if outcome.localDataChanged {
                try await store.reloadAsync()
                chatService.refreshClient()
            }
        } catch {
            applyError(error)
            try? await store.reloadAsync()
            await store.refreshPendingSyncState()
            chatService.refreshClient()
        }
    }

    private func beginSyncBackgroundTaskIfNeeded() {
        guard syncBackgroundTask == .invalid else { return }
        syncBackgroundTask = UIApplication.shared.beginBackgroundTask(withName: "HarnessSync") { [weak self] in
            self?.endSyncBackgroundTaskIfNeeded()
        }
    }

    private func endSyncBackgroundTaskIfNeeded() {
        guard syncBackgroundTask != .invalid else { return }
        UIApplication.shared.endBackgroundTask(syncBackgroundTask)
        syncBackgroundTask = .invalid
    }

    func pushAfterChat() async {
        // Message writes already schedule a debounced sync. Avoid an immediate
        // full R2 sync that freezes the thread UI as streaming ends.
        scheduleSyncAfterLocalChange()
    }

    func deleteConversation(id: String) throws {
        try store.deleteConversation(id: id)
        chatRouter?.clearIfThread(id: id)
    }

    func importAPIKeyFromSyncedSettings() throws -> Bool {
        guard !KeychainStore.hasImportedOpenAIKeyFromSync else { return false }
        guard let key = try store.loadSettingsOpenAIKey() else { return false }
        try KeychainStore.saveAPIKey(key)
        KeychainStore.hasImportedOpenAIKeyFromSync = true
        chatService.refreshClient()
        needsAPIKey = false
        return true
    }

    func saveAPIKey(_ key: String) throws {
        try KeychainStore.saveAPIKey(key)
        chatService.refreshClient()
        needsAPIKey = key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Creates a dictation session with the transcribed user message already stored.
    /// Schedules LLM title refinement to match desktop `markVoiceDictationSession`.
    /// The reply action is classified lazily, only if the capture is opened as a thread.
    @discardableResult
    func createDictationConversation(userMessage: String, recordingURL: URL? = nil) throws -> String {
        let conversationId = try store.createDictationConversation(
            userMessage: userMessage,
            recordingURL: recordingURL
        )
        chatService.scheduleTitleRefinement(conversationId: conversationId)
        return conversationId
    }

    /// Adds a take to an existing capture as another user message. Rewriting the first message
    /// instead would leave both versions behind when sync merges the thread.
    /// If the capture is gone (deleted on the Mac meanwhile), the take is saved as a new one.
    @discardableResult
    func appendToDictationConversation(id: String, userMessage: String, recordingURL: URL? = nil) throws -> String {
        guard try store.loadConversationMeta(conversationId: id) != nil else {
            return try createDictationConversation(userMessage: userMessage, recordingURL: recordingURL)
        }
        try store.appendMessage(conversationId: id, role: .user, content: userMessage)
        return id
    }

    /// Recomputes `pendingChangesDetail`. Parses every messages file, so it runs off the main actor;
    /// Settings calls it when the pending-upload state changes.
    func refreshPendingChangesDetail() async {
        guard showsPendingUploadAttention else {
            pendingChangesDetail = nil
            return
        }
        let dir = localDataDir
        pendingChangesDetail = await Task.detached(priority: .utility) { () -> String? in
            guard let current = try? ConversationStore.snapshotConversations(localDataDir: dir),
                  let baseline = PendingSyncTracker.loadBaseline()
            else { return nil }
            return SyncChangeSummary.describePendingLocalChanges(baseline: baseline, current: current)
        }.value
    }

    /// Plain-language sync line for Settings.
    var syncStatusSummary: String {
        if isSyncing {
            return "Syncing…"
        }
        if hasScheduledSync {
            return "Uploading changes shortly…"
        }
        if syncStatus.kind == .error {
            return syncStatus.title
        }
        if showsPendingUploadAttention {
            return pendingChangesDetail ?? "Changes waiting to upload."
        }
        if let lastSuccessfulSyncAt {
            let ago = lastSuccessfulSyncAt.formatted(.relative(presentation: .named))
            return "Synced \(ago)"
        }
        if R2SettingsStore.isConfigured {
            return "Not synced yet."
        }
        return "Scan the sync QR code from Harness on your Mac to sync chats."
    }

    private func applyOutcome(_ outcome: SyncOutcome) {
        switch outcome.kind {
        case .noop, .pulled, .pushed:
            recordSuccessfulSync()
            if let mergeWarning = outcome.mergeWarning, !mergeWarning.isEmpty {
                syncStatus = SyncStatusSnapshot(
                    kind: .idle,
                    title: mergeWarning,
                    detail: nil,
                    occurredAt: Date()
                )
            } else {
                syncStatus = SyncStatusSnapshot(kind: .idle, title: "", detail: nil, occurredAt: nil)
            }
        }
    }

    private func applyError(_ error: Error) {
        syncStatus = SyncStatusSnapshot(
            kind: .error,
            title: "Sync failed",
            detail: error.localizedDescription,
            occurredAt: Date()
        )
    }

    private func recordSuccessfulSync() {
        let now = Date()
        lastSuccessfulSyncAt = now
        UserDefaults.standard.set(now, forKey: Self.lastSuccessfulSyncAtKey)
    }
}

/// Runs one sync at a time; later callers wait for the current one, then run their own.
@MainActor
final class SerialSyncGate {
    private var inFlight: Task<Void, Never>?

    func run(_ operation: @escaping @MainActor () async -> Void) async {
        while let inFlight {
            await inFlight.value
        }
        // The task clears itself before it finishes. Awaiting a finished task returns without
        // yielding the main actor, so if its starter cleared it, a waiter that woke first
        // would loop forever and freeze the app.
        let task = Task {
            await operation()
            inFlight = nil
        }
        inFlight = task
        await task.value
    }
}
