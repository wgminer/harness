import { TILE_ICONS } from "./CodeTiles";
import { EnvironmentMenu } from "./EnvironmentMenu";
import { openTab, type CodeSession } from "./codeSession";
import { TILE_KINDS, isOpen, type TileKind } from "./tiles";
import type { CodeLayout } from "./useCodeLayout";

const TILE_LABELS: Record<TileKind, string> = { files: "Files", chat: "Chat", artifact: "Artifact" };

interface CodeTitlebarActionsProps {
  session: CodeSession;
  layout: CodeLayout;
  onUpdate: (id: string, change: (session: CodeSession) => CodeSession) => void;
  onModelChange: (id: string, model: string) => void;
}

export function CodeTitlebarActions({ session, layout, onUpdate, onModelChange }: CodeTitlebarActionsProps) {
  const openCount = TILE_KINDS.length - layout.arrangement.closed.length;
  const toggle = (kind: TileKind) => {
    const shown = isOpen(layout.arrangement, kind);
    return (
      <button
        key={kind}
        type="button"
        className="app-titlebar__action"
        aria-label={TILE_LABELS[kind]}
        aria-pressed={shown}
        title={`${shown ? "Hide" : "Show"} ${kind}`}
        disabled={shown && openCount === 1}
        onClick={() => layout.toggle(kind)}
      >
        {TILE_ICONS[kind]}
      </button>
    );
  };
  return (
    <>
      {TILE_KINDS.map(toggle)}
      <EnvironmentMenu
        session={session}
        onModelChange={(model) => onModelChange(session.id, model)}
        onOpenFile={(path) => {
          onUpdate(session.id, (s) => openTab(s, path));
          layout.open("artifact");
        }}
      />
    </>
  );
}
