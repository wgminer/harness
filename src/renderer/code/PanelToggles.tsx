import { TILE_ICONS } from "./CodeTiles";
import { TILE_KINDS, isOpen, type TileKind } from "./tiles";
import type { CodeLayout } from "./useCodeLayout";

const TILE_LABELS: Record<TileKind, string> = { files: "Files", chat: "Chat", artifact: "Artifact" };

/** Shows and hides each panel of the Code view. */
export function PanelToggles({ layout }: { layout: CodeLayout }) {
  const openCount = TILE_KINDS.length - layout.arrangement.closed.length;
  return TILE_KINDS.map((kind) => {
    const shown = isOpen(layout.arrangement, kind);
    return (
      <button
        key={kind}
        type="button"
        className="app-titlebar__action code-panel-toggle"
        aria-label={TILE_LABELS[kind]}
        aria-pressed={shown}
        title={`${shown ? "Hide" : "Show"} ${kind}`}
        disabled={shown && openCount === 1}
        onClick={() => layout.toggle(kind)}
      >
        {TILE_ICONS[kind]}
      </button>
    );
  });
}
