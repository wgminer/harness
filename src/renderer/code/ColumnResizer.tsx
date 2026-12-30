import { useRef, type KeyboardEvent, type PointerEvent } from "react";

const KEY_STEP_PX = 16;

interface ColumnResizerProps {
  label: string;
  /** Called with the pointer's distance in px since the last call; positive is right. */
  onMove: (deltaX: number) => void;
}

/** Drag handle over the 1px line between two columns. Arrow keys move it too. */
export function ColumnResizer({ label, onMove }: ColumnResizerProps) {
  const lastX = useRef<number | null>(null);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    lastX.current = e.clientX;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (lastX.current == null) return;
    onMove(e.clientX - lastX.current);
    lastX.current = e.clientX;
  };
  const end = () => {
    lastX.current = null;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    onMove(e.key === "ArrowLeft" ? -KEY_STEP_PX : KEY_STEP_PX);
  };

  return (
    <div
      className="code-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
    />
  );
}
