import AsyncHTTPClient
import Foundation
import NIOCore
import SotoCore
import SotoS3

struct R2Config: Sendable, Equatable {
    let accountId: String
    let bucket: String
    let prefix: String
    let accessKeyId: String
    let secretAccessKey: String
}

enum RemoteBackupStoreError: LocalizedError {
    case notConfigured
    case invalidManifest
    case newerFormat

    var errorDescription: String? {
        switch self {
        case .notConfigured:
            return "Cloudflare R2 is not configured."
        case .invalidManifest:
            return "Remote backup manifest is invalid."
        case .newerFormat:
            return "This backup was written by a newer Harness. Update this app to sync."
        }
    }
}

/// The object operations sync needs. Names exclude the configured prefix.
protocol SyncRemote: Sendable {
    func readManifest() async throws -> RemoteManifest?
    /// Write the manifest only if it is still the one `replacing` describes (or still absent).
    /// Returns false when another device wrote first.
    func writeManifest(_ manifest: BackupManifest, replacing: RemoteManifest?) async throws -> Bool
    /// Nil when the object does not exist.
    func get(_ name: String) async throws -> Data?
    func put(_ name: String, bytes: Data) async throws
    func delete(_ name: String) async throws
    func list(_ namePrefix: String) async throws -> [String]
}

extension SyncRemote {
    /// Format 1: the whole library as one object. Falls back to the fixed key that the oldest
    /// clients wrote.
    func readBundle(bundleHash: String) async throws -> Data {
        if let bytes = try await get(RemoteBackupStore.contentAddressedBundleObjectName(bundleHash: bundleHash)) {
            return bytes
        }
        guard let bytes = try await get(SyncScopes.legacyBundleFileName), !bytes.isEmpty else {
            throw SyncEngineError.bundleMissing
        }
        return bytes
    }
}

/// Cloudflare R2 (S3-compatible API): one object per file, an index, and `manifest.json`,
/// under a configurable prefix. See `RemoteIndex`.
final class RemoteBackupStore: SyncRemote, @unchecked Sendable {
    private let s3: S3
    private let bucket: String
    private let prefix: String
    private let awsClient: AWSClient
    /// Owned client with HTTP decompression disabled.
    /// `HTTPClient.shared` enables gzip and fails on precompressed `bundle.json.gz` from R2
    /// (`NIOHTTPDecompression.ExtraDecompressionError`).
    private let httpClient: HTTPClient
    let config: R2Config

    init(config: R2Config) {
        self.config = config
        bucket = config.bucket.trimmingCharacters(in: .whitespacesAndNewlines)
        prefix = R2SettingsStore.normalizePrefix(config.prefix)
        httpClient = HTTPClient(
            eventLoopGroupProvider: .singleton,
            configuration: HTTPClient.Configuration(decompression: .disabled)
        )
        awsClient = AWSClient(
            credentialProvider: .static(
                accessKeyId: config.accessKeyId.trimmingCharacters(in: .whitespacesAndNewlines),
                secretAccessKey: config.secretAccessKey
            ),
            httpClient: httpClient
        )
        let endpoint = Self.r2Endpoint(accountId: config.accountId)
        s3 = S3(
            client: awsClient,
            region: .other("auto"),
            endpoint: endpoint,
            options: [.s3DisableChunkedUploads]
        )
    }

    deinit {
        // `syncShutdown` blocks the releasing thread and traps on an event loop; shut down off to the side.
        let awsClient = awsClient
        let httpClient = httpClient
        Task.detached(priority: .utility) {
            try? await awsClient.shutdown()
            try? await httpClient.shutdown()
        }
    }

    static func r2Endpoint(accountId: String) -> String {
        "https://\(accountId.trimmingCharacters(in: .whitespacesAndNewlines)).r2.cloudflarestorage.com"
    }

    static func objectKey(prefix: String, name: String) -> String {
        "\(R2SettingsStore.normalizePrefix(prefix))\(name)"
    }

    static func contentAddressedBundleObjectName(bundleHash: String) -> String {
        "bundle-\(bundleHash).json.gz"
    }

    static func makeConfigured() throws -> RemoteBackupStore {
        RemoteBackupStore(config: try currentConfig())
    }

    static func currentConfig() throws -> R2Config {
        guard R2SettingsStore.isConfigured,
              let secret = KeychainStore.loadR2SecretAccessKey() else {
            throw RemoteBackupStoreError.notConfigured
        }
        return R2Config(
            accountId: R2SettingsStore.accountId,
            bucket: R2SettingsStore.bucket,
            prefix: R2SettingsStore.prefix,
            accessKeyId: R2SettingsStore.accessKeyId,
            secretAccessKey: secret
        )
    }

    private func key(_ name: String) -> String {
        Self.objectKey(prefix: prefix, name: name)
    }

    private func getWithETag(_ name: String) async throws -> (bytes: Data, etag: String?)? {
        do {
            let response = try await s3.getObject(.init(bucket: bucket, key: key(name)))
            let body = try await response.body.collect(upTo: 64 * 1024 * 1024)
            return (Data(body.readableBytesView), response.eTag)
        } catch {
            if isNotFound(error) { return nil }
            throw error
        }
    }

    func get(_ name: String) async throws -> Data? {
        try await getWithETag(name)?.bytes
    }

    func put(_ name: String, bytes: Data) async throws {
        _ = try await s3.putObject(.init(
            body: AWSHTTPBody(bytes: bytes),
            bucket: bucket,
            contentType: "application/gzip",
            key: key(name)
        ))
    }

    func delete(_ name: String) async throws {
        _ = try await s3.deleteObject(.init(bucket: bucket, key: key(name)))
    }

    func list(_ namePrefix: String) async throws -> [String] {
        let root = key("")
        var names: [String] = []
        var token: String?
        repeat {
            let page = try await s3.listObjectsV2(.init(
                bucket: bucket,
                continuationToken: token,
                prefix: key(namePrefix)
            ))
            names += (page.contents ?? []).compactMap(\.key).map { String($0.dropFirst(root.count)) }
            token = page.nextContinuationToken
        } while token != nil
        return names
    }

    func readManifest() async throws -> RemoteManifest? {
        guard let (bytes, etag) = try await getWithETag(SyncScopes.manifestFileName) else { return nil }
        // An unreadable manifest is an error, not an empty remote: treating it as empty would
        // push over whatever is there.
        guard let manifest = BackupManifest.load(fromData: bytes), let etag else {
            throw RemoteBackupStoreError.invalidManifest
        }
        guard manifest.version <= SyncRemoteFormat.shared.manifestVersion else {
            throw RemoteBackupStoreError.newerFormat
        }
        return RemoteManifest(manifest: manifest, etag: etag)
    }

    func writeManifest(_ manifest: BackupManifest, replacing: RemoteManifest?) async throws -> Bool {
        do {
            _ = try await s3.putObject(.init(
                body: AWSHTTPBody(bytes: try JSONEncoder().encode(manifest)),
                bucket: bucket,
                contentType: "application/json",
                ifMatch: replacing?.etag,
                ifNoneMatch: replacing == nil ? "*" : nil,
                key: key(SyncScopes.manifestFileName)
            ))
            return true
        } catch {
            let status = (error as? AWSErrorType)?.context?.responseCode ?? (error as? AWSRawError)?.context.responseCode
            if status == .preconditionFailed || status == .conflict { return false }
            throw error
        }
    }

    func testConnection() async -> (ok: Bool, error: String?) {
        do {
            _ = try await s3.headBucket(.init(bucket: bucket))
            do {
                _ = try await s3.headObject(.init(bucket: bucket, key: key(SyncScopes.manifestFileName)))
            } catch {
                if !isNotFound(error) { throw error }
            }
            return (true, nil)
        } catch {
            return (false, error.localizedDescription)
        }
    }

    private func isNotFound(_ error: Error) -> Bool {
        if let awsError = error as? AWSResponseError {
            if awsError.errorCode.lowercased().contains("nosuchkey") { return true }
            if awsError.context?.responseCode == .notFound { return true }
        }
        if let rawError = error as? AWSRawError, rawError.context.responseCode == .notFound {
            return true
        }
        let message = error.localizedDescription.lowercased()
        return message.contains("404") || message.contains("not found") || message.contains("nosuchkey")
    }
}
