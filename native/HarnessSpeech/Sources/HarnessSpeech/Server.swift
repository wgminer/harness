import AVFoundation
import FluidAudio
import Foundation

/// `--serve`: a long-lived helper that keeps Parakeet loaded between dictations.
///
/// Requests arrive as one JSON object per line on stdin; replies go out the same
/// way on stdout. Every request carries an `id`; replies echo it.
///
///   {"op":"load","id":"…"}                          → {"id","ok":true}
///   {"op":"file","id":"…","path":"/x.wav"}          → {"id","text":"…"}
///   {"op":"start","id":"…","sampleRate":48000}      → (no reply unless it fails)
///     add "partials":true to get {"id","partial":"…"} lines while the take records
///   {"op":"audio","id":"…","pcm":"<base64 f32le>"}  → (no reply)
///   {"op":"finish","id":"…"}                        → {"id","text":"…"}
///   {"op":"cancel","id":"…"}                        → (no reply)
///
/// Failures reply `{"id","error":"…","code":"modelsNotReady"|"failed"}`.
/// The helper exits when stdin closes, so it never outlives Harness.

final class ReplyChannel: @unchecked Sendable {
  private let handle: FileHandle
  private let lock = NSLock()

  init(handle: FileHandle) {
    self.handle = handle
  }

  func send(_ object: [String: Any]) {
    guard var data = try? JSONSerialization.data(withJSONObject: object) else { return }
    data.append(0x0A)
    lock.lock()
    defer { lock.unlock() }
    handle.write(data)
  }

  func fail(_ id: String, _ error: Error) {
    let code = (error as? TranscriptionError).map { $0 == .modelsNotReady ? "modelsNotReady" : "failed" } ?? "failed"
    let message = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    send(["id": id, "error": message, "code": code])
  }
}

extension TranscriptionError: Equatable {
  static func == (lhs: TranscriptionError, rhs: TranscriptionError) -> Bool {
    switch (lhs, rhs) {
    case (.emptyTranscript, .emptyTranscript), (.audioNotReady, .audioNotReady), (.modelsNotReady, .modelsNotReady):
      return true
    case (.failed(let a), .failed(let b)):
      return a == b
    default:
      return false
    }
  }
}

/// One live dictation: resamples mic audio to 16 kHz and feeds the sliding-window recognizer.
final class LiveStream {
  let manager: SlidingWindowAsrManager
  /// Send partial text while recording. The sliding-window recognizer only reports
  /// once per 11 s chunk, so partials re-transcribe the take's audio so far instead.
  let partials: Bool
  /// The take at 16 kHz, kept only when `partials` is on.
  var audio16k: [Float] = []
  var peeking = false
  var lastPeek = Date.distantPast
  private let inputFormat: AVAudioFormat
  private let outputFormat: AVAudioFormat
  private let converter: AVAudioConverter

  init(manager: SlidingWindowAsrManager, sampleRate: Double, partials: Bool) throws {
    guard
      let input = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false),
      let output = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false),
      let converter = AVAudioConverter(from: input, to: output)
    else {
      throw TranscriptionError.failed("Unsupported sample rate: \(sampleRate)")
    }
    self.manager = manager
    self.partials = partials
    self.inputFormat = input
    self.outputFormat = output
    self.converter = converter
  }

  /// One stateful converter per take, so chunk edges don't click or alias.
  func convert(_ samples: [Float]) -> AVAudioPCMBuffer? {
    guard !samples.isEmpty,
          let input = AVAudioPCMBuffer(pcmFormat: inputFormat, frameCapacity: AVAudioFrameCount(samples.count))
    else { return nil }
    input.frameLength = AVAudioFrameCount(samples.count)
    samples.withUnsafeBufferPointer { src in
      input.floatChannelData![0].update(from: src.baseAddress!, count: samples.count)
    }
    let ratio = outputFormat.sampleRate / inputFormat.sampleRate
    let capacity = AVAudioFrameCount(Double(samples.count) * ratio) + 64
    guard let output = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: capacity) else { return nil }
    var consumed = false
    var error: NSError?
    converter.convert(to: output, error: &error) { _, status in
      if consumed {
        status.pointee = .noDataNow
        return nil
      }
      consumed = true
      status.pointee = .haveData
      return input
    }
    return error == nil && output.frameLength > 0 ? output : nil
  }
}

actor SpeechServer {
  private let modelsDir: URL?
  private let locale: Locale
  private let replies: ReplyChannel
  private var models: AsrModels?
  private var batch: AsrManager?
  private var loading: Task<Void, Error>?
  private var streams: [String: LiveStream] = [:]

  init(modelsDir: URL?, locale: Locale, replies: ReplyChannel) {
    self.modelsDir = modelsDir
    self.locale = locale
    self.replies = replies
  }

  /// Load once, then run a short silent pass so the first real take skips graph warm-up.
  func ensureLoaded() async throws {
    if batch != nil { return }
    if let loading {
      return try await loading.value
    }
    guard parakeetModelsExist(modelsDir: modelsDir, locale: locale) else {
      throw TranscriptionError.modelsNotReady
    }
    let task = Task {
      let loaded = try await loadParakeetModels(modelsDir: self.modelsDir, locale: self.locale)
      let manager = AsrManager(config: .default)
      try await manager.loadModels(loaded)
      var state = try TdtDecoderState(decoderLayers: loaded.version.decoderLayers)
      _ = try? await manager.transcribe([Float](repeating: 0, count: 16_000), decoderState: &state)
      self.didLoad(loaded, manager)
    }
    loading = task
    do {
      try await task.value
      loading = nil
    } catch {
      loading = nil
      throw error
    }
  }

  private func didLoad(_ loaded: AsrModels, _ manager: AsrManager) {
    models = loaded
    batch = manager
  }

  func handle(_ request: [String: Any]) async {
    guard let op = request["op"] as? String, let id = request["id"] as? String else { return }
    switch op {
    case "load":
      do {
        try await ensureLoaded()
        replies.send(["id": id, "ok": true])
      } catch {
        replies.fail(id, error)
      }
    case "file":
      let path = request["path"] as? String ?? ""
      Task { await self.transcribeFile(id: id, url: URL(fileURLWithPath: path)) }
    case "start":
      // Handled inline so the take's audio lines, which follow, find the stream.
      let rate = (request["sampleRate"] as? NSNumber)?.doubleValue ?? 48_000
      let partials = request["partials"] as? Bool ?? false
      await startStream(id: id, sampleRate: rate, partials: partials)
    case "audio":
      guard let stream = streams[id],
            let pcm = request["pcm"] as? String,
            let data = Data(base64Encoded: pcm)
      else { return }
      let samples = data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
      if let buffer = stream.convert(samples) {
        await stream.manager.streamAudio(buffer)
        if stream.partials {
          stream.audio16k.append(contentsOf: UnsafeBufferPointer(start: buffer.floatChannelData![0], count: Int(buffer.frameLength)))
          peekIfDue(id: id, stream: stream)
        }
      }
    case "finish":
      guard let stream = streams.removeValue(forKey: id) else {
        replies.send(["id": id, "error": "No live transcript for this take.", "code": "failed"])
        return
      }
      Task { await self.finishStream(id: id, stream: stream) }
    case "cancel":
      if let stream = streams.removeValue(forKey: id) {
        await stream.manager.cancel()
      }
    default:
      replies.send(["id": id, "error": "Unknown op: \(op)", "code": "failed"])
    }
  }

  /// Partials: one in flight, at most every 0.4 s, once there's half a second of audio.
  /// Each covers all the audio so far, so the text never trails the speaker.
  private func peekIfDue(id: String, stream: LiveStream) {
    guard !stream.peeking, stream.audio16k.count >= 8_000, Date().timeIntervalSince(stream.lastPeek) >= 0.4 else { return }
    stream.peeking = true
    stream.lastPeek = Date()
    let samples = stream.audio16k
    Task { await self.peek(id: id, stream: stream, samples: samples) }
  }

  private func peek(id: String, stream: LiveStream, samples: [Float]) async {
    let text = await transcribeSamples(samples)
    stream.peeking = false
    // A partial that lands after finish would race the final text.
    guard streams[id] === stream, let text else { return }
    replies.send(["id": id, "partial": text])
    // Audio that arrived during this pass shouldn't wait for the next audio line.
    if stream.audio16k.count > samples.count {
      peekIfDue(id: id, stream: stream)
    }
  }

  private func transcribeSamples(_ samples: [Float]) async -> String? {
    guard let batch, let models,
          var state = try? TdtDecoderState(decoderLayers: models.version.decoderLayers),
          let result = try? await batch.transcribe(samples, decoderState: &state)
    else { return nil }
    return result.text.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private func startStream(id: String, sampleRate: Double, partials: Bool) async {
    do {
      try await ensureLoaded()
      guard let models else { throw TranscriptionError.modelsNotReady }
      let manager = SlidingWindowAsrManager(config: .streaming)
      try await manager.loadModels(models)
      try await manager.startStreaming(source: .microphone)
      streams[id] = try LiveStream(manager: manager, sampleRate: sampleRate, partials: partials)
    } catch {
      replies.fail(id, error)
    }
  }

  private func finishStream(id: String, stream: LiveStream) async {
    // With partials, the final text is one pass over the whole take, the same way
    // the partials were made, so the last words are covered and corrections stay small.
    if stream.partials {
      await stream.manager.cancel()
      guard let text = await transcribeSamples(stream.audio16k) else {
        replies.send(["id": id, "error": "Could not transcribe the take.", "code": "failed"])
        return
      }
      replies.send(["id": id, "text": text])
      return
    }
    do {
      let text = try await stream.manager.finish().trimmingCharacters(in: .whitespacesAndNewlines)
      replies.send(["id": id, "text": text])
    } catch {
      replies.fail(id, error)
    }
  }

  private func transcribeFile(id: String, url: URL) async {
    do {
      try await ensureLoaded()
      guard let batch, let models else { throw TranscriptionError.modelsNotReady }
      try await ensureAudioFileReady(at: url)
      var state = try TdtDecoderState(decoderLayers: models.version.decoderLayers)
      let result = try await batch.transcribe(url, decoderState: &state)
      replies.send(["id": id, "text": result.text.trimmingCharacters(in: .whitespacesAndNewlines)])
    } catch {
      replies.fail(id, error)
    }
  }
}

/// Runs until stdin closes. CoreML prints to stdout, so replies get their own copy
/// of the original stdout and fd 1 is pointed at stderr for good.
func serve(args: CLIArgs) async -> Never {
  fflush(stdout)
  let replyFd = dup(STDOUT_FILENO)
  dup2(STDERR_FILENO, STDOUT_FILENO)
  let replies = ReplyChannel(handle: FileHandle(fileDescriptor: replyFd, closeOnDealloc: true))
  let server = SpeechServer(modelsDir: args.modelsDir, locale: args.locale, replies: replies)

  do {
    for try await line in FileHandle.standardInput.bytes.lines {
      guard let data = line.data(using: .utf8),
            let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
      else { continue }
      await server.handle(request)
    }
  } catch {
    FileHandle.standardError.write(Data("HarnessSpeech serve: \(error.localizedDescription)\n".utf8))
  }
  exit(ExitCode.success.rawValue)
}
