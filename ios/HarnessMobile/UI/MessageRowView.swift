import SwiftUI
import UIKit
import ImageIO

struct MessageRowView: View, Equatable {
    let message: MessageRecord
    var localDataDir: URL?
    var isStreaming = false
    var onOpenThread: ((String) -> Void)?
    /// Sends a message from a "Try again" button. Only the newest reply offers one.
    var onAsk: ((String) -> Void)?
    @State private var isExpanded = false
    @State private var attachmentImages: [UIImage] = []

    static func == (lhs: MessageRowView, rhs: MessageRowView) -> Bool {
        lhs.message == rhs.message
            && lhs.isStreaming == rhs.isStreaming
            && lhs.localDataDir == rhs.localDataDir
            && (lhs.onAsk == nil) == (rhs.onAsk == nil)
    }

    var body: some View {
        Group {
            switch message.messageRole {
            case .assistant:
                AssistantMessageView(
                    content: ChatDisplayText.forDisplay(ChatTemporalContext.stripSentAtPrefix(message.content)),
                    isStreaming: isStreaming,
                    toolCalls: message.toolCalls ?? [],
                    onOpenThread: onOpenThread,
                    onAsk: onAsk
                )
            case .user:
                UserMessageCard(
                    content: message.content,
                    attachmentImages: attachmentImages,
                    isExpanded: $isExpanded
                )
            case .system:
                AssistantMessageView(
                    content: message.content,
                    isStreaming: isStreaming,
                    toolCalls: message.toolCalls ?? [],
                    onOpenThread: onOpenThread
                )
            }
        }
        .task(id: attachmentCacheKey) {
            attachmentImages = await Self.loadAttachmentImages(
                message: message,
                localDataDir: localDataDir
            )
        }
    }

    private var attachmentCacheKey: String {
        guard let attachments = message.attachments, !attachments.isEmpty else { return message.id }
        let paths = attachments.map(\.relativePath).joined(separator: "|")
        return "\(message.id):\(paths)"
    }

    private static func loadAttachmentImages(message: MessageRecord, localDataDir: URL?) async -> [UIImage] {
        guard let localDataDir, let attachments = message.attachments, !attachments.isEmpty else {
            return []
        }
        let paths = attachments.compactMap { attachment -> String? in
            guard attachment.mimeType.hasPrefix("image/") else { return nil }
            return LocalDataLayout.fileURL(in: localDataDir, relativePath: attachment.relativePath).path
        }
        // Match UserMessageCard thumbnail frame (160pt); scale for screen density.
        let maxPixelSize = Int(160 * UIScreen.main.scale)
        return await Task.detached(priority: .utility) {
            paths.compactMap { Self.downsampledImage(atPath: $0, maxPixelSize: maxPixelSize) }
        }.value
    }

    private static func downsampledImage(atPath path: String, maxPixelSize: Int) -> UIImage? {
        let url = URL(fileURLWithPath: path)
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else {
            return UIImage(contentsOfFile: path)
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ]
        guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            return UIImage(contentsOfFile: path)
        }
        return UIImage(cgImage: cgImage)
    }
}

struct ReplyingIndicatorView: View {
    var body: some View {
        HStack(spacing: 8) {
            ProgressView()
                .controlSize(.small)
                .tint(HarnessPalette.textFaint)
            Text("Replying…")
                .font(.body)
                .foregroundStyle(HarnessPalette.textFaint)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct AssistantMessageView: View {
    let content: String
    var isStreaming = false
    var toolCalls: [ToolCallRecord]
    var onOpenThread: ((String) -> Void)?
    var onAsk: ((String) -> Void)?
    @State private var showTodoistSettings = false

    var body: some View {
        let shownCalls = ToolCallsCardView.visible(toolCalls)
        VStack(alignment: .leading, spacing: 6) {
            if !shownCalls.isEmpty {
                ToolCallsCardView(
                    toolCalls: shownCalls,
                    onOpenThread: onOpenThread,
                    onAsk: onAsk,
                    onOpenTodoistSettings: { showTodoistSettings = true }
                )
                .transition(.opacity.combined(with: .offset(y: 8)))
            }
            if isStreaming, content.isEmpty, !shownCalls.contains(where: \.isRunning) {
                ReplyingIndicatorView()
                    .padding(.horizontal, 10)
            } else if !content.isEmpty || isStreaming {
                Group {
                    if isStreaming {
                        StreamingMarkdownView(content: content)
                            .equatable()
                    } else if !UserMessageCard.looksLikeMarkdown(content) {
                        Text(content)
                            .assistantProseStyle()
                            .foregroundStyle(HarnessPalette.text)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                    } else {
                        HarnessMarkdownView(content: content, isStreaming: false, assistantProse: true)
                    }
                }
                // Replies have no card, so they step in from the edge on their own.
                .padding(.horizontal, 10)
                .environment(\.openURL, OpenURLAction { url in
                    if url == SystemPromptSettings.todoistSettingsURL {
                        showTodoistSettings = true
                        return .handled
                    }
                    if let ref = ConversationSearch.parseLibraryHref(url.absoluteString)
                        ?? ConversationSearch.parseLibraryHref(url.path),
                       ref.target == .conversation
                    {
                        onOpenThread?(ref.id)
                        return .handled
                    }
                    return .systemAction
                })
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .animation(.snappy(duration: 0.3), value: shownCalls.isEmpty)
        .sheet(isPresented: $showTodoistSettings) { TodoistSettingsSheet() }
    }
}

struct UserMessageCard: View {
    let content: String
    var attachmentImages: [UIImage] = []
    @Binding var isExpanded: Bool

    /// Rendered height of the full body; overflow is measured, never guessed from length.
    @State private var naturalBodyHeight: CGFloat = 0

    private static let collapsedLineLimit = 5
    /// ~1.45 line height for sans body; matches the markdown theme's non-prose spacing.
    static var bodyLineSpacing: CGFloat {
        UIFont.preferredFont(forTextStyle: .body).pointSize * 0.22
    }
    /// Height of `collapsedLineLimit` body lines at the current Dynamic Type size.
    static var collapsedBodyHeight: CGFloat {
        let lines = CGFloat(collapsedLineLimit)
        let lineHeight = UIFont.preferredFont(forTextStyle: .body).lineHeight
        return ceil(lines * lineHeight + (lines - 1) * bodyLineSpacing)
    }

    static func looksLikeMarkdown(_ content: String) -> Bool {
        content.contains("```")
            || content.contains("**")
            || content.contains("](")
            || content.contains("\n- ")
            || content.contains("\n* ")
            || content.hasPrefix("#")
            || content.contains("\n#")
    }

    private var isOverflowing: Bool {
        naturalBodyHeight > Self.collapsedBodyHeight + 1
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !attachmentImages.isEmpty {
                attachmentStrip
            }

            if !content.isEmpty {
                ZStack(alignment: .bottom) {
                    // Clip by height instead of lineLimit so markdown blocks clamp too.
                    userBody
                        .fixedSize(horizontal: false, vertical: true)
                        .onGeometryChange(for: CGFloat.self) { proxy in
                            proxy.size.height
                        } action: { height in
                            naturalBodyHeight = height
                        }
                        .frame(
                            maxWidth: .infinity,
                            maxHeight: isExpanded ? nil : Self.collapsedBodyHeight,
                            alignment: .topLeading
                        )
                        .clipped()

                    if !isExpanded && isOverflowing {
                        LinearGradient(
                            colors: [
                                HarnessPalette.surface.opacity(0),
                                HarnessPalette.surface,
                            ],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                        .frame(height: 38)
                        .allowsHitTesting(false)
                    }
                }

                if isOverflowing {
                    Button(isExpanded ? "Show less" : "Show more") {
                        setExpanded(!isExpanded)
                    }
                    .font(.caption)
                    .buttonStyle(.plain)
                    .foregroundStyle(HarnessPalette.textMuted)
                }
            }
        }
        .userMessageCardSurface()
        .onTapGesture {
            guard !isExpanded && isOverflowing else { return }
            setExpanded(true)
        }
        .onChange(of: content) { _, _ in
            if isExpanded { isExpanded = false }
        }
    }

    private var attachmentStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(Array(attachmentImages.enumerated()), id: \.offset) { _, image in
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                        .frame(width: 160, height: 160)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
            }
        }
    }

    @ViewBuilder
    private var userBody: some View {
        if Self.looksLikeMarkdown(content) {
            HarnessMarkdownView(content: content)
        } else {
            Text(content)
                .userMessageTextStyle()
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
        }
    }

    private func setExpanded(_ expanded: Bool) {
        guard isExpanded != expanded else { return }
        withAnimation(.easeInOut(duration: 0.2)) {
            isExpanded = expanded
        }
    }
}

/// The look of a user message, shared with the review screen's transcript.
extension View {
    func userMessageCardSurface() -> some View {
        let shape = RoundedRectangle(cornerRadius: HarnessCorners.card, style: .continuous)
        return padding(.horizontal, 20)
            .padding(.vertical, 16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(HarnessPalette.surface)
            .clipShape(shape)
            .contentShape(shape)
    }

    func userMessageTextStyle() -> some View {
        font(.body)
            .lineSpacing(UserMessageCard.bodyLineSpacing)
            .foregroundStyle(HarnessPalette.text)
    }
}

#Preview("Message Rows") {
    ScrollView {
        LazyVStack(alignment: .leading, spacing: 16) {
            MessageRowView(
                message: MessageRecord(
                    role: "assistant",
                    content: "It is 3:10 PM in Tokyo.",
                    timestamp: nil,
                    model: OpenAIModel.chat,
                    toolCalls: [
                        ToolCallRecord(toolName: "get_datetime", payload: ["timezone": "Asia/Tokyo"]),
                    ]
                )
            )
            MessageRowView(
                message: MessageRecord(
                    role: "user",
                    content: "Remind me to ship the iOS tasks view.",
                    timestamp: nil,
                    model: nil
                )
            )
            MessageRowView(
                message: MessageRecord(
                    role: "user",
                    content: """
                    This is a longer dictation that should clamp to five lines when collapsed. \
                    Tapping the card expands it so the rest stays readable. \
                    Keep packing: rain jacket, walking shoes, charger, notebook, and the gift for Alex. \
                    Also remind me to ping the team about the waveform polish before the TestFlight cut.
                    """,
                    timestamp: nil,
                    model: nil
                )
            )
        }
        .padding(16)
    }
    .background(HarnessPalette.background)
}
