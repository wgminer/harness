/** Length of the light's trail, in px. */
export const SCAN_TRAIL = 120;
/** How fast the light reads, in px per second. */
const SPEED = 1100;
/** Longer texts read faster, up to twice the speed, to keep one pass near this many seconds. */
const LONG_PASS = 8;

export interface ScanRow {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Joins the boxes of styled runs into one box per line of text. Blank lines have none. */
export function scanRows(rects: Iterable<ScanRow>): ScanRow[] {
  const rows: ScanRow[] = [];
  const boxes = [...rects].filter((r) => r.width >= 1 && r.height >= 1).sort((a, b) => a.top - b.top);
  for (const { left, top, width, height } of boxes) {
    const row = rows[rows.length - 1];
    const middle = top + height / 2;
    if (!row || middle > row.top + row.height) {
      rows.push({ left, top, width, height });
      continue;
    }
    const right = Math.max(row.left + row.width, left + width);
    const bottom = Math.max(row.top + row.height, top + height);
    row.left = Math.min(row.left, left);
    row.width = right - row.left;
    row.height = bottom - row.top;
  }
  return rows;
}

/**
 * When the light crosses each row, as fractions of one pass. A row starts as the
 * light reaches the end of the row above, whose trail is still draining out.
 */
export function scanTiming(rows: ScanRow[]): { duration: number; spans: { start: number; end: number }[] } {
  const length = rows.reduce((sum, row) => sum + row.width, SCAN_TRAIL);
  const speed = Math.min(Math.max(SPEED, length / LONG_PASS), SPEED * 2);
  let at = 0;
  const spans = rows.map((row) => {
    const start = at / length;
    at += row.width;
    return { start, end: Math.min((at + SCAN_TRAIL) / length, 1) };
  });
  return { duration: (length / speed) * 1000, spans };
}
