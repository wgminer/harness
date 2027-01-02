import { useState, useEffect, useCallback, useMemo, useRef, type CSSProperties } from "react";
import { ChatView } from "./chat/ChatView";
import type { ChatInputDraft } from "./chat/useChatInput";
import { ChatLayoutDebugHost } from "./layoutDebug/ChatLayoutDebugHost";
import { AppTitlebar } from "./AppTitlebar";
import { SidebarTitlebarActions, TitlebarSettingsButton } from "./sidebar/SidebarTitlebarActions";
import { SettingsView } from "./settings/SettingsView";
import { setCachedSettings } from "./settings/settingsSessionCache";
import { SearchPalette } from "./search/SearchPalette";
import { NotesView } from "./notes/WritingSurfaceView";
import { ImageCanvasView } from "./images/ImageCanvasView";
import { Sidebar } from "./sidebar/Sidebar";
import { useSidebarWidth } from "./sidebar/useSidebarWidth";
import { ResizeHandle } from "./ui/ResizeHandle";
import { DevChatView, DevDictationView, DevPlaceholderView } from "./dev/devPlayground";
import { CodeSessionView } from "./code/CodeSessionView";
import { EnvironmentMenu } from "./code/EnvironmentMenu";
import { PanelToggles } from "./code/PanelToggles";
import { openTab } from "./code/codeSession";
import { useCodeLayout } from "./code/useCodeLayout";
import { useCodeSessions } from "./code/useCodeSessions";
import { useWhileAway } from "./code/useWhileAway";
import { WhileAwayModal } from "./code/WhileAwayModal";
import { useActiveChatTurns } from "./chat/useActiveChatTurns";
import { isTauriRuntime } from "./browser/isTauriRuntime";
import { SetupNoticeModal } from "./setup/SetupNoticeModal";
import { DictationPill } from "./recording/DictationPill";
import { wireGlobalHotkeyActions } from "./recording/globalHotkeyController";
import { useGlobalHotkeyOverlay } from "./recording/useGlobalHotkeyOverlay";
import { useConversationTitles } from "./chat/useConversationTitles";
import { resolveConversationId, useConversations } from "./chat/useConversations";
import { useNotesLibrary } from "./notes/useNotesLibrary";
import { useImageLibrary } from "./images/useImageLibrary";
import { useSetupState } from "./setup/useSetupState";
import { useUpdater } from "./hooks/useUpdater";
import { useNavHistory, type NavLocation } from "./hooks/useNavHistory";
import { useLayoutOptions } from "./hooks/useLayoutOptions";
import { useBackgroundSync } from "./hooks/useBackgroundSync";
import { DEFAULT_SETTINGS } from "../shared/types";
import { DEFAULT_UI_SESSION } from "../shared/uiSession";
import type {} from "../shared/desktopAPI";
import { getDisplayNoteTitle } from "../shared/writing";
import { conversationDisplayTitle, isConversationTitlePending } from "./chat/chatDisplayTitle";
import type { View, DevView } from "./sidebar/sidebarUtils";
import { isDevView } from "./sidebar/sidebarUtils";
import { SETTINGS_PAGE_TITLE } from "../shared/settingsPage";
import type { SettingsTabId } from "./settings/settingsNavConfig";

const refreshConversationTitle = (id: string) =>
  void window.harness.memory.refreshConversationTitle(id);

export default function App() {
  const [view, setView] = useState<View>("chat");
  const [searchOpen, setSearchOpen] = useState(false);
  const viewRef = useRef(view);
  useEffect(() => { viewRef.current = view; }, [view]);
  /** Incremented when the chat input should be focused. */
  const [focusChatInputNonce, setFocusChatInputNonce] = useState(0);
  /** Incremented when the window title is clicked to open conversation details. */
  const [openTitleModalNonce, setOpenTitleModalNonce] = useState(0);
  /** True while the open chat is waiting on / streaming from the chat model (not chat input voice). */
  const [activeChatProcessing, setActiveChatProcessing] = useState(false);
  const [uiSessionReady, setUiSessionReady] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabId | undefined>();
  const [openNoteInStickyWindow, setOpenNoteInStickyWindow] = useState(
    DEFAULT_UI_SESSION.openNoteInStickyWindow ?? false,
  );
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [pendingHotkeyText, setPendingHotkeyText] = useState<string | null>(null);
  /** When true, hotkey text is always pre-filled (never auto-sent). Used for global recording while the app was unfocused. */
  const [pendingHotkeyDraftOnly, setPendingHotkeyDraftOnly] = useState(false);
  const [chatInputDraft, setChatInputDraft] = useState<ChatInputDraft | null>(null);
  const [pendingNoteHotkeyText, setPendingNoteHotkeyText] = useState<string | null>(null);

  const layout = useLayoutOptions();
  const { appVersion, updateStatus, startUpdate } = useUpdater();
  const titles = useConversationTitles();
  const activeChatTurns = useActiveChatTurns();
  const chats = useConversations(titles);
  const notesLib = useNotesLibrary({ setView, openNoteInStickyWindow });
  const imagesLib = useImageLibrary({ setView });
  const code = useCodeSessions();
  const codeLayout = useCodeLayout();
  const sidebarWidth = useSidebarWidth();
  const { select: selectCodeSession, create: createCodeSession, remove: removeCodeSession } = code;
  const activeCodeId = code.active?.id ?? null;
  const activeCodeIdRef = useRef(activeCodeId);
  activeCodeIdRef.current = activeCodeId;
  const whileAway = useWhileAway(code.sessions, view === "code" ? activeCodeId : null);
  const setup = useSetupState({ uiSessionReady });
  const hotkey = useGlobalHotkeyOverlay();
  // A failed unfocused take stays up until dismissed; other errors clear on their own.
  const hotkeyErrorActions = hotkey.phase === "failed" || hotkey.recordingPath != null;

  const {
    conversationId,
    setConversationId,
    setConversations,
    conversationIdRef,
    activeChatConversation,
    applyConversationList,
    refreshConversations,
  } = chats;
  const {
    notes,
    setNotes,
    notesRef,
    activeNoteId,
    setActiveNoteId,
    activeNoteIdRef,
    setPendingOpenNoteRequest,
    openNoteInMain,
    createNewNote,
    loadNotesList,
    noteReturnTo,
  } = notesLib;
  const { images, setImages, activeImageId, setActiveImageId, openImageInMain, createNewImage } =
    imagesLib;
  const { refreshSetupState } = setup;
  const { markTitleAwaiting } = titles;

  const toggleLibraryOpen = useCallback(() => {
    setLibraryOpen((open) => !open);
  }, []);

  const prevViewRef = useRef<View>(view);
  useEffect(() => {
    const prev = prevViewRef.current;
    if (prev === "settings" && view !== "settings") {
      // Drop deep-link tab so the next System open defaults to General.
      setSettingsInitialTab(undefined);
      void refreshSetupState();
    }
    prevViewRef.current = view;
  }, [view, refreshSetupState]);

  const handleViewChange = useCallback((next: View) => {
    if (next === "settings") {
      setSettingsInitialTab(undefined);
    }
    setView(next);
  }, []);

  const closeSearch = useCallback(() => setSearchOpen(false), []);

  const handleConversationSelect = useCallback((id: string) => {
    setConversationId(id);
    setView("chat");
  }, [setConversationId]);

  const handleSelectNoteFromLibrary = useCallback((id: string) => {
    openNoteInMain(id);
  }, [openNoteInMain]);

  const handleSelectImageFromLibrary = useCallback((id: string) => {
    openImageInMain(id);
  }, [openImageInMain]);

  /** Restore the last view (or open to New prompt) from the persisted UI session. */
  const loadConversations = useCallback(async () => {
    const [list, session, settings] = await Promise.all([
      window.harness.memory.listConversations(),
      window.harness.uiSession.get(),
      window.harness.settings.get(),
    ]);
    setCachedSettings(settings);
    const openToCompose =
      settings.chat?.openToComposeOnLaunch ?? DEFAULT_SETTINGS.chat!.openToComposeOnLaunch;
    setConversations(list);
    if (openToCompose) {
      setView("chat");
      setConversationId(null);
    } else {
      setView(session.view);
      setConversationId(resolveConversationId(list, session.conversationId));
      if (session.notesOpenNoteId) {
        setPendingOpenNoteRequest({ id: session.notesOpenNoteId, nonce: Date.now() });
      }
      if (session.imagesOpenImageId) {
        setActiveImageId(session.imagesOpenImageId);
      }
    }
    // Preference, not restore target — always load, including when open-to-compose skips view restore.
    setOpenNoteInStickyWindow(session.openNoteInStickyWindow === true);
    setUiSessionReady(true);
  }, [setConversations, setConversationId, setPendingOpenNoteRequest, setActiveImageId]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (!uiSessionReady) return;
    const timer = window.setTimeout(() => {
      void window.harness.uiSession.set({
        view: isDevView(view) || view === "code" ? "chat" : view,
        conversationId,
        notesOpenNoteId: view === "notes" ? activeNoteId : null,
        imagesOpenImageId: view === "images" ? activeImageId : null,
        openNoteInStickyWindow,
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [uiSessionReady, view, conversationId, activeNoteId, activeImageId, openNoteInStickyWindow]);

  const refreshLibraryAfterSync = useCallback(async () => {
    const [list, noteList, imageList] = await Promise.all([
      window.harness.memory.listConversations(),
      window.harness.notes.list(),
      window.harness.images.list(),
    ]);
    applyConversationList(list);
    setNotes(noteList);
    setImages(imageList);
  }, [
    applyConversationList,
    setNotes,
    setImages,
  ]);

  const handleSyncChanged = useCallback(() => {
    void refreshLibraryAfterSync();
    void refreshSetupState();
  }, [refreshLibraryAfterSync, refreshSetupState]);
  useBackgroundSync(handleSyncChanged);

  /** Initial window focus should land in the chat input, not a sidebar control. */
  useEffect(() => {
    setFocusChatInputNonce((n) => n + 1);
  }, []);

  /**
   * Refocus the chat input when the app window regains focus, unless the
   * user was last typing in some other field (note editor, settings, a modal).
   */
  useEffect(() => {
    if (view !== "chat") return;
    const onWindowFocus = () => {
      const active = document.activeElement as HTMLElement | null;
      const editingElsewhere =
        active != null &&
        active !== document.body &&
        !active.classList.contains("chat-input-field") &&
        (active.isContentEditable || active.matches("input, textarea, select"));
      if (!editingElsewhere) setFocusChatInputNonce((n) => n + 1);
    };
    window.addEventListener("focus", onWindowFocus);
    return () => window.removeEventListener("focus", onWindowFocus);
  }, [view]);

  const resolveConversationTitle = useCallback(
    (id: string) => {
      const convo = chats.conversations.find((c) => c.id === id);
      return convo ? conversationDisplayTitle(convo.title, convo.createdAt) : null;
    },
    [chats.conversations],
  );

  const openConversation = useCallback(
    (id: string) => {
      setConversationId(id);
      setView("chat");
    },
    [setConversationId],
  );

  /**
   * Continue the most recent chat linked to the note (or start one) with the
   * note linked in the chat input. A selection rides along as a note excerpt card.
   */
  const discussNote = useCallback(
    (note: { id: string; title: string }, quote?: string) => {
      const summary = notesRef.current.find((n) => n.id === note.id);
      const linked = [...(summary?.conversationIds ?? [])]
        .reverse()
        .find((id) => chats.conversations.some((c) => c.id === id));
      setConversationId(linked ?? null);
      setView("chat");
      const title = note.title.trim() || "Untitled note";
      const excerpt = quote?.trim();
      setChatInputDraft(
        excerpt
          ? { text: "", noteExcerpt: { note: { id: note.id, title }, text: excerpt }, nonce: Date.now() }
          : { text: `[${title.replace(/[[\]]/g, "")}](/n/${note.id}) `, nonce: Date.now() },
      );
    },
    [chats.conversations, notesRef, setConversationId],
  );

  const createNew = useCallback(() => {
    setConversationId(null);
    setView("chat");
    setFocusChatInputNonce((n) => n + 1);
  }, [setConversationId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "k" && !e.shiftKey) {
        e.preventDefault();
        setSearchOpen((open) => !open);
        return;
      }
      if (key === "n") {
        e.preventDefault();
        if (e.shiftKey) {
          void createNewNote();
          return;
        }
        createNew();
        return;
      }
      if (key === "i" && e.shiftKey) {
        e.preventDefault();
        createNewImage();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createNew, createNewNote, createNewImage]);

  useEffect(() => {
    wireGlobalHotkeyActions({
      setGlobalHotkeyOverlaySession: hotkey.setOverlaySession,
      setGlobalHotkeyOverlayPhase: hotkey.setPhase,
      setGlobalHotkeyError: hotkey.setError,
      setView,
      setConversationId,
      setFocusChatInputNonce,
      setPendingHotkeyText,
      setPendingHotkeyDraftOnly,
      setPendingNoteHotkeyText,
      setConversations,
      refreshConversations,
      markTitleAwaiting,
      getConversationId: () => conversationIdRef.current,
      getView: () => viewRef.current,
      getActiveNoteId: () => activeNoteIdRef.current,
      setActiveNoteId,
      getActiveCodeSessionId: () => activeCodeIdRef.current,
      selectCodeSession,
      getOverlaySession: hotkey.getOverlaySession,
    });
    return () => wireGlobalHotkeyActions(null);
  }, [
    hotkey.setOverlaySession,
    hotkey.setPhase,
    hotkey.setError,
    hotkey.getOverlaySession,
    selectCodeSession,
    setConversationId,
    setConversations,
    refreshConversations,
    conversationIdRef,
    markTitleAwaiting,
    activeNoteIdRef,
    setActiveNoteId,
  ]);

  const handlePendingNoteHotkeyTextConsumed = useCallback(() => {
    setPendingNoteHotkeyText(null);
  }, []);

  const openCodeSession = useCallback((id: string) => {
    selectCodeSession(id);
    setView("code");
  }, [selectCodeSession]);

  const newCodeSession = useCallback(async () => {
    await createCodeSession();
    setView("code");
  }, [createCodeSession]);

  const deleteCodeSession = useCallback((id: string) => {
    void removeCodeSession(id);
    if (viewRef.current === "code" && id === activeCodeId) setView("chat");
  }, [removeCodeSession, activeCodeId]);

  const handleDevViewSelect = useCallback((devView: DevView) => {
    setView(devView);
  }, []);

  const openLocation = useCallback((location: NavLocation) => {
    const { view: next, id } = location;
    if (next === "notes" && id) return openNoteInMain(id);
    if (next === "code" && id) return openCodeSession(id);
    if (next === "chat") setConversationId(id);
    if (next === "images") setActiveImageId(id);
    handleViewChange(next);
  }, [openNoteInMain, openCodeSession, setConversationId, setActiveImageId, handleViewChange]);

  const locationExists = useCallback(({ view: target, id }: NavLocation) => {
    if (id === null) return true;
    switch (target) {
      case "chat":
        return chats.sidebarConversations.some((c) => c.id === id);
      case "notes":
        return notes.some((n) => n.id === id);
      case "images":
        return images.some((i) => i.id === id);
      case "code":
        return code.sessions.some((s) => s.id === id);
      default:
        return true;
    }
  }, [chats.sidebarConversations, notes, images, code.sessions]);

  const navLocation = useMemo((): NavLocation | null => {
    if (!uiSessionReady) return null;
    switch (view) {
      case "chat":
        return { view, id: conversationId };
      case "images":
        return { view, id: activeImageId };
      // Notes and code always have an item open; without one, it is still loading or was deleted.
      case "notes": {
        const id = notesLib.pendingOpenNoteRequest?.id ?? activeNoteId;
        return id ? { view, id } : null;
      }
      case "code":
        return activeCodeId ? { view, id: activeCodeId } : null;
      default:
        return { view, id: null };
    }
  }, [
    uiSessionReady,
    view,
    conversationId,
    activeImageId,
    notesLib.pendingOpenNoteRequest,
    activeNoteId,
    activeCodeId,
  ]);

  const nav = useNavHistory({ location: navLocation, exists: locationExists, open: openLocation });

  const chatTitlePending =
    view === "chat" &&
    activeChatConversation != null &&
    isConversationTitlePending(
      activeChatConversation.title,
      titles.isTitleGenerating(activeChatConversation.id),
    );

  const openChatTitleModal = useCallback(() => {
    setOpenTitleModalNonce((n) => n + 1);
  }, []);

  const activeChatDisplayTitle = activeChatConversation
    ? conversationDisplayTitle(activeChatConversation.title, activeChatConversation.createdAt)
    : null;

  const pageTitle = useMemo(() => {
    switch (view) {
      case "chat":
        return activeChatDisplayTitle ?? "New Chat";
      case "dev-chat":
        return "Dev · Chat";
      case "dev-dictation":
        return "Dev · Dictation";
      case "dev-note":
        return "Dev · Note";
      case "dev-image":
        return "Dev · Image";
      case "notes": {
        const activeNote = notes.find((note) => note.id === activeNoteId);
        if (!activeNote) return "Notes";
        return getDisplayNoteTitle(activeNote.title ?? "") || "Notes";
      }
      case "images":
        return "Images";
      case "code":
        return code.active?.title ?? "Code";
      case "settings":
        return SETTINGS_PAGE_TITLE;
    }
  }, [view, activeChatDisplayTitle, notes, activeNoteId, code.active?.title]);

  return (
    <div
      className="app"
      data-sidebar={layout.sidebar}
      data-library-open={libraryOpen ? "true" : "false"}
      style={{ "--sidebar-width": `${sidebarWidth.width}px` } as CSSProperties}
    >
      <AppTitlebar
        libraryOpen={libraryOpen}
        onToggleLibrary={toggleLibraryOpen}
        canGoBack={nav.canGoBack}
        canGoForward={nav.canGoForward}
        onBack={nav.goBack}
        onForward={nav.goForward}
        title={pageTitle}
        titlePending={chatTitlePending}
        onTitleClick={
          view === "chat" && conversationId ? openChatTitleModal : undefined
        }
        sidebarActions={
          <SidebarTitlebarActions
            onNewChat={createNew}
            onNewNote={() => {
              void createNewNote();
            }}
            onNewImage={createNewImage}
            onNewCodeSession={() => void newCodeSession()}
          />
        }
        viewActions={view === "code" && code.active ? <PanelToggles layout={codeLayout} /> : null}
        trailingActions={
          <TitlebarSettingsButton
            view={view}
            onViewChange={handleViewChange}
          >
            {view === "code" && code.active && activeCodeId ? (
              <EnvironmentMenu
                key={code.active.id}
                session={code.active}
                onModelChange={(model) => void code.setModel(activeCodeId, model)}
                onOpenFile={(path) => {
                  code.update(activeCodeId, (s) => openTab(s, path));
                  codeLayout.open("artifact");
                }}
              />
            ) : null}
          </TitlebarSettingsButton>
        }
      />
      <div className="app-frame">
        <Sidebar
          conversations={chats.sidebarConversations}
          notes={notes}
          images={images}
          conversationId={conversationId}
          activeNoteId={activeNoteId}
          activeImageId={activeImageId}
          view={view}
          onViewChange={handleViewChange}
          onConversationSelect={handleConversationSelect}
          onConversationDelete={chats.deleteConversation}
          onConversationTitleRefresh={refreshConversationTitle}
          onSelectNote={handleSelectNoteFromLibrary}
          onNoteDelete={notesLib.deleteNote}
          onSelectImage={handleSelectImageFromLibrary}
          onImageDelete={imagesLib.deleteImage}
          codeSessions={code.sessions}
          activeCodeSessionId={activeCodeId}
          onSelectCodeSession={openCodeSession}
          onCodeSessionDelete={deleteCodeSession}
          activeChatProcessing={activeChatProcessing}
          activeChatTurns={activeChatTurns}
          processingImageIds={imagesLib.processingImageIds}
          titleGenInFlight={titles.titleGenInFlight}
          titleAwaitingIds={titles.titleAwaitingIds}
          appVersion={appVersion}
          updateStatus={updateStatus}
          onUpdateClick={startUpdate}
          showDevSection={!isTauriRuntime()}
          onDevViewSelect={handleDevViewSelect}
        />
        {libraryOpen ? (
          <ResizeHandle
            className="sidebar-divider"
            testId="sidebar-divider"
            orientation="vertical"
            label="Resize sidebar"
            size={sidebarWidth.width}
            reversed={layout.sidebar === "right"}
            onResize={sidebarWidth.resize}
            onReset={sidebarWidth.reset}
          />
        ) : null}
        <main className="main">
          {(view === "chat" || activeChatProcessing) && (
            <div className="main-chat-host" hidden={view !== "chat"}>
              <ChatLayoutDebugHost active={view === "chat"}>
                <ChatView
                  conversationId={conversationId}
                  displayTitle={activeChatDisplayTitle ?? ""}
                  openTitleModalNonce={openTitleModalNonce}
                  conversationCreatedAt={activeChatConversation?.createdAt ?? null}
                  conversationSessionKind={activeChatConversation?.sessionKind ?? null}
                  conversationHasAssistantReply={
                    activeChatConversation?.hasAssistantReply === true
                  }
                  onConversationCreated={refreshConversations}
                  onAssignConversationId={chats.assignConversationId}
                  pendingHotkeyText={pendingHotkeyText}
                  pendingHotkeyDraftOnly={pendingHotkeyDraftOnly}
                  onPendingHotkeyTextConsumed={() => {
                    setPendingHotkeyText(null);
                    setPendingHotkeyDraftOnly(false);
                  }}
                  onChatActivityChange={setActiveChatProcessing}
                  focusChatInputNonce={focusChatInputNonce}
                  onOpenNotesView={(noteId) =>
                    openNoteInMain(noteId, { fromConversationId: conversationId })
                  }
                  onOpenConversation={openConversation}
                  chatInputDraft={chatInputDraft}
                  onChatInputDraftConsumed={() => setChatInputDraft(null)}
                  onOpenImage={(imageId) => openImageInMain(imageId)}
                  onNotesChanged={() => {
                    void loadNotesList();
                  }}
                  openAIConfigured={setup.chatModelAvailable}
                  mirrorGlobalFnRecording={view === "chat"}
                />
              </ChatLayoutDebugHost>
            </div>
          )}
          {view === "settings" && (
            <SettingsView
              initialTab={settingsInitialTab}
              openNoteInStickyWindow={openNoteInStickyWindow}
              onOpenNoteInStickyWindowChange={setOpenNoteInStickyWindow}
              openAIConfigured={setup.openAIConfigured}
              onSettingsChanged={() => {
                void refreshSetupState();
              }}
              onImportComplete={loadConversations}
              onSyncComplete={refreshLibraryAfterSync}
            />
          )}
          {view === "notes" && (
            <NotesView
              notes={notes}
              onNotesChange={setNotes}
              initialOpenNoteId={notesLib.pendingOpenNoteRequest?.id ?? null}
              initialOpenNoteRequestNonce={notesLib.pendingOpenNoteRequest?.nonce}
              initialOpenNoteIsNew={notesLib.pendingOpenNoteRequest?.isNew}
              onInitialOpenNoteHandled={notesLib.clearPendingOpenNote}
              onActiveNoteChange={setActiveNoteId}
              pendingHotkeyText={pendingNoteHotkeyText}
              onPendingHotkeyTextConsumed={handlePendingNoteHotkeyTextConsumed}
              returnToConversationId={
                noteReturnTo && noteReturnTo.noteId === activeNoteId
                  ? noteReturnTo.conversationId
                  : null
              }
              resolveConversationTitle={resolveConversationTitle}
              onOpenConversation={openConversation}
              onDiscussNote={discussNote}
            />
          )}
          {(view === "images" || imagesLib.activeImageProcessing || activeImageId != null) && (
            <div className="main-image-host" hidden={view !== "images"}>
              <ImageCanvasView
                imageId={activeImageId}
                onImageUpdated={imagesLib.handleImageUpdated}
                onImageRemoved={imagesLib.handleImageRemoved}
                onImageActivityChange={imagesLib.handleImageActivityChange}
              />
            </div>
          )}
          {view === "code" && code.active ? (
            <CodeSessionView
              key={code.active.id}
              session={code.active}
              layout={codeLayout}
              sessions={code.sessions}
              onUpdate={code.update}
              onSend={code.send}
              onStop={code.stop}
              onModelChange={code.setModel}
              onChooseFolder={code.chooseFolder}
            />
          ) : null}
          {view === "dev-chat" && <DevChatView />}
          {view === "dev-dictation" && <DevDictationView />}
          {view === "dev-note" && <DevPlaceholderView kind="note" />}
          {view === "dev-image" && <DevPlaceholderView kind="image" />}
        </main>
      </div>
      <SearchPalette
        open={searchOpen}
        onClose={closeSearch}
        conversations={chats.conversations}
        notes={notes}
        images={images}
        onSelectConversation={handleConversationSelect}
        onSelectNote={handleSelectNoteFromLibrary}
        onSelectImage={handleSelectImageFromLibrary}
      />
      <SetupNoticeModal
        open={setup.setupNoticeVisible}
        onSaveApiKey={setup.saveSetupApiKey}
        onDismiss={setup.dismissSetupNotice}
      />
      <WhileAwayModal
        rows={whileAway.rows}
        onOpen={(id) => {
          whileAway.dismiss();
          openCodeSession(id);
        }}
        onClose={whileAway.dismiss}
      />
      <DictationPill
        currentLanding={
          view === "chat"
            ? { surface: "chat", conversationId }
            : view === "notes" && activeNoteId
              ? { surface: "note", noteId: activeNoteId }
              : view === "code" && activeCodeId
                ? { surface: "code", sessionId: activeCodeId }
              : null
        }
      />
      {hotkey.error && hotkey.phase !== "recording" && hotkey.phase !== "transcribing" ? (
        <div
          className="hotkey-recording-overlay__error"
          data-testid="hotkey-recording-error"
          data-retryable={hotkeyErrorActions ? "true" : "false"}
          role="status"
        >
          {hotkey.error}
          {hotkeyErrorActions ? (
            <div className="hotkey-recording-overlay__error-actions">
              {hotkey.needsAccessibility ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  data-testid="hotkey-recording-open-accessibility"
                  onClick={hotkey.openAccessibilitySettings}
                >
                  Open Accessibility Settings
                </button>
              ) : hotkey.recordingPath ? (
                <>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    data-testid="hotkey-recording-error-retry"
                    onClick={hotkey.retry}
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="hotkey-recording-show-in-finder"
                    onClick={hotkey.showInFinder}
                  >
                    Show in Finder
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className="btn btn-sm"
                data-testid="hotkey-recording-error-dismiss"
                onClick={hotkey.dismiss}
              >
                Dismiss
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
