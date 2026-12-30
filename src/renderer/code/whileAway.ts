import { previewText } from "./replyPreview";
import type { CodeSession } from "./codeSession";

/** Shorter breaks don't count, so switching apps for a moment stays quiet. */
export const AWAY_MIN_MS = 5 * 60_000;

export interface AwaySpan {
  from: number;
  to: number;
  /** The session on screen at the return. It already shows its own news. */
  visibleId: string | null;
}

export interface AwayRow {
  id: string;
  title: string;
  folder: string | null;
  state: "finished" | "failed" | "interrupted" | "working";
  /** The end of the agent's last reply; empty while it is still working. */
  detail: string;
  filesChanged: number;
}

export function awaySpan(lastHere: number | null, now: number, visibleId: string | null): AwaySpan | null {
  return lastHere != null && now - lastHere >= AWAY_MIN_MS ? { from: lastHere, to: now, visibleId } : null;
}

function toRow(session: CodeSession, state: AwayRow["state"]): AwayRow {
  const reply = session.messages[session.messages.length - 1];
  const edited = (reply?.toolCalls ?? []).flatMap(({ toolName, payload }) =>
    (toolName === "edit" || toolName === "write") && payload?.path && !payload.isError ? [payload.path] : [],
  );
  return {
    id: session.id,
    title: session.title,
    folder: session.folder,
    state,
    detail: state === "working" ? "" : previewText(reply?.content ?? ""),
    filesChanged: new Set(edited).size,
  };
}

/**
 * What ended during the break, newest first, then what is still running.
 * Empty when nothing ended: sessions still at work are not news by themselves.
 */
export function awayRows(sessions: CodeSession[], span: AwaySpan): AwayRow[] {
  const others = sessions.filter((s) => s.id !== span.visibleId);
  const ended = others
    .flatMap((session) => {
      const turn = session.lastTurn;
      // A stopped turn was stopped by hand, so it isn't news.
      if (!turn || turn.outcome === "stopped" || turn.endedAt <= span.from || turn.endedAt > span.to) return [];
      return [{ endedAt: turn.endedAt, row: toRow(session, turn.outcome) }];
    })
    .sort((a, b) => b.endedAt - a.endedAt)
    .map(({ row }) => row);
  if (ended.length === 0) return [];
  return [...ended, ...others.filter((s) => s.working).map((s) => toRow(s, "working"))];
}
