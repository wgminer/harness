import Foundation
import MetricKit

/// Pings the main thread from a background thread and logs any stall longer than `threshold`,
/// with the breadcrumb that was current when it started. Catches freezes the user would
/// otherwise only describe as "it locked up".
final class HangWatchdog {
    static let shared = HangWatchdog()

    /// Long enough to skip ordinary layout hitches; short enough to catch a freeze someone feels.
    static let threshold: TimeInterval = 1.0
    private static let pollInterval: TimeInterval = 0.25

    private let queue = DispatchQueue(label: "com.harness.mobile.hang-watchdog", qos: .utility)
    private var timer: DispatchSourceTimer?
    private var pingSentAt: Date?
    private var stallActivity: String?
    private var stallReported = false
    private var lastTickAt: Date?

    private init() {}

    func start() {
        queue.async { [self] in
            guard timer == nil else { return }
            let source = DispatchSource.makeTimerSource(queue: queue)
            source.schedule(deadline: .now() + Self.pollInterval, repeating: Self.pollInterval)
            source.setEventHandler { [weak self] in self?.tick() }
            timer = source
            source.resume()
        }
    }

    /// Runs on `queue`.
    private func tick() {
        let now = Date()
        // A late tick means the whole process was suspended (backgrounded), not the main thread
        // alone. Drop the outstanding ping so the resume is not logged as a hang.
        if let lastTickAt, now.timeIntervalSince(lastTickAt) > Self.pollInterval * 4 {
            pingSentAt = nil
        }
        lastTickAt = now
        guard let sentAt = pingSentAt else {
            pingSentAt = now
            stallActivity = DiagnosticsLog.activity
            stallReported = false
            DispatchQueue.main.async { [weak self] in
                self?.queue.async { self?.pong() }
            }
            return
        }
        let stalled = now.timeIntervalSince(sentAt)
        if stalled >= Self.threshold, !stallReported {
            // Mark it once so a force-quit mid-hang still leaves the activity in the session marker.
            stallReported = true
            DiagnosticsLog.mark("hang during \(stallActivity ?? "unknown")")
        }
    }

    /// Runs on `queue` once the main thread has answered.
    private func pong() {
        guard let sentAt = pingSentAt else { return }
        let stalled = Date().timeIntervalSince(sentAt)
        if stalled >= Self.threshold {
            DiagnosticsLog.record(
                .hang,
                detail: String(format: "Main thread blocked %.1fs. Trail: %@", stalled, DiagnosticsLog.trail),
                activity: stallActivity
            )
        }
        pingSentAt = nil
    }
}

/// Receives crash and hang reports (with stacks) that iOS delivers through MetricKit,
/// usually on the launch after the crash. Saves the raw JSON and logs a one-line summary.
final class MetricKitReceiver: NSObject, MXMetricManagerSubscriber {
    static let shared = MetricKitReceiver()

    func start() {
        MXMetricManager.shared.add(self)
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        for payload in payloads {
            let stamp = Int(payload.timeStampEnd.timeIntervalSince1970)
            DiagnosticsLog.saveReport(payload.jsonRepresentation(), name: "diagnostic-\(stamp).json")
            var parts: [String] = []
            if let crashes = payload.crashDiagnostics, !crashes.isEmpty {
                let reasons = crashes.map { crash in
                    [crash.exceptionType.map { "exception \($0)" }, crash.signal.map { "signal \($0)" }, crash.terminationReason]
                        .compactMap { $0 }
                        .joined(separator: ", ")
                }
                parts.append("\(crashes.count) crash(es): \(reasons.joined(separator: "; "))")
            }
            if let hangs = payload.hangDiagnostics, !hangs.isEmpty {
                let durations = hangs.map { $0.hangDuration.formatted() }
                parts.append("\(hangs.count) hang(s): \(durations.joined(separator: ", "))")
            }
            guard !parts.isEmpty else { continue }
            DiagnosticsLog.record(
                .systemReport,
                detail: parts.joined(separator: ". ") + ". Full report: diagnostics/reports/diagnostic-\(stamp).json",
                activity: "previous session"
            )
        }
    }
}
