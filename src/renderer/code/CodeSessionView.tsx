import { useEffect, useMemo, useRef, useState } from "react";
import { ChatSurface } from "../chat/ChatSurface";
import { useChatInput } from "../chat/useChatInput";
import { Cube, FolderCode, FolderOpen } from "../ui/icons";
import { MenuCheckItem, MenuItem, MenuSeparator } from "../ui/Menu";
import { ColumnResizer } from "./ColumnResizer";
import { FileTree } from "./FileTree";
import { ModelMenuItems } from "./ModelMenuItems";
import { PickerButton } from "./PickerButton";
import { PreviewPane } from "./PreviewPane";
import {
  closeTab,
  displayMessages,
  folderLocation,
  folderName,
  openTab,
  recentFolders,
  workingNeighbor,
  type CodeSession,
} from "./codeSession";
import type { CodeLayout } from "./useCodeLayout";
import "./code.css";

const noop = () => {};
const NO_FILES: string[] = [];

interface CodeSessionViewProps {
  session: CodeSession;
  sessions: CodeSession[];
  layout: CodeLayout;
  onUpdate: (id: string, change: (session: CodeSession) => CodeSession) => void;
  /** Resolves to whether the agent started. */
  onSend: (id: string, text: string) => Promise<boolean>;
  onStop: (id: string) => Promise<boolean>;
  onModelChange: (id: string, model: string) => Promise<boolean>;
  /** Without a folder, asks for one. */
  onChooseFolder: (id: string, folder?: string) => Promise<boolean>;
}

/** Files, chat, and preview for one agent. Mount with `key={session.id}`. */
export function CodeSessionView({
  session,
  sessions,
  layout,
  onUpdate,
  onSend,
  onStop,
  onModelChange,
  onChooseFolder,
}: CodeSessionViewProps) {
  const { id, folder, workspace } = session;
  const viewRef = useRef<HTMLDivElement>(null);
  const chatAreaRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLDivElement>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const isNew = session.messages.length === 0;
  const last = session.messages[session.messages.length - 1];
  const messages = useMemo(() => displayMessages(session), [session]);
  const neighbor = workingNeighbor(session, sessions);

  // The input lives here, so the draft is handed back to the session for when it is reopened.
  const [savedDraft] = useState(() => ({ text: session.draft, nonce: 1 }));
  const chatInput = useChatInput({
    onSubmit: (text) => onSend(id, text),
    submitDisabled: session.working,
    chatInputDraft: savedDraft,
    focusChatInputNonce: 1,
    chatInputRef,
    voiceLanding: { surface: "code", sessionId: id },
  });
  useEffect(() => {
    onUpdate(id, (s) => (s.draft === chatInput.input ? s : { ...s, draft: chatInput.input }));
  }, [id, chatInput.input, onUpdate]);

  const openFile = (path: string) => {
    onUpdate(id, (s) => openTab(s, path));
    if (!layout.previewOpen) layout.togglePreview();
  };

  const movePreviewEdge = (deltaX: number) => {
    const total = viewRef.current?.offsetWidth ?? 0;
    const space = total - (layout.filesOpen ? layout.filesWidth : 0);
    if (space > 0) layout.resizePreview(-deltaX / space);
  };

  return (
    <div ref={viewRef} className="code-view" data-testid="code-view">
      {layout.filesOpen ? (
        <div className="code-column" style={{ width: layout.filesWidth }}>
          <FileTree
            key={folder}
            name={folder ? folderName(folder) : "No folder"}
            files={workspace?.files ?? NO_FILES}
            truncated={workspace?.truncated ?? false}
            changes={workspace?.changes ?? []}
            activePath={session.activeTab}
            onOpen={openFile}
          />
          <ColumnResizer
            label="Resize files"
            onMove={layout.resizeFiles}
          />
        </div>
      ) : null}
      <div
        className="code-chat"
        style={{ flexGrow: layout.previewOpen ? 1 - layout.previewShare : 1 }}
      >
        {isNew ? (
          <div className="code-setup">
            <PickerButton
              label="Folder"
              value={folder ? folderName(folder) : "Choose a folder"}
              icon={<FolderCode size={16} />}
            >
              {(close) => (
                <>
                  {recentFolders(sessions).map((recent) => (
                    <MenuCheckItem
                      key={recent}
                      checked={recent === folder}
                      trailing={folderLocation(recent)}
                      onSelect={() => void onChooseFolder(id, recent)}
                      onClose={close}
                    >
                      {folderName(recent)}
                    </MenuCheckItem>
                  ))}
                  {recentFolders(sessions).length > 0 ? <MenuSeparator /> : null}
                  <MenuItem
                    icon={<FolderOpen size={16} />}
                    onSelect={() => {
                      close();
                      void onChooseFolder(id);
                    }}
                  >
                    Other folder…
                  </MenuItem>
                </>
              )}
            </PickerButton>
            <PickerButton label="Model" value={session.model} icon={<Cube size={16} />}>
              {(close) => (
                <ModelMenuItems
                  model={session.model}
                  onSelect={(model) => void onModelChange(id, model)}
                  onClose={close}
                />
              )}
            </PickerButton>
            <p className="code-setup__note">
              The agent can only change files in this folder. The folder is set once you send a message.
            </p>
          </div>
        ) : null}
        {neighbor ? (
          <p className="code-notice" role="status">
            “{neighbor.title}” is also working in this folder. Their edits can overwrite each other.
          </p>
        ) : null}
        <ChatSurface
          chatAreaRef={chatAreaRef}
          chatInputRef={chatInputRef}
          displayMessages={messages}
          copiedId={copiedId}
          savedNoteIds={{}}
          onCopied={setCopiedId}
          onSaveToNotes={noop}
          streamingContent={session.working && last?.role === "assistant" ? last.content : ""}
          sending={session.working}
          polishHintAfterDictation={false}
          llmActionsEnabled={false}
          onPolish={noop}
          input={chatInput.input}
          onInputChange={chatInput.setInput}
          onSend={() => void chatInput.send()}
          onStop={() => void onStop(id)}
          voiceState={chatInput.voiceState}
          voiceError={chatInput.voiceError ?? session.error}
          recordingMs={chatInput.recordingMs}
          onStartRecording={() => void chatInput.startRecording()}
          onStopRecording={() => void chatInput.stopAndTranscribe()}
          onCancelRecording={() => void chatInput.cancelRecording()}
          attachedAudioName={chatInput.attachedAudioFile?.name ?? null}
          attachmentTranscribing={chatInput.attachmentTranscribing}
          attachmentError={chatInput.attachmentError}
          onAttachAudio={(file) => {
            chatInput.setAttachedAudioFile(file);
            chatInput.setAttachmentError(null);
          }}
          onRemoveAttachedAudio={() => chatInput.setAttachedAudioFile(null)}
          onAttachmentError={chatInput.setAttachmentError}
          onAttachText={chatInput.addPastedBlock}
          pastedBlocks={chatInput.pastedBlocks}
          onPasteLarge={(text) => chatInput.addPastedBlock(text)}
          onRemovePastedBlock={chatInput.removePastedBlock}
          onInlinePastedBlock={chatInput.inlinePastedBlock}
          focusChatInputNonce={1}
          messagesTestId="code-messages"
          chatInputTestId="code-chat-input"
          inputRef={chatInput.inputRef}
          threadKey={session.id}
        />
      </div>
      {layout.previewOpen ? (
        <div className="code-column code-column--preview" style={{ flexGrow: layout.previewShare }}>
          <ColumnResizer label="Resize preview" onMove={movePreviewEdge} />
          <PreviewPane
            url={session.activeTab ? window.harness.code.previewUrl(id, session.activeTab) : null}
            revision={session.revision}
            tabs={session.tabs}
            activeTab={session.activeTab}
            onSelectTab={openFile}
            onCloseTab={(path) => onUpdate(id, (s) => closeTab(s, path))}
            onOpenExternally={(path) => void window.harness.code.openFile(id, path).catch(noop)}
          />
        </div>
      ) : null}
    </div>
  );
}
