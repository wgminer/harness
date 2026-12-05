import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type MouseEvent as ReactMouseEvent, type SetStateAction } from "react";
import {
  ArrowLeft,
  ArrowRightLeft,
  FolderOpen,
  Hash,
  MoreVertical,
  Printer,
  SquareArrowOutUpRight,
  Trash2,
} from "../ui/icons";
import { NoteContextMenu } from "./NoteContextMenu";
import {
  DEFAULT_NOTE_TEMPLATE_ID,
  DEFAULT_NOTE_TEMPLATES,
  getDisplayNoteTitle,
  normalizeNoteTemplates,
  resolveNoteTemplateContent,
  titleFromMarkdownContent,
  type NoteSummary,
  type NoteTemplateConfig,
} from "../../shared/writing";
import { buildNotePrintHtml } from "../../shared/notePrint";
import { countWords } from "../../shared/wordCount";
import { formatMediumTimestamp } from "../../shared/formatMediumTimestamp";
import { NotesCodeEditor, type NotesCodeEditorHandle } from "./NotesCodeEditor";
import { NoteConflictBar } from "./NoteConflictBar";
import { useNoteExternalSync } from "./useNoteExternalSync";
import { useNoteWidth } from "./useNoteWidth";
import { NoteRefinePanel } from "./NoteRefinePanel";
import { useNoteRefine } from "./useNoteRefine";
import { Menu, MenuHeader, MenuItem, MenuSeparator } from "../ui/Menu";
import { useScrolledHeader } from "../hooks/useScrolledHeader";
import { useInlineTakeChrome } from "../recording/dictationTake";
import { DictationControls } from "../recording/DictationControls";
import { useVoiceCapture, type VoiceTranscriptResult } from "../recording/useVoiceCapture";

type Status =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "saving" }
  | { kind: "deleting" }
  | { kind: "saved" }
  | { kind: "error"; message: string };

const NOTES_AUTO_SAVE_DEBOUNCE_MS = 800;

interface NotesViewProps {
  notes: NoteSummary[];
  onNotesChange: Dispatch<SetStateAction<NoteSummary[]>>;
  initialOpenNoteId?: string | null;
  initialOpenNoteRequestNonce?: number;
  /** True when initialOpenNoteId is a just-created, untouched note — shows the inline template picker. */
  initialOpenNoteIsNew?: boolean;
  onInitialOpenNoteHandled?: () => void;
  onActiveNoteChange?: (noteId: string | null) => void;
  /** Focused Fn transcript waiting to be inserted at the note cursor. */
  pendingHotkeyText?: string | null;
  onPendingHotkeyTextConsumed?: () => void;
  /** Conversation the open note was reached from; shows a back link. */
  returnToConversationId?: string | null;
  /** Looks up a conversation title for the linked-chat chips. */
  resolveConversationTitle?: (conversationId: string) => string | null;
  onOpenConversation?: (conversationId: string) => void;
  /** Continue (or start) a chat about this note, with the note linked in the chat input. */
  onDiscussNote?: (note: { id: string; title: string }, quote?: string) => void;
}

/** Insert dictation at the caret, adding a leading space when mid-word/mid-line. */
export function insertNoteDictation(editor: NotesCodeEditorHandle, text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const view = editor.getView();
  let insert = trimmed;
  if (view) {
    const { from, to } = view.state.selection.main;
    if (from === to && from > 0) {
      const prev = view.state.doc.sliceString(from - 1, from);
      if (!/\s/.test(prev)) insert = ` ${trimmed}`;
    }
  }
  editor.insertAtCursor(insert);
  return true;
}

export function NotesView({
  notes,
  onNotesChange: setNotes,
  initialOpenNoteId,
  initialOpenNoteRequestNonce,
  initialOpenNoteIsNew,
  onInitialOpenNoteHandled,
  onActiveNoteChange,
  pendingHotkeyText,
  onPendingHotkeyTextConsumed,
  returnToConversationId = null,
  resolveConversationTitle,
  onOpenConversation,
  onDiscussNote,
}: NotesViewProps) {
  const { scrollRef, onScroll } = useScrolledHeader();
  const [noteTemplates, setNoteTemplates] = useState<NoteTemplateConfig[]>(
    DEFAULT_NOTE_TEMPLATES.map((template) => ({ ...template })),
  );
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const { mode: noteWidthMode, toggle: toggleNoteWidth } = useNoteWidth(selectedNoteId);
  const [isFreshNote, setIsFreshNote] = useState(false);
  const [draft, setDraft] = useState<string>("");
  const [savedDraft, setSavedDraft] = useState<string>("");
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [contextMenuPoint, setContextMenuPoint] = useState<{ x: number; y: number } | null>(null);
  const [showLineNumbers, setShowLineNumbers] = useState(false);
  const [noteToolbarMenuOpen, setNoteToolbarMenuOpen] = useState(false);
  const savedToastTimerRef = useRef<number | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const noteToolbarMenuRef = useRef<HTMLButtonElement | null>(null);
  const editorWrapRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<NotesCodeEditorHandle | null>(null);
  const refine = useNoteRefine(editorRef);
  const voiceEditSelection = refine.voiceEdit;
  const pendingEditorFocusRef = useRef(false);
  const pendingEditorCaretRef = useRef<number | null>(null);
  const setVoiceErrorRef = useRef<(message: string | null) => void>(() => {});
  const applyNoteTranscriptRef = useRef<
    (text: string, result?: VoiceTranscriptResult) => boolean
  >(() => false);

  const applyNoteTranscript = useCallback(
    (text: string, _result?: VoiceTranscriptResult): boolean => {
      const editor = editorRef.current;
      if (!editor || selectedNoteId == null) return false;
      // Spoken over a selection: replace it or follow the instruction, as a proposal.
      if (voiceEditSelection(text)) return true;
      const applied = insertNoteDictation(editor, text);
      if (!applied) return false;
      return true;
    },
    [selectedNoteId, voiceEditSelection],
  );

  useEffect(() => {
    applyNoteTranscriptRef.current = applyNoteTranscript;
  });

  const {
    voiceState,
    voiceError,
    setVoiceError,
    recordingMs,
    startRecording,
    stopAndTranscribe,
    cancelRecording,
  } = useVoiceCapture({
    onTranscript: (text, result) => applyNoteTranscriptRef.current(text, result),
    landing: { surface: "note", noteId: selectedNoteId ?? "" },
  });
  useInlineTakeChrome(voiceState !== "idle" && selectedNoteId != null);

  useEffect(() => {
    setVoiceErrorRef.current = setVoiceError;
  });

  useEffect(() => {
    if (!pendingHotkeyText) return;
    const applied = applyNoteTranscript(pendingHotkeyText);
    if (applied) onPendingHotkeyTextConsumed?.();
  }, [applyNoteTranscript, onPendingHotkeyTextConsumed, pendingHotkeyText]);

  const scheduleEditorFocus = useCallback((caret?: number) => {
    pendingEditorFocusRef.current = true;
    pendingEditorCaretRef.current = caret ?? null;
  }, []);

  const activeNote = useMemo(
    () => notes.find((note) => note.id === selectedNoteId) ?? null,
    [selectedNoteId, notes],
  );
  const noteTitle = activeNote
    ? getDisplayNoteTitle(titleFromMarkdownContent(draft, activeNote.title))
    : "Note";
  const noteWordCount = countWords(draft);
  // Chats that produced or edited this note, newest link first; the back link
  // (if any) leads and isn't repeated as a chip.
  const linkedConversations = useMemo(() => {
    if (!resolveConversationTitle) return [];
    const ids = [...(activeNote?.conversationIds ?? [])].reverse();
    return ids
      .filter((id) => id !== returnToConversationId)
      .map((id) => ({ id, title: resolveConversationTitle(id) }))
      .filter((c): c is { id: string; title: string } => c.title != null);
  }, [activeNote?.conversationIds, resolveConversationTitle, returnToConversationId]);
  const returnToTitle =
    returnToConversationId && resolveConversationTitle
      ? resolveConversationTitle(returnToConversationId)
      : null;
  const notesApi = window.harness.notes;
  const hasSelection = refine.selection != null;
  const { close: closeAsidePanel, forgetCache: forgetRefineCache, open: openRefine, handleScroll: handleRefineScroll } =
    refine;
  const resetToEmptyState = useCallback(() => {
    closeAsidePanel();
    setSelectedNoteId(null);
    setDraft("");
    setSavedDraft("");
    setIsFreshNote(false);
  }, [closeAsidePanel]);

  // Sidebar (or another surface) may delete the open note — clear the editor.
  useEffect(() => {
    if (!selectedNoteId) return;
    if (notes.some((note) => note.id === selectedNoteId)) return;
    resetToEmptyState();
    setStatus({ kind: "idle" });
  }, [notes, resetToEmptyState, selectedNoteId]);

  const savedDraftRef = useRef(savedDraft);
  savedDraftRef.current = savedDraft;
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const applyNoteSummary = useCallback(
    (note: NoteSummary) => {
      setNotes((prev) => {
        const summary: NoteSummary = {
          id: note.id,
          title: note.title,
          updatedAt: note.updatedAt,
          createdAt: note.createdAt,
          wordCount: note.wordCount,
          conversationIds: note.conversationIds,
        };
        const existing = prev.find((item) => item.id === note.id);
        if (
          existing &&
          existing.title === summary.title &&
          existing.updatedAt === summary.updatedAt &&
          existing.createdAt === summary.createdAt &&
          existing.wordCount === summary.wordCount &&
          (existing.conversationIds ?? []).join() === (summary.conversationIds ?? []).join()
        ) {
          return prev;
        }
        const next = existing
          ? prev.map((item) => (item.id === note.id ? summary : item))
          : [summary, ...prev];
        return next.sort((a, b) => b.updatedAt - a.updatedAt);
      });
    },
    [setNotes],
  );

  const noteSync = useNoteExternalSync({
    noteId: selectedNoteId,
    getSavedContent: () => savedDraftRef.current,
    isDirty: () => draftRef.current !== savedDraftRef.current,
    applyRemote: (note) => {
      setDraft(note.content);
      setSavedDraft(note.content);
      applyNoteSummary(note);
    },
  });
  const { markLoaded: markNoteLoaded, saveGuarded: saveNoteGuarded } = noteSync;

  const loadActiveNote = useCallback(async (id: string) => {
    try {
      const note = await notesApi.read(id);
      if (!note) {
        setStatus({ kind: "error", message: "Note not found" });
        return;
      }
      applyNoteSummary(note);
      markNoteLoaded(note);
      setSelectedNoteId(note.id);
      setDraft(note.content);
      setSavedDraft(note.content);
      closeAsidePanel();
      forgetRefineCache();
      setStatus({ kind: "idle" });
    } catch (e) {
      setStatus({ kind: "error", message: String(e) });
    }
  }, [applyNoteSummary, closeAsidePanel, forgetRefineCache, markNoteLoaded, notesApi]);

  useEffect(() => {
    void window.harness.settings
      .get()
      .then((settings) => {
        setNoteTemplates(normalizeNoteTemplates((settings as { notes?: { templates?: unknown } }).notes?.templates));
      })
      .catch(() => {
        setNoteTemplates(DEFAULT_NOTE_TEMPLATES.map((template) => ({ ...template })));
      });
    return () => {
      if (autoSaveTimerRef.current != null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
      if (savedToastTimerRef.current != null) {
        window.clearTimeout(savedToastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onTemplatesUpdated = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      setNoteTemplates(normalizeNoteTemplates(detail));
    };
    window.addEventListener("notes:templatesUpdated", onTemplatesUpdated);
    return () => window.removeEventListener("notes:templatesUpdated", onTemplatesUpdated);
  }, []);

  useEffect(() => {
    if (!initialOpenNoteId) return;
    let cancelled = false;
    const openInitialNote = async () => {
      scheduleEditorFocus();
      setStatus({ kind: "loading" });
      await loadActiveNote(initialOpenNoteId);
      if (!cancelled) {
        setIsFreshNote(!!initialOpenNoteIsNew);
        onInitialOpenNoteHandled?.();
      }
    };
    void openInitialNote();
    return () => {
      cancelled = true;
      pendingEditorFocusRef.current = false;
      pendingEditorCaretRef.current = null;
    };
  }, [
    initialOpenNoteId,
    initialOpenNoteIsNew,
    initialOpenNoteRequestNonce,
    loadActiveNote,
    onInitialOpenNoteHandled,
    scheduleEditorFocus,
  ]);

  useEffect(() => {
    onActiveNoteChange?.(selectedNoteId);
  }, [onActiveNoteChange, selectedNoteId]);

  const dirty = draft !== savedDraft;
  const showInlineTemplates = isFreshNote && !dirty;

  useEffect(() => {
    if (!pendingEditorFocusRef.current) return;
    if (status.kind === "loading" || status.kind === "deleting") return;
    if (status.kind === "error") {
      pendingEditorFocusRef.current = false;
      pendingEditorCaretRef.current = null;
      return;
    }
    pendingEditorFocusRef.current = false;
    const caret = pendingEditorCaretRef.current;
    pendingEditorCaretRef.current = null;
    requestAnimationFrame(() => {
      editorRef.current?.focus();
      if (caret != null) {
        editorRef.current?.setSelection(caret, caret);
      }
    });
  }, [selectedNoteId, status.kind]);


  useEffect(() => {
    if (dirty) setIsFreshNote(false);
  }, [dirty]);

  const save = useCallback(async () => {
    if (!dirty || !selectedNoteId || noteSync.conflict) return;
    setStatus({ kind: "saving" });
    try {
      const sentDraft = draft;
      const note = await saveNoteGuarded(sentDraft);
      if (!note) {
        setStatus({ kind: "idle" });
        return;
      }
      // Keep typing that landed while the save was in flight.
      if (draftRef.current === sentDraft) setDraft(note.content);
      setSavedDraft(note.content);
      applyNoteSummary(note);
      setStatus({ kind: "saved" });
      if (savedToastTimerRef.current != null) {
        window.clearTimeout(savedToastTimerRef.current);
      }
      savedToastTimerRef.current = window.setTimeout(() => {
        setStatus((s) => (s.kind === "saved" ? { kind: "idle" } : s));
      }, 1500);
    } catch (e) {
      setStatus({ kind: "error", message: String(e) });
    }
  }, [selectedNoteId, dirty, draft, noteSync.conflict, saveNoteGuarded, applyNoteSummary]);

  const applyTemplate = useCallback(
    (template: NoteTemplateConfig) => {
      const { content, cursorOffset } = resolveNoteTemplateContent(template.content);
      setDraft(content);
      setIsFreshNote(false);
      const caret = Math.max(0, Math.min(cursorOffset ?? content.length, content.length));
      scheduleEditorFocus(caret);
    },
    [scheduleEditorFocus],
  );

  const deleteActiveNote = useCallback(async () => {
    if (!selectedNoteId) return;
    setStatus({ kind: "deleting" });
    try {
      const next = await notesApi.delete(selectedNoteId);
      setNotes(next);
      resetToEmptyState();
      setStatus({ kind: "idle" });
    } catch (e) {
      setStatus({ kind: "error", message: String(e) });
    }
  }, [selectedNoteId, resetToEmptyState, notesApi, setNotes]);

  const openInNewWindow = useCallback(async () => {
    if (!selectedNoteId || status.kind === "deleting") return;
    setNoteToolbarMenuOpen(false);
    try {
      if (dirty) {
        await save();
      }
      await window.harness.notes.openSticky(selectedNoteId);
      resetToEmptyState();
    } catch (e) {
      setStatus({ kind: "error", message: String(e) });
    }
  }, [dirty, resetToEmptyState, save, selectedNoteId, status.kind]);

  const toggleLineNumbers = useCallback(() => {
    setShowLineNumbers((prev) => !prev);
  }, []);

  const openAskAi = useCallback(() => {
    openRefine("prompt");
  }, [openRefine]);

  const openSpellCheck = useCallback(() => {
    openRefine("spell");
  }, [openRefine]);

  const openAlternatives = useCallback(() => {
    openRefine("alternatives");
  }, [openRefine]);

  const openTighten = useCallback(() => {
    openRefine("tighten");
  }, [openRefine]);

  const handleEditorContextMenu = useCallback(
    (e: ReactMouseEvent) => {
      if (refine.expanded) return;
      if (!editorRef.current?.getView()?.dom.contains(e.target as Node)) return;
      e.preventDefault();
      setContextMenuPoint({ x: e.clientX, y: e.clientY });
    },
    [refine.expanded],
  );

  const closeContextMenu = useCallback(() => {
    setContextMenuPoint(null);
    // Hand focus back to the editor unless an action (e.g. the rewrite panel) took it.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) editorRef.current?.focus();
    });
  }, []);

  const copySelection = useCallback((cut: boolean) => {
    const view = editorRef.current?.getView();
    if (!view) return;
    const { from, to } = view.state.selection.main;
    if (from === to) return;
    void navigator.clipboard.writeText(view.state.sliceDoc(from, to)).then(() => {
      if (cut) view.dispatch({ changes: { from, to }, selection: { anchor: from } });
    });
  }, []);

  const pasteClipboard = useCallback(() => {
    void navigator.clipboard
      .readText()
      .then((text) => {
        if (text) editorRef.current?.insertAtCursor(text);
      })
      .catch(() => {});
  }, []);

  const handleEditorScroll = useCallback(() => {
    setContextMenuPoint(null);
    handleRefineScroll();
  }, [handleRefineScroll]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);

  useEffect(() => {
    if (autoSaveTimerRef.current != null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (
      !dirty ||
      !selectedNoteId ||
      noteSync.conflict ||
      status.kind === "loading" ||
      status.kind === "deleting"
    ) {
      return;
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void save();
    }, NOTES_AUTO_SAVE_DEBOUNCE_MS);
    return () => {
      if (autoSaveTimerRef.current != null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [dirty, save, selectedNoteId, noteSync.conflict, status.kind]);

  const hasNoteLinks = Boolean(returnToTitle) || linkedConversations.length > 0;

  return (
    <div className="workspace-page notes-surface">
      <div
        ref={scrollRef}
        className="workspace-scroll notes-surface__scroll notes-surface__scroll--detail"
        onScroll={onScroll}
      >
        <section className="notes-surface__detail">
          {selectedNoteId == null && status.kind !== "loading" ? (
            <div className="notes-surface__empty-state">
              <p className="notes-surface__empty">Select a note from the sidebar.</p>
            </div>
          ) : (
            <>
              <div
                className={`notes-surface__header${hasNoteLinks ? "" : " notes-surface__header--floating"}`}
              >
                {hasNoteLinks ? (
                  <nav className="note-links" aria-label="Linked conversations">
                    {returnToTitle && returnToConversationId ? (
                      <button
                        type="button"
                        className="note-links__back"
                        onClick={() => onOpenConversation?.(returnToConversationId)}
                        title="Back to conversation"
                      >
                        <ArrowLeft size={13} aria-hidden />
                        <span className="note-links__title">{returnToTitle}</span>
                      </button>
                    ) : null}
                    {linkedConversations.length > 0 ? (
                      <span className="note-links__label">From</span>
                    ) : null}
                    {linkedConversations.slice(0, 3).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="note-links__chip"
                        onClick={() => onOpenConversation?.(c.id)}
                        title={`Open “${c.title}”`}
                      >
                        <span className="note-links__title">{c.title}</span>
                      </button>
                    ))}
                    {linkedConversations.length > 3 ? (
                      <span className="note-links__label">+{linkedConversations.length - 3}</span>
                    ) : null}
                  </nav>
                ) : null}
                <div className="notes-surface__toolbar-actions">
                  {voiceError ? <div className="notes-surface__voice-error">{voiceError}</div> : null}
                  <DictationControls
                    phase={voiceState}
                    elapsedMs={recordingMs}
                    onStart={() => void startRecording()}
                    onStop={() => void stopAndTranscribe()}
                    onCancel={() => void cancelRecording()}
                    startDisabled={
                      selectedNoteId == null ||
                      status.kind === "loading" ||
                      status.kind === "deleting"
                    }
                    startLabel="Dictate into note"
                    buttonClassName="notes-surface__details-btn"
                  />
                  <div className="notes-surface__toolbar-menu-wrap">
                    <button
                      ref={noteToolbarMenuRef}
                      type="button"
                      className="btn btn-icon notes-surface__details-btn"
                      aria-expanded={noteToolbarMenuOpen}
                      aria-haspopup="menu"
                      aria-label="Note details"
                      title="Details"
                      onClick={() => setNoteToolbarMenuOpen((v) => !v)}
                    >
                      <MoreVertical size={16} aria-hidden />
                    </button>
                    <Menu
                      open={noteToolbarMenuOpen}
                      onClose={() => setNoteToolbarMenuOpen(false)}
                      anchorRef={noteToolbarMenuRef}
                      placement="bottom-end"
                      label="Note details"
                      className="notes-details-menu"
                    >
                      <MenuHeader label="Note info">
                        <div className="notes-surface__toolbar-menu-meta-row">
                          <span className="notes-surface__toolbar-menu-meta-label">Words</span>
                          <span className="notes-surface__toolbar-menu-meta-value">
                            {noteWordCount.toLocaleString()}
                          </span>
                        </div>
                        {activeNote ? (
                          <>
                            <div className="notes-surface__toolbar-menu-meta-row">
                              <span className="notes-surface__toolbar-menu-meta-label">Updated</span>
                              <span className="notes-surface__toolbar-menu-meta-value">
                                {formatMediumTimestamp(activeNote.updatedAt)}
                              </span>
                            </div>
                            <div className="notes-surface__toolbar-menu-meta-row">
                              <span className="notes-surface__toolbar-menu-meta-label">Created</span>
                              <span className="notes-surface__toolbar-menu-meta-value">
                                {formatMediumTimestamp(activeNote.createdAt)}
                              </span>
                            </div>
                          </>
                        ) : null}
                      </MenuHeader>
                      <MenuItem
                        icon={<ArrowRightLeft size={16} />}
                        trailing={noteWidthMode === "full" ? "On" : "Off"}
                        keepOpen
                        onSelect={toggleNoteWidth}
                      >
                        Full width
                      </MenuItem>
                      <MenuItem
                        icon={<Hash size={16} />}
                        trailing={showLineNumbers ? "On" : "Off"}
                        keepOpen
                        onSelect={toggleLineNumbers}
                      >
                        Line numbers
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem
                        icon={<Printer size={16} />}
                        disabled={!selectedNoteId || status.kind === "saving" || status.kind === "deleting"}
                        onSelect={() => {
                          const html = buildNotePrintHtml(noteTitle, draft);
                          void window.harness.notes.print(html, noteTitle);
                        }}
                      >
                        Print
                      </MenuItem>
                      <MenuItem
                        icon={<FolderOpen size={16} />}
                        disabled={!selectedNoteId || status.kind === "saving" || status.kind === "deleting"}
                        onSelect={() => {
                          if (selectedNoteId) void window.harness.notes.showInFolder(selectedNoteId);
                        }}
                      >
                        Show file
                      </MenuItem>
                      <MenuItem
                        icon={<SquareArrowOutUpRight size={16} />}
                        disabled={!selectedNoteId || status.kind === "saving" || status.kind === "deleting"}
                        testId="notes-open-in-new-window"
                        onSelect={() => void openInNewWindow()}
                      >
                        Open in new window
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem
                        icon={<Trash2 size={16} />}
                        danger
                        disabled={!selectedNoteId || status.kind === "saving" || status.kind === "deleting"}
                        onSelect={() => void deleteActiveNote()}
                      >
                        Delete note
                      </MenuItem>
                    </Menu>
                  </div>
                </div>
              </div>
              {noteSync.conflict ? (
                <NoteConflictBar
                  onReload={noteSync.reloadFromConflict}
                  onKeepMine={noteSync.keepMine}
                />
              ) : null}
              <div
                ref={editorWrapRef}
                onContextMenu={handleEditorContextMenu}
                className={`notes-surface__editor-wrap notes-surface__editor-wrap--${noteWidthMode}`}
              >
                <NotesCodeEditor
                  ref={editorRef}
                  className="notes-surface__editor notes-code-editor"
                  data-testid="notes-editor"
                  aria-label="Editor"
                  placeholder={status.kind === "loading" ? "Loading..." : "Write your note here..."}
                  value={draft}
                  readOnly={status.kind === "loading" || status.kind === "deleting"}
                  showLineNumbers={showLineNumbers}
                  onChange={setDraft}
                  onSelectionChange={refine.updateSelectionState}
                  onScroll={handleEditorScroll}
                />
                {showInlineTemplates ? (
                  <div
                    className="notes-surface__inline-templates"
                    aria-labelledby="notes-templates-label"
                  >
                    <h3 id="notes-templates-label" className="notes-surface__templates-label">
                      Start from a template
                    </h3>
                    <div
                      className="notes-surface__templates"
                      role="group"
                      aria-labelledby="notes-templates-label"
                    >
                      {noteTemplates
                        .filter((template) => template.id !== DEFAULT_NOTE_TEMPLATE_ID)
                        .map((template) => {
                          const preview = template.content.replace(/\s+$/, "");
                          return (
                            <button
                              key={template.id}
                              type="button"
                              className="notes-surface__template-card"
                              onClick={() => applyTemplate(template)}
                              disabled={status.kind === "saving" || status.kind === "deleting"}
                              aria-label={`Start from ${template.title} template`}
                            >
                              <span className="notes-surface__template-title">{template.title}</span>
                              <span className="notes-surface__template-preview" aria-hidden>
                                {preview.length > 0 ? preview : "Empty"}
                              </span>
                            </button>
                          );
                        })}
                    </div>
                  </div>
                ) : null}
                <NoteContextMenu
                  point={contextMenuPoint}
                  hasSelection={hasSelection}
                  onClose={closeContextMenu}
                  onCut={() => copySelection(true)}
                  onCopy={() => copySelection(false)}
                  onPaste={pasteClipboard}
                  onAskInChat={
                    onDiscussNote
                      ? () => {
                          if (!selectedNoteId || !refine.selection) return;
                          onDiscussNote({ id: selectedNoteId, title: noteTitle }, refine.selection.text);
                        }
                      : undefined
                  }
                  onAskAi={openAskAi}
                  onFixSpelling={openSpellCheck}
                  onAlternatives={openAlternatives}
                  onTighten={openTighten}
                />
                {refine.expanded ? <NoteRefinePanel refine={refine} /> : null}
              </div>
              {status.kind === "error" ? <p className="notes-surface__error">{status.message}</p> : null}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
