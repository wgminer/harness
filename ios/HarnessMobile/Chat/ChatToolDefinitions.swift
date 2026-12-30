import Foundation

enum ChatToolDefinitions {
    static let baseToolNames: Set<String> = [
        "memory_search_conversations",
        "get_datetime",
    ]

    /// Offered only while a Todoist token is saved.
    static let todoistToolNames: Set<String> = [
        "todoist_list_projects",
        "todoist_list_tasks",
        "todoist_add_tasks",
    ]

    static let toolNames: Set<String> = baseToolNames.union(["web_search"]).union(todoistToolNames)

    /// OpenAI schemas for `baseToolNames`, sourced from the shared `resources/contracts/tools.json`
    /// (see `SharedToolDefinitions`) rather than hand-copied — keeps iOS in sync with desktop.
    static var baseOpenAITools: [[String: Any]] {
        SharedToolDefinitions.filtered(names: baseToolNames)
    }

    static var webSearchOpenAITool: [[String: Any]] {
        SharedToolDefinitions.filtered(names: ["web_search"])
    }

    static var todoistOpenAITools: [[String: Any]] {
        SharedToolDefinitions.filtered(names: todoistToolNames)
    }
}
