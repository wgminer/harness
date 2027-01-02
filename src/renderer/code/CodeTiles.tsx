import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { AppWindow, ListTree, MessageCircle, RotateCcw, X } from "../ui/icons";
import { Menu, MenuItem, MenuSeparator } from "../ui/Menu";
import { ResizeHandle } from "../ui/ResizeHandle";
import { TILE_KINDS, isBeside, layOut, sideAt, type Rect, type Side, type TileKind } from "./tiles";
import type { CodeLayout } from "./useCodeLayout";

export const TILE_ICONS: Record<TileKind, ReactNode> = {
  files: <ListTree size={16} />,
  chat: <MessageCircle size={16} />,
  artifact: <AppWindow size={16} />,
};

const SIDE_LABELS: Record<Side, string> = {
  left: "to the left",
  right: "to the right",
  top: "above",
  bottom: "below",
};

/** This close to an edge, a right click is about the panel, whatever is under it. */
const EDGE_PX = 16;

/** Text keeps the system menu, for copying and spelling. */
function wantsSystemMenu(target: EventTarget, distance: number): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest("input, textarea, [contenteditable='true']")) return true;
  if (distance <= EDGE_PX) return false;
  return target.closest("a") != null || window.getSelection()?.isCollapsed === false;
}

interface PanelMenu {
  x: number;
  y: number;
  kind: TileKind;
  side: Side;
  /** Fixed when the menu opens, so the rows don't change while it fades out. */
  options: { kind: TileKind; label: string }[];
}

interface CodeTilesProps {
  layout: CodeLayout;
  /** What each panel shows. Only the open ones are mounted. */
  tiles: Record<TileKind, ReactNode>;
}

/** Panels that always fill the view. Right-click one to put another beside it. */
export function CodeTiles({ layout, tiles }: CodeTilesProps) {
  const { arrangement } = layout;
  const viewRef = useRef<HTMLDivElement>(null);
  const pointRef = useRef<HTMLSpanElement>(null);
  // Starts near the real size, which is measured before the first paint.
  const [size, setSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuAt, setMenuAt] = useState<PanelMenu | null>(null);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const measure = () => setSize({ width: view.clientWidth, height: view.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    return () => observer.disconnect();
  }, []);

  const placed = useMemo(() => layOut(arrangement, size.width, size.height), [arrangement, size]);

  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    const view = viewRef.current;
    // Menus are portaled, but their events still bubble through here.
    if (!view?.contains(e.target as Node)) return;
    const box = view.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    const hit = sideAt(placed, x, y);
    if (!hit || wantsSystemMenu(e.target, hit.distance)) return;
    e.preventDefault();
    const { kind, side } = hit;
    const options = TILE_KINDS.filter((k) => k !== kind && !isBeside(placed, k, kind, side)).map((k) => ({
      kind: k,
      label: `${placed.tiles[k] ? "Move" : "Add"} ${k} ${SIDE_LABELS[side]}`,
    }));
    setMenuAt({ x, y, kind, side, options });
    setMenuOpen(true);
  };

  /**
   * The page in the artifact panel takes its own clicks. Dividers and the panel's header cover the
   * other edges, so only the view's outer ones need a rim.
   */
  const outerEdges = (rect: Rect): Side[] => [
    ...(rect.x === 0 ? (["left"] as const) : []),
    ...(rect.x + rect.width === size.width ? (["right"] as const) : []),
    ...(rect.y + rect.height === size.height ? (["bottom"] as const) : []),
  ];

  const target = menuAt ? placed.tiles[menuAt.kind] : undefined;
  const openCount = TILE_KINDS.length - arrangement.closed.length;

  return (
    <div ref={viewRef} className="code-view" data-testid="code-view" onContextMenu={onContextMenu}>
      {/* Flat and in a fixed order, so moving a panel never remounts it or reloads its page. */}
      {TILE_KINDS.map((kind) => {
        const rect = placed.tiles[kind];
        if (!rect) return null;
        return (
          <div
            key={kind}
            className="code-tile"
            data-testid={`code-tile-${kind}`}
            style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
          >
            {tiles[kind]}
            {kind === "artifact"
              ? outerEdges(rect).map((side) => <div key={side} className="code-tile__edge" data-side={side} />)
              : null}
          </div>
        );
      })}
      {placed.dividers.map((divider) => {
        const { path, direction, area, offset } = divider;
        return (
          <ResizeHandle
            key={path}
            className="code-divider"
            orientation={direction === "row" ? "vertical" : "horizontal"}
            label="Resize panels"
            size={offset}
            onResize={(next) => layout.resize(divider, next)}
            onReset={() => layout.resetSplit(divider)}
            style={
              direction === "row"
                ? { left: area.x + offset, top: area.y, height: area.height }
                : { top: area.y + offset, left: area.x, width: area.width }
            }
          />
        );
      })}
      {menuOpen && menuAt && target ? (
        <div
          className="code-tile-target"
          data-side={menuAt.side}
          style={{ left: target.x, top: target.y, width: target.width, height: target.height }}
        />
      ) : null}
      <span
        ref={pointRef}
        className="code-menu-point"
        style={menuAt ? { left: menuAt.x, top: menuAt.y } : undefined}
      />
      <Menu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        anchorRef={pointRef}
        label="Panels"
        testId="code-panel-menu"
      >
        {menuAt ? (
          <>
            {menuAt.options.map(({ kind, label }) => (
              <MenuItem
                key={kind}
                icon={TILE_ICONS[kind]}
                onSelect={() => layout.putBeside(kind, menuAt.kind, menuAt.side)}
              >
                {label}
              </MenuItem>
            ))}
            {menuAt.options.length > 0 ? <MenuSeparator /> : null}
            <MenuItem
              icon={<X size={16} />}
              disabled={openCount === 1}
              onSelect={() => layout.close(menuAt.kind)}
            >
              Close {menuAt.kind}
            </MenuItem>
            <MenuItem icon={<RotateCcw size={16} />} disabled={layout.isDefault} onSelect={layout.reset}>
              Reset panels
            </MenuItem>
          </>
        ) : null}
      </Menu>
    </div>
  );
}
