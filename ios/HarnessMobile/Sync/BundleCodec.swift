import CryptoKit
import Foundation
import zlib

struct BundleEntry: Codable, Equatable {
    let path: String
    let contents: String
    let size: Int
}

struct BundleDocument: Codable, Equatable {
    let version: Int
    let entries: [BundleEntry]
}

enum BundleCodecError: LocalizedError {
    case malformed
    case unsupportedVersion(Int)
    case sizeMismatch(String)
    case gzipFailed

    var errorDescription: String? {
        switch self {
        case .malformed:
            return "Bundle is malformed."
        case .unsupportedVersion(let v):
            return "Unsupported bundle version: \(v)"
        case .sizeMismatch(let path):
            return "Bundle entry size mismatch for \(path)"
        case .gzipFailed:
            return "Failed to decompress bundle."
        }
    }
}

enum BundleCodec {
    /// Scoped files under `localDataDir`, plus any under `fallbackDir` (the passthrough store,
    /// laid out by the same relative paths) that the phone does not keep locally.
    static func listScopedFiles(
        localDataDir: URL,
        scopes: [SyncScopes.Scope] = SyncScopes.defaultScopes,
        fallbackDir: URL? = nil
    ) throws -> [String] {
        var all = Set<String>()
        for scope in scopes {
            let abs = LocalDataLayout.fileURL(in: localDataDir, relativePath: scope.relPath)
            switch scope.kind {
            case .file:
                if FileManager.default.fileExists(atPath: abs.path) {
                    all.insert(scope.relPath)
                }
            case .directory:
                for path in try walkFiles(root: abs, base: localDataDir) {
                    all.insert(path)
                }
            }
        }
        if let fallbackDir {
            for path in try walkFiles(root: fallbackDir, base: fallbackDir)
            where SyncScopes.isInScope(path, scopes: scopes) {
                all.insert(path)
            }
        }
        return all.sorted()
    }

    /// Contents by path. Throws on an entry that does not decode to its recorded size.
    static func fileMap(from doc: BundleDocument) throws -> [String: Data] {
        var map: [String: Data] = [:]
        for entry in doc.entries {
            guard let data = Data(base64Encoded: entry.contents) else { throw BundleCodecError.malformed }
            guard data.count == entry.size else { throw BundleCodecError.sizeMismatch(entry.path) }
            map[entry.path] = data
        }
        return map
    }

    static func readScopedFileData(
        localDataDir: URL,
        relativePath: String,
        fallbackDir: URL?
    ) throws -> Data {
        let url = LocalDataLayout.fileURL(in: localDataDir, relativePath: relativePath)
        if let data = try? LocalDataLayout.readRegularFileData(at: url) {
            return data
        }
        if let fallbackDir {
            let fallback = LocalDataLayout.fileURL(in: fallbackDir, relativePath: relativePath)
            if let data = try? Data(contentsOf: fallback, options: .mappedIfSafe) {
                return data
            }
        }
        throw LocalDataLayoutError.unreadableFile(url.lastPathComponent)
    }

    static func walkFiles(root: URL, base: URL) throws -> [String] {
        guard FileManager.default.fileExists(atPath: root.path) else { return [] }
        var out: [String] = []
        let enumerator = FileManager.default.enumerator(
            at: root,
            includingPropertiesForKeys: [.isRegularFileKey],
            options: [.skipsHiddenFiles]
        )
        while let url = enumerator?.nextObject() as? URL {
            let values = try url.resourceValues(forKeys: [.isRegularFileKey])
            guard values.isRegularFile == true else { continue }
            guard let rel = LocalDataLayout.relativePath(from: base, to: url) else { continue }
            out.append(rel.replacingOccurrences(of: "\\", with: "/"))
        }
        return out.sorted()
    }

    static func computeRevision(
        localDataDir: URL,
        scopes: [SyncScopes.Scope] = SyncScopes.defaultScopes,
        fallbackDir: URL? = nil
    ) throws -> String {
        let files = try listScopedFiles(localDataDir: localDataDir, scopes: scopes, fallbackDir: fallbackDir)
        var hasher = SHA256()
        for rel in files {
            let data = try readScopedFileData(
                localDataDir: localDataDir,
                relativePath: rel,
                fallbackDir: fallbackDir
            )
            hasher.update(data: Data(rel.utf8))
            hasher.update(data: Data([0]))
            hasher.update(data: data)
            hasher.update(data: Data([0]))
        }
        return hasher.finalize().hexString
    }

    /// Full and user-content revisions in one pass over the files, instead of reading
    /// everything once per revision.
    static func computeSyncRevisions(
        localDataDir: URL,
        fallbackDir: URL? = nil
    ) throws -> (revision: String, contentRevision: String) {
        let files = try listScopedFiles(
            localDataDir: localDataDir,
            scopes: SyncScopes.defaultScopes,
            fallbackDir: fallbackDir
        )
        var full = SHA256()
        var content = SHA256()
        for rel in files {
            let data = try readScopedFileData(
                localDataDir: localDataDir,
                relativePath: rel,
                fallbackDir: fallbackDir
            )
            let isContent = SyncScopes.isInScope(rel, scopes: SyncScopes.userContentScopes)
            for part in [Data(rel.utf8), Data([0]), data, Data([0])] {
                full.update(data: part)
                if isContent { content.update(data: part) }
            }
        }
        return (full.finalize().hexString, content.finalize().hexString)
    }

    static func computeContentRevision(of files: [String: Data]) -> String {
        var hasher = SHA256()
        for (path, data) in files.sorted(by: { $0.key < $1.key })
        where SyncScopes.isInScope(path, scopes: SyncScopes.userContentScopes) {
            hasher.update(data: Data(path.utf8))
            hasher.update(data: Data([0]))
            hasher.update(data: data)
            hasher.update(data: Data([0]))
        }
        return hasher.finalize().hexString
    }

    static func computeLocalMaxMtime(localDataDir: URL, scopes: [SyncScopes.Scope] = SyncScopes.defaultScopes) throws -> Int64 {
        let files = try listScopedFiles(localDataDir: localDataDir, scopes: scopes)
        var maxMtime: Int64 = 0
        for rel in files {
            let url = LocalDataLayout.fileURL(in: localDataDir, relativePath: rel)
            let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
            if let mtime = attrs[.modificationDate] as? Date {
                let ms = Int64(mtime.timeIntervalSince1970 * 1000)
                if ms > maxMtime { maxMtime = ms }
            }
        }
        return maxMtime
    }

    static func parseBundle(_ bytes: Data) throws -> BundleDocument {
        guard let json = gzipDecode(bytes) else {
            throw BundleCodecError.gzipFailed
        }
        let doc = try JSONDecoder().decode(BundleDocument.self, from: json)
        guard doc.version == SyncScopes.bundleFormatVersion else {
            throw BundleCodecError.unsupportedVersion(doc.version)
        }
        return doc
    }

    static func sha256Hex(_ bytes: Data) -> String {
        SHA256.hash(data: bytes).hexString
    }

    static func gzip(_ data: Data) throws -> Data {
        guard let writer = GzipWriter() else { throw BundleCodecError.gzipFailed }
        try writer.write(data)
        return try writer.finish()
    }

    static func gunzip(_ data: Data) throws -> Data {
        guard let out = gzipDecode(data) else { throw BundleCodecError.gzipFailed }
        return out
    }

    static func atomicWrite(_ data: Data, to url: URL) throws {
        let tmp = url.appendingPathExtension("tmp")
        try data.write(to: tmp, options: .atomic)
        let fm = FileManager.default
        if fm.fileExists(atPath: url.path) {
            try fm.removeItem(at: url)
        }
        try fm.moveItem(at: tmp, to: url)
    }

    // MARK: - gzip (RFC 1952, compatible with Node `gzipSync`)

    private static func gzipDecode(_ data: Data) -> Data? {
        var stream = z_stream()
        var status = inflateInit2_(&stream, MAX_WBITS + 32, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size))
        guard status == Z_OK else { return nil }
        defer { inflateEnd(&stream) }

        var output = Data()
        let chunk = 16_384
        return data.withUnsafeBytes { inputRaw -> Data? in
            guard let inputBase = inputRaw.bindMemory(to: Bytef.self).baseAddress else { return nil }
            stream.next_in = UnsafeMutablePointer<Bytef>(mutating: inputBase)
            stream.avail_in = uInt(data.count)

            var buffer = [UInt8](repeating: 0, count: chunk)
            repeat {
                stream.next_out = UnsafeMutablePointer<Bytef>(&buffer)
                stream.avail_out = uInt(chunk)
                status = inflate(&stream, Z_NO_FLUSH)
                guard status == Z_OK || status == Z_STREAM_END else { return nil }
                let have = chunk - Int(stream.avail_out)
                if have > 0 { output.append(buffer, count: have) }
            } while status != Z_STREAM_END
            return output
        }
    }
}

/// Incremental gzip (RFC 1952, readable by Node `gunzipSync` and Rust `flate2`).
final class GzipWriter {
    private var stream = z_stream()
    private var output = Data()
    private var buffer = [UInt8](repeating: 0, count: 65_536)
    private var finished = false

    init?() {
        let status = deflateInit2_(
            &stream,
            Z_DEFAULT_COMPRESSION,
            Z_DEFLATED,
            MAX_WBITS + 16,
            MAX_MEM_LEVEL,
            Z_DEFAULT_STRATEGY,
            ZLIB_VERSION,
            Int32(MemoryLayout<z_stream>.size)
        )
        guard status == Z_OK else { return nil }
    }

    deinit {
        deflateEnd(&stream)
    }

    func write(_ data: Data) throws {
        guard !data.isEmpty else { return }
        try run(data, flush: Z_NO_FLUSH)
    }

    func finish() throws -> Data {
        guard !finished else { return output }
        try run(Data(), flush: Z_FINISH)
        finished = true
        return output
    }

    private func run(_ data: Data, flush: Int32) throws {
        try data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
            stream.next_in = UnsafeMutablePointer<Bytef>(
                mutating: raw.bindMemory(to: Bytef.self).baseAddress
            )
            stream.avail_in = uInt(raw.count)
            var status: Int32
            repeat {
                let capacity = buffer.count
                status = buffer.withUnsafeMutableBufferPointer { out -> Int32 in
                    stream.next_out = out.baseAddress
                    stream.avail_out = uInt(capacity)
                    return deflate(&stream, flush)
                }
                guard status == Z_OK || status == Z_STREAM_END || status == Z_BUF_ERROR else {
                    throw BundleCodecError.gzipFailed
                }
                let have = capacity - Int(stream.avail_out)
                if have > 0 { output.append(buffer, count: have) }
            } while stream.avail_out == 0 && status != Z_STREAM_END
            stream.next_in = nil
        }
    }
}

private extension SHA256.Digest {
    var hexString: String {
        let digits = Array("0123456789abcdef".utf8)
        return String(decoding: flatMap { [digits[Int($0 >> 4)], digits[Int($0 & 15)]] }, as: UTF8.self)
    }
}
