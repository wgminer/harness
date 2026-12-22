import Foundation

/// One line in the diagnostics log: a hang, a crash report, or a session that ended while in use.
struct DiagnosticsEvent: Codable, Identifiable, Equatable {
    enum Kind: String, Codable {
        /// The main thread stopped responding for longer than `HangWatchdog.threshold`.
        case hang
        /// The previous session ended while the app was in the foreground: a crash, a watchdog
        /// kill, or a force-quit of a frozen app.
        case uncleanExit
        /// A crash or hang report delivered by MetricKit (usually on the next launch).
        case systemReport
        /// A conversation or message write failed after the screen already showed the change.
        case saveFailed
    }

    var id: String { "\(kind.rawValue)-\(at.timeIntervalSince1970)" }
    let kind: Kind
    let at: Date
    /// What the app was doing at the time (the latest breadcrumb).
    let activity: String
    let detail: String?
}

/// Small on-device log for chasing freezes and crashes during development.
///
/// Lives in `Documents/diagnostics/` so it is reachable from the Files app and Finder
/// (`UIFileSharingEnabled`). All file writes run on a private serial queue; callers on the
/// main thread never wait on disk.
enum DiagnosticsLog {
    static let maxEvents = 200

    private static let queue = DispatchQueue(label: "com.harness.mobile.diagnostics", qos: .utility)
    private static let lock = NSLock()
    private static var currentActivity = "launch"
    private static var recentActivities: [String] = []
    private static let recentActivityLimit = 12

    static var directory: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("diagnostics", isDirectory: true)
    }

    static var eventsURL: URL { directory.appendingPathComponent("events.jsonl") }
    static var reportsDirectory: URL { directory.appendingPathComponent("reports", isDirectory: true) }
    private static var sessionMarkerURL: URL { directory.appendingPathComponent("session.json") }

    // MARK: - Breadcrumbs

    /// Records what the app is doing now. Cheap enough to call on every phase change; the
    /// hang watchdog and the session marker read the latest one.
    static func mark(_ activity: String) {
        lock.lock()
        currentActivity = activity
        recentActivities.append(activity)
        if recentActivities.count > recentActivityLimit {
            recentActivities.removeFirst(recentActivities.count - recentActivityLimit)
        }
        lock.unlock()
        queue.async { writeSessionMarker(foreground: nil) }
    }

    static var activity: String {
        lock.lock()
        defer { lock.unlock() }
        return currentActivity
    }

    /// The last few breadcrumbs, oldest first, joined for a log line.
    static var trail: String {
        lock.lock()
        defer { lock.unlock() }
        return recentActivities.joined(separator: " > ")
    }

    // MARK: - Events

    static func record(_ kind: DiagnosticsEvent.Kind, detail: String? = nil, activity: String? = nil) {
        let event = DiagnosticsEvent(
            kind: kind,
            at: Date(),
            activity: activity ?? Self.activity,
            detail: detail
        )
        queue.async { append(event) }
    }

    static func loadEvents() -> [DiagnosticsEvent] {
        queue.sync { readEvents() }
    }

    static func clear() {
        queue.sync {
            try? FileManager.default.removeItem(at: eventsURL)
            try? FileManager.default.removeItem(at: reportsDirectory)
        }
    }

    /// Plain-text export of every event, newest first, for sharing.
    static func exportText() -> String {
        let formatter = ISO8601DateFormatter()
        let lines = loadEvents().reversed().map { event in
            var line = "\(formatter.string(from: event.at))  \(event.kind.rawValue)  [\(event.activity)]"
            if let detail = event.detail, !detail.isEmpty { line += "  \(detail)" }
            return line
        }
        return lines.isEmpty ? "No diagnostics recorded." : lines.joined(separator: "\n")
    }

    private static func append(_ event: DiagnosticsEvent) {
        var events = readEvents()
        events.append(event)
        if events.count > maxEvents {
            events.removeFirst(events.count - maxEvents)
        }
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .millisecondsSince1970
        let lines = events.compactMap { try? encoder.encode($0) }
            .compactMap { String(data: $0, encoding: .utf8) }
        ensureDirectory()
        try? (lines.joined(separator: "\n") + "\n").data(using: .utf8)?.write(to: eventsURL, options: .atomic)
    }

    private static func readEvents() -> [DiagnosticsEvent] {
        guard let data = try? Data(contentsOf: eventsURL),
              let text = String(data: data, encoding: .utf8) else { return [] }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        return text.split(separator: "\n").compactMap { line in
            try? decoder.decode(DiagnosticsEvent.self, from: Data(line.utf8))
        }
    }

    private static func ensureDirectory() {
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    // MARK: - Session marker

    private struct SessionMarker: Codable {
        var foreground: Bool
        var activity: String
        var trail: String
        var updatedAt: Date
    }

    private static var lastForeground = true

    /// Call when the scene goes active or background. A marker left saying "foreground" at the
    /// next launch means the process died while the user was looking at it.
    static func setForeground(_ foreground: Bool) {
        queue.async { writeSessionMarker(foreground: foreground) }
    }

    /// Call once at launch, before the first `mark`. Logs an `uncleanExit` if the previous
    /// session ended in the foreground, then starts a fresh marker.
    static func beginSession() {
        queue.sync {
            if let data = try? Data(contentsOf: sessionMarkerURL),
               let marker = try? JSONDecoder().decode(SessionMarker.self, from: data),
               marker.foreground {
                append(DiagnosticsEvent(
                    kind: .uncleanExit,
                    at: marker.updatedAt,
                    activity: marker.activity,
                    detail: "Ended while open. Trail: \(marker.trail)"
                ))
            }
            lastForeground = true
            writeSessionMarker(foreground: true)
        }
    }

    /// Runs on `queue`.
    private static func writeSessionMarker(foreground: Bool?) {
        if let foreground { lastForeground = foreground }
        let marker = SessionMarker(
            foreground: lastForeground,
            activity: activity,
            trail: trail,
            updatedAt: Date()
        )
        ensureDirectory()
        if let data = try? JSONEncoder().encode(marker) {
            try? data.write(to: sessionMarkerURL, options: .atomic)
        }
    }

    // MARK: - System reports

    /// Saves a raw MetricKit payload next to the log so it can be pulled off the device.
    static func saveReport(_ data: Data, name: String) {
        queue.async {
            try? FileManager.default.createDirectory(at: reportsDirectory, withIntermediateDirectories: true)
            try? data.write(to: reportsDirectory.appendingPathComponent(name), options: .atomic)
        }
    }
}
