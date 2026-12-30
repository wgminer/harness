import SwiftUI

/// Windowing for the home conversation list — matches desktop sidebar More controls.
enum ConversationListWindow {
    /// Matches desktop `SIDEBAR_PAGE_SIZE` (initial window and each More click).
    static let pageSize = 25

    static func visibleItems<T>(_ items: [T], limit: Int, searching: Bool) -> [T] {
        if searching { return items }
        guard limit >= 0 else { return [] }
        return Array(items.prefix(limit))
    }

    static func showsMoreControl(totalCount: Int, visibleCount: Int, searching: Bool) -> Bool {
        !searching && visibleCount < totalCount
    }

    static func nextLimit(current: Int, totalCount: Int) -> Int {
        min(totalCount, max(current, 0) + pageSize)
    }
}

struct ConversationListView: View {
    /// Not `@ObservedObject` — observing `AppModel` rebuilds the list on chat route / sync chrome changes.
    let app: AppModel
    @ObservedObject private var store: ConversationStore
    let onSelect: (String) -> Void
    let onClose: () -> Void

    @State private var createError: String?
    @State private var showNewPromptSheet = false
    @State private var dictateAfterNewPromptCloses = false
    @State private var isPulling = false
    @State private var isClosing = false
    @State private var searchQuery = ""
    @State private var searchIndex = ConversationListSearchIndex()
    @State private var messageMatches: [ConversationSearchResult] = []
    /// The query `messageMatches` answers; until it catches up, "No results" would be premature.
    @State private var searchedQuery = ""
    @State private var visibleLimit = ConversationListWindow.pageSize
    @State private var conversationToRename: ConversationListItem?
    @State private var renameDraft = ""
    @State private var showRenameAlert = false

    init(app: AppModel, onClose: @escaping () -> Void = {}, onSelect: @escaping (String) -> Void) {
        self.app = app
        self.store = app.store
        self.onSelect = onSelect
        self.onClose = onClose
    }

    private var trimmedQuery: String {
        searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var isSearching: Bool { !trimmedQuery.isEmpty }

    private var listRows: [ConversationListSearchRow] {
        guard isSearching else {
            return store.conversations.map { ConversationListSearchRow(item: $0, excerpt: nil) }
        }
        return ConversationListSearchRow.rows(
            query: trimmedQuery,
            conversations: store.conversations,
            matches: messageMatches
        )
    }

    private func searchMessages(for query: String) async {
        guard !query.isEmpty else {
            messageMatches = []
            searchedQuery = ""
            await searchIndex.reset()
            return
        }
        // Wait out fast typing.
        try? await Task.sleep(for: .milliseconds(150))
        guard !Task.isCancelled else { return }
        let matches = (try? await searchIndex.search(in: app.localDataDir, query: query)) ?? []
        guard !Task.isCancelled else { return }
        messageMatches = matches
        searchedQuery = query
    }

    var body: some View {
        conversationList
        .refreshable {
            // Refresh starts mid-pull. Wait for the finger, since a longer pull closes the list instead.
            while isPulling, !isClosing, !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(50))
            }
            guard !isClosing, !Task.isCancelled else { return }
            await app.performSync()
            Self.hapticForSyncOutcome(configured: R2SettingsStore.isConfigured, kind: app.syncStatus.kind)
        }
        .task(id: trimmedQuery) {
            await searchMessages(for: trimmedQuery)
        }
        .onChange(of: store.conversations) {
            Task { await searchIndex.reset() }
        }
        .navigationTitle("Harness")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    showNewPromptSheet = true
                } label: {
                    Image(systemName: "square.and.pencil")
                        .foregroundStyle(HarnessPalette.textMuted)
                }
                .accessibilityLabel("New chat")
            }
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink {
                    MobileSettingsView(app: app)
                } label: {
                    Image(systemName: "gearshape")
                        .foregroundStyle(HarnessPalette.textMuted)
                }
                .accessibilityLabel("Settings")
            }
        }
        .alert("Could not start chat", isPresented: .constant(createError != nil)) {
            Button("OK") { createError = nil }
        } message: {
            Text(createError ?? "")
        }
        .alert("Rename conversation", isPresented: $showRenameAlert) {
            TextField("Title", text: $renameDraft)
            Button("Save") {
                guard let item = conversationToRename else { return }
                renameConversation(id: item.id, title: renameDraft)
            }
            Button("Cancel", role: .cancel) {
                conversationToRename = nil
            }
        }
        .sheet(isPresented: $showNewPromptSheet, onDismiss: startDictationIfRequested) {
            NewPromptView(
                app: app,
                onConversationCreated: { conversationId in
                    showNewPromptSheet = false
                    onSelect(conversationId)
                },
                onDictate: {
                    dictateAfterNewPromptCloses = true
                    showNewPromptSheet = false
                }
            )
        }
    }

    private func close() {
        isClosing = true
        HapticFeedback.light()
        onClose()
    }

    private var conversationList: some View {
        List {
            if !store.conversations.isEmpty {
                Section {
                    HStack(spacing: 10) {
                        Image(systemName: "magnifyingglass")
                            .font(.subheadline)
                            .foregroundStyle(HarnessPalette.textFaint)
                        TextField(
                            "",
                            text: $searchQuery,
                            prompt: Text("Search").foregroundStyle(HarnessPalette.textFaint)
                        )
                        .foregroundStyle(HarnessPalette.text)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(
                        Capsule()
                            .fill(HarnessPalette.surface)
                    )
                    .onLongPull(isPulling: $isPulling, perform: close)
                    // Equal air above and below the search field.
                    .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 16))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                }
            }

            if store.conversations.isEmpty {
                VStack(spacing: 10) {
                    Text("No captures yet")
                        .font(.title3)
                        .foregroundStyle(HarnessPalette.textMuted)
                    Text("Swipe down and tap the circle to record.")
                        .font(.footnote)
                        .foregroundStyle(HarnessPalette.textFaint)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
                .padding(.top, 120)
                .padding(.horizontal, 32)
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
            } else {
                conversationRows(filtered: listRows)
            }
        }
        .listStyle(.plain)
        .harnessListBackground()
    }

    /// Takes the filtered list once per render instead of re-filtering for each use.
    @ViewBuilder
    private func conversationRows(filtered: [ConversationListSearchRow]) -> some View {
        let visible = ConversationListWindow.visibleItems(filtered, limit: visibleLimit, searching: isSearching)
        if filtered.isEmpty {
            if searchedQuery == trimmedQuery {
                ContentUnavailableView.search(text: searchQuery)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }
        } else {
            ForEach(visible) { row in
                conversationRow(row.item, excerpt: row.excerpt)
            }
            if ConversationListWindow.showsMoreControl(
                totalCount: filtered.count,
                visibleCount: visible.count,
                searching: isSearching
            ) {
                Button {
                    visibleLimit = ConversationListWindow.nextLimit(
                        current: visibleLimit,
                        totalCount: filtered.count
                    )
                } label: {
                    Text("More")
                        .font(.subheadline)
                        .foregroundStyle(HarnessPalette.textMuted)
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.plain)
                .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 16))
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
                .accessibilityLabel(
                    "Show \(ConversationListWindow.pageSize) more conversations"
                )
            }
        }
    }

    /// Waits for the New chat sheet to close: a recording screen presented while it is still
    /// closing gets dismissed along with it.
    private func startDictationIfRequested() {
        guard dictateAfterNewPromptCloses else { return }
        dictateAfterNewPromptCloses = false
        do {
            let id = try app.store.createConversation()
            app.beginThreadDictation(conversationId: id)
            onSelect(id)
        } catch {
            createError = error.localizedDescription
        }
    }

    private func deleteConversation(id: String) {
        do {
            HapticFeedback.warning()
            try app.deleteConversation(id: id)
        } catch {
            createError = error.localizedDescription
        }
    }

    private static func hapticForSyncOutcome(configured: Bool, kind: SyncStatusSnapshot.Kind) {
        guard configured else {
            HapticFeedback.warning()
            return
        }
        switch kind {
        case .error:
            HapticFeedback.error()
        case .idle:
            HapticFeedback.success()
        }
    }

    private func renameConversation(id: String, title: String) {
        do {
            try store.setUserTitle(conversationId: id, title: title)
        } catch {
            createError = error.localizedDescription
        }
    }

    @ViewBuilder
    private func conversationRow(_ item: ConversationListItem, excerpt: AttributedString?) -> some View {
        Button {
            onSelect(item.id)
        } label: {
            ConversationRow(item: item, excerpt: excerpt)
        }
        .listRowBackground(HarnessPalette.background)
        .listRowSeparatorTint(HarnessPalette.separator)
        .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button(role: .destructive) {
                deleteConversation(id: item.id)
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
        .contextMenu {
            Button {
                conversationToRename = item
                renameDraft = item.displayTitle
                showRenameAlert = true
            } label: {
                Label("Rename", systemImage: "pencil")
            }
            Button(role: .destructive) {
                deleteConversation(id: item.id)
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
    }
}

private struct ConversationRow: View {
    let item: ConversationListItem
    let excerpt: AttributedString?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(item.displayTitle)
                .font(.body)
                .foregroundStyle(HarnessPalette.text)
                .lineLimit(1)
                .truncationMode(.tail)
            if let excerpt {
                Text(excerpt)
                    .font(.subheadline)
                    .foregroundStyle(HarnessPalette.textMuted)
                    .lineLimit(2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 14)
        .contentShape(Rectangle())
    }
}

#Preview("With conversations") {
    PreviewNavigationRoot {
        ConversationListView(app: PreviewSupport.populatedApp()) { _ in }
    }
}

#Preview("Empty") {
    PreviewNavigationRoot {
        ConversationListView(app: PreviewSupport.emptyApp(syncNotConfigured: false, needsAPIKey: false)) { _ in }
    }
}

#Preview("Syncing") {
    PreviewNavigationRoot {
        ConversationListView(app: PreviewSupport.populatedApp(isSyncing: true)) { _ in }
    }
}

#Preview("Pending edits") {
    PreviewNavigationRoot {
        ConversationListView(app: PreviewSupport.populatedApp(hasLocalEdits: true)) { _ in }
    }
}
