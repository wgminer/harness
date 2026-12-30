import SwiftUI

/// The tools behind a reply. Lookups are one gray line that opens to its results; tasks added
/// to Todoist leave a receipt; problems say what happened and offer the fix.
struct ToolCallsCardView: View {
    let toolCalls: [ToolCallRecord]
    var onOpenThread: ((String) -> Void)?
    /// Sends a message for "Try again". Nil on older replies, where the moment has passed.
    var onAsk: ((String) -> Void)?
    var onOpenTodoistSettings: (() -> Void)?
    @State private var expanded = false

    private static let stackAnimation = Animation.snappy(duration: 0.3)
    private static let rowTransition = AnyTransition.asymmetric(
        insertion: .opacity.combined(with: .offset(y: 8)),
        removal: .opacity
    )

    static func visible(_ calls: [ToolCallRecord]) -> [ToolCallRecord] {
        calls.filter { !ToolCallOutcome($0).isHidden }
    }

    /// Stable per-position ids so a call that finishes in place keeps its row.
    private var items: [(id: String, call: ToolCallRecord, outcome: ToolCallOutcome)] {
        toolCalls.enumerated().map { index, call in
            ("\(index)-\(call.toolName)", call, ToolCallOutcome(call))
        }
    }

    var body: some View {
        let shown = items.filter { !$0.outcome.isHidden }
        let lookups = shown.filter(\.outcome.canFold)
        let folds = lookups.count >= ToolCallLabels.compressThreshold
        VStack(alignment: .leading, spacing: 4) {
            if folds {
                ToolLine(
                    icon: ToolLine.icon(for: lookups[0].call.toolName),
                    title: ToolCallLabels.summarize(lookups.map(\.call)),
                    isOpen: expanded,
                    onTap: { expanded.toggle() }
                )
            }
            ForEach(shown.filter { !folds || expanded || !$0.outcome.canFold }, id: \.id) { item in
                row(item.call, item.outcome)
                    .padding(.leading, folds && item.outcome.canFold ? 24 : 0)
                    .transition(Self.rowTransition)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .animation(Self.stackAnimation, value: toolCalls)
        .animation(Self.stackAnimation, value: expanded)
    }

    @ViewBuilder
    private func row(_ call: ToolCallRecord, _ outcome: ToolCallOutcome) -> some View {
        if outcome.isReceipt {
            TodoistReceipt(outcome: outcome, tasks: ToolCallOutcome.taskRows(call), action: fixAction(outcome))
                .padding(.vertical, 4)
        } else {
            switch outcome.state {
            case .running:
                ToolLine(icon: nil, title: outcome.title)
            case .stopped:
                ToolLine(icon: "stop.fill", title: outcome.title)
            case .done:
                LookupRow(call: call, title: outcome.title, onOpenThread: onOpenThread)
            case .failed, .partial:
                ToolProblem(outcome: outcome, action: fixAction(outcome))
            }
        }
    }

    private func fixAction(_ outcome: ToolCallOutcome) -> ToolFixButton? {
        switch outcome.fix {
        case .openTodoistSettings:
            return onOpenTodoistSettings.map { ToolFixButton(label: "Open Todoist settings", action: $0) }
        case let .ask(label, message):
            return onAsk.map { ask in ToolFixButton(label: label) { ask(message) } }
        case nil:
            return nil
        }
    }
}

/// One quiet line. Without an icon it shows a spinner: the tool is still running.
private struct ToolLine: View {
    let icon: String?
    let title: String
    var isOpen = false
    var onTap: (() -> Void)?

    static func icon(for toolName: String) -> String {
        switch toolName {
        case "memory_search_conversations": return "magnifyingglass"
        case "web_search": return "globe"
        case "todoist_list_projects", "todoist_list_tasks": return "checklist"
        default: return "checkmark"
        }
    }

    var body: some View {
        if let onTap {
            Button(action: onTap) { label }
                .buttonStyle(.plain)
                .accessibilityValue(isOpen ? "Open" : "Closed")
        } else {
            label.accessibilityElement(children: .combine)
        }
    }

    private var label: some View {
        HStack(spacing: 8) {
            Group {
                if let icon {
                    Image(systemName: icon).font(.footnote)
                } else {
                    ProgressView().controlSize(.mini).tint(HarnessPalette.textMuted)
                }
            }
            .frame(width: 18)
            .accessibilityHidden(true)
            Text(title)
                .font(.subheadline)
                .lineLimit(icon == nil ? 1 : 3)
                .multilineTextAlignment(.leading)
            if onTap != nil {
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.semibold))
                    .rotationEffect(.degrees(isOpen ? 180 : 0))
                    .accessibilityHidden(true)
            }
        }
        .foregroundStyle(HarnessPalette.textMuted)
        .padding(.horizontal, 10)
        .frame(maxWidth: .infinity, minHeight: onTap == nil ? 28 : 44, alignment: .leading)
        .contentShape(Rectangle())
    }
}

/// A lookup that worked: a line, and its results when tapped.
private struct LookupRow: View {
    let call: ToolCallRecord
    let title: String
    let onOpenThread: ((String) -> Void)?
    @State private var isOpen = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        let results = ToolCallOutcome.results(call)
        VStack(alignment: .leading, spacing: 0) {
            ToolLine(
                icon: ToolLine.icon(for: call.toolName),
                title: title,
                isOpen: isOpen,
                onTap: results.isEmpty ? nil : { withAnimation(.snappy(duration: 0.3)) { isOpen.toggle() } }
            )
            if isOpen {
                // Lazy: a Todoist list can hold 200 tasks.
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(results.indices, id: \.self) { resultRow(results[$0]) }
                }
                .padding(.leading, 16)
                .overlay(alignment: .leading) {
                    Rectangle().fill(HarnessPalette.rule).frame(width: 1)
                }
                .padding(.leading, 19)
                .padding(.trailing, 10)
                .transition(.opacity)
            }
        }
    }

    @ViewBuilder
    private func resultRow(_ result: ToolCallOutcome.Result) -> some View {
        switch result.target {
        case let .thread(id) where onOpenThread != nil:
            Button { onOpenThread?(id) } label: { label(result) }
                .buttonStyle(.plain)
        case let .web(url):
            Button { openURL(url) } label: { label(result) }
                .buttonStyle(.plain)
                .accessibilityAddTraits(.isLink)
        default:
            label(result).accessibilityElement(children: .combine)
        }
    }

    private func label(_ result: ToolCallOutcome.Result) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: result.icon)
                .font(.footnote)
                .foregroundStyle(HarnessPalette.textMuted)
                .frame(width: 16)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(result.title)
                    .font(.subheadline)
                    .foregroundStyle(HarnessPalette.text)
                    .lineLimit(2)
                if let detail = result.detail {
                    Text(detail)
                        .font(.footnote)
                        .foregroundStyle(HarnessPalette.textMuted)
                        .lineLimit(2)
                }
            }
            .multilineTextAlignment(.leading)
        }
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
    }
}

/// What was added to Todoist, task by task. Never folds.
private struct TodoistReceipt: View {
    let outcome: ToolCallOutcome
    let tasks: [ToolCallOutcome.TaskRow]
    let action: ToolFixButton?
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                Group {
                    switch outcome.state {
                    case .running: ProgressView().controlSize(.small).tint(HarnessPalette.textMuted)
                    case .done: Image(systemName: "checkmark")
                    case .partial, .failed: Image(systemName: "exclamationmark.circle")
                    case .stopped: Image(systemName: "stop.fill").font(.footnote)
                    }
                }
                .frame(width: 20)
                .accessibilityHidden(true)
                Text(outcome.title)
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(HarnessPalette.textStrong)
            .padding(.horizontal, 16)
            .padding(.vertical, 13)
            .accessibilityElement(children: .combine)

            ForEach(tasks.indices, id: \.self) { index in
                divider
                taskRow(tasks[index])
            }
            if let action {
                divider
                action.padding(12)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(
            RoundedRectangle(cornerRadius: HarnessCorners.card, style: .continuous)
                .strokeBorder(HarnessPalette.hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: HarnessCorners.card, style: .continuous))
    }

    private var divider: some View {
        Rectangle().fill(HarnessPalette.hairline).frame(height: 1)
    }

    @ViewBuilder
    private func taskRow(_ task: ToolCallOutcome.TaskRow) -> some View {
        if let url = task.url {
            Button { openURL(url) } label: { label(task) }
                .buttonStyle(.plain)
                .accessibilityHint("Opens in Todoist")
        } else {
            label(task).accessibilityElement(children: .combine)
        }
    }

    private func label(_ task: ToolCallOutcome.TaskRow) -> some View {
        HStack(spacing: 10) {
            Image(systemName: task.state == .notAdded ? "exclamationmark.circle" : "circle")
                .foregroundStyle(task.state == .waiting ? HarnessPalette.textFaint : HarnessPalette.textMuted)
                .frame(width: 20)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(task.title)
                    .font(.subheadline)
                    .foregroundStyle(task.state == .added ? HarnessPalette.text : HarnessPalette.textMuted)
                if let detail = task.detail {
                    Text(detail).font(.footnote).foregroundStyle(HarnessPalette.textMuted)
                }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            if task.url != nil {
                Image(systemName: "arrow.up.right")
                    .font(.caption)
                    .foregroundStyle(HarnessPalette.textMuted)
                    .accessibilityHidden(true)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }
}

private struct ToolProblem: View {
    let outcome: ToolCallOutcome
    let action: ToolFixButton?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "exclamationmark.circle")
                .font(.subheadline)
                .foregroundStyle(HarnessPalette.textStrong)
                .frame(width: 18)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(outcome.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(HarnessPalette.textStrong)
                if let detail = outcome.detail {
                    Text(detail)
                        .font(.subheadline)
                        .foregroundStyle(HarnessPalette.textMuted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let action { action.padding(.top, 8) }
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct ToolFixButton: View {
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(label)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(HarnessPalette.textStrong)
                .padding(.horizontal, 16)
                .frame(minHeight: 44)
                .background(HarnessPalette.control, in: Capsule())
        }
        .buttonStyle(.plain)
    }
}

/// Todoist's settings on their own, opened from a chat that needs them.
struct TodoistSettingsSheet: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form { TodoistSettingsSection() }
                .harnessListBackground()
                .navigationTitle("Settings")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                    }
                }
        }
        .presentationDetents([.medium, .large])
    }
}

#if DEBUG
#Preview("Tool Calls") {
    ScrollView {
        VStack(spacing: 20) {
            ForEach(ToolCallSamples.all.indices, id: \.self) {
                ToolCallsCardView(toolCalls: ToolCallSamples.all[$0], onAsk: { _ in }, onOpenTodoistSettings: {})
            }
        }
        .padding(12)
    }
    .background(HarnessPalette.background)
}

enum ToolCallSamples {
    private static let created: [[String: Any]] = [
        ["id": "1", "content": "Call the plumber", "due": ["date": "2026-12-31"]],
        ["id": "2", "content": "Send Sam the lease", "due": ["date": "2027-01-01T14:00:00"]],
    ]
    private static let filter: [String: Any] = ["content": "Order a new filter"]

    static let all: [[ToolCallRecord]] = [
        [ToolCallRecord(toolName: "todoist_add_tasks", payload: ["tasks": created + [filter]], isRunning: true)],
        [ToolCallRecord(toolName: "web_search", payload: ["query": "ferry New Year’s Day"], isRunning: true)],
        [ToolCallRecord(toolName: "web_search", payload: ["query": "ferry", "error": "The request timed out."])],
        [ToolCallRecord(toolName: "web_search", payload: ["stopped": true])],
        [ToolCallRecord(toolName: "todoist_add_tasks", payload: [
            "error": "Todoist rejected the API token. Check it in Settings.",
        ])],
        [
            ToolCallRecord(toolName: "todoist_list_projects", payload: ["projects": [["id": "9", "name": "Home"]]]),
            ToolCallRecord(toolName: "web_search", payload: ["results": [["title": "Sailings", "url": "https://ferry.example/a"]]]),
            ToolCallRecord(toolName: "todoist_add_tasks", payload: ["created": created + [filter]]),
        ],
        [ToolCallRecord(toolName: "todoist_add_tasks", payload: [
            "created": created,
            "failed": [["content": "Order a new filter", "error": "Todoist error (400): Invalid date"]],
        ])],
        [ToolCallRecord(toolName: "todoist_add_tasks", payload: [
            "created": [created[0]], "unconfirmed": [created[1]], "notAdded": [filter], "stopped": true,
        ])],
    ]
}
#endif
