import AVFoundation
import FluidAudio
import Foundation

enum ExitCode: Int32 {
  case success = 0
  case general = 1
  case emptyTranscript = 4
  case audioNotReady = 5
  case modelsNotReady = 6
}

enum TranscriptionError: LocalizedError {
  case emptyTranscript
  case audioNotReady
  case modelsNotReady
  case failed(String)

  var exitCode: ExitCode {
    switch self {
    case .emptyTranscript: return .emptyTranscript
    case .audioNotReady: return .audioNotReady
    case .modelsNotReady: return .modelsNotReady
    case .failed: return .general
    }
  }

  var errorDescription: String? {
    switch self {
    case .emptyTranscript:
      return "No speech was detected in the recording."
    case .audioNotReady:
      return "The recording file is not ready yet. Try again in a moment."
    case .modelsNotReady:
      return "The speech model is not downloaded yet."
    case .failed(let message):
      return message
    }
  }
}

enum Mode {
  case transcribe(URL)
  /// Download and compile the models, then exit.
  case prepare
  /// Exit 0 when the models are on disk, `modelsNotReady` otherwise.
  case check
  /// Keep the model loaded and take requests on stdin (see Server.swift).
  case serve
}

struct CLIArgs {
  let mode: Mode
  let locale: Locale
  let modelsDir: URL?
}

let usage = "Usage: HarnessSpeech <wav-path> [--locale <id>] [--models-dir <path>]\n"
  + "       HarnessSpeech --prepare|--check|--serve [--locale <id>] [--models-dir <path>]"

func parseArgs() throws -> CLIArgs {
  let args = CommandLine.arguments.dropFirst()
  var positional: [String] = []
  var locale = Locale.current
  var modelsDir: URL?
  var prepare = false
  var check = false
  var serve = false

  func value(for option: String, _ iterator: inout IndexingIterator<ArraySlice<String>>) throws -> String {
    guard let value = iterator.next(), !value.isEmpty else {
      throw TranscriptionError.failed("Missing value for \(option).")
    }
    return value
  }

  var iterator = args.makeIterator()
  while let arg = iterator.next() {
    switch arg {
    case "--locale":
      locale = Locale(identifier: try value(for: arg, &iterator))
    case "--models-dir":
      modelsDir = URL(fileURLWithPath: try value(for: arg, &iterator), isDirectory: true)
    case "--prepare":
      prepare = true
    case "--check":
      check = true
    case "--serve":
      serve = true
    default:
      if arg.hasPrefix("-") {
        throw TranscriptionError.failed("Unknown option: \(arg)")
      }
      positional.append(arg)
    }
  }

  if serve {
    return CLIArgs(mode: .serve, locale: locale, modelsDir: modelsDir)
  }
  if prepare || check {
    return CLIArgs(mode: prepare ? .prepare : .check, locale: locale, modelsDir: modelsDir)
  }

  guard let path = positional.first else {
    throw TranscriptionError.failed(usage)
  }
  let url = URL(fileURLWithPath: path)
  guard FileManager.default.fileExists(atPath: url.path) else {
    throw TranscriptionError.failed("Audio file not found: \(path)")
  }
  return CLIArgs(mode: .transcribe(url), locale: locale, modelsDir: modelsDir)
}

func audioDuration(for url: URL) -> TimeInterval? {
  let asset = AVURLAsset(url: url)
  let seconds = CMTimeGetSeconds(asset.duration)
  guard seconds.isFinite, seconds > 0 else { return nil }
  return seconds
}

func ensureAudioFileReady(at url: URL) async throws {
  let timeout: TimeInterval = 2
  let pollNanos: UInt64 = 50_000_000
  let deadline = Date().addingTimeInterval(timeout)
  while Date() < deadline {
    if FileManager.default.fileExists(atPath: url.path),
       let duration = audioDuration(for: url),
       duration > 0 {
      return
    }
    try await Task.sleep(nanoseconds: pollNanos)
  }
  throw TranscriptionError.audioNotReady
}

/// English uses Parakeet v2 (fastest); other languages use the multilingual Ultra model.
func parakeetVersion(for locale: Locale) -> (version: AsrModelVersion, folder: String) {
  if locale.language.languageCode?.identifier == "en" {
    return (.v2, "parakeet-tdt-0.6b-v2")
  }
  return (.ultra, "parakeet-ultra")
}

/// Model folder in the app's data dir; FluidAudio's own cache location when none is given.
func parakeetModelDirectory(modelsDir: URL?, locale: Locale) -> URL {
  let (version, folder) = parakeetVersion(for: locale)
  guard let modelsDir else { return AsrModels.defaultCacheDirectory(for: version) }
  return modelsDir.appendingPathComponent(folder, isDirectory: true)
}

func parakeetModelsExist(modelsDir: URL?, locale: Locale) -> Bool {
  let version = parakeetVersion(for: locale).version
  return AsrModels.modelsExist(at: parakeetModelDirectory(modelsDir: modelsDir, locale: locale), version: version)
}

func loadParakeetModels(modelsDir: URL?, locale: Locale) async throws -> AsrModels {
  let version = parakeetVersion(for: locale).version
  let directory = parakeetModelDirectory(modelsDir: modelsDir, locale: locale)
  return try await AsrModels.downloadAndLoad(to: directory, version: version)
}

/// CoreML's E5RT runtime prints warnings to stdout, which is the transcript channel.
/// Point fd 1 at stderr while Parakeet runs.
func withStdoutOnStderr<T>(_ body: () async throws -> T) async rethrows -> T {
  fflush(stdout)
  let saved = dup(STDOUT_FILENO)
  dup2(STDERR_FILENO, STDOUT_FILENO)
  defer {
    fflush(stdout)
    dup2(saved, STDOUT_FILENO)
    close(saved)
  }
  return try await body()
}

func transcribeWithParakeet(at url: URL, locale: Locale, modelsDir: URL?) async throws -> String {
  // Downloads are left to `--prepare` so a dictation never waits on a first-run fetch.
  guard parakeetModelsExist(modelsDir: modelsDir, locale: locale) else {
    throw TranscriptionError.modelsNotReady
  }
  try await ensureAudioFileReady(at: url)

  let result = try await withStdoutOnStderr {
    let models = try await loadParakeetModels(modelsDir: modelsDir, locale: locale)
    let manager = AsrManager(config: .default)
    try await manager.loadModels(models)
    var decoderState = try TdtDecoderState(decoderLayers: models.version.decoderLayers)
    return try await manager.transcribe(url, decoderState: &decoderState)
  }

  let text = result.text.trimmingCharacters(in: .whitespacesAndNewlines)
  if text.isEmpty {
    throw TranscriptionError.emptyTranscript
  }
  return text
}

func fail(_ error: Error) -> Never {
  let message: String
  let code: ExitCode
  if let transcriptionError = error as? TranscriptionError {
    message = transcriptionError.errorDescription ?? "Transcription failed."
    code = transcriptionError.exitCode
  } else {
    message = error.localizedDescription
    code = .general
  }
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(code.rawValue)
}

@main
struct HarnessSpeech {
  static func main() async {
    do {
      let args = try parseArgs()
      switch args.mode {
      case .check:
        guard parakeetModelsExist(modelsDir: args.modelsDir, locale: args.locale) else {
          throw TranscriptionError.modelsNotReady
        }
      case .prepare:
        _ = try await withStdoutOnStderr {
          try await loadParakeetModels(modelsDir: args.modelsDir, locale: args.locale)
        }
      case .serve:
        await serve(args: args)
      case .transcribe(let url):
        let text = try await transcribeWithParakeet(at: url, locale: args.locale, modelsDir: args.modelsDir)
        FileHandle.standardOutput.write(Data((text + "\n").utf8))
      }
      exit(ExitCode.success.rawValue)
    } catch {
      fail(error)
    }
  }
}
