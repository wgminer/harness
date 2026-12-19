import XCTest
@testable import HarnessMobile

final class BundleCodecTests: XCTestCase {
    private var localDataDir: URL!
    private var cleanup: URL?

    override func setUpWithError() throws {
        let temp = FileManager.default.temporaryDirectory
            .appendingPathComponent("HarnessMobileTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        localDataDir = temp.appendingPathComponent("local-data", isDirectory: true)
        cleanup = temp
        try LocalDataLayout.ensureDirectories(at: localDataDir)
    }

    override func tearDownWithError() throws {
        if let cleanup {
            try? FileManager.default.removeItem(at: cleanup)
        }
    }

    func testComputeRevisionMatchesDesktopFixture() throws {
        try write(
            "app-state/conversations.json",
            contents: "{\"a\":1}"
        )
        try write(
            "settings/settings.json",
            contents: "{\"version\":1}"
        )
        let revision = try BundleCodec.computeRevision(localDataDir: localDataDir)
        XCTAssertEqual(
            revision,
            "871a3ac43c56aec72a9a93a9ab2122e31bcb3e431e34d6339a7bf4db72425387"
        )
    }

    func testRevisionChangesWhenContentChanges() throws {
        try write("app-state/conversations.json", contents: "{\"a\":1}")
        let before = try BundleCodec.computeRevision(localDataDir: localDataDir)
        try write("app-state/conversations.json", contents: "{\"a\":2}")
        let after = try BundleCodec.computeRevision(localDataDir: localDataDir)
        XCTAssertNotEqual(before, after)
    }

    func testRevisionUsesRemoteBundleFallbackForDesktopNotes() throws {
        try write("app-state/conversations.json", contents: "{\"a\":1}")
        try write("settings/settings.json", contents: "{\"version\":1}")

        let noteData = Data("# Note\nhello".utf8)
        let files = [
            "app-state/conversations.json": Data("{\"a\":1}".utf8),
            "settings/settings.json": Data("{\"version\":1}".utf8),
            "app-state/notes/trip.md": noteData,
        ]
        let passthrough = PassthroughStore(localDataDir: localDataDir)
        try passthrough.replace(with: files, bundleHash: "hash-1")

        let withoutNote = try BundleCodec.computeRevision(localDataDir: localDataDir)
        let withNote = try BundleCodec.computeRevision(
            localDataDir: localDataDir,
            fallbackDir: passthrough.filesDir
        )
        XCTAssertNotEqual(withoutNote, withNote)

        let both = try BundleCodec.computeSyncRevisions(
            localDataDir: localDataDir,
            fallbackDir: passthrough.filesDir
        )
        XCTAssertEqual(both.revision, withNote)
        XCTAssertEqual(
            both.contentRevision,
            try BundleCodec.computeRevision(
                localDataDir: localDataDir,
                scopes: SyncScopes.userContentScopes,
                fallbackDir: passthrough.filesDir
            )
        )
    }

    func testPassthroughStoreHoldsOnlyRelayedFiles() throws {
        let image = Data((0 ..< 5000).map { UInt8($0 % 251) })
        let passthrough = PassthroughStore(localDataDir: localDataDir)
        XCTAssertNil(passthrough.bundleHash())
        try passthrough.replace(
            with: ["app-state/conversations.json": Data("{}".utf8), "app-state/images/pic.png": image],
            bundleHash: "hash-1"
        )
        XCTAssertEqual(passthrough.bundleHash(), "hash-1")
        XCTAssertTrue(passthrough.contains("app-state/images/pic.png"))
        XCTAssertFalse(passthrough.contains("app-state/conversations.json"))

        // A missing relayed file invalidates the store, which makes the next sync fetch it.
        try FileManager.default.removeItem(
            at: LocalDataLayout.fileURL(in: passthrough.filesDir, relativePath: "app-state/images/pic.png")
        )
        XCTAssertNil(passthrough.bundleHash())
    }

    func testGzipRoundTripsIncludingEmptyFiles() throws {
        for data in [Data(), Data("hello".utf8), Data(repeating: 7, count: 200_000)] {
            XCTAssertEqual(try BundleCodec.gunzip(try BundleCodec.gzip(data)), data)
        }
        XCTAssertEqual(
            BundleCodec.sha256Hex(Data()),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        )
    }

    func testAttachmentsCreatedOnThisPhoneStayLocal() throws {
        let rel = "app-state/chat-attachments/conv_\(UUID().uuidString)/mine.jpg"
        XCTAssertFalse(SyncScopes.materializesLocally(rel))
        XCTAssertTrue(SyncScopes.isPassthroughBlob(rel))
        LocalAttachmentIndex.insert(rel)
        XCTAssertTrue(SyncScopes.materializesLocally(rel))
        XCTAssertFalse(SyncScopes.isPassthroughBlob(rel))
    }

    func testSyncDecisionConflict() {
        let decision = SyncDecisionEngine.decide(params: (
            localRevision: "local",
            remoteRevision: "remote",
            lastSyncedRevision: "ancestor",
            remoteUpdatedAt: 1000,
            localMaxMtimeMs: 2000
        ))
        XCTAssertEqual(decision, .conflict)
    }

    func testSyncDecisionPullWhenOnlyRemoteChanged() {
        let decision = SyncDecisionEngine.decide(params: (
            localRevision: "ancestor",
            remoteRevision: "remote",
            lastSyncedRevision: "ancestor",
            remoteUpdatedAt: 1000,
            localMaxMtimeMs: 500
        ))
        XCTAssertEqual(decision, .pull)
    }

    // MARK: - Helpers

    private func write(_ rel: String, contents: String) throws {
        let url = LocalDataLayout.fileURL(in: localDataDir, relativePath: rel)
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try contents.write(to: url, atomically: true, encoding: .utf8)
    }

    func testRelativePathNormalizesPrivateVarPrefix() throws {
        let base = URL(fileURLWithPath: "/var/mobile/Containers/Data/local-data", isDirectory: true)
        let file = URL(fileURLWithPath: "/private/var/mobile/Containers/Data/local-data/app-state/conversations.json")
        XCTAssertEqual(
            LocalDataLayout.relativePath(from: base, to: file),
            "app-state/conversations.json"
        )
    }
}
