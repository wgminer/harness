import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { TileDividerLayout } from "./tiles";

const KEY_STEP_PX = 16;

interface TileDividerProps {
  divider: TileDividerLayout;
  /** Called with the line's new distance in px from the start of the area it splits. */
  onMove: (offset: number) => void;
}

/** The 1px line between two panels, with a wider area around it to grab. Arrow keys move it too. */
export function TileDivider({ divider, onMove }: TileDividerProps) {
  const { direction, area, offset } = divider;
  const isRow = direction === "row";
  /** Pointer position minus the line's offset, fixed for the length of a drag. */
  const grab = useRef<number | null>(null);
  const pointer = (e: PointerEvent) => (isRow ? e.clientX : e.clientY);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.ctrlKey) return;
    grab.current = pointer(e) - offset;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (grab.current != null) onMove(pointer(e) - grab.current);
  };
  const end = () => {
    grab.current = null;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const [back, forward] = isRow ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
    if (e.key !== back && e.key !== forward) return;
    e.preventDefault();
    onMove(offset + (e.key === back ? -KEY_STEP_PX : KEY_STEP_PX));
  };

  return (
    <div
      className="code-divider"
      data-direction={direction}
      role="separator"
      aria-orientation={isRow ? "vertical" : "horizontal"}
      aria-label="Resize panels"
      aria-valuenow={Math.round((100 * offset) / (isRow ? area.width : area.height))}
      tabIndex={0}
      style={
        isRow
          ? { left: area.x + offset, top: area.y, height: area.height }
          : { top: area.y + offset, left: area.x, width: area.width }
      }
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
    />
  );
}
