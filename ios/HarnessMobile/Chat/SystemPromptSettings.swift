import Foundation

/// Static prompt fields from the bundled `resources/contracts/systemPrompt.json`
/// (same file desktop `include_str!`s and TypeScript imports). Not settings-overridable.
struct SystemPromptSettings: Equatable {
    var shared: String
    var desktop: String
    var ios: String

    static let defaults = SystemPromptSettings.loadContractDefaults()

    func staticPrompt(for platform: Platform, includeWebSearch: Bool = false, includeTodoist: Bool = false) -> String {
        let overlay: String
        if platform == .ios {
            overlay = Self.iosPrompt(base: ios, includeWebSearch: includeWebSearch, includeTodoist: includeTodoist)
        } else {
            overlay = desktop
        }
        return "\(shared)\n\n\(overlay)"
    }

    /// Opens the Todoist token settings when tapped in a reply on the phone.
    static let todoistSettingsURL = URL(string: "harness://settings/todoist")!

    static func iosPrompt(base: String, includeWebSearch: Bool, includeTodoist: Bool = false) -> String {
        let prompt = withWebSearch(base: base, includeWebSearch: includeWebSearch)
        guard includeTodoist else {
            return prompt + "\nTodoist is not connected. If the user asks for it, say to add an API token in Settings > Todoist on this phone, "
                + "and end with this link on its own line: [Open Todoist settings](\(todoistSettingsURL.absoluteString))"
        }
        return prompt + "\nTodoist is connected: todoist_list_projects, todoist_list_tasks, and todoist_add_tasks read and add the user's tasks."
    }

    private static func withWebSearch(base: String, includeWebSearch: Bool) -> String {
        guard includeWebSearch else { return base }
        if base.contains("web_search") { return base }
        // Add web_search to the contract's tool list; if the list wording changes,
        // append a line rather than silently dropping the tool.
        let anchor = "get_datetime."
        if base.contains(anchor) {
            return base.replacingOccurrences(of: anchor, with: "get_datetime, web_search (current information from the web).")
        }
        return base + "\nAlso available: web_search (current information from the web)."
    }

    func assembledSystemPrompt(
        recentConversationsBlock: String,
        temporalContext: String,
        platform: Platform = .ios,
        includeWebSearch: Bool = false,
        includeTodoist: Bool = false
    ) -> String {
        var system = staticPrompt(for: platform, includeWebSearch: includeWebSearch, includeTodoist: includeTodoist)
        if !recentConversationsBlock.isEmpty {
            system += "\n\n" + recentConversationsBlock
        }
        system += "\n\n" + temporalContext
        return system
    }

    enum Platform {
        case desktop
        case ios
    }

    private static func loadContractDefaults() -> SystemPromptSettings {
        guard let url = Bundle.main.url(forResource: "systemPrompt", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let shared = json["shared"] as? String, !shared.isEmpty,
              let desktop = json["desktop"] as? String, !desktop.isEmpty,
              let ios = json["ios"] as? String, !ios.isEmpty
        else {
            assertionFailure("resources/contracts/systemPrompt.json failed to load or parse from the app bundle")
            return SystemPromptSettings(
                shared: "You are Harness — a thinking partner in a personal app.",
                desktop: "[CORE_INSTRUCTIONS]\nYou are Harness running in a local desktop app.",
                ios: "[CORE_INSTRUCTIONS]\nYou are Harness on iOS (Harness Mobile)."
            )
        }
        return SystemPromptSettings(shared: shared, desktop: desktop, ios: ios)
    }
}
