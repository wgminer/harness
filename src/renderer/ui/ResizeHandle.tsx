import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import "./resizeHandle.css";

const KEY_STEP_PX = 16;

interface ResizeHandleProps {
  /** "vertical" is an upright line that moves left and right. */
  orientation: "vertical" | "horizontal";
  label: string;
  /** Size in px of the area the handle resizes. */
  size: number;
  /** The area is right of the handle, so moving right makes it smaller. */
  reversed?: boolean;
  onResize: (size: number) => void;
  /** Double-click: back to the default size. */
  onReset: () => void;
  className?: string;
  style?: CSSProperties;
  testId?: string;
}

/** The one way to drag a border in Harness. Arrow keys move it too. */
export function ResizeHandle({
  orientation,
  label,
  size,
  reversed = false,
  onResize,
  onReset,
  className,
  style,
  testId,
}: ResizeHandleProps) {
  const isVertical = orientation === "vertical";
  const sign = reversed ? -1 : 1;
  /** Where the drag began: the pointer, and the size then. */
  const start = useRef<{ at: number; size: number } | null>(null);
  const pointer = (e: PointerEvent) => (isVertical ? e.clientX : e.clientY);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    // Ctrl-click is a right click on a Mac.
    if (e.button !== 0 || e.ctrlKey) return;
    start.current = { at: pointer(e), size };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    const moved = pointer(e) - start.current.at;
    if (moved !== 0) onResize(start.current.size + sign * moved);
  };
  const end = () => {
    start.current = null;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const [back, forward] = isVertical ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
    if (e.key !== back && e.key !== forward) return;
    e.preventDefault();
    onResize(size + sign * (e.key === back ? -KEY_STEP_PX : KEY_STEP_PX));
  };

  return (
    <div
      className={["resize-handle", className].filter(Boolean).join(" ")}
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={Math.round(size)}
      tabIndex={0}
      data-testid={testId}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  );
}
