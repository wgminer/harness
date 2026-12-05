import type { ReactNode } from "react";
import { parseMarkdownHeadingLine, parseMarkdownListItemLine } from "../../shared/writing";

/** A styled range of the text: [start, end) gets `cls`. Ranges may nest. */
export interface MdMark {
  start: number;
  end: number;
  cls: string;
}

/** Bold, italic and code runs inside one line. Code is matched first so its contents stay plain. */
const INLINE_RE = /(`+)([^`\n]+?)\1|(\*\*|__)(?=\S)([^\n]*?\S)\3|(\*|_)(?=[^\s*_])([^\n*_]*?[^\s*_])\5/g;

function inlineMarks(line: string, offset: number, out: MdMark[]): void {
  for (const m of line.matchAll(INLINE_RE)) {
    const start = offset + (m.index ?? 0);
    const end = start + m[0].length;
    const marker = (m[1] ?? m[3] ?? m[5]).length;
    const cls = m[1] ? "composer-md-code" : m[3] ? "composer-md-strong" : "composer-md-em";
    out.push({ start, end, cls });
    out.push({ start, end: start + marker, cls: "composer-md-marker" });
    out.push({ start: end - marker, end, cls: "composer-md-marker" });
  }
}

/**
 * Markdown styling for the Composer, in the spirit of the note editor: markers
 * muted, headings and bold heavier, quotes muted. Only styles that keep every
 * character the same width, since the mirror has to line up with the textarea.
 */
export function markdownMarks(text: string): MdMark[] {
  const out: MdMark[] = [];
  let offset = 0;
  for (const line of text.split("\n")) {
    const end = offset + line.length;
    const heading = parseMarkdownHeadingLine(line);
    const list = heading ? null : parseMarkdownListItemLine(line);
    const quote = heading || list ? null : line.match(/^(\s*)(>\s?)/);
    if (heading) {
      out.push({ start: offset, end, cls: `composer-md-h composer-md-h${heading.level}` });
      out.push({ start: offset, end: offset + heading.markerLength, cls: "composer-md-marker" });
    } else if (list) {
      out.push({ start: offset, end: offset + list.headPrefix.length, cls: "composer-md-marker" });
    } else if (quote) {
      out.push({ start: offset, end, cls: "composer-md-quote" });
      out.push({ start: offset, end: offset + quote[0].length, cls: "composer-md-marker" });
    }
    inlineMarks(line, offset, out);
    offset = end + 1;
  }
  return out;
}

/** `text.slice(from, to)` as spans carrying the classes of the marks over each piece. */
export function renderMarked(text: string, marks: MdMark[], from = 0, to = text.length): ReactNode[] {
  if (from >= to) return [];
  const cuts = new Set([from, to]);
  for (const m of marks) {
    if (m.start > from && m.start < to) cuts.add(m.start);
    if (m.end > from && m.end < to) cuts.add(m.end);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const nodes: ReactNode[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const cls = marks
      .filter((m) => m.start <= a && m.end >= b)
      .map((m) => m.cls)
      .join(" ");
    const piece = text.slice(a, b);
    nodes.push(cls ? <span key={a} className={cls}>{piece}</span> : piece);
  }
  return nodes;
}
