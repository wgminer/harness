import type { ReactNode } from "react";
import { ChevronDown, ChevronUp, Image as ImageIcon, MessageCircle, Mic, StickyNote } from "../ui/icons";
import {
  type ToolCallDisplay,
  TOOL_CALLS_COMPRESS_THRESHOLD,
  memorySearchHitsFromToolCall,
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

function ToolCardSummaryRow({
  label,
  chevron,
  onClick,
  ariaExpanded,
  ariaLabel,
}: {
  label: string;
  chevron: ReactNode;
  onClick: () => void;
  ariaExpanded: boolean;
  ariaLabel: string;
}) {
  return (
    <div className="tool-card-row">
      <button
        type="button"
        className="tool-card-summary-toggle"
        onClick={onClick}
        aria-expanded={ariaExpanded}
        aria-label={ariaLabel}
      >
        <span className="tool-card-heading">
          <span className="tool-card-icon">{toolIcon()}</span>
          <span className="tool-card-label">{label}</span>
        </span>
        {chevron}
      </button>
    </div>
  );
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
  if (hits.length === 0) {
    return <div className="tool-card-search-empty">No matching chats, notes, or images.</div>;
  }

  return (
    <ul className="tool-card-search-list">
      {hits.map((hit) => {
        const snippet = hit.excerpts?.[0] ?? hit.snippet ?? "";
        const kindLabel = searchHitKindLabel(hit.kind);
        const meta = snippet ? `${kindLabel} · ${snippet}` : kindLabel;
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
            <span className="tool-card-search-item__body">
              <span className="tool-card-search-item__title">{hit.title}</span>
              <span className="tool-card-search-item__meta">{meta}</span>
            </span>
          </>
        );

        return (
          <li key={`${hit.kind}-${hit.id}`}>
            {clickable ? (
              <button type="button" className="tool-card-search-item" onClick={open}>
                {body}
              </button>
            ) : (
              <div className="tool-card-search-item tool-card-search-item--static">{body}</div>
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
  onOpenConversation,
  onOpenImage,
}: {
  call: ToolCallDisplay;
  onOpenNote?: (noteId: string) => void;
  onOpenConversation?: (conversationId: string) => void;
  onOpenImage?: (imageId: string) => void;
}) {
  const noteId = noteIdFromCreateToolCall(call);
  const canOpenNote = !!noteId && !!onOpenNote;
  const searchHits =
    call.toolName === "memory_search_conversations" ? memorySearchHitsFromToolCall(call) : [];

  if (searchHits.length > 0) {
    return (
      <div className="tool-card-row tool-card-row--search">
        <div className="tool-card-heading">
          <span className="tool-card-icon">{toolIcon()}</span>
          <span className="tool-card-label">{toolCallLabel(call)}</span>
        </div>
        <MemorySearchHitsList
          hits={searchHits}
          onOpenConversation={onOpenConversation}
          onOpenNote={onOpenNote}
          onOpenImage={onOpenImage}
        />
      </div>
    );
  }

  const label = toolCallLabel(call);

  return (
    <div className="tool-card-row">
      <div className="tool-card-heading">
        <span className="tool-card-icon">{toolIcon()}</span>
        {canOpenNote ? (
          <button
            type="button"
            className="tool-card-note-link"
            onClick={() => onOpenNote!(noteId!)}
            title="Open note"
          >
            {label}
          </button>
        ) : (
          <span className="tool-card-label">{label}</span>
        )}
      </div>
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
  const canCompress = toolCalls.length >= TOOL_CALLS_COMPRESS_THRESHOLD;
  const compressed = canCompress && !expanded;
  const hasSearchHits = toolCalls.some(
    (call) =>
      call.toolName === "memory_search_conversations" &&
      memorySearchHitsFromToolCall(call).length > 0,
  );

  if (compressed) {
    const summary = summarizeToolCalls(toolCalls);
    return (
      <div className="tool-card tool-card--compressed">
        <ToolCardSummaryRow
          label={summary}
          chevron={<ChevronDown strokeWidth={2} size={16} aria-hidden />}
          onClick={onToggleExpanded}
          ariaExpanded={false}
          ariaLabel={`Show ${toolCalls.length} tool actions: ${summary}`}
        />
      </div>
    );
  }

  return (
    <div
      className={`tool-card${canCompress ? " tool-card--expandable" : ""}${
        hasSearchHits ? " tool-card--search" : ""
      }`}
    >
      {canCompress && (
        <ToolCardSummaryRow
          label="Hide"
          chevron={<ChevronUp strokeWidth={2} size={16} aria-hidden />}
          onClick={onToggleExpanded}
          ariaExpanded
          ariaLabel="Hide tool actions"
        />
      )}
      {toolCalls.map((call, j) => (
        <ToolCallRow
          key={j}
          call={call}
          onOpenNote={onOpenNote}
          onOpenConversation={onOpenConversation}
          onOpenImage={onOpenImage}
        />
      ))}
    </div>
  );
}
