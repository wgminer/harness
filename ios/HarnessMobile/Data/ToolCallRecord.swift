import Foundation

/// Lightweight Codable wrapper for arbitrary JSON objects in tool payloads.
enum JSONValue: Codable, Equatable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case object([String: JSONValue])
    case array([JSONValue])
    case null

    init(from any: Any) {
        switch any {
        case let value as String:
            self = .string(value)
        case let value as NSNumber where CFGetTypeID(value) == CFBooleanGetTypeID():
            self = .bool(value.boolValue)
        case let value as NSNumber:
            self = .number(value.doubleValue)
        case let value as [String: Any]:
            self = .object(value.mapValues { JSONValue(from: $0) })
        case let value as [Any]:
            self = .array(value.map { JSONValue(from: $0) })
        default:
            self = .null
        }
    }

    var any: Any {
        switch self {
        case .string(let value):
            return value
        case .number(let value):
            return value
        case .bool(let value):
            return value
        case .object(let value):
            return value.mapValues { $0.any }
        case .array(let value):
            return value.map { $0.any }
        case .null:
            return NSNull()
        }
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([String: JSONValue].self) {
            self = .object(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else {
            self = .null
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let value):
            try container.encode(value)
        case .number(let value):
            try container.encode(value)
        case .bool(let value):
            try container.encode(value)
        case .object(let value):
            try container.encode(value)
        case .array(let value):
            try container.encode(value)
        case .null:
            try container.encodeNil()
        }
    }
}

struct ToolCallRecord: Codable, Equatable, Identifiable {
    var id: String { toolName + "-" + (payloadFingerprint ?? "") }
    let toolName: String
    let payload: JSONValue?
    /// Ties a live row's start to its finish. Neither this nor `isRunning` is saved.
    private(set) var callId: String?
    /// The tool has not returned yet; `payload` holds its arguments.
    private(set) var isRunning = false

    private enum CodingKeys: String, CodingKey {
        case toolName, payload
    }

    private var payloadFingerprint: String? {
        guard let payload else { return nil }
        let data = try? JSONEncoder().encode(payload)
        return data.flatMap { String(data: $0, encoding: .utf8) }
    }

    init(toolName: String, payload: Any?, callId: String? = nil, isRunning: Bool = false) {
        self.toolName = toolName
        self.callId = callId
        self.isRunning = isRunning
        if let payload {
            self.payload = JSONValue(from: payload)
        } else {
            self.payload = nil
        }
    }

    /// Saved on calls whose reply was stopped or failed before it finished.
    private static let cutOffKey = "replyCutOff"

    var isCutOff: Bool {
        payloadDictionary?[Self.cutOffKey] as? Bool == true
    }

    var markedCutOff: ToolCallRecord {
        var payload = payloadDictionary ?? [:]
        payload[Self.cutOffKey] = true
        return ToolCallRecord(toolName: toolName, payload: payload)
    }

    var payloadDictionary: [String: Any]? {
        guard case .object(let object)? = payload else { return nil }
        return object.mapValues { $0.any }
    }
}
