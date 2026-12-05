import { useLayoutEffect, useRef, useState } from "react";

const LOWER = "abcdefghijklmnopqrstuvwxyz";
const TICK_MS = 38;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function isLetter(c: string): boolean {
  return /[\p{L}\p{N}]/u.test(c);
}

function randomLike(c: string): string {
  const r = LOWER[Math.floor(Math.random() * LOWER.length)];
  return c === c.toUpperCase() && c !== c.toLowerCase() ? r.toUpperCase() : r;
}

/**
 * A split-flap board for one word or phrase. Letters that change flip through a
 * few random letters and settle left to right; letters already right stay
 * still. Width is held at the final text, so the line never jumps.
 */
export function Flap({ text }: { text: string }) {
  const [shown, setShown] = useState<string[] | null>(null);
  const last = useRef(text);

  useLayoutEffect(() => {
    const start = last.current;
    last.current = text;
    if (start === text || prefersReducedMotion()) {
      setShown(null);
      return;
    }
    const chars = [...text];
    const old = [...start];
    let k = 0;
    const settle = chars.map((c, i) => (old[i] === c || !isLetter(c) ? 0 : 3 + k++));
    const end = Math.max(0, ...settle);
    if (!end) {
      setShown(null);
      return;
    }
    let tick = 0;
    setShown(chars.map((c, i) => (settle[i] ? (old[i] && isLetter(old[i]) ? old[i] : randomLike(c)) : c)));
    const id = window.setInterval(() => {
      tick += 1;
      setShown(chars.map((c, i) => (tick >= settle[i] ? c : randomLike(c))));
      if (tick >= end) {
        window.clearInterval(id);
        setShown(null);
      }
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [text]);

  if (!shown) return <>{text}</>;
  const target = [...text];
  return (
    <span className="composer-flap">
      {shown.map((c, i) => (
        <span key={i} className="composer-flap__cell">
          <span className="composer-flap__hold">{target[i]}</span>
          <span key={c} className="composer-flap__face" aria-hidden="true">
            {c}
          </span>
        </span>
      ))}
    </span>
  );
}
