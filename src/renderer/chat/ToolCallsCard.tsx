import { Fragment } from "react";
import { ChevronRight, Image as ImageIcon, MessageCircle, Mic, StickyNote } from "../ui/icons";
import {
  type ToolCallDisplay,
  TOOL_CALLS_COMPRESS_THRESHOLD,
  mergedSearchHits,
  noteIdFromCreateToolCall,
  summarizeToolCalls,
  toolCallLabel,
  toolIcon,
  type MemorySearchHit,
} from "./chatHelpers";

interface ToolCallsCardProps {
  toolCalls: ToolCallDisplay[];
  expanded: boolean;
  onToggleExpanded: () => void;
  onOpenNote?: (noteId: string) => void;
  onOpenConversation?: (conversationId: string) => void;
  onOpenImage?: (imageId: string) => void;
}

function searchHitKindLabel(kind: MemorySearchHit["kind"]): string {
  switch (kind) {
    case "dictation":
      return "Dictation";
    case "note":
      return "Note";
    case "image":
      return "Image";
    default:
      return "Chat";
  }
}

function searchHitIcon(kind: MemorySearchHit["kind"]) {
  switch (kind) {
    case "dictation":
      return <Mic size={12} aria-hidden />;
    case "note":
      return <StickyNote size={12} aria-hidden />;
    case "image":
      return <ImageIcon size={12} aria-hidden />;
    default:
      return <MessageCircle size={12} aria-hidden />;
  }
}

function MemorySearchHitsList({
  hits,
  onOpenConversation,
  onOpenNote,
  onOpenImage,
}: {
  hits: MemorySearchHit[];
  onOpenConversation?: (conversationId: string) => void;
  onOpenNote?: (noteId: string) => void;
  onOpenImage?: (imageId: string) => void;
}) {
  return (
    <ul className="tool-card-search-list">
      {hits.map((hit) => {
        const snippet = (hit.excerpts?.[0] ?? hit.snippet ?? "").trim();
        const kindLabel = searchHitKindLabel(hit.kind);
        const tooltip = snippet ? `${kindLabel}: ${snippet}` : kindLabel;
        const canOpenConversation =
          (hit.kind === "chat" || hit.kind === "dictation") && !!onOpenConversation;
        const canOpenNote = hit.kind === "note" && !!onOpenNote;
        const canOpenImage = hit.kind === "image" && !!onOpenImage;
        const clickable = canOpenConversation || canOpenNote || canOpenImage;

        const open = () => {
          if (canOpenConversation) onOpenConversation!(hit.id);
          else if (canOpenNote) onOpenNote!(hit.id);
          else if (canOpenImage) onOpenImage!(hit.id);
        };

        const body = (
          <>
            <span className="tool-card-search-item__icon">{searchHitIcon(hit.kind)}</span>
            <span className="tool-card-search-item__title">{hit.title}</span>
          </>
        );

        return (
          <li key={`${hit.kind}-${hit.id}`}>
            {clickable ? (
              <button type="button" className="tool-card-search-item" onClick={open} title={tooltip}>
                {body}
              </button>
            ) : (
              <div className="tool-card-search-item tool-card-search-item--static" title={tooltip}>
                {body}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ToolCallRow({
  call,
  onOpenNote,
}: {
  call: ToolCallDisplay;
  onOpenNote?: (noteId: string) => void;
}) {
  const noteId = noteIdFromCreateToolCall(call);
  const label = toolCallLabel(call);

  return (
    <div className="tool-card-row">
      <span className="tool-card-icon">{toolIcon()}</span>
      {noteId && onOpenNote ? (
        <button
          type="button"
          className="tool-card-note-link"
          onClick={() => onOpenNote(noteId)}
          title="Open note"
        >
          {label}
        </button>
      ) : (
        <span className="tool-card-label">{label}</span>
      )}
    </div>
  );
}

export function ToolCallsCard({
  toolCalls,
  expanded,
  onToggleExpanded,
  onOpenNote,
  onOpenConversation,
  onOpenImage,
}: ToolCallsCardProps) {
  const searchHits = mergedSearchHits(toolCalls);
  const collapsible = toolCalls.length >= TOOL_CALLS_COMPRESS_THRESHOLD || searchHits.length > 0;

  if (!collapsible) {
    return (
      <div className="tool-card">
        {toolCalls.map((call, j) => (
          <ToolCallRow key={j} call={call} onOpenNote={onOpenNote} />
        ))}
      </div>
    );
  }

  // Searches share one result list, placed under the last of them. When nothing else ran, the
  // summary already names them, so their rows are dropped.
  const isSearch = (call: ToolCallDisplay) => call.toolName === "memory_search_conversations";
  const onlySearches = searchHits.length > 0 && toolCalls.every(isSearch);
  const lastSearchIndex = toolCalls.map(isSearch).lastIndexOf(true);

  return (
    <div className="tool-card">
      <button
        type="button"
        className="tool-card-summary-toggle"
        onClick={onToggleExpanded}
        aria-expanded={expanded}
      >
        {summarizeToolCalls(toolCalls)}
        <ChevronRight size={12} className="tool-card-chevron" aria-hidden />
      </button>
      {expanded && (
        <div className="tool-card-body">
          {toolCalls.map((call, j) => (
            <Fragment key={j}>
              {!onlySearches && <ToolCallRow call={call} onOpenNote={onOpenNote} />}
              {j === lastSearchIndex && searchHits.length > 0 && (
                <MemorySearchHitsList
                  hits={searchHits}
                  onOpenConversation={onOpenConversation}
                  onOpenNote={onOpenNote}
                  onOpenImage={onOpenImage}
                />
              )}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
