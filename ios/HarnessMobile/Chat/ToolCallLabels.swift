import Foundation

enum ToolCallLabels {
    static let compressThreshold = 2

    /// Wording from bundled `resources/contracts/toolLabels.json`, shared with desktop.
    private static let contract: [String: [String: String]] = {
        guard let url = Bundle.main.url(forResource: "toolLabels", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let json = try? JSONDecoder().decode([String: [String: String]].self, from: data)
        else {
            assertionFailure("resources/contracts/toolLabels.json failed to load or parse from the app bundle")
            return [:]
        }
        return json
    }()
    private static let labels = contract["labels"] ?? [:]

    static func failedLabel(for toolName: String) -> String {
        contract["failed"]?[toolName] ?? "\(label(for: toolName)) failed"
    }

    static func stoppedLabel(for toolName: String) -> String {
        contract["stopped"]?[toolName] ?? "Stopped"
    }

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
    /// The clock's answer is already in the reply, so it gets no row unless it failed.
    let isHidden: Bool
    /// Todoist adds are shown as a receipt that lists each task.
    let isReceipt: Bool
    let fix: Fix?

    /// What the user can do about a problem.
    enum Fix: Equatable {
        case openTodoistSettings
        /// Sends this message.
        case ask(label: String, message: String)
    }

    init(_ call: ToolCallRecord) {
        let name = call.toolName
        let payload = call.payloadDictionary ?? [:]
        let isAdd = name == Self.addTasks
        let query = Self.text(payload["query"])
        let error = Self.text(payload["error"])
        let stopped = payload["stopped"] as? Bool == true
        isHidden = name == "get_datetime" && error == nil
        isReceipt = isAdd && error == nil && !Self.taskRows(call).isEmpty
        fix = call.isRunning || stopped ? nil : Self.fix(name: name, payload: payload, error: error, query: query)

        if call.isRunning {
            state = .running
            canFold = false
            if isAdd {
                let count = (payload["tasks"] as? [Any])?.count ?? 0
                title = "Adding \(Self.tasks(count)) to Todoist"
            } else {
                let label = Self.running[name] ?? ToolCallLabels.label(for: name)
                title = query.map { "\(label) for “\($0)”" } ?? label
            }
            return
        }

        let added = Self.contents(payload["created"])
        let failed = Self.contents(payload["failed"])
        let unsent = Self.contents(payload["notAdded"])
        let unconfirmed = Self.contents(payload["unconfirmed"])
        let total = added.count + failed.count + unsent.count + unconfirmed.count

        if stopped {
            state = .stopped
            canFold = false
            if isAdd, total > 0 {
                title = "Stopped after adding \(added.count) of \(Self.tasks(total))"
                detail = Self.addSummary(payload)
            } else {
                title = ToolCallLabels.stoppedLabel(for: name)
            }
        } else if let error {
            state = .failed
            canFold = false
            title = ToolCallLabels.failedLabel(for: name)
            detail = error
        } else if isAdd, !failed.isEmpty {
            state = added.isEmpty ? .failed : .partial
            canFold = false
            title = added.isEmpty
                ? ToolCallLabels.failedLabel(for: name)
                : "Added \(added.count) of \(Self.tasks(total)) to Todoist"
            let reason = (payload["failed"] as? [[String: Any]])?.compactMap { Self.text($0["error"]) }.first
            detail = [Self.sentence("Not added", failed), reason].compactMap { $0 }.joined(separator: " ")
        } else {
            state = .done
            canFold = !isAdd
            title = isAdd && !added.isEmpty
                ? "Added \(Self.tasks(added.count)) to Todoist"
                : Self.foundTitle(name: name, payload: payload, query: query) ?? ToolCallLabels.label(for: name)
        }
    }

    /// One thing a lookup returned.
    struct Result: Equatable {
        enum Target: Equatable {
            case thread(String)
            case web(URL)
        }

        let icon: String
        let title: String
        let detail: String?
        let target: Target?
    }

    static func results(_ call: ToolCallRecord) -> [Result] {
        guard !call.isRunning, let payload = call.payloadDictionary else { return [] }
        switch call.toolName {
        case "memory_search_conversations":
            return MemorySearchHit.array(from: payload).map(result)
        case "web_search":
            return rows(payload["results"]).map { row in
                let url = text(row["url"]).flatMap(URL.init(string:)).flatMap { $0.scheme?.hasPrefix("http") == true ? $0 : nil }
                return Result(
                    icon: "globe",
                    title: text(row["title"]) ?? "Untitled",
                    detail: url?.host(),
                    target: url.map { .web($0) }
                )
            }
        case "todoist_list_tasks":
            return rows(payload["tasks"]).map { row in
                Result(
                    icon: "circle",
                    title: text(row["content"]) ?? "Untitled task",
                    detail: due(row),
                    target: taskURL(row).map { .web($0) }
                )
            }
        case "todoist_list_projects":
            return rows(payload["projects"]).map {
                Result(icon: "number", title: text($0["name"]) ?? "Untitled project", detail: nil, target: nil)
            }
        default:
            return []
        }
    }

    /// One line of a Todoist receipt.
    struct TaskRow: Equatable {
        enum State: Equatable {
            case waiting, added, notAdded
        }

        let state: State
        let title: String
        var detail: String?
        var url: URL?
    }

    static func taskRows(_ call: ToolCallRecord) -> [TaskRow] {
        guard call.toolName == addTasks, let payload = call.payloadDictionary else { return [] }
        let title = { (row: [String: Any]) in text(row["content"]) ?? "Untitled task" }
        if call.isRunning {
            return rows(payload["tasks"]).map { TaskRow(state: .waiting, title: title($0)) }
        }
        return rows(payload["created"]).map {
            TaskRow(state: .added, title: title($0), detail: due($0), url: taskURL($0))
        } + rows(payload["unconfirmed"]).map {
            TaskRow(state: .waiting, title: title($0), detail: "May have been added")
        } + rows(payload["failed"]).map { row in
            TaskRow(
                state: .notAdded,
                title: title(row),
                detail: ["Not added.", text(row["error"])].compactMap { $0 }.joined(separator: " ")
            )
        } + rows(payload["notAdded"]).map {
            TaskRow(state: .notAdded, title: title($0), detail: "Not added")
        }
    }

    /// "Tomorrow", "Friday", "Jan 9", with the time when there is one. Todoist sends a date
    /// ("2026-12-31") or a date and time, in UTC when it ends in "Z".
    static func dueText(_ raw: String, now: Date = Date(), calendar: Calendar = .current) -> String? {
        let parser = DateFormatter()
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.timeZone = raw.hasSuffix("Z") ? TimeZone(identifier: "UTC") : calendar.timeZone
        let hasTime = raw.contains("T")
        parser.dateFormat = hasTime ? "yyyy-MM-dd'T'HH:mm:ss" : "yyyy-MM-dd"
        guard let date = parser.date(from: String(raw.prefix(hasTime ? 19 : 10))) else { return nil }

        let days = calendar.dateComponents(
            [.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)
        ).day ?? 0
        let format = { (template: String) in
            let formatter = DateFormatter()
            formatter.calendar = calendar
            formatter.timeZone = calendar.timeZone
            formatter.setLocalizedDateFormatFromTemplate(template)
            return formatter.string(from: date)
        }
        let day: String
        switch days {
        case 0: day = "Today"
        case 1: day = "Tomorrow"
        case 2 ... 6: day = format("EEEE")
        default: day = format("MMMd")
        }
        return hasTime ? "\(day), \(format("jmm"))" : day
    }

    private static func foundTitle(name: String, payload: [String: Any], query: String?) -> String? {
        let quoted = query.map { " for “\($0)”" } ?? ""
        switch name {
        case "memory_search_conversations":
            guard let count = (payload["results"] as? [Any])?.count else { return nil }
            return count == 0 ? "Nothing in chats and notes\(quoted)" : "Found \(count) in chats and notes"
        case "web_search":
            guard let count = (payload["results"] as? [Any])?.count else { return nil }
            if count == 0 { return "No web results\(quoted)" }
            return count == 1 ? "Read 1 web result" : "Read \(count) web results"
        case "todoist_list_tasks":
            guard let count = (payload["tasks"] as? [Any])?.count else { return nil }
            if count == 0 { return "No matching tasks in Todoist" }
            return payload["hasMore"] as? Bool == true
                ? "Found more than \(count) tasks in Todoist"
                : "Found \(tasks(count)) in Todoist"
        default:
            return nil
        }
    }

    private static func fix(name: String, payload: [String: Any], error: String?, query: String?) -> Fix? {
        if name.hasPrefix("todoist_"), let error, error.contains("Settings") { return .openTodoistSettings }
        if name == addTasks {
            let missed = contents(payload["failed"])
            if !missed.isEmpty {
                return .ask(
                    label: "Try again",
                    message: "Try adding \(missed.count == 1 ? "this" : "these") to Todoist again: \(missed.joined(separator: ", "))"
                )
            }
            return error == nil ? nil : .ask(label: "Try again", message: "Try adding those to Todoist again.")
        }
        if name == "web_search", error != nil, let query {
            return .ask(label: "Search again", message: "Search the web again for “\(query)”.")
        }
        return nil
    }

    private static func result(_ hit: MemorySearchHit) -> Result {
        let (icon, kind): (String, String) = switch hit.kind {
        case .dictation: ("mic.fill", "Dictation")
        case .note: ("note.text", "Note")
        case .image: ("photo", "Image")
        case .chat: ("message", "Chat")
        }
        let snippet = hit.excerpts?.first ?? hit.snippet ?? ""
        return Result(
            icon: icon,
            title: hit.title,
            detail: snippet.isEmpty ? kind : "\(kind) · \(snippet)",
            target: hit.kind == .chat || hit.kind == .dictation ? .thread(hit.id) : nil
        )
    }

    private static func due(_ row: [String: Any]) -> String? {
        guard let due = row["due"] as? [String: Any] else { return nil }
        return text(due["date"]).flatMap { dueText($0) } ?? text(due["string"])
    }

    private static func taskURL(_ row: [String: Any]) -> URL? {
        guard let id = text(row["id"]), id.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber) }) else { return nil }
        return URL(string: "https://app.todoist.com/app/task/\(id)")
    }

    private static func rows(_ value: Any?) -> [[String: Any]] {
        value as? [[String: Any]] ?? []
    }

    /// Text for the model when a reply was cut off, so asking again does not add tasks twice.
    static func interruptedNote(_ calls: [ToolCallRecord]) -> String {
        let adds = calls.filter { $0.toolName == addTasks }.compactMap { addSummary($0.payloadDictionary ?? [:]) }
        return "[This reply was cut off.\(adds.isEmpty ? "" : " Todoist: " + adds.joined(separator: " "))]"
    }

    private static let addTasks = "todoist_add_tasks"

    private static let running = [
        "memory_search_conversations": "Searching chats and notes",
        "web_search": "Searching the web",
        "get_datetime": "Checking date & time",
        "todoist_list_projects": "Checking Todoist projects",
        "todoist_list_tasks": "Checking Todoist tasks",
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
