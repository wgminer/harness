import { useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "../ui/icons";
import { Menu } from "../ui/Menu";
import type { MenuPlacement } from "../ui/menuPlacement";

interface PickerButtonProps {
  label: string;
  value: string;
  icon?: ReactNode;
  disabled?: boolean;
  title?: string;
  /** Show only the value; the label is still read aloud. */
  hideLabel?: boolean;
  placement?: MenuPlacement;
  children: (close: () => void) => ReactNode;
}

/** A labeled row whose value opens a menu. */
export function PickerButton({
  label,
  value,
  icon,
  disabled = false,
  title,
  hideLabel = false,
  placement = "bottom-end",
  children,
}: PickerButtonProps) {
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
        aria-label={hideLabel ? `${label}: ${value}` : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {icon ? (
          <span className="code-picker__icon" aria-hidden>
            {icon}
          </span>
        ) : null}
        {hideLabel ? null : <span className="code-picker__label">{label}</span>}
        <span className="code-picker__value">{value}</span>
        <ChevronDown size={12} />
      </button>
      <Menu open={open && !disabled} onClose={close} anchorRef={ref} placement={placement} label={label}>
        {children(close)}
      </Menu>
    </>
  );
}
