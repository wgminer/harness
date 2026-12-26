import XCTest
@testable import HarnessMobile

@MainActor
final class ConversationStoreDictationTests: XCTestCase {
    private var tempDir: URL!

    override func setUp() async throws {
        tempDir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try LocalDataLayout.ensureDirectories(at: tempDir)
    }

    override func tearDown() async throws {
        if let tempDir {
            try? FileManager.default.removeItem(at: tempDir)
        }
    }

    func testCreateDictationConversationSetsSessionKindAndTitle() throws {
        let store = ConversationStore(localDataDir: tempDir)
        let recording = try RecordingStorage.newRecordingURL()
        try Data([0x00]).write(to: recording)
        let id = try store.createDictationConversation(
            userMessage: "Hello from dictation",
            recordingURL: recording
        )

        let meta = try store.loadConversationMeta(conversationId: id)
        XCTAssertEqual(meta?.sessionKind, "dictation")
        XCTAssertTrue(ConversationTitlePolicy.isTimePlaceholderTitle(meta?.title))
        XCTAssertTrue(meta?.title?.hasPrefix("Dictation @ ") ?? false)
        XCTAssertEqual(meta?.titleSource, "auto")

        let messages = try store.loadMessages(conversationId: id)
        XCTAssertEqual(messages.count, 1)
        XCTAssertEqual(messages.first?.content, "Hello from dictation")
        XCTAssertEqual(messages.first?.messageRole, .user)

        try store.reload()
        XCTAssertEqual(store.conversations.count, 1)
        XCTAssertEqual(store.conversations.first?.id, id)

        XCTAssertEqual(DictationRecordingIndex.recordingURL(for: id)?.lastPathComponent, recording.lastPathComponent)
    }

    func testSendToConversationPreservesChatSessionKindAndLinksRecording() throws {
        let store = ConversationStore(localDataDir: tempDir)
        let id = try store.createConversation()

        let meta = try store.loadConversationMeta(conversationId: id)
        XCTAssertEqual(meta?.sessionKind, "chat")

        let recording = try RecordingStorage.newRecordingURL()
        try Data([0x00]).write(to: recording)
        try DictationRecordingIndex.link(conversationId: id, recordingURL: recording)
        try store.appendMessage(conversationId: id, role: .user, content: "Dictated into open chat")

        let updatedMeta = try store.loadConversationMeta(conversationId: id)
        XCTAssertEqual(updatedMeta?.sessionKind, "chat")

        let messages = try store.loadMessages(conversationId: id)
        XCTAssertEqual(messages.count, 1)
        XCTAssertEqual(messages.first?.content, "Dictated into open chat")
        XCTAssertEqual(DictationRecordingIndex.recordingURL(for: id)?.lastPathComponent, recording.lastPathComponent)
    }

    func testRecordingMoreKeepsTheFirstTake() throws {
        let app = AppModel(localDataSubpath: "test-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: app.localDataDir) }
        let id = try app.store.createDictationConversation(userMessage: "First take")

        XCTAssertEqual(try app.appendToDictationConversation(id: id, userMessage: "Second take"), id)

        let messages = try app.store.loadMessages(conversationId: id)
        XCTAssertEqual(messages.map(\.content), ["First take", "Second take"])
        XCTAssertEqual(MessageRecord.dictationTranscript(messages), "First take\n\nSecond take")
        XCTAssertEqual(app.store.conversations.count, 1)
    }

    func testRecordingMoreOntoADeletedCaptureSavesANewOne() throws {
        let app = AppModel(localDataSubpath: "test-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: app.localDataDir) }

        let id = try app.appendToDictationConversation(id: "conv_gone", userMessage: "Second take")

        XCTAssertNotEqual(id, "conv_gone")
        XCTAssertEqual(try app.store.loadMessages(conversationId: id).map(\.content), ["Second take"])
    }
}
