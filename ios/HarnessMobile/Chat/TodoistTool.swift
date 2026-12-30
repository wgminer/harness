import Foundation

/// Todoist tools for chat, over the Todoist API v1 with a personal token.
/// Mirrors desktop `src-tauri/src/chat/todoist.rs`.
enum TodoistTool {
    private static let apiBase = "https://api.todoist.com/api/v1"
    private static let pageLimit = "200"
    private static let descriptionMaxChars = 280
    private static let maxNewTasks = 50

    struct ToolError: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    static func execute(
        name: String,
        args: [String: Any],
        token: String?,
        session: URLSession = .shared
    ) async -> [String: Any] {
        guard let token = token?.trimmingCharacters(in: .whitespacesAndNewlines), !token.isEmpty else {
            return ["error": "Todoist is not connected. Add an API token in Settings."]
        }
        do {
            switch name {
            case "todoist_list_projects":
                let raw = try await get("/projects", query: ["limit": pageLimit], token: token, session: session)
                return listPayload(raw, key: "projects", shape: shapeProject)
            case "todoist_list_tasks":
                let (path, query) = tasksQuery(args)
                let raw = try await get(path, query: query, token: token, session: session)
                return listPayload(raw, key: "tasks", shape: shapeTask)
            case "todoist_add_tasks":
                return try await addTasks(args, token: token, session: session)
            default:
                return ["error": "Unknown Todoist tool: \(name)"]
            }
        } catch {
            return ["error": error.localizedDescription]
        }
    }

    static func tasksQuery(_ args: [String: Any]) -> (path: String, query: [String: String]) {
        if let filter = text(args, "filter") {
            return ("/tasks/filter", ["limit": pageLimit, "query": filter])
        }
        var query = ["limit": pageLimit]
        query["project_id"] = text(args, "project_id")
        return ("/tasks", query)
    }

    /// Checks every task first, so a bad one stops the call before anything is added.
    static func newTaskBodies(_ args: [String: Any]) throws -> [[String: Any]] {
        let tasks = args["tasks"] as? [[String: Any]] ?? []
        guard !tasks.isEmpty else { throw ToolError(message: "todoist_add_tasks requires at least one task") }
        guard tasks.count <= maxNewTasks else {
            throw ToolError(message: "Add at most \(maxNewTasks) tasks per call. Nothing was added.")
        }
        return try tasks.map { task in
            guard let content = text(task, "content") else {
                throw ToolError(message: "Every task needs content. Nothing was added.")
            }
            var body: [String: Any] = ["content": content]
            for key in ["description", "due_string", "project_id"] {
                body[key] = text(task, key)
            }
            if let priority = task["priority"] as? Int {
                body["priority"] = min(4, max(1, priority))
            }
            return body
        }
    }

    static func listPayload(
        _ raw: [String: Any],
        key: String,
        shape: ([String: Any]) -> [String: Any]?
    ) -> [String: Any] {
        let rows = raw["results"] as? [[String: Any]] ?? []
        var out: [String: Any] = [key: rows.compactMap(shape)]
        if text(raw, "next_cursor") != nil { out["hasMore"] = true }
        return out
    }

    static func shapeProject(_ raw: [String: Any]) -> [String: Any]? {
        guard let id = text(raw, "id") else { return nil }
        return ["id": id, "name": text(raw, "name") ?? ""]
    }

    /// Only the fields the model needs, so a long list stays small.
    static func shapeTask(_ raw: [String: Any]) -> [String: Any]? {
        guard let id = text(raw, "id") else { return nil }
        var out: [String: Any] = ["id": id, "content": text(raw, "content") ?? ""]
        if let description = text(raw, "description") {
            out["description"] = description.count > descriptionMaxChars
                ? String(description.prefix(descriptionMaxChars)) + "…"
                : description
        }
        out["projectId"] = text(raw, "project_id")
        out["priority"] = raw["priority"] as? Int
        if let labels = raw["labels"] as? [String], !labels.isEmpty { out["labels"] = labels }
        if let due = raw["due"] as? [String: Any] {
            var shaped: [String: Any] = [:]
            shaped["date"] = text(due, "date")
            shaped["string"] = text(due, "string")
            out["due"] = shaped
        }
        return out
    }

    // MARK: - Requests

    /// Each task is its own request, so one bad task does not lose the others.
    private static func addTasks(
        _ args: [String: Any],
        token: String,
        session: URLSession
    ) async throws -> [String: Any] {
        var created: [[String: Any]] = []
        var failed: [[String: Any]] = []
        var notAdded: [[String: Any]] = []
        var unconfirmed: [[String: Any]] = []
        for body in try newTaskBodies(args) {
            let content = body["content"] ?? ""
            if Task.isCancelled {
                notAdded.append(["content": content])
                continue
            }
            do {
                var request = URLRequest(url: URL(string: apiBase + "/tasks")!)
                request.httpMethod = "POST"
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = try JSONSerialization.data(withJSONObject: body)
                let raw = try await send(request, token: token, session: session)
                created.append(shapeTask(raw) ?? ["content": content])
            } catch where Task.isCancelled {
                // Already on its way when the user pressed Stop, so Todoist may have it.
                unconfirmed.append(["content": content])
            } catch {
                failed.append(["content": content, "error": error.localizedDescription])
            }
        }
        var out: [String: Any] = ["created": created]
        if !failed.isEmpty { out["failed"] = failed }
        if !notAdded.isEmpty { out["notAdded"] = notAdded }
        if !unconfirmed.isEmpty { out["unconfirmed"] = unconfirmed }
        if !notAdded.isEmpty || !unconfirmed.isEmpty { out["stopped"] = true }
        return out
    }

    private static func get(
        _ path: String,
        query: [String: String],
        token: String,
        session: URLSession
    ) async throws -> [String: Any] {
        var components = URLComponents(string: apiBase + path)!
        components.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
        // URLComponents leaves "+" alone, and servers read it as a space.
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return try await send(URLRequest(url: components.url!), token: token, session: session)
    }

    private static func send(
        _ request: URLRequest,
        token: String,
        session: URLSession
    ) async throws -> [String: Any] {
        var request = request
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 30
        let (data, response) = try await session.data(for: request)
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if (200 ..< 300).contains(status) { return json }
        if status == 401 || status == 403 {
            throw ToolError(message: "Todoist rejected the API token. Check it in Settings.")
        }
        let detail = text(json, "error") ?? text(json, "message") ?? "request failed"
        throw ToolError(message: "Todoist error (\(status)): \(detail)")
    }

    /// A trimmed, non-empty string field.
    private static func text(_ raw: [String: Any], _ key: String) -> String? {
        guard let value = (raw[key] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
              !value.isEmpty
        else { return nil }
        return value
    }
}
