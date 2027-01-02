import { useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "../ui/icons";
import { Menu } from "../ui/Menu";

interface PickerButtonProps {
  label: string;
  value: string;
  icon: ReactNode;
  disabled?: boolean;
  title?: string;
  children: (close: () => void) => ReactNode;
}

/** A labeled row whose value opens a menu. */
export function PickerButton({ label, value, icon, disabled = false, title, children }: PickerButtonProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);
  return (
    <>
      <button
        ref={ref}
        type="button"
        className="code-picker"
        disabled={disabled}
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="code-picker__icon" aria-hidden>
          {icon}
        </span>
        <span className="code-picker__label">{label}</span>
        <span className="code-picker__value">{value}</span>
        <ChevronDown size={12} />
      </button>
      <Menu open={open && !disabled} onClose={close} anchorRef={ref} placement="bottom-end" label={label}>
        {children(close)}
      </Menu>
    </>
  );
}
