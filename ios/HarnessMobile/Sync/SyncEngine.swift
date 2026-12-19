import Foundation

enum SyncEngineError: LocalizedError {
    case notConfigured
    case bundleHashMismatch
    case manifestMissing
    case bundleMissing
    /// Local files or the remote changed after sync read them; nothing was overwritten.
    case changedDuringSync

    var errorDescription: String? {
        switch self {
        case .notConfigured:
            return "Configure Cloudflare R2 in Settings to sync with desktop Harness."
        case .bundleHashMismatch:
            return "Backup bundle failed integrity check."
        case .manifestMissing:
            return "No manifest in remote backup. Sync from desktop Harness first."
        case .bundleMissing:
            return "No backup bundle in remote storage. Sync from desktop Harness first."
        case .changedDuringSync:
            return "Something kept changing during sync. It will try again on the next change."
        }
    }
}

struct SyncOutcome: Equatable {
    enum Kind: Equatable {
        case noop
        case pulled
        case pushed
    }

    let kind: Kind
    let mergeWarning: String?
    /// True when local conversation/task files were rewritten and stores should reload.
    let localDataChanged: Bool
}

@MainActor
final class SyncEngine {
    static let lastSyncedRevisionKey = HarnessStorageKeys.lastSyncedRevision
    static let lastSyncedContentRevisionKey = HarnessStorageKeys.lastSyncedContentRevision

    private static let maxAttempts = 3

    let localDataDir: URL
    weak var store: ConversationStore?
    /// One client for the life of the configuration, instead of a new connection pool per sync.
    private var cachedRemote: RemoteBackupStore?
    private let remoteOverride: (any SyncRemote)?
    private let defaults: UserDefaults

    init(localDataDir: URL, remote: (any SyncRemote)? = nil, defaults: UserDefaults = .standard) {
        self.localDataDir = localDataDir
        remoteOverride = remote
        self.defaults = defaults
    }

    var lastSyncedRevision: String? {
        defaults.string(forKey: Self.lastSyncedRevisionKey)
    }

    private func syncRemote() throws -> any SyncRemote {
        if let remoteOverride { return remoteOverride }
        let config = try RemoteBackupStore.currentConfig()
        if let cachedRemote, cachedRemote.config == config { return cachedRemote }
        let remote = RemoteBackupStore(config: config)
        cachedRemote = remote
        return remote
    }

    func syncNow(forcePull: Bool = false) async throws -> SyncOutcome {
        for _ in 1 ..< Self.maxAttempts {
            do {
                return try await attemptSync(forcePull: forcePull)
            } catch SyncEngineError.changedDuringSync {
                try await Task.sleep(nanoseconds: 500_000_000)
            }
        }
        return try await attemptSync(forcePull: forcePull)
    }

    private func attemptSync(forcePull: Bool) async throws -> SyncOutcome {
        let remote = try syncRemote()
        let dir = localDataDir
        let passthrough = PassthroughStore(localDataDir: dir)
        let transfer = SyncTransfer(remote: remote, localDataDir: dir, passthrough: passthrough)
        let current = try await remote.readManifest()

        // Read before anything else, so a save made at any point during the sync is caught
        // before a pull or merge writes.
        let snapshot = try await Task.detached(priority: .userInitiated) {
            try BundleCodec.computeRevision(localDataDir: dir)
        }.value

        // Files are only fetched when the passthrough store mirrors a different remote.
        var fetched: [String: Data]?
        if let current {
            let known = await Task.detached(priority: .userInitiated) { passthrough.bundleHash() }.value
            if forcePull || known != current.manifest.bundleHash {
                fetched = try await Self.fetchFiles(transfer, current.manifest)
            }
        }

        let (localRevision, localContentRevision, localMaxMtime) = try await Task.detached(priority: .userInitiated) {
            try Self.pruneNonMaterializedFiles(localDataDir: dir, passthrough: passthrough)
            let revisions = try BundleCodec.computeSyncRevisions(
                localDataDir: dir,
                fallbackDir: passthrough.filesDir
            )
            let localMaxMtime = try BundleCodec.computeLocalMaxMtime(
                localDataDir: dir,
                scopes: SyncScopes.userContentScopes
            )
            return (revisions.revision, revisions.contentRevision, localMaxMtime)
        }.value

        guard let current else {
            try await push(transfer, revision: localRevision, contentRevision: localContentRevision, replacing: nil)
            return SyncOutcome(kind: .pushed, mergeWarning: nil, localDataChanged: false)
        }
        let manifest = current.manifest

        if forcePull, let fetched {
            try await pull(manifest: manifest, files: fetched, passthrough: passthrough, snapshot: snapshot)
            return SyncOutcome(kind: .pulled, mergeWarning: nil, localDataChanged: true)
        }

        let remoteContentRevision: String
        if let contentRevision = manifest.contentRevision, !contentRevision.isEmpty {
            remoteContentRevision = contentRevision
        } else {
            let files = try await filesOrFetch(&fetched, transfer, manifest)
            remoteContentRevision = await Task.detached(priority: .userInitiated) {
                BundleCodec.computeContentRevision(of: files)
            }.value
        }
        let decision = SyncDecisionEngine.resolve(params: (
            localRevision: localRevision,
            localContentRevision: localContentRevision,
            remoteRevision: manifest.revision,
            remoteContentRevision: remoteContentRevision,
            lastSyncedRevision: lastSyncedRevision,
            lastSyncedContentRevision: lastSyncedContentRevision,
            remoteUpdatedAt: manifest.updatedAt,
            localMaxMtimeMs: localMaxMtime
        ))

        switch decision {
        case .noop:
            recordSyncedRevisions(revision: localRevision, contentRevision: localContentRevision)
            store?.markSynced(revision: localRevision, contentChanged: false)
            return SyncOutcome(kind: .noop, mergeWarning: nil, localDataChanged: false)
        case .pull:
            let files = try await filesOrFetch(&fetched, transfer, manifest)
            try await pull(manifest: manifest, files: files, passthrough: passthrough, snapshot: snapshot)
            return SyncOutcome(kind: .pulled, mergeWarning: nil, localDataChanged: true)
        case .push:
            try await push(
                transfer,
                revision: localRevision,
                contentRevision: localContentRevision,
                replacing: current
            )
            return SyncOutcome(kind: .pushed, mergeWarning: nil, localDataChanged: false)
        case .conflict:
            let files = try await filesOrFetch(&fetched, transfer, manifest)
            let mergeWarning = try await merge(transfer, current: current, files: files, snapshot: snapshot)
            return SyncOutcome(kind: .pushed, mergeWarning: mergeWarning, localDataChanged: true)
        }
    }

    private var lastSyncedContentRevision: String? {
        defaults.string(forKey: Self.lastSyncedContentRevisionKey)
    }

    private func recordSyncedRevisions(revision: String, contentRevision: String) {
        defaults.set(revision, forKey: Self.lastSyncedRevisionKey)
        defaults.set(contentRevision, forKey: Self.lastSyncedContentRevisionKey)
    }

    private func filesOrFetch(
        _ fetched: inout [String: Data]?,
        _ transfer: SyncTransfer,
        _ manifest: BackupManifest
    ) async throws -> [String: Data] {
        if let fetched { return fetched }
        let files = try await Self.fetchFiles(transfer, manifest)
        fetched = files
        return files
    }

    /// The remote's files, with the relayed ones mirrored into the passthrough store.
    private nonisolated static func fetchFiles(
        _ transfer: SyncTransfer,
        _ manifest: BackupManifest
    ) async throws -> [String: Data] {
        try await Task.detached(priority: .userInitiated) {
            let files = try await transfer.remoteFiles(manifest)
            guard !files.isEmpty else { throw SyncEngineError.bundleMissing }
            try transfer.passthrough.replace(with: files, bundleHash: manifest.bundleHash)
            return files
        }.value
    }

    private func pull(
        manifest: BackupManifest,
        files: [String: Data],
        passthrough: PassthroughStore,
        snapshot: String
    ) async throws {
        let dir = localDataDir
        let revisions = try await Task.detached(priority: .userInitiated) {
            try LocalDataLayout.ensureDirectories(at: dir)
            try Self.replaceLocalFiles(with: files, localDataDir: dir, snapshot: snapshot)
            let revision = manifest.revision.isEmpty
                ? try BundleCodec.computeRevision(localDataDir: dir, fallbackDir: passthrough.filesDir)
                : manifest.revision
            let contentRevision = manifest.contentRevision ?? ""
            return (
                revision,
                contentRevision.isEmpty ? BundleCodec.computeContentRevision(of: files) : contentRevision
            )
        }.value
        recordSyncedRevisions(revision: revisions.0, contentRevision: revisions.1)
        store?.clearLocalEditsFlag()
    }

    private func merge(
        _ transfer: SyncTransfer,
        current: RemoteManifest,
        files: [String: Data],
        snapshot: String
    ) async throws -> String? {
        let dir = localDataDir
        let passthrough = transfer.passthrough
        let result = try await Task.detached(priority: .userInitiated) {
            // Relayed blobs are identical on both sides by construction, so they stay out of
            // the merge; the passthrough store already holds the remote's.
            let remoteFiles = files.filter { !SyncScopes.isPassthroughBlob($0.key) }
            guard !remoteFiles.isEmpty else { throw SyncEngineError.bundleMissing }
            let localFiles = try Self.loadLocalScopedFileMap(localDataDir: dir)
            let review = SyncMerge.buildConflictReview(localFiles: localFiles, remoteFiles: remoteFiles)
            let choices = SyncMerge.buildDefaultMergeChoices(
                review: review,
                localFiles: localFiles,
                remoteFiles: remoteFiles
            )
            let mergedFiles = SyncMerge.buildMergedFileMap(
                localFiles: localFiles,
                remoteFiles: remoteFiles,
                choices: choices
            )
            try Self.replaceLocalFiles(with: mergedFiles, localDataDir: dir, snapshot: snapshot)
            try passthrough.applyMergedText(mergedFiles)
            let revisions = try BundleCodec.computeSyncRevisions(
                localDataDir: dir,
                fallbackDir: passthrough.filesDir
            )
            return (SyncMerge.mergeWarning(from: review), revisions.revision, revisions.contentRevision)
        }.value

        try await push(transfer, revision: result.1, contentRevision: result.2, replacing: current)
        return result.0
    }

    private func push(
        _ transfer: SyncTransfer,
        revision: String,
        contentRevision: String,
        replacing: RemoteManifest?
    ) async throws {
        try await Task.detached(priority: .userInitiated) {
            let indexHash = try await transfer.push(
                revision: revision,
                contentRevision: contentRevision,
                replacing: replacing
            )
            // The remote is now exactly local files plus the store.
            try? transfer.passthrough.setBundleHash(indexHash)
        }.value
        recordSyncedRevisions(revision: revision, contentRevision: contentRevision)
        store?.markSynced(revision: revision, contentChanged: true)
    }

    private nonisolated static func loadLocalScopedFileMap(localDataDir: URL) throws -> [String: Data] {
        let files = try BundleCodec.listScopedFiles(
            localDataDir: localDataDir,
            scopes: SyncScopes.defaultScopes
        )
        var map: [String: Data] = [:]
        // The phone never edits the image library, so its copy of the index never outvotes the remote's.
        for rel in files where rel != SyncMerge.imagesIndexPath {
            let url = LocalDataLayout.fileURL(in: localDataDir, relativePath: rel)
            if let data = try? LocalDataLayout.readRegularFileData(at: url) {
                map[rel] = data
            }
        }
        return map
    }

    /// Make local files match `files`, touching only what differs. Throws `changedDuringSync`
    /// without writing when something was saved since `snapshot`.
    private nonisolated static func replaceLocalFiles(
        with files: [String: Data],
        localDataDir: URL,
        snapshot: String
    ) throws {
        let fm = FileManager.default
        let scopes = SyncScopes.defaultScopes
        let existing = try BundleCodec.listScopedFiles(localDataDir: localDataDir, scopes: scopes)
            .filter(SyncScopes.materializesLocally)
        let writes = files.filter { rel, data in
            guard SyncScopes.isInScope(rel, scopes: scopes), SyncScopes.materializesLocally(rel) else { return false }
            let url = LocalDataLayout.fileURL(in: localDataDir, relativePath: rel)
            return (try? LocalDataLayout.readRegularFileData(at: url)) != data
        }
        guard try BundleCodec.computeRevision(localDataDir: localDataDir) == snapshot else {
            throw SyncEngineError.changedDuringSync
        }
        for (rel, data) in writes {
            let url = LocalDataLayout.fileURL(in: localDataDir, relativePath: rel)
            try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: url, options: .atomic)
        }
        for rel in existing where files[rel] == nil {
            try? fm.removeItem(at: LocalDataLayout.fileURL(in: localDataDir, relativePath: rel))
        }
    }

    /// Anything in `local-data` that the phone only relays is dropped once the passthrough
    /// store holds it. An attachment the store lacks was created here before attachments
    /// were tracked, so it is adopted as this phone's own instead.
    private nonisolated static func pruneNonMaterializedFiles(
        localDataDir: URL,
        passthrough: PassthroughStore
    ) throws {
        let fm = FileManager.default
        let files = try BundleCodec.listScopedFiles(localDataDir: localDataDir, scopes: SyncScopes.defaultScopes)
        for rel in files where !SyncScopes.materializesLocally(rel) {
            if !passthrough.contains(rel), rel.hasPrefix(SyncScopes.chatAttachmentsPrefix) {
                LocalAttachmentIndex.insert(rel)
                continue
            }
            try? fm.removeItem(at: LocalDataLayout.fileURL(in: localDataDir, relativePath: rel))
        }
    }
}
