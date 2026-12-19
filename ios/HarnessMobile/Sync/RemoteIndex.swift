import Foundation

/// Object naming shared with desktop via bundled `resources/contracts/syncRemoteFormat.json`.
struct SyncRemoteFormat: Decodable {
    let manifestVersion: Int
    let filePrefix: String
    let fileSuffix: String
    let indexPrefix: String
    let indexSuffix: String
    let retiredKeepMs: Int64

    static let shared: SyncRemoteFormat = {
        guard let url = Bundle.main.url(forResource: "syncRemoteFormat", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let format = try? JSONDecoder().decode(SyncRemoteFormat.self, from: data)
        else {
            // Guessing object names could corrupt the shared backup.
            fatalError("resources/contracts/syncRemoteFormat.json failed to load from the app bundle")
        }
        return format
    }()

    /// Object holding the file whose uncompressed contents hash to `hash`.
    func fileObjectName(_ hash: String) -> String { "\(filePrefix)\(hash)\(fileSuffix)" }
    func indexObjectName(_ hash: String) -> String { "\(indexPrefix)\(hash)\(indexSuffix)" }

    /// Inverse of `fileObjectName`.
    func hash(fromFileObjectName name: String) -> String? {
        guard name.hasPrefix(filePrefix), name.hasSuffix(fileSuffix) else { return nil }
        return String(name.dropFirst(filePrefix.count).dropLast(fileSuffix.count))
    }
}

/// Port of desktop `remote_index.rs`: lists every synced file by content hash, so a sync
/// transfers only the files whose hash differs.
struct RemoteIndex: Codable, Equatable {
    /// An object the current index no longer uses. It stays for `retiredKeepMs` so a device
    /// still reading an older index can finish.
    struct RetiredObject: Codable, Equatable {
        let name: String
        let at: Int64
    }

    let version: Int
    /// Synced path to the hash of its contents.
    let files: [String: String]
    var retired: [RetiredObject]?

    /// Index for `files`, plus the object names that are now old enough to delete.
    static func succeeding(
        _ previous: (hash: String, index: RemoteIndex)?,
        files: [String: String],
        now: Int64
    ) -> (index: RemoteIndex, expired: [String]) {
        let format = SyncRemoteFormat.shared
        var retired: [RetiredObject] = []
        var expired: [String] = []
        if let previous {
            let inUse = Set(files.values.map(format.fileObjectName))
            let newlyRetired = previous.index.files.values.sorted().map(format.fileObjectName)
                + [format.indexObjectName(previous.hash)]
            let candidates = (previous.index.retired ?? [])
                + newlyRetired.map { RetiredObject(name: $0, at: now) }
            var seen = Set<String>()
            for object in candidates where !inUse.contains(object.name) && seen.insert(object.name).inserted {
                if now - object.at > format.retiredKeepMs {
                    expired.append(object.name)
                } else {
                    retired.append(object)
                }
            }
        }
        return (RemoteIndex(version: format.manifestVersion, files: files, retired: retired), expired)
    }

    func encoded() throws -> Data {
        try BundleCodec.gzip(try JSONEncoder().encode(self))
    }

    static func decode(_ bytes: Data) throws -> RemoteIndex {
        let index = try JSONDecoder().decode(RemoteIndex.self, from: try BundleCodec.gunzip(bytes))
        guard index.version == SyncRemoteFormat.shared.manifestVersion else {
            throw BundleCodecError.unsupportedVersion(index.version)
        }
        // An empty index would delete every local file on a pull.
        guard !index.files.isEmpty else { throw BundleCodecError.malformed }
        return index
    }
}
