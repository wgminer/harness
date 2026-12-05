import XCTest
@testable import HarnessMobile

final class ChatInputDraftStorageTests: XCTestCase {
    private var defaults: UserDefaults!
    private let suiteName = "HarnessMobileTests.ChatInputDraftStorage"

    override func setUp() {
        super.setUp()
        defaults = UserDefaults(suiteName: suiteName)
        defaults.removePersistentDomain(forName: suiteName)
        ChatInputDraftStorage.userDefaults = defaults
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suiteName)
        ChatInputDraftStorage.userDefaults = .standard
        super.tearDown()
    }

    func testNewPromptDraftRoundTrip() {
        ChatInputDraftStorage.saveNewPromptDraft("hello")
        XCTAssertEqual(ChatInputDraftStorage.loadNewPromptDraft(), "hello")

        ChatInputDraftStorage.saveNewPromptDraft("   ")
        XCTAssertEqual(ChatInputDraftStorage.loadNewPromptDraft(), "")
    }

    func testThreadDraftsRoundTrip() {
        ChatInputDraftStorage.saveThreadDrafts(["a": "draft a", "b": "draft b"])
        let loaded = ChatInputDraftStorage.loadThreadDrafts()
        XCTAssertEqual(loaded["a"], "draft a")
        XCTAssertEqual(loaded["b"], "draft b")

        ChatInputDraftStorage.saveThreadDrafts([:])
        XCTAssertTrue(ChatInputDraftStorage.loadThreadDrafts().isEmpty)
    }
}
