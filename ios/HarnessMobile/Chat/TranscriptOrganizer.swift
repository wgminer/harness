import Foundation

/// Organize on the post-take review screen: one plain completion, no tools, that sorts a brain dump
/// into To do and Notes bullets. Prompt text comes from bundled `organizeTranscript.json`.
enum TranscriptOrganizer {
    struct Contract {
        var systemPrompt: String
        var userPrefix: String
    }

    enum OrganizeError: LocalizedError {
        case noAPIKey
        case emptyResult

        var errorDescription: String? {
            switch self {
            case .noAPIKey: "Add an OpenAI key in Settings to organize."
            case .emptyResult: "Nothing came back. Try again."
            }
        }
    }

    static let contract = loadContract()

    static func buildUserMessage(transcript: String) -> String {
        "\(contract.userPrefix)\n\n<<<TRANSCRIPT>>>\n\(transcript.trimmingCharacters(in: .whitespacesAndNewlines))\n<<<END>>>"
    }

    static func organize(transcript: String) async throws -> String {
        guard let apiKey = KeychainStore.loadAPIKey(), !apiKey.isEmpty else { throw OrganizeError.noAPIKey }

        var request = URLRequest(url: OpenAIEndpoint.chatCompletions)
        request.httpMethod = "POST"
        request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        // Same budget as cleanup: both rewrite the whole transcript.
        request.timeoutInterval = OpenAIEndpoint.cleanupTimeout(for: transcript)

        let body: [String: Any] = [
            "model": OpenAIModel.transcriptCleanup,
            "messages": [
                ["role": "system", "content": contract.systemPrompt],
                ["role": "user", "content": buildUserMessage(transcript: transcript)],
            ],
            "reasoning_effort": "none",
        ]
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200 ..< 300).contains(http.statusCode),
              let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let message = (json["choices"] as? [[String: Any]])?.first?["message"] as? [String: Any],
              let content = message["content"] as? String
        else { throw OpenAIError.httpFailure }

        let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw OrganizeError.emptyResult }
        return trimmed
    }

    private static func loadContract() -> Contract {
        guard let url = Bundle.main.url(forResource: "organizeTranscript", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let systemPrompt = json["systemPrompt"] as? String, !systemPrompt.isEmpty,
              let userPrefix = json["userPrefix"] as? String, !userPrefix.isEmpty
        else {
            assertionFailure("organizeTranscript.json failed to load from the app bundle")
            return Contract(
                systemPrompt: "Organize the dictated transcript into To do and Notes markdown bullets. Return only the markdown.",
                userPrefix: "Organize the dictation between the markers."
            )
        }
        return Contract(systemPrompt: systemPrompt, userPrefix: userPrefix)
    }
}
