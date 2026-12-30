import { useRef, useState } from "react";
import { ChatSurface } from "../chat/ChatSurface";
import { Cube, FolderCode } from "../ui/icons";
import { MenuCheckItem } from "../ui/Menu";
import { ColumnResizer } from "./ColumnResizer";
import { FileTree } from "./FileTree";
import { ModelMenuItems } from "./ModelMenuItems";
import { PickerButton } from "./PickerButton";
import { PreviewPane } from "./PreviewPane";
import { SAMPLE_PROJECTS, codeProject } from "./codeSamples";
import { chooseProject, closeTab, openTab, previewHtml, type CodeSession } from "./codeSession";
import type { CodeLayout } from "./useCodeLayout";
import "./code.css";

const noop = () => {};

interface CodeSessionViewProps {
  session: CodeSession;
  layout: CodeLayout;
  onUpdate: (change: (session: CodeSession) => CodeSession) => void;
  onSend: () => void;
  onStop: () => void;
}

/** Files, chat, and preview for one agent. Mount with `key={session.id}`. */
export function CodeSessionView({ session, layout, onUpdate, onSend, onStop }: CodeSessionViewProps) {
  const viewRef = useRef<HTMLDivElement>(null);
  const chatAreaRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const project = codeProject(session.projectId);
  const isNew = session.messages.length === 0;
  const last = session.messages[session.messages.length - 1];
  const previewable = (path: string) => path in project.pages;

  const openFile = (path: string) => {
    onUpdate((s) => openTab(s, path));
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
            key={project.id}
            name={project.name}
            files={project.files}
            changes={session.changes}
            previewable={previewable}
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
            <PickerButton label="Folder" value={project.name} icon={<FolderCode size={16} />}>
              {SAMPLE_PROJECTS.map((p) => (
                <MenuCheckItem
                  key={p.id}
                  checked={p.id === project.id}
                  trailing={p.location}
                  onSelect={() => onUpdate((s) => chooseProject(s, p.id))}
                >
                  {p.name}
                </MenuCheckItem>
              ))}
            </PickerButton>
            <PickerButton label="Model" value={session.model} icon={<Cube size={16} />}>
              <ModelMenuItems
                model={session.model}
                onSelect={(model) => onUpdate((s) => ({ ...s, model }))}
              />
            </PickerButton>
            <p className="code-setup__note">
              The agent can only change files in this folder. The folder is set once you send a message.
            </p>
          </div>
        ) : null}
        <ChatSurface
          chatAreaRef={chatAreaRef}
          chatInputRef={chatInputRef}
          displayMessages={session.messages}
          copiedId={copiedId}
          savedNoteIds={{}}
          onCopied={setCopiedId}
          onSaveToNotes={noop}
          streamingContent={session.working && last?.role === "assistant" ? last.content : ""}
          sending={session.working}
          polishHintAfterDictation={false}
          llmActionsEnabled={false}
          onPolish={noop}
          input={session.draft}
          onInputChange={(draft) => onUpdate((s) => ({ ...s, draft }))}
          onSend={onSend}
          onStop={onStop}
          voiceState="idle"
          voiceError={null}
          recordingMs={0}
          onStartRecording={noop}
          onStopRecording={noop}
          onCancelRecording={noop}
          attachedAudioName={null}
          attachmentTranscribing={false}
          attachmentError={null}
          onAttachAudio={noop}
          onRemoveAttachedAudio={noop}
          focusChatInputNonce={1}
          messagesTestId="code-messages"
          chatInputTestId="code-chat-input"
          inputRef={inputRef}
          threadKey={session.id}
        />
      </div>
      {layout.previewOpen ? (
        <div className="code-column code-column--preview" style={{ flexGrow: layout.previewShare }}>
          <ColumnResizer label="Resize preview" onMove={movePreviewEdge} />
          <PreviewPane
            html={previewHtml(session)}
            tabs={session.tabs}
            activeTab={session.activeTab}
            onSelectTab={openFile}
            onCloseTab={(path) => onUpdate((s) => closeTab(s, path))}
          />
        </div>
      ) : null}
    </div>
  );
}
