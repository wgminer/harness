import Foundation

enum ToolCallLabels {
    static let compressThreshold = 2

    /// Display labels from bundled `resources/contracts/toolLabels.json`, shared with desktop.
    private static let labels: [String: String] = {
        guard let url = Bundle.main.url(forResource: "toolLabels", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let labels = json["labels"] as? [String: String]
        else {
            assertionFailure("resources/contracts/toolLabels.json failed to load or parse from the app bundle")
            return [:]
        }
        return labels
    }()

    static func label(for toolName: String) -> String {
        labels[toolName] ?? fallbackLabel(for: toolName)
    }

    /// Mirrors `toolLabel` fallback in `src/renderer/chat/chatHelpers.tsx` (first char only).
    private static func fallbackLabel(for toolName: String) -> String {
        let spaced = toolName.replacingOccurrences(of: "_", with: " ")
        guard let first = spaced.first else { return spaced }
        return String(first).uppercased() + spaced.dropFirst()
    }

    static func summarize(_ toolCalls: [ToolCallRecord]) -> String {
        guard !toolCalls.isEmpty else { return "" }
        var counts: [String: Int] = [:]
        for call in toolCalls {
            counts[call.toolName, default: 0] += 1
        }
        let parts = counts.map { name, count in
            count > 1 ? "\(label(for: name)) (\(count))" : label(for: name)
        }
        if parts.count <= 4 {
            return parts.joined(separator: ", ")
        }
        return "\(toolCalls.count) actions"
    }
}
