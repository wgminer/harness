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
        var order: [String] = []
        for call in toolCalls {
            if counts[call.toolName] == nil { order.append(call.toolName) }
            counts[call.toolName, default: 0] += 1
        }
        let parts = order.map { name in
            let count = counts[name] ?? 1
            return count > 1 ? "\(label(for: name)) (\(count))" : label(for: name)
        }
        if parts.count <= 4 {
            return parts.joined(separator: ", ")
        }
        return "\(toolCalls.count) actions"
    }
}

/// What a tool row says about one call: whether it is running, worked, failed, or was stopped.
struct ToolCallOutcome: Equatable {
    enum State: Equatable {
        case running, done, partial, failed, stopped
    }

    let state: State
    let title: String
    var detail: String?
    /// Lookups that worked can fold into a summary. Problems and changes to Todoist stay in view.
    let canFold: Bool

    init(_ call: ToolCallRecord) {
        let name = call.toolName
        let payload = call.payloadDictionary ?? [:]
        let isAdd = name == Self.addTasks
        let query = Self.text(payload["query"])

        if call.isRunning {
            state = .running
            canFold = false
            if isAdd {
                let count = (payload["tasks"] as? [Any])?.count ?? 0
                title = "Adding \(Self.tasks(count)) to Todoist"
            } else {
                title = Self.wording[name]?.running ?? ToolCallLabels.label(for: name)
                detail = query
            }
            return
        }

        let added = Self.contents(payload["created"])
        let failed = Self.contents(payload["failed"])
        let unsent = Self.contents(payload["notAdded"])
        let unconfirmed = Self.contents(payload["unconfirmed"])
        let total = added.count + failed.count + unsent.count + unconfirmed.count

        if payload["stopped"] as? Bool == true {
            state = .stopped
            canFold = false
            if isAdd, total > 0 {
                title = "Stopped after adding \(added.count) of \(Self.tasks(total))"
                detail = Self.addSummary(payload)
            } else {
                title = Self.wording[name]?.stopped ?? "Stopped"
                detail = query
            }
        } else if let error = Self.text(payload["error"]) {
            state = .failed
            canFold = false
            title = Self.wording[name]?.failed ?? "\(ToolCallLabels.label(for: name)) failed"
            detail = error
        } else if isAdd, !failed.isEmpty {
            state = added.isEmpty ? .failed : .partial
            canFold = false
            title = added.isEmpty
                ? "Nothing was added to Todoist"
                : "Added \(added.count) of \(Self.tasks(total)) to Todoist"
            let reason = (payload["failed"] as? [[String: Any]])?.compactMap { Self.text($0["error"]) }.first
            detail = [Self.sentence("Not added", failed), reason].compactMap { $0 }.joined(separator: " ")
        } else {
            state = .done
            canFold = !isAdd
            title = isAdd && !added.isEmpty
                ? "Added \(Self.tasks(added.count)) to Todoist"
                : ToolCallLabels.label(for: name)
        }
    }

    /// Text for the model when a reply was cut off, so asking again does not add tasks twice.
    static func interruptedNote(_ calls: [ToolCallRecord]) -> String {
        let adds = calls.filter { $0.toolName == addTasks }.compactMap { addSummary($0.payloadDictionary ?? [:]) }
        return "[This reply was cut off.\(adds.isEmpty ? "" : " Todoist: " + adds.joined(separator: " "))]"
    }

    private static let addTasks = "todoist_add_tasks"

    private static let wording: [String: (running: String, failed: String, stopped: String)] = [
        "memory_search_conversations": (
            "Searching chats and notes", "Couldn’t search chats and notes", "Stopped searching chats and notes"
        ),
        "web_search": ("Searching the web", "Web search failed", "Stopped searching the web"),
        "get_datetime": ("Checking date & time", "Couldn’t check the time", "Stopped checking the time"),
        "todoist_list_projects": (
            "Checking Todoist projects", "Couldn’t check Todoist projects", "Stopped checking Todoist"
        ),
        "todoist_list_tasks": ("Checking Todoist tasks", "Couldn’t check Todoist tasks", "Stopped checking Todoist"),
        "todoist_add_tasks": ("Adding to Todoist", "Nothing was added to Todoist", "Stopped adding to Todoist"),
    ]

    private static func addSummary(_ payload: [String: Any]) -> String? {
        let parts = [
            sentence("Added", contents(payload["created"])),
            sentence("Not added", contents(payload["failed"]) + contents(payload["notAdded"])),
            sentence("May have been added", contents(payload["unconfirmed"])),
        ].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " ")
    }

    private static func sentence(_ lead: String, _ items: [String]) -> String? {
        items.isEmpty ? nil : "\(lead): \(items.joined(separator: ", "))."
    }

    private static func contents(_ value: Any?) -> [String] {
        (value as? [[String: Any]] ?? []).map { text($0["content"]) ?? "Untitled task" }
    }

    private static func tasks(_ count: Int) -> String {
        count == 1 ? "1 task" : "\(count) tasks"
    }

    private static func text(_ value: Any?) -> String? {
        guard let value = (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty
        else { return nil }
        return value
    }
}
