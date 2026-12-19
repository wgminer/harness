import { useEffect, useRef } from "react";
import { MessageCircle } from "../ui/icons";

interface AskInChatButtonProps {
  onClick: () => void;
  disabled?: boolean;
}

/**
 * Sends a dictation to chat for an answer. Sits last in the Composer's bottom
 * strip, next to Copy.
 */
export function AskInChatButton({ onClick, disabled }: AskInChatButtonProps) {
  const ref = useRef<HTMLButtonElement>(null);

  /** Focus the button once it can be used so Enter runs it, unless the user is typing somewhere. */
  useEffect(() => {
    if (disabled) return;
    const active = document.activeElement as HTMLElement | null;
    const editingElsewhere =
      active != null &&
      active !== document.body &&
      (active.isContentEditable || active.matches("input, textarea, select"));
    if (!editingElsewhere) ref.current?.focus();
  }, [disabled]);

  return (
    <button
      ref={ref}
      type="button"
      className="btn btn-ghost btn-compact btn-icon ask-in-chat"
      disabled={disabled}
      data-testid="ask-in-chat"
      title="Ask in chat"
      aria-label="Ask in chat"
      onClick={onClick}
    >
      <MessageCircle size={14} aria-hidden />
    </button>
  );
}
