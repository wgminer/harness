import { useRef } from "react";
import { Menu, MenuItem, MenuSeparator } from "../ui/Menu";
import { MessageSquareText } from "../ui/icons";

export interface NoteContextMenuProps {
  /** Pointer position (viewport coords) of the right-click, or null when closed. */
  point: { x: number; y: number } | null;
  hasSelection: boolean;
  onClose: () => void;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  /** Present when the note can hand the selection to chat. */
  onAskInChat?: () => void;
}

/** Right-click menu for the note editor, opened at the pointer like a system context menu. */
export function NoteContextMenu({
  point,
  hasSelection,
  onClose,
  onCut,
  onCopy,
  onPaste,
  onAskInChat,
}: NoteContextMenuProps) {
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  return (
    <>
      <span
        ref={anchorRef}
        aria-hidden
        style={{
          position: "fixed",
          left: point?.x ?? 0,
          top: point?.y ?? 0,
          width: 0,
          height: 0,
          pointerEvents: "none",
        }}
      />
      <Menu open={point != null} onClose={onClose} anchorRef={anchorRef} gap={0} label="Edit">
        <MenuItem disabled={!hasSelection} trailing="⌘X" onSelect={onCut}>
          Cut
        </MenuItem>
        <MenuItem disabled={!hasSelection} trailing="⌘C" onSelect={onCopy}>
          Copy
        </MenuItem>
        <MenuItem trailing="⌘V" onSelect={onPaste}>
          Paste
        </MenuItem>
        {onAskInChat ? (
          <>
            <MenuSeparator />
            <MenuItem disabled={!hasSelection} icon={<MessageSquareText size={14} />} onSelect={onAskInChat}>
              Ask in chat
            </MenuItem>
          </>
        ) : null}
      </Menu>
    </>
  );
}
