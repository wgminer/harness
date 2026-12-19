import Foundation

/// Moves files between this phone and the remote: downloads what it lacks, uploads what the
/// remote lacks. Port of desktop `transfer.rs`.
struct SyncTransfer: Sendable {
    let remote: any SyncRemote
    let localDataDir: URL
    let passthrough: PassthroughStore

    private static let concurrentTransfers = 12
    private var indexCacheURL: URL { passthrough.root.appendingPathComponent("remote-index.json.gz") }

    static func isBundleFormat(_ manifest: BackupManifest) -> Bool {
        manifest.version < SyncRemoteFormat.shared.manifestVersion
    }

    /// Every remote file. Contents already on this phone are read from disk; only the rest is
    /// downloaded.
    func remoteFiles(_ manifest: BackupManifest) async throws -> [String: Data] {
        if Self.isBundleFormat(manifest) {
            let bytes = try await remote.readBundle(bundleHash: manifest.bundleHash)
            guard BundleCodec.sha256Hex(bytes) == manifest.bundleHash else {
                throw SyncEngineError.bundleHashMismatch
            }
            return try BundleCodec.fileMap(from: try BundleCodec.parseBundle(bytes))
        }

        let index = try await loadIndex(hash: manifest.bundleHash)
        var files: [String: Data] = [:]
        var missing: [(path: String, hash: String)] = []
        for (path, hash) in index.files {
            if let data = try? readLocal(path), BundleCodec.sha256Hex(data) == hash {
                files[path] = data
            } else {
                missing.append((path, hash))
            }
        }
        let downloaded = try await concurrently(missing) { item in
            guard let packed = try await remote.get(SyncRemoteFormat.shared.fileObjectName(item.hash)) else {
                throw SyncEngineError.bundleMissing
            }
            let data = try BundleCodec.gunzip(packed)
            guard BundleCodec.sha256Hex(data) == item.hash else { throw SyncEngineError.bundleHashMismatch }
            return (item.path, data)
        }
        for (path, data) in downloaded { files[path] = data }
        return files
    }

    /// Upload the files the remote lacks, then point the manifest at a new index. Throws
    /// `changedDuringSync` when another device got there first. Returns the new index hash.
    func push(revision: String, contentRevision: String, replacing: RemoteManifest?) async throws -> String {
        let format = SyncRemoteFormat.shared
        var previous: (hash: String, index: RemoteIndex)?
        if let manifest = replacing?.manifest, !Self.isBundleFormat(manifest) {
            previous = (manifest.bundleHash, try await loadIndex(hash: manifest.bundleHash))
        }
        let present: Set<String>
        if let previous {
            present = Set(previous.index.files.values)
        } else {
            // First push in this format: pick up where an interrupted one left off.
            present = Set(try await remote.list(format.filePrefix).compactMap(format.hash(fromFileObjectName:)))
        }

        var files: [String: String] = [:]
        var uploads: [String: String] = [:]
        for path in try BundleCodec.listScopedFiles(localDataDir: localDataDir, fallbackDir: passthrough.filesDir) {
            let hash = try autoreleasepool { BundleCodec.sha256Hex(try readForPush(path)) }
            files[path] = hash
            if !present.contains(hash) { uploads[hash] = path }
        }
        _ = try await concurrently(Array(uploads)) { item in
            let data = try readForPush(item.value)
            guard BundleCodec.sha256Hex(data) == item.key else { throw SyncEngineError.changedDuringSync }
            try await remote.put(format.fileObjectName(item.key), bytes: try BundleCodec.gzip(data))
        }

        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let (index, expired) = RemoteIndex.succeeding(previous, files: files, now: now)
        let indexBytes = try index.encoded()
        let indexHash = BundleCodec.sha256Hex(indexBytes)
        try await remote.put(format.indexObjectName(indexHash), bytes: indexBytes)
        let manifest = BackupManifest(
            version: format.manifestVersion,
            revision: revision,
            contentRevision: contentRevision,
            updatedAt: now,
            bundleHash: indexHash
        )
        guard try await remote.writeManifest(manifest, replacing: replacing) else {
            throw SyncEngineError.changedDuringSync
        }
        cacheIndex(indexBytes)
        // Only the device whose manifest won deletes, and only objects retired a day ago.
        for name in expired { try? await remote.delete(name) }
        return indexHash
    }

    private func loadIndex(hash: String) async throws -> RemoteIndex {
        if let bytes = try? Data(contentsOf: indexCacheURL), BundleCodec.sha256Hex(bytes) == hash {
            return try RemoteIndex.decode(bytes)
        }
        guard let bytes = try await remote.get(SyncRemoteFormat.shared.indexObjectName(hash)) else {
            throw SyncEngineError.bundleMissing
        }
        guard BundleCodec.sha256Hex(bytes) == hash else { throw SyncEngineError.bundleHashMismatch }
        let index = try RemoteIndex.decode(bytes)
        cacheIndex(bytes)
        return index
    }

    /// Best effort: a missing cache only costs one more download.
    private func cacheIndex(_ bytes: Data) {
        try? FileManager.default.createDirectory(at: passthrough.root, withIntermediateDirectories: true)
        try? bytes.write(to: indexCacheURL, options: .atomic)
    }

    private func readLocal(_ path: String) throws -> Data {
        try BundleCodec.readScopedFileData(
            localDataDir: localDataDir,
            relativePath: path,
            fallbackDir: passthrough.filesDir
        )
    }

    private func readForPush(_ path: String) throws -> Data {
        let data = try readLocal(path)
        return path == "settings/settings.json" ? SettingsSecrets.redactSettingsJsonBytes(data) : data
    }

    private func concurrently<Item: Sendable, Output: Sendable>(
        _ items: [Item],
        _ work: @escaping @Sendable (Item) async throws -> Output
    ) async throws -> [Output] {
        try await withThrowingTaskGroup(of: Output.self) { group in
            var pending = items.makeIterator()
            for _ in 0 ..< Self.concurrentTransfers {
                guard let item = pending.next() else { break }
                group.addTask { try await work(item) }
            }
            var results: [Output] = []
            while let result = try await group.next() {
                results.append(result)
                if let item = pending.next() {
                    group.addTask { try await work(item) }
                }
            }
            return results
        }
    }
}
