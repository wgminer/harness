import { useState } from "react";
import { NotebookText } from "lucide-react";
import type { NoteSource } from "./pastedText";

const CLAMP_LINES = 6;

/** A note selection sent with "Ask in chat": the excerpt, with its note as the source line. */
export function NoteExcerptCard({
  text,
  note,
  onOpenNote,
}: {
  text: string;
  note: NoteSource;
  onOpenNote?: (noteId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const long = text.split("\n").length > CLAMP_LINES || text.length > 480;
  const title = note.title || "Untitled note";
  return (
    <figure className={`message-note-excerpt${open ? " message-note-excerpt--open" : ""}`}>
      <blockquote className="message-note-excerpt__text">{text}</blockquote>
      <figcaption className="message-note-excerpt__source">
        {onOpenNote && note.id ? (
          <button
            type="button"
            className="message-note-excerpt__note"
            onClick={() => onOpenNote(note.id)}
            title={`Open ${title}`}
          >
            <NotebookText size={12} strokeWidth={1.75} aria-hidden />
            <span>{title}</span>
          </button>
        ) : (
          <span className="message-note-excerpt__note">
            <NotebookText size={12} strokeWidth={1.75} aria-hidden />
            <span>{title}</span>
          </span>
        )}
        {long ? (
          <button
            type="button"
            className="message-note-excerpt__toggle"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
          >
            {open ? "Show less" : "Show all"}
          </button>
        ) : null}
      </figcaption>
    </figure>
  );
}
