import SwiftUI

struct ToolCallsCardView: View {
    let toolCalls: [ToolCallRecord]
    var onOpenThread: ((String) -> Void)?
    @State private var expanded = false

    private static let stackAnimation = Animation.snappy(duration: 0.3)
    private static let rowTransition = AnyTransition.asymmetric(
        insertion: .opacity.combined(with: .offset(y: 8)),
        removal: .opacity
    )

    private var canCompress: Bool {
        items.filter(\.outcome.canFold).count >= ToolCallLabels.compressThreshold
    }

    private var compressed: Bool {
        canCompress && !expanded
    }

    /// Stable per-position ids so a call that finishes in place keeps its row.
    private var items: [(id: String, call: ToolCallRecord, outcome: ToolCallOutcome)] {
        toolCalls.enumerated().map { index, call in
            ("\(index)-\(call.toolName)", call, ToolCallOutcome(call))
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if canCompress {
                summaryRow(
                    label: compressed
                        ? ToolCallLabels.summarize(items.filter(\.outcome.canFold).map(\.call))
                        : "Hide",
                    chevron: compressed ? "chevron.down" : "chevron.up",
                    expanded: !compressed,
                    action: { withAnimation(Self.stackAnimation) { expanded.toggle() } }
                )
            }
            ForEach(items.filter { !compressed || !$0.outcome.canFold }, id: \.id) { item in
                toolRow(item.call, outcome: item.outcome)
                    .transition(Self.rowTransition)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(
            RoundedRectangle(cornerRadius: HarnessCorners.card, style: .continuous)
                .strokeBorder(HarnessPalette.hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: HarnessCorners.card, style: .continuous))
        .animation(Self.stackAnimation, value: toolCalls.count)
        .animation(Self.stackAnimation, value: compressed)
    }

    private func summaryRow(label: String, chevron: String, expanded: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: "checkmark")
                    .font(.caption)
                    .foregroundStyle(HarnessPalette.textMuted)
                Text(label)
                    .font(.subheadline)
                    .foregroundStyle(HarnessPalette.text)
                    .contentTransition(.numericText())
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: chevron)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(HarnessPalette.textMuted)
            }
            .padding(.vertical, 4)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(expanded ? "Hide tool actions" : "Show tool actions")
    }

    @ViewBuilder
    private func toolRow(_ call: ToolCallRecord, outcome: ToolCallOutcome) -> some View {
        if call.toolName == "memory_search_conversations", outcome.state == .done {
            let hits = MemorySearchHit.array(from: call.payloadDictionary)
            if !hits.isEmpty {
                searchToolRow(hits: hits)
            } else {
                defaultToolRow(outcome)
            }
        } else {
            defaultToolRow(outcome)
        }
    }

    private func searchToolRow(hits: [MemorySearchHit]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "checkmark")
                    .font(.caption)
                    .foregroundStyle(HarnessPalette.textMuted)
                Text(ToolCallLabels.label(for: "memory_search_conversations"))
                    .font(.subheadline)
                    .foregroundStyle(HarnessPalette.textMuted)
            }
            ForEach(hits, id: \.id) { hit in searchHitRow(hit) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func defaultToolRow(_ outcome: ToolCallOutcome) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            stateIcon(outcome.state)
            VStack(alignment: .leading, spacing: 2) {
                Text(outcome.title)
                    .font(.subheadline)
                    .foregroundStyle(HarnessPalette.text)
                if let detail = outcome.detail {
                    Text(detail)
                        .font(.caption)
                        .foregroundStyle(HarnessPalette.textMuted)
                        .lineLimit(outcome.state == .running ? 1 : nil)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func stateIcon(_ state: ToolCallOutcome.State) -> some View {
        switch state {
        case .running:
            ProgressView()
                .controlSize(.mini)
                .tint(HarnessPalette.textMuted)
                // A spinner has no baseline of its own; sit it on the title's.
                .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
                .accessibilityHidden(true)
        case .done:
            stateSymbol("checkmark", HarnessPalette.textMuted)
        case .partial, .failed:
            stateSymbol("exclamationmark.circle", HarnessPalette.textStrong)
        case .stopped:
            stateSymbol("stop.circle", HarnessPalette.textMuted)
        }
    }

    private func stateSymbol(_ name: String, _ color: Color) -> some View {
        Image(systemName: name)
            .font(.caption)
            .foregroundStyle(color)
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private func searchHitRow(_ hit: MemorySearchHit) -> some View {
        let snippet = hit.excerpts?.first ?? hit.snippet ?? ""
        let canOpen = (hit.kind == .chat || hit.kind == .dictation) && onOpenThread != nil

        if canOpen, let onOpenThread {
            Button {
                onOpenThread(hit.id)
            } label: {
                searchHitLabel(hit: hit, snippet: snippet)
            }
            .buttonStyle(.plain)
        } else {
            searchHitLabel(hit: hit, snippet: snippet)
        }
    }

    private func searchHitLabel(hit: MemorySearchHit, snippet: String) -> some View {
        let kind: String = {
            switch hit.kind {
            case .dictation: return "Dictation"
            case .note: return "Note"
            case .image: return "Image"
            case .chat: return "Chat"
            }
        }()
        return HStack(alignment: .top, spacing: 12) {
            Image(systemName: iconName(for: hit.kind))
                .font(.body)
                .foregroundStyle(HarnessPalette.textMuted)
                .padding(.top, 2)
            VStack(alignment: .leading, spacing: 2) {
                Text(hit.title).font(.body.weight(.medium)).lineLimit(1)
                Text(snippet.isEmpty ? kind : "\(kind) · \(snippet)")
                    .font(.caption)
                    .foregroundStyle(HarnessPalette.textMuted)
                    .lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(HarnessPalette.surface)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func iconName(for kind: SearchResultKind) -> String {
        switch kind {
        case .dictation: return "mic.fill"
        case .note: return "note.text"
        case .image: return "photo"
        case .chat: return "message"
        }
    }

}

#Preview("Tool Calls") {
    let task = { (name: String) in ["content": name] }
    let samples: [[ToolCallRecord]] = [
        [ToolCallRecord(toolName: "web_search", payload: ["query": "Tokyo weather"], isRunning: true)],
        [ToolCallRecord(toolName: "web_search", payload: ["query": "Tokyo weather", "error": "The request timed out."])],
        [ToolCallRecord(toolName: "web_search", payload: ["query": "Tokyo weather", "stopped": true])],
        [
            ToolCallRecord(toolName: "todoist_list_projects", payload: ["projects": [Any]()]),
            ToolCallRecord(toolName: "web_search", payload: ["results": [Any]()]),
            ToolCallRecord(toolName: "todoist_add_tasks", payload: ["created": [task("Call Sam"), task("Buy milk")]]),
        ],
        [ToolCallRecord(toolName: "todoist_add_tasks", payload: [
            "created": [task("Call Sam")],
            "failed": [["content": "Buy milk", "error": "Todoist error (400): Invalid date"]],
        ])],
        [ToolCallRecord(toolName: "todoist_add_tasks", payload: [
            "created": [task("Call Sam")], "unconfirmed": [task("Buy milk")], "notAdded": [task("Pay rent")],
            "stopped": true,
        ])],
    ]
    return ScrollView {
        VStack(spacing: 12) {
            ForEach(samples.indices, id: \.self) { ToolCallsCardView(toolCalls: samples[$0]) }
        }
        .padding()
    }
    .background(HarnessPalette.background)
}
