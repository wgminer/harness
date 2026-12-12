import { useEffect, useRef } from "react";

interface AskInChatButtonProps {
  onClick: () => void;
  disabled?: boolean;
}

/**
 * Sends a dictation to chat for an answer. Sits after the Composer's rewrites,
 * past a divider, since it leaves the Composer instead of changing the text.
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
    <>
      <span className="composer-actions__divider" aria-hidden="true" />
      <button
        ref={ref}
        type="button"
        className="btn btn-compact ask-in-chat"
        disabled={disabled}
        data-testid="ask-in-chat"
        onClick={onClick}
      >
        Ask in chat
      </button>
    </>
  );
}
