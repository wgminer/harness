import { useLayoutEffect, useRef } from "react";
import type { MutableRefObject, ReactNode, RefObject } from "react";
import { ChatInput } from "./ChatInput";
import type { PastedTextBlock } from "./pastedText";
import { ChatMessageList } from "./ChatMessageList";
import {
  type Message,
  type VoiceState,
  type LiveNoteStream,
} from "./chatHelpers";
import { useChatScrollController } from "./scroll/useChatScrollController";

export type { LiveNoteStream } from "./chatHelpers";

interface ChatSurfaceProps {
  chatAreaRef: RefObject<HTMLDivElement>;
  chatInputRef: RefObject<HTMLDivElement>;
  displayMessages: Message[];
  copiedId: string | null;
  savedNoteIds: Record<string, string>;
  onCopied: (id: string | null) => void;
  onSaveToNotes: (id: string, content: string, messageTimestamp?: number) => void | Promise<void>;
  streamingContent: string;
  sending: boolean;
  polishHintAfterDictation: boolean;
  llmActionsEnabled?: boolean;
  onPolish: () => void;
  liveNoteStream?: LiveNoteStream | null;
  onOpenNoteInEditor?: (noteId: string) => void;
  onOpenConversation?: (conversationId: string) => void;
  onOpenImage?: (imageId: string) => void;
  input: string;
  onInputChange: (next: string) => void;
  onSend: () => void | Promise<void>;
  onStop: () => void;
  voiceState: VoiceState;
  voiceError: string | null;
  recordingMs: number;
  onStartRecording: () => void | Promise<void>;
  onStopRecording: () => void | Promise<void>;
  onCancelRecording: () => void | Promise<void>;
  attachedAudioName: string | null;
  attachmentTranscribing: boolean;
  attachmentError: string | null;
  onAttachAudio: (file: File | null) => void;
  onRemoveAttachedAudio: () => void;
  onAttachmentError?: (message: string | null) => void;
  onAttachText?: (text: string, name: string) => void;
  pastedBlocks?: PastedTextBlock[];
  onPasteLarge?: (text: string) => void;
  onRemovePastedBlock?: (id: string) => void;
  onInlinePastedBlock?: (id: string) => void;
  focusChatInputNonce?: number;
  messagesTestId: string;
  chatInputTestId: string;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  placeholder?: string;
  /** Controls at the start of the chat input's action row, which then sits below the text. */
  inputActions?: ReactNode;
  /** Conversation id so the scroll controller can land on the live edge once. */
  threadKey?: string;
}

export function ChatSurface({
  chatAreaRef,
  chatInputRef,
  displayMessages,
  copiedId,
  savedNoteIds,
  onCopied,
  onSaveToNotes,
  streamingContent,
  sending,
  polishHintAfterDictation,
  llmActionsEnabled = true,
  onPolish,
  liveNoteStream,
  onOpenNoteInEditor,
  onOpenConversation,
  onOpenImage,
  input,
  onInputChange,
  onSend,
  onStop,
  voiceState,
  voiceError,
  recordingMs,
  onStartRecording,
  onStopRecording,
  onCancelRecording,
  attachedAudioName,
  attachmentTranscribing,
  attachmentError,
  onAttachAudio,
  onRemoveAttachedAudio,
  onAttachmentError,
  onAttachText,
  pastedBlocks,
  onPasteLarge,
  onRemovePastedBlock,
  onInlinePastedBlock,
  focusChatInputNonce,
  messagesTestId,
  chatInputTestId,
  inputRef,
  placeholder,
  inputActions,
  threadKey,
}: ChatSurfaceProps) {
  const chatPaneRef = useRef<HTMLDivElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const centerSingleMessage =
    displayMessages.length === 1 && !sending && !streamingContent;

  const { onScroll, onKeyDown } = useChatScrollController({
    scrollRef: chatAreaRef,
    chatPaneRef,
    chatInputDockRef: chatInputRef,
    scrollEnabled: !centerSingleMessage,
    sending,
    threadKey,
    transcriptRevision: displayMessages.length,
  });

  useLayoutEffect(() => {
    if (focusChatInputNonce == null || focusChatInputNonce < 1) return;
    chatInputRef.current?.querySelector<HTMLTextAreaElement>(".chat-input-field")?.focus();
  }, [chatInputRef, focusChatInputNonce]);

  /*
   * `.chat-pane` is `position: relative`. `.chat-scroll` fills it and scrolls; bottom inset
   * padding matches the overlay `.chat-input-dock` via `--chat-input-dock-height`.
   */
  return (
    <div ref={chatPaneRef} className="chat-pane">
      <div
        ref={chatAreaRef}
        className={centerSingleMessage ? "chat-scroll chat-scroll--single-message" : "chat-scroll"}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        tabIndex={-1}
      >
        <div ref={transcriptRef} className="chat-area-inner" data-testid={messagesTestId}>
          <ChatMessageList
            displayMessages={displayMessages}
            copiedId={copiedId}
            savedNoteIds={savedNoteIds}
            onCopied={onCopied}
            onSaveToNotes={onSaveToNotes}
            streamingContent={streamingContent}
            sending={sending}
            polishHintAfterDictation={polishHintAfterDictation}
            llmActionsEnabled={llmActionsEnabled}
            onPolish={onPolish}
            liveNoteStream={liveNoteStream}
            onOpenNoteInEditor={onOpenNoteInEditor}
            onOpenConversation={onOpenConversation}
            onOpenImage={onOpenImage}
          />
          <div id="chat-live-edge" className="chat-live-edge" aria-hidden />
        </div>
      </div>
      <div
        ref={chatInputRef}
        className="chat-input-dock"
        data-testid={chatInputTestId}
        role="group"
        aria-label="Chat input"
      >
        <ChatInput
          input={input}
          onInputChange={onInputChange}
          onSend={onSend}
          onStop={onStop}
          sending={sending}
          voiceState={voiceState}
          voiceError={voiceError}
          recordingMs={recordingMs}
          onStartRecording={onStartRecording}
          onStopRecording={onStopRecording}
          onCancelRecording={onCancelRecording}
          attachedAudioName={attachedAudioName}
          attachmentTranscribing={attachmentTranscribing}
          attachmentError={attachmentError}
          onAttachAudio={onAttachAudio}
          onRemoveAttachedAudio={onRemoveAttachedAudio}
          onAttachmentError={onAttachmentError}
          onAttachText={onAttachText}
          pastedBlocks={pastedBlocks}
          onPasteLarge={onPasteLarge}
          onRemovePastedBlock={onRemovePastedBlock}
          onInlinePastedBlock={onInlinePastedBlock}
          focusChatInputNonce={focusChatInputNonce}
          inputRef={inputRef}
          placeholder={placeholder}
          layout={inputActions ? "stacked" : undefined}
          leadingActions={inputActions}
        />
      </div>
    </div>
  );
}
