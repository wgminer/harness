import SwiftUI

/// Settings row that opens the diagnostics log; shows how many events are waiting.
struct DiagnosticsSettingsSection: View {
    @State private var eventCount = 0

    var body: some View {
        Section {
            NavigationLink {
                DiagnosticsView()
            } label: {
                HStack {
                    Text("Freezes and crashes")
                    Spacer()
                    if eventCount > 0 {
                        Text("\(eventCount)")
                            .foregroundStyle(.secondary)
                    }
                }
            }
        } header: {
            Text("Diagnostics")
        }
        .onAppear { eventCount = DiagnosticsLog.loadEvents().count }
    }
}

/// Every logged hang, unclean exit, and system report, newest first.
struct DiagnosticsView: View {
    @State private var events: [DiagnosticsEvent] = []
    @State private var shareText: ShareableText?
    @State private var showClearConfirm = false

    var body: some View {
        List {
            if events.isEmpty {
                Text("Nothing logged. Freezes over a second, crashes, and sessions that end while the app is open show up here.")
                    .foregroundStyle(.secondary)
            } else {
                ForEach(events.reversed()) { event in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(title(for: event.kind))
                                .font(.body.weight(.medium))
                            Spacer()
                            Text(event.at.formatted(date: .abbreviated, time: .standard))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Text(event.activity)
                            .font(.subheadline.monospaced())
                            .foregroundStyle(HarnessPalette.text)
                        if let detail = event.detail, !detail.isEmpty {
                            Text(detail)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .textSelection(.enabled)
                        }
                    }
                    .padding(.vertical, 2)
                }
            }
        }
        .harnessListBackground()
        .navigationTitle("Diagnostics")
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button {
                    shareText = ShareableText(text: DiagnosticsLog.exportText())
                } label: {
                    Image(systemName: "square.and.arrow.up")
                }
                .accessibilityLabel("Share log")
                .disabled(events.isEmpty)

                Button {
                    showClearConfirm = true
                } label: {
                    Image(systemName: "trash")
                }
                .accessibilityLabel("Clear log")
                .disabled(events.isEmpty)
            }
        }
        .confirmationDialog("Clear the diagnostics log?", isPresented: $showClearConfirm, titleVisibility: .visible) {
            Button("Clear", role: .destructive) {
                DiagnosticsLog.clear()
                events = []
            }
        }
        .sheet(item: $shareText) { item in
            ActivityShareSheet(items: [item.text])
        }
        .onAppear { events = DiagnosticsLog.loadEvents() }
    }

    private func title(for kind: DiagnosticsEvent.Kind) -> String {
        switch kind {
        case .hang: return "Freeze"
        case .uncleanExit: return "Ended while open"
        case .systemReport: return "System report"
        case .saveFailed: return "Save failed"
        }
    }
}

private struct ShareableText: Identifiable {
    let text: String
    var id: Int { text.hashValue }
}
