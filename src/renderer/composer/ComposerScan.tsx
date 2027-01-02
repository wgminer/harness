import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { SCAN_TRAIL, scanRows, scanTiming, type ScanRow } from "./scanRows";

/**
 * A light that reads the text while a rewrite is on its way: across one row,
 * down, and back across the next, then again from the top. Rows are measured on
 * the mirror, so it follows the wrapped lines and turns where each one ends.
 */
export function ComposerScan({ mirrorRef, text }: { mirrorRef: RefObject<HTMLDivElement | null>; text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<ScanRow[]>([]);

  useLayoutEffect(() => {
    const mirror = mirrorRef.current;
    if (!mirror) return;
    const measure = () => {
      const range = document.createRange();
      range.selectNodeContents(mirror);
      const box = mirror.getBoundingClientRect();
      setRows(
        scanRows(
          Array.from(range.getClientRects(), (r) => ({
            left: r.left - box.left,
            top: r.top - box.top,
            width: r.width,
            height: r.height,
          })),
        ),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(mirror);
    return () => observer.disconnect();
  }, [mirrorRef, text]);

  useLayoutEffect(() => {
    const scan = ref.current;
    if (!scan || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const { duration, spans } = scanTiming(rows);
    const animations = rows.map((row, i) => {
      // A little past the row's ends, so sub-pixel rounding never leaves a sliver of a waiting light.
      const before = `translateX(${-SCAN_TRAIL - 2}px)`;
      const after = `translateX(${row.width + 2}px)`;
      // Odd rows run right to left, with the light flipped so its trail stays behind it.
      const [from, to] = i % 2 === 0 ? [before, after] : [`${after} scaleX(-1)`, `${before} scaleX(-1)`];
      const { start, end } = spans[i];
      return scan.children[i].children[0].animate(
        [
          { transform: from, offset: 0 },
          { transform: from, offset: start },
          { transform: to, offset: end },
          { transform: to, offset: 1 },
        ],
        { duration, iterations: Infinity },
      );
    });
    return () => animations.forEach((animation) => animation.cancel());
  }, [rows]);

  return (
    <div ref={ref} className="composer-scan" aria-hidden="true">
      {rows.map((row, i) => (
        <div key={i} className="composer-scan__row" style={row}>
          <div className="composer-scan__light" style={{ width: SCAN_TRAIL }} />
        </div>
      ))}
    </div>
  );
}
