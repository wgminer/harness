import Foundation

enum DictationServiceError: LocalizedError {
    case emptyTranscript
    case transcriptionUnavailable

    var errorDescription: String? {
        switch self {
        case .emptyTranscript:
            return "No speech was detected. Try recording again."
        case .transcriptionUnavailable:
            return "Could not transcribe this recording. Try again."
        }
    }
}

@MainActor
final class DictationService: ObservableObject {
    private let localDataDir: URL
    private var transcribeTask: Task<String, Error>?

    init(localDataDir: URL) {
        self.localDataDir = localDataDir
    }

    func cancel() {
        transcribeTask?.cancel()
        transcribeTask = nil
    }

    /// Transcribes on the phone, then tidies the text when "Clean up transcripts" is on.
    func transcribeRecording(at audioURL: URL) async throws -> String {
        let settings = TranscriptionSettings.load(from: localDataDir)

        let task = Task<String, Error> {
            let raw = try await transcribeOnDevice(audioURL)
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { throw DictationServiceError.emptyTranscript }

            guard settings.cleanup.enabled, let apiKey = KeychainStore.loadAPIKey(), !apiKey.isEmpty else {
                return trimmed
            }
            let instructions = TranscriptGlossary.appendPreferredSpellings(
                prompt: settings.cleanup.prompt,
                terms: settings.glossary
            )
            do {
                return try await OpenAIClient(apiKey: apiKey).cleanupTranscript(
                    text: trimmed,
                    userInstructions: instructions
                )
            } catch {
                return trimmed
            }
        }

        transcribeTask = task
        defer { transcribeTask = nil }
        return try await task.value
    }

    private func transcribeOnDevice(_ audioURL: URL) async throws -> String {
        do {
            return try await OnDeviceTranscriber.transcribe(at: audioURL)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as OnDeviceTranscriberError {
            throw error
        } catch {
            throw DictationServiceError.transcriptionUnavailable
        }
    }
}
