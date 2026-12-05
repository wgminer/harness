import { useState, useEffect, useRef, useCallback } from "react";
import { OPENAI_CHAT_MODEL } from "../../shared/openaiModels";
import { DICTATION_POLISH_INSTRUCTION } from "../../shared/dictationPolish";
import { chatPlaceholder } from "../../shared/chatModes";
import { ChatTitleModal } from "./ChatTitleModal";
import { ChatSurface } from "./ChatSurface";
import { ChatInput } from "./ChatInput";
import { DictationSuggestedPromptChips } from "./DictationSuggestedPromptChips";
import { useChatInput, type ChatInputDraft } from "./useChatInput";
import {
  type Message,
  formatMessageNoteTitle,
  type LiveNoteStream,
} from "./chatHelpers";
import { shouldFocusChatInputAfterTurn } from "./chatInputFocusPolicy";
import { shouldApplyTurnUpdate } from "./chatTurnFlow";
import {
  mergeAssistantFromStorage,
  noteStaleStreamEndExpected,
  consumeStaleStreamEnd,
  type AssistantSyncFields,
} from "./assistantStorageSync";
import { scheduleAfterStreamEndSync } from "./streamEndScheduling";
import { stripSentAtPrefix } from "../../shared/chatTemporalContext";
import { chatRequiresApiKeyMessage } from "../../shared/setupState";
import {
  clampDictationReplyAction,
  dictationReplyActionLabel,
  type DictationReplyAction,
} from "../../shared/dictationSuggestedPrompts";
import type { ConversationSessionKind } from "../../shared/conversationSession";
import { NewPromptCornerMeta, NewPromptHeaderQuote, NewPromptWordsDictated } from "./NewPromptHome";
import { useInputRim } from "./inputRim/InputRimJig";
import { useConversationTitleModal } from "./useConversationTitleModal";
import { useDictationText } from "./useDictationText";
import { ComposerView } from "../composer/ComposerView";

interface ChatViewProps {
  conversationId: string | null;
  /** Seed for the details modal title field; matches the sidebar / window title. */
  displayTitle: string;
  /** Parent increments when the window title is clicked to open conversation details. */
  openTitleModalNonce?: number;
  onConversationCreated: () => void;
  /** Called when the first message creates a new conversation (New prompt screen). */
  onAssignConversationId: (id: string) => void;
  /** Text from the global hotkey — send vs pre-fill follows recording.autoSend unless draft-only. */
  pendingHotkeyText?: string | null;
  /** If true, always pre-fill input (never auto-send), e.g. recording stopped while the app was unfocused. */
  pendingHotkeyDraftOnly?: boolean;
  chatInputDraft?: ChatInputDraft | null;
  onChatInputDraftConsumed?: () => void;
  onPendingHotkeyTextConsumed?: () => void;
  /** Fires when this chat is waiting on / streaming from the model (not chat input voice). */
  onChatActivityChange?: (active: boolean) => void;
  /** Parent increments when the chat input should be focused. */
  focusChatInputNonce?: number;
  onOpenNotesView?: (noteId: string) => void;
  onOpenConversation?: (conversationId: string) => void;
  onOpenImage?: (imageId: string) => void;
  /** Refresh the notes library after agent tools create/update/delete notes. */
  onNotesChanged?: () => void;
  /** When false, chat/polish/reply are blocked with a setup message. */
  openAIConfigured?: boolean;
  /** True while the chat view is on screen and can show focused Fn recording. */
  mirrorGlobalFnRecording?: boolean;
  /** Persisted mode for the open conversation (from list meta). */
  /** Cached dictation strip action from conversation meta (`run` or vocab word). */
  conversationDictationReplyAction?: string | null;
  /** When the conversation was created (ms); used in the details modal. */
  conversationCreatedAt?: number | null;
  /** Dictation vs chat session kind from list meta. */
  conversationSessionKind?: ConversationSessionKind | null;
  /** True once an assistant reply exists (dictation → chat transition). */
  conversationHasAssistantReply?: boolean;
}

export function ChatView({
  conversationId,
  displayTitle,
  openTitleModalNonce,
  onConversationCreated,
  onAssignConversationId,
  pendingHotkeyText,
  pendingHotkeyDraftOnly,
  chatInputDraft,
  onChatInputDraftConsumed,
  onPendingHotkeyTextConsumed,
  onChatActivityChange,
  focusChatInputNonce,
  onOpenNotesView,
  onOpenConversation,
  onOpenImage,
  onNotesChanged,
  openAIConfigured = true,
  mirrorGlobalFnRecording = false,
  conversationDictationReplyAction = null,
  conversationCreatedAt = null,
  conversationSessionKind = null,
  conversationHasAssistantReply = false,
}: ChatViewProps) {
  /** Set synchronously on first send so thread UI mounts before parent re-renders. */
  const [draftConversationId, setDraftConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const effectiveConversationId = conversationId ?? draftConversationId;
  const isNewPromptMode = effectiveConversationId === null && messages.length === 0;
  const [activeAssistantMessageId, setActiveAssistantMessageId] = useState<string | null>(null);
  const activeAssistantMessageIdRef = useRef<string | null>(null);
  const [isTurnPending, setIsTurnPending] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // Message / code-block key -> note it was saved as, so the button can reopen it.
  const [savedNoteIds, setSavedNoteIds] = useState<Record<string, string>>({});
  const [activeChatModel, setActiveChatModel] = useState(OPENAI_CHAT_MODEL);
  const activeChatModelRef = useRef(OPENAI_CHAT_MODEL);
  const conversationIdRef = useRef<string | null>(conversationId);
  const sendingRef = useRef(false);
  const isStreamingRef = useRef(false);

  /** After plain dictation, show polish next to reply (polish targets the dictated turn only). */
  const [polishHintAfterDictation, setPolishHintAfterDictation] = useState(false);
  const [dictationReplyAction, setDictationReplyAction] = useState<DictationReplyAction | null>(
    null,
  );
  const [dictationReplyActionLoading, setDictationReplyActionLoading] = useState(false);
  const dictationReplyEnsureForRef = useRef<string | null>(null);

  const [liveNoteStream, setLiveNoteStream] = useState<LiveNoteStream | null>(null);

  /** Tool calls for the assistant turn currently being streamed; shown inline and then stored on the message when stream ends. */
  const chatAreaRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLDivElement>(null);
  const prevConversationIdRef = useRef<string | null | undefined>(undefined);
  const resetChatInputRef = useRef<() => void>(() => {});
  const firstSendInProgressRef = useRef(false);
  const messagesRef = useRef<Message[]>([]);
  const nextMessageIdRef = useRef(0);
  const turnIdRef = useRef(0);
  const activeTurnIdRef = useRef<number | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const pendingStaleStreamEndsRef = useRef(0);

  const sending = isTurnPending || isStreaming || isStopping;

  const titleModal = useConversationTitleModal({
    conversationId: effectiveConversationId,
    displayTitle,
    openTitleModalNonce,
    mirrorGlobalFnRecording,
    onTitleSaved: onConversationCreated,
  });
  const { closeTitleModal } = titleModal;

  useEffect(() => {
    conversationIdRef.current = effectiveConversationId;
  }, [effectiveConversationId]);


  useEffect(() => {
    if (conversationId) setDraftConversationId(null);
  }, [conversationId]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);
  useEffect(() => {
    activeAssistantMessageIdRef.current = activeAssistantMessageId;
  }, [activeAssistantMessageId]);
  useEffect(() => {
    isStreamingRef.current = isStreaming;
  }, [isStreaming]);

  useEffect(() => {
    activeChatModelRef.current = activeChatModel;
  }, [activeChatModel]);

  const makeMessageId = useCallback((prefix: "user" | "assistant" | "history") => {
    const id = `${prefix}-${Date.now()}-${nextMessageIdRef.current}`;
    nextMessageIdRef.current += 1;
    return id;
  }, []);

  const isTurnCurrent = useCallback((turnId: number, signal?: AbortSignal) => {
    return shouldApplyTurnUpdate({
      activeTurnId: activeTurnIdRef.current,
      expectedTurnId: turnId,
      aborted: !!signal?.aborted,
    });
  }, []);

  const focusChatInput = useCallback(() => {
    requestAnimationFrame(() => {
      chatInputRef.current?.querySelector<HTMLTextAreaElement>(".chat-input-field")?.focus();
    });
  }, []);

  const completeTurn = useCallback((turnId: number, documentHasFocus = document.hasFocus()) => {
    if (activeTurnIdRef.current !== turnId) return;
    activeTurnIdRef.current = null;
    streamAbortRef.current = null;
    isStreamingRef.current = false;
    activeAssistantMessageIdRef.current = null;
    firstSendInProgressRef.current = false;
    setIsTurnPending(false);
    setIsStreaming(false);
    setIsStopping(false);
    setActiveAssistantMessageId(null);
    if (shouldFocusChatInputAfterTurn(documentHasFocus)) {
      focusChatInput();
    }
  }, [focusChatInput]);

  const syncAssistantFromStorage = useCallback(async (convId: string, assistantId: string | null) => {
    if (!assistantId) return;
    const list = await window.harness.memory.getMessages(convId);
    const lastAssistant = [...list].reverse().find((m) => m.role === "assistant");
    if (!lastAssistant) return;
    const stored: AssistantSyncFields = {
      content: lastAssistant.content ?? "",
      toolCalls: (lastAssistant as Message).toolCalls,
      model: (lastAssistant as Message).model,
    };
    const storedReasoning = (lastAssistant as Message).reasoning;
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== assistantId) return m;
        const merged = mergeAssistantFromStorage(m, stored);
        const next = merged ? { ...m, ...merged } : m;
        return storedReasoning && !next.reasoning ? { ...next, reasoning: storedReasoning } : next;
      })
    );
  }, []);

  const beginNewTurn = useCallback(() => {
    const priorAbort = streamAbortRef.current;
    const supersedingInFlight = sendingRef.current || isStreamingRef.current;
    if (priorAbort && !priorAbort.signal.aborted) {
      priorAbort.abort();
    }
    if (sendingRef.current) {
      void window.harness.chat.stop().catch(() => {});
    }
    if (supersedingInFlight) {
      pendingStaleStreamEndsRef.current = noteStaleStreamEndExpected(
        pendingStaleStreamEndsRef.current
      );
    }
    const nextTurnId = turnIdRef.current + 1;
    turnIdRef.current = nextTurnId;
    activeTurnIdRef.current = nextTurnId;
    streamAbortRef.current = new AbortController();
    setIsTurnPending(true);
    setIsStreaming(false);
    setLiveNoteStream(null);
    return { turnId: nextTurnId, signal: streamAbortRef.current.signal };
  }, []);

  const applyAssistantChunk = useCallback((assistantId: string, updater: (prev: string) => string) => {
    setMessages((prev) =>
      prev.map((message) =>
        message.id === assistantId
          ? {
              ...message,
              content: updater(message.content),
            }
          : message
      )
    );
  }, []);

  const setAssistantToolCall = useCallback((assistantId: string, toolName: string, payload: unknown) => {
    setMessages((prev) =>
      prev.map((message) => {
        if (message.id !== assistantId) return message;
        const existing = message.toolCalls ?? [];
        const entry = { toolName, payload };
        if (toolName === "note_create" || toolName === "open_long_response") {
          const idx = existing.findIndex((tc) => tc.toolName === toolName);
          const toolCalls =
            idx >= 0 ? existing.map((tc, i) => (i === idx ? entry : tc)) : [...existing, entry];
          return { ...message, toolCalls };
        }
        return { ...message, toolCalls: [...existing, entry] };
      })
    );
  }, []);

  const appendAssistantPlaceholder = useCallback((assistantMessageId: string) => {
    setMessages((prev) => [
      ...prev,
      {
        id: assistantMessageId,
        role: "assistant",
        content: "",
        toolCalls: [],
        model: activeChatModelRef.current,
        timestamp: Date.now(),
      },
    ]);
  }, []);

  const runAssistantTurn = useCallback(
    async (args: {
      turnId: number;
      signal: AbortSignal;
      assistantId: string;
      backend: () => Promise<unknown>;
    }) => {
      const { turnId, signal, assistantId, backend } = args;
      try {
        await backend();
        onConversationCreated();
      } catch (e) {
        const wasAborted = signal.aborted || String(e).toLowerCase().includes("abort");
        if (wasAborted) {
          completeTurn(turnId);
          return;
        }
        if (!isTurnCurrent(turnId, signal)) return;
        const errorText = `[Error: ${e instanceof Error ? e.message : String(e)}]`;
        applyAssistantChunk(assistantId, () => errorText);
        completeTurn(turnId);
      }
    },
    [applyAssistantChunk, completeTurn, isTurnCurrent, onConversationCreated]
  );

  useEffect(() => {
    setActiveChatModel(OPENAI_CHAT_MODEL);
  }, [effectiveConversationId]);

  /** Sidebar spinner: model reply only (not chat input voice record/transcribe). */
  const chatActivityBusy = sending;
  useEffect(() => {
    onChatActivityChange?.(chatActivityBusy);
  }, [chatActivityBusy, onChatActivityChange]);

  useEffect(() => {
    return () => onChatActivityChange?.(false);
  }, [onChatActivityChange]);

  useEffect(() => {
    const prev = prevConversationIdRef.current;
    prevConversationIdRef.current = effectiveConversationId;

    if (!effectiveConversationId) {
      if (prev != null) {
        streamAbortRef.current?.abort();
        streamAbortRef.current = null;
        activeTurnIdRef.current = null;
        void window.harness.chat.stop().catch(() => {});
        setMessages([]);
        activeAssistantMessageIdRef.current = null;
        isStreamingRef.current = false;
        setActiveAssistantMessageId(null);
        setIsTurnPending(false);
        setIsStreaming(false);
        setIsStopping(false);
        setCopiedId(null);
        setSavedNoteIds({});
        setPolishHintAfterDictation(false);
        setDictationReplyAction(null);
        setDictationReplyActionLoading(false);
        dictationReplyEnsureForRef.current = null;
        closeTitleModal();
        setLiveNoteStream(null);
        resetChatInputRef.current();
        focusChatInput();
      }
      return;
    }

    if (prev === null && (activeTurnIdRef.current != null || firstSendInProgressRef.current)) {
      return;
    }

    const switchingConversations = prev != null && prev !== effectiveConversationId;
    if (switchingConversations) {
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      activeTurnIdRef.current = null;
      void window.harness.chat.stop().catch(() => {});
    }

    resetChatInputRef.current();
    setCopiedId(null);
    setSavedNoteIds({});
    setPolishHintAfterDictation(false);
    setDictationReplyAction(
      conversationDictationReplyAction
        ? clampDictationReplyAction(conversationDictationReplyAction)
        : null,
    );
    setDictationReplyActionLoading(false);
    dictationReplyEnsureForRef.current = null;
    closeTitleModal();
    setLiveNoteStream(null);
    if (switchingConversations) {
      setIsStopping(false);
      setIsTurnPending(false);
      setIsStreaming(false);
      isStreamingRef.current = false;
      activeAssistantMessageIdRef.current = null;
      setActiveAssistantMessageId(null);
      setMessages([]);
    }
    focusChatInput();

    const conversationId = effectiveConversationId;
    let cancelled = false;
    void (async () => {
      const [list, activeTurn] = await Promise.all([
        window.harness.memory.getMessages(conversationId),
        window.harness.chat.getActiveTurn().catch(() => null),
      ]);
      if (cancelled) return;

      const history: Message[] = list.map((m, i) => ({
        id: `history-${(m as Message).timestamp ?? Date.now()}-${i}`,
        role: m.role,
        content: m.content,
        toolCalls: (m as Message).toolCalls,
        timestamp: (m as Message).timestamp,
        model: (m as Message).model,
        reasoning: (m as Message).reasoning,
      }));

      const pendingForThis =
        activeTurn &&
        activeTurn.conversationId === conversationId &&
        activeTurn.hasActiveStream;

      if (pendingForThis) {
        const nextTurnId = turnIdRef.current + 1;
        turnIdRef.current = nextTurnId;
        activeTurnIdRef.current = nextTurnId;
        streamAbortRef.current = new AbortController();
        setIsTurnPending(true);
        // Live backend stream must accept later chunks.
        setIsStreaming(true);
        isStreamingRef.current = true;

        const assistantId = makeMessageId("assistant");
        activeAssistantMessageIdRef.current = assistantId;
        setActiveAssistantMessageId(assistantId);
        setMessages([
          ...history,
          {
            id: assistantId,
            role: "assistant",
            content: activeTurn.content || "",
            reasoning: activeTurn.reasoning || undefined,
            model: activeChatModelRef.current,
            timestamp: Date.now(),
          },
        ]);
        return;
      }

      if (!switchingConversations && activeTurnIdRef.current != null) {
        // Remount while a local turn is in flight but backend has nothing pending —
        // keep whatever messages React still has only if we wiped them; we didn't.
        return;
      }

      setIsTurnPending(false);
      setIsStreaming(false);
      isStreamingRef.current = false;
      activeTurnIdRef.current = null;
      streamAbortRef.current = null;
      activeAssistantMessageIdRef.current = null;
      setActiveAssistantMessageId(null);
      setMessages(history);
    })();

    return () => {
      cancelled = true;
    };
  }, [effectiveConversationId, focusChatInput, makeMessageId, closeTitleModal]);

  useEffect(() => {
    const unsub = window.harness.chat.onToolPanelUpdate((cid, toolName, payload) => {
      if (cid !== conversationIdRef.current) return;
      const assistantId = activeAssistantMessageId;
      const turnId = activeTurnIdRef.current;
      const signal = streamAbortRef.current?.signal;
      if (!assistantId || turnId == null || !isTurnCurrent(turnId, signal)) return;

      if (toolName === "note_create") {
        const p = payload as {
          attachedToMessage?: boolean;
          summary?: string;
        };
        if (p?.attachedToMessage && typeof p.summary === "string" && p.summary.trim()) {
          applyAssistantChunk(assistantId, () => p.summary!.trim());
          setAssistantToolCall(assistantId, toolName, payload);
        } else {
          setAssistantToolCall(assistantId, toolName, payload);
        }
        onNotesChanged?.();
        return;
      }

      if (toolName === "note_delete" || toolName === "note_save") {
        setAssistantToolCall(assistantId, toolName, payload);
        onNotesChanged?.();
        return;
      }

      if (toolName === "open_long_response") return;
      setAssistantToolCall(assistantId, toolName, payload);
    });
    return () => {
      unsub();
    };
  }, [
    activeAssistantMessageId,
    applyAssistantChunk,
    isTurnCurrent,
    onConversationCreated,
    onNotesChanged,
    setAssistantToolCall,
  ]);

  useEffect(() => {
    const unsubChunk = window.harness.chat.onStreamChunk((cid, chunk) => {
      if (cid !== conversationIdRef.current) return;
      if (!isStreamingRef.current) return;
      const assistantId = activeAssistantMessageIdRef.current;
      const turnId = activeTurnIdRef.current;
      const signal = streamAbortRef.current?.signal;
      if (!assistantId || turnId == null || !isTurnCurrent(turnId, signal)) return;
      applyAssistantChunk(assistantId, (prev) => stripSentAtPrefix(prev + chunk));
    });
    const unsubReasoning = window.harness.chat.onStreamReasoning((cid, chunk) => {
      if (cid !== conversationIdRef.current) return;
      if (!isStreamingRef.current) return;
      const assistantId = activeAssistantMessageIdRef.current;
      const turnId = activeTurnIdRef.current;
      const signal = streamAbortRef.current?.signal;
      if (!assistantId || turnId == null || !isTurnCurrent(turnId, signal)) return;
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, reasoning: (m.reasoning ?? "") + chunk } : m)),
      );
    });
    const unsubEnd = window.harness.chat.onStreamEnd((cid) => {
      if (cid !== conversationIdRef.current) return;
      const stale = consumeStaleStreamEnd(pendingStaleStreamEndsRef.current);
      pendingStaleStreamEndsRef.current = stale.pending;
      if (stale.ignore) return;
      const turnId = activeTurnIdRef.current;
      if (turnId == null) return;
      const assistantId = activeAssistantMessageIdRef.current;
      const documentHasFocus = document.hasFocus();
      void syncAssistantFromStorage(cid, assistantId).finally(() => {
        scheduleAfterStreamEndSync(() => {
          if (activeTurnIdRef.current === turnId) {
            completeTurn(turnId, documentHasFocus);
          }
        });
      });
    });
    return () => {
      unsubChunk();
      unsubReasoning();
      unsubEnd();
    };
  }, [applyAssistantChunk, completeTurn, isTurnCurrent, syncAssistantFromStorage]);

  useEffect(() => {
    const unsubOpen = window.harness.chat.onNoteStreamOpen((cid, noteId, title, summary) => {
      if (cid !== conversationIdRef.current) return;
      const assistantId = activeAssistantMessageIdRef.current;
      if (!assistantId) return;
      setLiveNoteStream({ noteId, title, summary, body: "" });
      applyAssistantChunk(assistantId, () => summary);
      setAssistantToolCall(assistantId, "note_create", {
        note: { id: noteId, title },
        summary,
        attachedToMessage: true,
      });
      onNotesChanged?.();
    });
    const unsubChunk = window.harness.chat.onNoteStreamChunk((cid, noteId, chunk) => {
      if (cid !== conversationIdRef.current) return;
      setLiveNoteStream((prev) =>
        prev && prev.noteId === noteId ? { ...prev, body: prev.body + chunk } : prev,
      );
    });
    const unsubClose = window.harness.chat.onNoteStreamClose((cid, noteId) => {
      if (cid !== conversationIdRef.current) return;
      const assistantId = activeAssistantMessageIdRef.current;
      setLiveNoteStream((prev) => {
        if (!prev || prev.noteId !== noteId) return prev;
        if (assistantId) {
          setAssistantToolCall(assistantId, "note_create", {
            note: { id: prev.noteId, title: prev.title },
            summary: prev.summary,
            attachedToMessage: true,
          });
        }
        return null;
      });
      // Body/word count may have changed after the stream landed.
      onNotesChanged?.();
    });
    return () => {
      unsubOpen();
      unsubChunk();
      unsubClose();
    };
  }, [applyAssistantChunk, onNotesChanged, setAssistantToolCall]);

  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      activeTurnIdRef.current = null;
      void window.harness.chat.stop().catch(() => {});
    };
  }, []);

  const streamingContent = activeAssistantMessageId
    ? messages.find((m) => m.id === activeAssistantMessageId)?.content ?? ""
    : "";

  const setVoiceErrorRef = useRef<(message: string | null) => void>(() => {});

  const blockLlmAction = useCallback((): false => {
    setVoiceErrorRef.current(chatRequiresApiKeyMessage());
    return false;
  }, []);

  /** Core send logic; accepts text directly so it can be called programmatically (e.g. hotkey injection). */
  const sendText = useCallback(
    async (text: string, opts?: { fromDictation?: boolean }, targetConversationId?: string) => {
      const convId = targetConversationId ?? effectiveConversationId;
      if (!text.trim() || !convId) return;
      if (!openAIConfigured) {
        blockLlmAction();
        return;
      }
      if (opts?.fromDictation) setPolishHintAfterDictation(true);
      else setPolishHintAfterDictation(false);

      conversationIdRef.current = convId;

      const { turnId, signal } = beginNewTurn();
      const userMessageId = makeMessageId("user");
      const assistantMessageId = makeMessageId("assistant");
      activeAssistantMessageIdRef.current = null;
      setActiveAssistantMessageId(null);
      setMessages((prev) => [
        ...prev,
        { id: userMessageId, role: "user", content: text, timestamp: Date.now() },
      ]);
      if (!isTurnCurrent(turnId, signal)) return;

      activeAssistantMessageIdRef.current = assistantMessageId;
      setActiveAssistantMessageId(assistantMessageId);
      appendAssistantPlaceholder(assistantMessageId);
      if (!isTurnCurrent(turnId, signal)) return;

      setIsTurnPending(false);
      isStreamingRef.current = true;
      setIsStreaming(true);
      focusChatInput();
      await runAssistantTurn({
        turnId,
        signal,
        assistantId: assistantMessageId,
        backend: () => window.harness.chat.send(convId, text),
      });
    },
    [
      appendAssistantPlaceholder,
      beginNewTurn,
      blockLlmAction,
      effectiveConversationId,
      focusChatInput,
      isTurnCurrent,
      makeMessageId,
      openAIConfigured,
      runAssistantTurn,
    ]
  );

  const ensureConversationAndSend = useCallback(
    async (
      text: string,
      opts?: { fromDictation?: boolean; recordingPath?: string },
    ): Promise<boolean> => {
      if (!openAIConfigured) {
        return blockLlmAction();
      }
      let convId = effectiveConversationId;
      if (!convId) {
        convId = await window.harness.memory.createConversation();
        firstSendInProgressRef.current = true;
        setDraftConversationId(convId);
        conversationIdRef.current = convId;
        onAssignConversationId(convId);
      }
      await sendText(text, opts, convId);
      if (opts?.recordingPath) {
        void window.harness.memory
          .linkDictationRecording(convId, opts.recordingPath)
          .catch(() => {});
      }
      return true;
    },
    [
      blockLlmAction,
      effectiveConversationId,
      onAssignConversationId,
      openAIConfigured,
      sendText,
    ]
  );

  /** Post-strip polish: replace last user dictation with instruction + same text, then stream. */
  const polishLastUserFromStrip = useCallback(async () => {
    if (!effectiveConversationId) return;
    if (!openAIConfigured) {
      blockLlmAction();
      return;
    }
    const last = messagesRef.current[messagesRef.current.length - 1];
    if (!last || last.role !== "user" || !last.content?.trim()) return;
    setPolishHintAfterDictation(false);
    const instruction = DICTATION_POLISH_INSTRUCTION;
    const t1 = Date.now();
    const t2 = t1 + 1;
    const transcript = last.content;
    const { turnId, signal } = beginNewTurn();
    const instructionId = makeMessageId("user");
    const transcriptId = makeMessageId("user");
    const assistantMessageId = makeMessageId("assistant");
    activeAssistantMessageIdRef.current = null;
    setActiveAssistantMessageId(null);
    setMessages((prev) => [
      ...prev.slice(0, -1),
      { id: instructionId, role: "user", content: instruction, timestamp: t1 },
      { id: transcriptId, role: "user", content: transcript, timestamp: t2 },
    ]);
    if (!isTurnCurrent(turnId, signal)) return;
    activeAssistantMessageIdRef.current = assistantMessageId;
    setActiveAssistantMessageId(assistantMessageId);
    appendAssistantPlaceholder(assistantMessageId);
    if (!isTurnCurrent(turnId, signal)) return;
    setIsTurnPending(false);
    isStreamingRef.current = true;
    setIsStreaming(true);
    await runAssistantTurn({
      turnId,
      signal,
      assistantId: assistantMessageId,
      backend: () => window.harness.chat.polishLastUser(effectiveConversationId),
    });
  }, [
    appendAssistantPlaceholder,
    beginNewTurn,
    blockLlmAction,
    effectiveConversationId,
    isTurnCurrent,
    makeMessageId,
    openAIConfigured,
    runAssistantTurn,
  ]);

  const chatInput = useChatInput({
    onSubmit: ensureConversationAndSend,
    pendingHotkeyText,
    pendingHotkeyDraftOnly,
    onPendingHotkeyTextConsumed,
    chatInputDraft,
    onChatInputDraftConsumed,
    focusChatInputNonce,
    chatInputRef,
    submitDisabled: sending,
    allowHotkeyWithoutConversation: true,
    hasConversation: effectiveConversationId != null,
    voiceLanding: { surface: "chat", conversationId },
  });

  resetChatInputRef.current = chatInput.resetChatInput;
  setVoiceErrorRef.current = chatInput.setVoiceError;

  const generateReply = useCallback(async () => {
    if (!effectiveConversationId) return;
    if (!openAIConfigured) {
      blockLlmAction();
      return;
    }
    const { turnId, signal } = beginNewTurn();
    const assistantMessageId = makeMessageId("assistant");
    activeAssistantMessageIdRef.current = assistantMessageId;
    setActiveAssistantMessageId(assistantMessageId);
    appendAssistantPlaceholder(assistantMessageId);
    setIsTurnPending(false);
    isStreamingRef.current = true;
    setIsStreaming(true);
    await runAssistantTurn({
      turnId,
      signal,
      assistantId: assistantMessageId,
      backend: () => window.harness.chat.generateReply(effectiveConversationId),
    });
  }, [
    appendAssistantPlaceholder,
    beginNewTurn,
    blockLlmAction,
    effectiveConversationId,
    makeMessageId,
    openAIConfigured,
    runAssistantTurn,
  ]);

  const dictationText = useDictationText(effectiveConversationId, setMessages);

  const handleDictationStripSelect = useCallback(
    async (prompt: string) => {
      const action = clampDictationReplyAction(prompt);
      // The reply reads the stored dictation, so save Composer edits first.
      await dictationText.flush();
      if (action === "run") {
        void generateReply();
        return;
      }
      void ensureConversationAndSend(action);
    },
    [dictationText, ensureConversationAndSend, generateReply],
  );

  const saveMessageToNotes = useCallback(
    async (messageId: string, content: string, messageTimestamp?: number) => {
      const existingNoteId = savedNoteIds[messageId];
      if (existingNoteId) {
        onOpenNotesView?.(existingNoteId);
        return;
      }
      const trimmed = content.trim();
      if (!trimmed) return;
      try {
        const title =
          messageTimestamp != null ? formatMessageNoteTitle(messageTimestamp) : undefined;
        const note = await window.harness.notes.create(title, trimmed, {
          conversationId: conversationIdRef.current ?? undefined,
        });
        setSavedNoteIds((prev) => ({ ...prev, [messageId]: note.id }));
        onNotesChanged?.();
        onOpenNotesView?.(note.id);
      } catch {
        // Ignore; user can retry.
      }
    },
    [onNotesChanged, onOpenNotesView, savedNoteIds]
  );


  const awaitingReply =
    !isNewPromptMode &&
    messages.length > 0 &&
    messages[messages.length - 1]?.role === "user" &&
    !activeAssistantMessageId;

  /** Single user turn (dictation): suggested prompts in the reply strip. */
  const isDictationReplyStrip = awaitingReply && messages.length === 1;
  const dictationMessage = isDictationReplyStrip ? messages[0] : null;

  const chatInputPlaceholder = chatPlaceholder();

  useEffect(() => {
    if (conversationDictationReplyAction) {
      setDictationReplyAction(clampDictationReplyAction(conversationDictationReplyAction));
    }
  }, [conversationDictationReplyAction, effectiveConversationId]);

  useEffect(() => {
    if (!isDictationReplyStrip || !effectiveConversationId) {
      dictationReplyEnsureForRef.current = null;
      if (!isDictationReplyStrip) {
        setDictationReplyActionLoading(false);
      }
      return;
    }

    const unsub = window.harness.chat.onDictationReplyActionUpdated((cid, action) => {
      if (cid !== effectiveConversationId) return;
      setDictationReplyAction(clampDictationReplyAction(action));
      setDictationReplyActionLoading(false);
    });

    if (dictationReplyAction != null) {
      setDictationReplyActionLoading(false);
      return () => unsub();
    }

    if (dictationReplyEnsureForRef.current === effectiveConversationId) {
      return () => unsub();
    }
    dictationReplyEnsureForRef.current = effectiveConversationId;
    setDictationReplyActionLoading(true);
    void window.harness.chat
      .ensureDictationReplyAction(effectiveConversationId)
      .then((action) => {
        if (dictationReplyEnsureForRef.current !== effectiveConversationId) return;
        setDictationReplyAction(clampDictationReplyAction(action));
      })
      .catch(() => {
        if (dictationReplyEnsureForRef.current !== effectiveConversationId) return;
        setDictationReplyAction("run");
      })
      .finally(() => {
        if (dictationReplyEnsureForRef.current === effectiveConversationId) {
          setDictationReplyActionLoading(false);
        }
      });

    return () => unsub();
  }, [isDictationReplyStrip, effectiveConversationId, dictationReplyAction]);

  const replyModeControl = isDictationReplyStrip ? (
    <DictationSuggestedPromptChips
      prompts={
        dictationReplyAction != null ? [dictationReplyActionLabel(dictationReplyAction)] : []
      }
      loading={dictationReplyActionLoading || dictationReplyAction == null}
      onSelect={handleDictationStripSelect}
      disabled={sending || !openAIConfigured || dictationReplyActionLoading}
    />
  ) : null;

  const chatInputProps = {
    input: chatInput.input,
    onInputChange: chatInput.setInput,
    onSend: () => void chatInput.send(),
    onStop: () => {
      const turnId = activeTurnIdRef.current;
      if (turnId == null || isStopping) return;
      setIsStopping(true);
      streamAbortRef.current?.abort();
      void window.harness.chat
        .stop()
        .catch(() => {})
        .finally(() => {
          window.setTimeout(() => {
            if (activeTurnIdRef.current === turnId) {
              completeTurn(turnId);
            }
          }, 1500);
        });
    },
    sending: sending || chatInput.chatInputBusy,
    stopping: isStopping,
    voiceState: chatInput.voiceState,
    voiceError: chatInput.voiceError,
    recordingMs: chatInput.recordingMs,
    onStartRecording: () => void chatInput.startRecording(),
    onStopRecording: () => void chatInput.stopAndTranscribe(),
    onCancelRecording: () => void chatInput.cancelRecording(),
    attachedAudioName: chatInput.attachedAudioFile?.name ?? null,
    attachmentTranscribing: chatInput.attachmentTranscribing,
    attachmentError: chatInput.attachmentError,
    onAttachAudio: (file: File | null) => {
      chatInput.setAttachedAudioFile(file);
      chatInput.setAttachmentError(null);
    },
    onRemoveAttachedAudio: () => {
      chatInput.setAttachedAudioFile(null);
      chatInput.setAttachmentError(null);
    },
    onAttachmentError: (message: string | null) => {
      chatInput.setAttachmentError(message);
    },
    pastedBlocks: chatInput.pastedBlocks,
    onPasteLarge: (text: string) => chatInput.addPastedBlock(text),
    onAttachText: chatInput.addPastedBlock,
    onRemovePastedBlock: chatInput.removePastedBlock,
    onInlinePastedBlock: chatInput.inlinePastedBlock,
    focusChatInputNonce,
    inputRef: chatInput.inputRef,
    placeholder: chatInputPlaceholder,
  };

  const inputRim = useInputRim();

  if (isNewPromptMode) {
    return (
      <>
        <div className="new-chat-pane">
          <NewPromptWordsDictated />
          <NewPromptCornerMeta />
          <div className="new-chat-center">
            <div className="new-chat-center-stack">
              <div
                ref={chatInputRef}
                className="new-chat-input"
                data-testid="chat-input"
                role="group"
                aria-label="Chat input"
                {...inputRim.hostProps}
              >
                <ChatInput {...chatInputProps} />
              </div>
              <NewPromptHeaderQuote />
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {/* A dictation with no reply yet opens in the Composer; its reply pills share the bottom strip. */}
      {isDictationReplyStrip && dictationMessage ? (
        <div className="chat-pane">
          <ComposerView
            key={`${effectiveConversationId ?? ""}:${dictationMessage.id}`}
            initialText={dictationMessage.content}
            onTextChange={dictationText.onChange}
            actions={replyModeControl}
          />
        </div>
      ) : (
        <ChatSurface
          chatAreaRef={chatAreaRef}
          chatInputRef={chatInputRef}
          displayMessages={messages}
          copiedId={copiedId}
          savedNoteIds={savedNoteIds}
          onCopied={setCopiedId}
          onSaveToNotes={saveMessageToNotes}
          streamingContent={streamingContent}
          polishHintAfterDictation={polishHintAfterDictation}
          llmActionsEnabled={openAIConfigured}
          onPolish={polishLastUserFromStrip}
          replyModeControl={replyModeControl}
          liveNoteStream={liveNoteStream}
          onOpenNoteInEditor={onOpenNotesView}
          onOpenConversation={onOpenConversation}
          onOpenImage={onOpenImage}
          {...chatInputProps}
          messagesTestId="chat-messages"
          chatInputTestId="chat-input"
          hideChatInput={isDictationReplyStrip}
          threadKey={effectiveConversationId ?? ""}
        />
      )}
      <ChatTitleModal
        open={titleModal.open}
        onClose={closeTitleModal}
        titleDraft={titleModal.titleDraft}
        onTitleDraftChange={titleModal.setTitleDraft}
        onSave={() => void titleModal.save()}
        saving={titleModal.saving}
        sessionKind={conversationSessionKind}
        hasAssistantReply={conversationHasAssistantReply}
        createdAt={conversationCreatedAt}
        messageCount={messages.length}
        recordings={titleModal.recordings}
        recordingsLoading={titleModal.recordingsLoading}
        onShowRecordingInFinder={titleModal.showRecordingInFinder}
      />
    </>
  );
}
