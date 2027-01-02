import { useRef, useState } from "react";
import { Menu } from "../ui/Menu";
import { ModelIcon } from "./ModelIcon";
import { ModelMenuItems } from "./ModelMenuItems";

interface ModelButtonProps {
  model: string;
  onSelect: (model: string) => void;
}

/** The model picker, as one of the composer's icon buttons. */
export function ModelButton({ model, onSelect }: ModelButtonProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);
  return (
    <>
      <button
        ref={ref}
        type="button"
        className="btn btn-icon chat-pane-btn chat-pane-btn--icon voice-btn"
        title={`Model: ${model}`}
        aria-label={`Model: ${model}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <ModelIcon model={model} size={15} />
      </button>
      <Menu open={open} onClose={close} anchorRef={ref} placement="top-end" gap={8} label="Model">
        <ModelMenuItems model={model} onSelect={onSelect} onClose={close} />
      </Menu>
    </>
  );
}
