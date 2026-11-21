import { useCallback, useEffect, useState } from "react";

/** Text column width for a note. "page" is a 640px column; "full" fills the pane. */
export const NOTE_WIDTH_MODES = ["page", "full"] as const;
export type NoteWidthMode = (typeof NOTE_WIDTH_MODES)[number];
export const DEFAULT_NOTE_WIDTH_MODE: NoteWidthMode = "page";
export const NOTE_WIDTH_LABELS: Record<NoteWidthMode, string> = {
  page: "640px",
  full: "100%",
};

/** Per-note widths that differ from the default, keyed by note id. Local to this device. */
export const NOTE_WIDTH_STORAGE_KEY = "harness.notes.width.v1";

function readWidths(): Record<string, NoteWidthMode> {
  try {
    const raw = globalThis.localStorage.getItem(NOTE_WIDTH_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, NoteWidthMode> = {};
    for (const [id, mode] of Object.entries(parsed as Record<string, unknown>)) {
      if ((NOTE_WIDTH_MODES as readonly unknown[]).includes(mode)) out[id] = mode as NoteWidthMode;
    }
    return out;
  } catch {
    return {};
  }
}

export function readNoteWidth(noteId: string | null): NoteWidthMode {
  if (!noteId) return DEFAULT_NOTE_WIDTH_MODE;
  return readWidths()[noteId] ?? DEFAULT_NOTE_WIDTH_MODE;
}

export function writeNoteWidth(noteId: string, mode: NoteWidthMode): void {
  try {
    const widths = readWidths();
    if (mode === DEFAULT_NOTE_WIDTH_MODE) delete widths[noteId];
    else widths[noteId] = mode;
    globalThis.localStorage.setItem(NOTE_WIDTH_STORAGE_KEY, JSON.stringify(widths));
  } catch {
    /* storage unavailable; width still applies for this session */
  }
}

/** Width of the open note, remembered per note. New notes start at the 640px page width. */
export function useNoteWidth(noteId: string | null) {
  const [mode, setMode] = useState<NoteWidthMode>(() => readNoteWidth(noteId));

  useEffect(() => {
    setMode(readNoteWidth(noteId));
  }, [noteId]);

  const cycle = useCallback(() => {
    setMode((prev) => {
      const next = NOTE_WIDTH_MODES[(NOTE_WIDTH_MODES.indexOf(prev) + 1) % NOTE_WIDTH_MODES.length];
      if (noteId) writeNoteWidth(noteId, next);
      return next;
    });
  }, [noteId]);

  return { mode, cycle };
}
