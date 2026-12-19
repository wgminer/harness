import XCTest
@testable import HarnessMobile

/// In-memory stand-in for R2, with the same conditional manifest writes.
private final class MemoryRemote: SyncRemote, @unchecked Sendable {
    private let lock = NSLock()
    private var objects: [String: Data] = [:]
    private(set) var puts: [String] = []
    private(set) var gets: [String] = []
    /// Runs once, just before the next manifest write.
    var beforeManifestWrite: (() -> Void)?
    var onGet: ((String) -> Void)?

    private func locked<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    func resetLog() { locked { puts = []; gets = [] } }
    func names() -> [String] { locked { objects.keys.sorted() } }

    func get(_ name: String) async throws -> Data? {
        onGet?(name)
        return locked { gets.append(name); return objects[name] }
    }

    func put(_ name: String, bytes: Data) async throws {
        locked { puts.append(name); objects[name] = bytes }
    }

    func delete(_ name: String) async throws { locked { objects[name] = nil } }

    func list(_ namePrefix: String) async throws -> [String] {
        names().filter { $0.hasPrefix(namePrefix) }
    }

    func readManifest() async throws -> RemoteManifest? {
        guard let bytes = locked({ objects["manifest.json"] }) else { return nil }
        return RemoteManifest(
            manifest: try XCTUnwrap(BackupManifest.load(fromData: bytes)),
            etag: BundleCodec.sha256Hex(bytes)
        )
    }

    func writeManifest(_ manifest: BackupManifest, replacing: RemoteManifest?) async throws -> Bool {
        let hook = locked { () -> (() -> Void)? in defer { beforeManifestWrite = nil }; return beforeManifestWrite }
        hook?()
        let bytes = try JSONEncoder().encode(manifest)
        return locked {
            guard objects["manifest.json"].map(BundleCodec.sha256Hex) == replacing?.etag else { return false }
            objects["manifest.json"] = bytes
            return true
        }
    }

    func seedManifest(_ manifest: BackupManifest) throws {
        let bytes = try JSONEncoder().encode(manifest)
        locked { objects["manifest.json"] = bytes }
    }
}

@MainActor
final class SyncEngineTests: XCTestCase {
    private struct Phone {
        let dir: URL
        let engine: SyncEngine

        func url(_ rel: String) -> URL { LocalDataLayout.fileURL(in: dir, relativePath: rel) }

        func write(_ rel: String, _ text: String) throws {
            try FileManager.default.createDirectory(
                at: url(rel).deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            try text.write(to: url(rel), atomically: true, encoding: .utf8)
        }

        func read(_ rel: String) -> String? { try? String(contentsOf: url(rel), encoding: .utf8) }
    }

    private let chat = "app-state/messages_conv_1.json"
    private let other = "app-state/messages_conv_2.json"
    private let map = "app-state/conversations.json"
    private var remote: MemoryRemote!

    override func setUp() async throws { remote = MemoryRemote() }

    private func makePhone(_ files: [String: String] = [:]) throws -> Phone {
        let id = UUID().uuidString
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("SyncEngineTests-\(id)")
        addTeardownBlock { try? FileManager.default.removeItem(at: root) }
        let dir = root.appendingPathComponent("local-data", isDirectory: true)
        try LocalDataLayout.ensureDirectories(at: dir)
        let defaults = try XCTUnwrap(UserDefaults(suiteName: id))
        addTeardownBlock { defaults.removePersistentDomain(forName: id) }
        let phone = Phone(dir: dir, engine: SyncEngine(localDataDir: dir, remote: remote, defaults: defaults))
        for (rel, text) in files { try phone.write(rel, text) }
        return phone
    }

    func testAnEditSendsAndFetchesOnlyTheChangedFile() async throws {
        let a = try makePhone([map: "{}", chat: "[]", other: "[1]"])
        _ = try await a.engine.syncNow()
        let b = try makePhone()
        let first = try await b.engine.syncNow()
        XCTAssertEqual(first.kind, .pulled)
        XCTAssertEqual(b.read(other), "[1]")

        remote.resetLog()
        try a.write(chat, "[2]")
        let pushed = try await a.engine.syncNow()
        XCTAssertEqual(pushed.kind, .pushed)
        XCTAssertEqual(remote.puts.filter { $0.hasPrefix("files/") }.count, 1)

        remote.resetLog()
        let pulled = try await b.engine.syncNow()
        XCTAssertEqual(pulled.kind, .pulled)
        XCTAssertEqual(b.read(chat), "[2]")
        XCTAssertEqual(remote.gets.filter { $0.hasPrefix("files/") }.count, 1)

        remote.resetLog()
        let idle = try await b.engine.syncNow()
        XCTAssertEqual(idle.kind, .noop)
        XCTAssertTrue(remote.gets.isEmpty)
        XCTAssertTrue(remote.puts.isEmpty)
    }

    func testRelayedFilesStayOutOfLocalDataAndSurviveAPush() async throws {
        let image = Data((0 ..< 5000).map { UInt8($0 % 251) })
        let files = [
            map: Data("{}".utf8),
            "app-state/images/pic.png": image,
            "app-state/notes/trip.md": Data("# Trip".utf8),
        ]
        try await seedBundle(files)
        let phone = try makePhone()
        _ = try await phone.engine.syncNow()
        XCTAssertNil(phone.read("app-state/notes/trip.md"))
        XCTAssertFalse(FileManager.default.fileExists(atPath: phone.url("app-state/images/pic.png").path))

        // This push also upgrades the backup from one bundle to a file per object.
        try phone.write(chat, "[]")
        _ = try await phone.engine.syncNow()
        let current = try await remote.readManifest()
        let manifest = try XCTUnwrap(current).manifest
        XCTAssertEqual(manifest.version, 2)
        let bytes = try await remote.get(SyncRemoteFormat.shared.indexObjectName(manifest.bundleHash))
        let index = try RemoteIndex.decode(try XCTUnwrap(bytes))
        XCTAssertEqual(index.files["app-state/images/pic.png"], BundleCodec.sha256Hex(image))
        XCTAssertNotNil(index.files["app-state/notes/trip.md"])
        XCTAssertNotNil(index.files[chat])
        XCTAssertTrue(remote.names().contains("bundle.json.gz"))
    }

    func testAPushThatLosesTheRaceMergesInstead() async throws {
        let a = try makePhone([map: "{}"])
        _ = try await a.engine.syncNow()
        let b = try makePhone()
        _ = try await b.engine.syncNow()

        try a.write(chat, "[]")
        try b.write(other, "[]")
        // B reads the remote, then A's write lands before B's manifest does.
        let stale = try await remote.readManifest()
        _ = try await a.engine.syncNow()
        let transfer = SyncTransfer(
            remote: remote, localDataDir: b.dir, passthrough: PassthroughStore(localDataDir: b.dir)
        )
        do {
            _ = try await transfer.push(revision: "r", contentRevision: "c", replacing: stale)
            XCTFail("A stale push must be refused")
        } catch SyncEngineError.changedDuringSync {}

        _ = try await b.engine.syncNow()
        _ = try await a.engine.syncNow()
        for phone in [a, b] {
            XCTAssertEqual(phone.read(chat), "[]")
            XCTAssertEqual(phone.read(other), "[]")
        }
    }

    func testASaveDuringAPullIsKept() async throws {
        let one = #"{"role":"user","content":"one","timestamp":1}"#
        let two = #"{"role":"user","content":"two","timestamp":2}"#
        let a = try makePhone([map: "{}", chat: "[\(one)]"])
        _ = try await a.engine.syncNow()
        let b = try makePhone()
        _ = try await b.engine.syncNow()
        try a.write(chat, "[\(one),\(two)]")
        _ = try await a.engine.syncNow()

        var saved = false
        remote.onGet = { [other] name in
            guard name.hasPrefix("files/"), !saved else { return }
            saved = true
            try? b.write(other, "[9]")
        }
        _ = try await b.engine.syncNow()
        remote.onGet = nil
        XCTAssertTrue(saved)
        XCTAssertEqual(b.read(other), "[9]")
        XCTAssertEqual(b.read(chat)?.contains("two"), true)
    }

    func testReplacedObjectsExpireAfterADay() {
        let keep = SyncRemoteFormat.shared.retiredKeepMs
        let first = RemoteIndex.succeeding(nil, files: ["a": "h1", "b": "h2"], now: 0).index
        let second = RemoteIndex.succeeding(("i1", first), files: ["a": "h3", "b": "h2"], now: 10)
        XCTAssertEqual(second.expired, [])
        XCTAssertEqual(second.index.retired?.map(\.name), ["files/h1.gz", "index-i1.json.gz"])

        // h1 is in use again, so only the old index expires.
        let third = RemoteIndex.succeeding(("i2", second.index), files: ["a": "h1", "b": "h2"], now: keep + 11)
        XCTAssertEqual(third.expired, ["index-i1.json.gz"])
        XCTAssertEqual(third.index.retired?.map(\.name), ["files/h3.gz", "index-i2.json.gz"])
    }

    private func seedBundle(_ files: [String: Data]) async throws {
        let doc = BundleDocument(
            version: 1,
            entries: files.sorted { $0.key < $1.key }.map {
                BundleEntry(path: $0.key, contents: $0.value.base64EncodedString(), size: $0.value.count)
            }
        )
        let bytes = try BundleCodec.gzip(try JSONEncoder().encode(doc))
        try await remote.put("bundle.json.gz", bytes: bytes)
        try remote.seedManifest(BackupManifest(
            version: 1, revision: "old", contentRevision: nil, updatedAt: 1,
            bundleHash: BundleCodec.sha256Hex(bytes)
        ))
    }
}
