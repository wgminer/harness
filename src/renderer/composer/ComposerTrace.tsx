import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

/** Stroke width of the trace, in px; the path sits half of it inside the card's edge. */
const STROKE = 1.5;
/** The bright head and the faint tail behind it, as fractions of the card's perimeter. */
const HEAD = 0.06;
const TAIL = 0.22;

interface Box {
  width: number;
  height: number;
  radius: number;
}

/**
 * A light that runs around the card's edge while a rewrite is on its way.
 * Drawn as dashes on a rounded-rect path measured from the card, so it moves
 * at one speed along straight edges and corners alike.
 */
export function ComposerTrace() {
  const ref = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState<Box | null>(null);

  useLayoutEffect(() => {
    const card = ref.current?.parentElement;
    if (!card) return;
    const measure = () => {
      const radius = parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0;
      setBox({ width: card.offsetWidth, height: card.offsetHeight, radius });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  let path = null;
  if (box && box.width > STROKE * 2 && box.height > STROKE * 2) {
    const inset = STROKE / 2;
    const w = box.width - STROKE;
    const h = box.height - STROKE;
    const r = Math.max(0, Math.min(box.radius - inset, w / 2, h / 2));
    const perimeter = 2 * (w + h) - 8 * r + 2 * Math.PI * r;
    const head = perimeter * HEAD;
    const tail = perimeter * TAIL;
    const style = (length: number, shift: number) =>
      ({
        strokeDasharray: `${length} ${perimeter - length}`,
        "--trace-perimeter": `${perimeter}px`,
        "--trace-shift": `${shift}px`,
      }) as CSSProperties;
    const shape = { x: inset, y: inset, width: w, height: h, rx: r, ry: r };
    path = (
      <>
        <rect className="composer-trace__tail" {...shape} style={style(tail, 0)} />
        <rect className="composer-trace__head" {...shape} style={style(head, tail - head)} />
      </>
    );
  }

  return (
    <svg ref={ref} className="composer-trace" aria-hidden="true" strokeWidth={STROKE}>
      {path}
    </svg>
  );
}
