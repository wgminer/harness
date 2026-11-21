import { useEffect, useRef, useState } from "react";
import {
  CheckLine,
  Circle,
  Image as ImageIcon,
  Plus,
  Settings2 as SettingsIcon,
  StickyNote,
  type LucideIcon,
} from "lucide-react";
import { AppIcon } from "../ui/icons/GridIcon";
import type { GridIconName } from "../ui/icons/gridIconGlyphs";
import { SETTINGS_PAGE_TITLE } from "../../shared/settingsPage";
import { sidebarSyncStatusTooltip } from "../../shared/sync";
import { useSyncStatus } from "../hooks/useSyncStatus";
import { Menu, MenuItem } from "../ui/Menu";
import type { View } from "./sidebarUtils";

interface SidebarTitlebarActionsProps {
  view: View;
  onViewChange: (v: View) => void;
  onNewChat: () => void;
  onNewNote: () => void;
  onNewImage: () => void;
}

/** New menu plus Tasks, drawn in the titlebar above the sidebar. */
export function SidebarTitlebarActions({
  view,
  onViewChange,
  onNewChat,
  onNewNote,
  onNewImage,
}: SidebarTitlebarActionsProps) {
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const newMenuRef = useRef<HTMLButtonElement | null>(null);
  const modKey = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+";

  const items = [
    { label: "New chat", Icon: Circle, gridName: "chat" as GridIconName, shortcut: `${modKey}N`, testId: "sidebar-new-chat", run: onNewChat },
    { label: "New note", Icon: StickyNote, gridName: "note" as GridIconName, shortcut: `⇧${modKey}N`, testId: "sidebar-new-note", run: onNewNote },
    { label: "New image", Icon: ImageIcon, gridName: "image" as GridIconName, shortcut: `⇧${modKey}I`, testId: "sidebar-new-image", run: onNewImage },
  ];

  const renderNavButton = (target: View, label: string, Icon: LucideIcon, gridName: GridIconName, testId: string) => (
    <button
      type="button"
      className={`app-titlebar__action${view === target ? " app-titlebar__action--active" : ""}`}
      onClick={() => onViewChange(target)}
      aria-label={label}
      aria-pressed={view === target}
      title={label}
      data-testid={testId}
    >
      <AppIcon name={gridName} fallback={Icon} size={16} strokeWidth={1.75} />
    </button>
  );

  return (
    <div className="app-titlebar__sidebar-actions" data-tauri-drag-region={false}>
      <div className="sidebar-new-menu-wrap">
        <button
          ref={newMenuRef}
          type="button"
          className="app-titlebar__action"
          data-testid="sidebar-new-menu"
          aria-label="New"
          aria-haspopup="menu"
          aria-expanded={newMenuOpen}
          title="New"
          onClick={() => setNewMenuOpen((open) => !open)}
        >
          <AppIcon name="plus" fallback={Plus} size={16} strokeWidth={1.75} />
        </button>
        <Menu
          open={newMenuOpen}
          onClose={() => setNewMenuOpen(false)}
          anchorRef={newMenuRef}
          placement="over-start"
          label="Create new"
          className="sidebar-new-menu"
        >
          {items.map(({ label, Icon, gridName, shortcut, testId, run }) => (
            <MenuItem key={testId} icon={<AppIcon name={gridName} fallback={Icon} size={16} />} trailing={shortcut} testId={testId} onSelect={run}>
              {label}
            </MenuItem>
          ))}
        </Menu>
      </div>
      {renderNavButton("tasks", "Tasks", CheckLine, "tasks", "library-tasks")}
    </div>
  );
}

interface TitlebarSettingsButtonProps {
  view: View;
  onViewChange: (v: View) => void;
}

/** Settings, pinned to the far right of the titlebar. Shows a dot when sync has an undismissed error. */
export function TitlebarSettingsButton({ view, onViewChange }: TitlebarSettingsButtonProps) {
  const { status: syncStatus, refresh: refreshSyncStatus, visibleError } = useSyncStatus();
  const syncHasError = Boolean(visibleError);

  useEffect(() => {
    if (view === "settings") return;
    refreshSyncStatus();
  }, [view, refreshSyncStatus]);

  return (
    <div className="app-titlebar__trailing-actions" data-tauri-drag-region={false}>
      <button
        type="button"
        className={`app-titlebar__action${view === "settings" ? " app-titlebar__action--active" : ""}`}
        onClick={() => onViewChange("settings")}
        aria-label={SETTINGS_PAGE_TITLE}
        aria-pressed={view === "settings"}
        title={
          syncHasError
            ? sidebarSyncStatusTooltip({
                busy: false,
                configured: syncStatus?.configured ?? false,
                lastError: visibleError,
                lastSuccessAt: syncStatus?.lastSuccessAt ?? null,
              })
            : SETTINGS_PAGE_TITLE
        }
        data-testid="library-settings"
      >
        <AppIcon name="settings" fallback={SettingsIcon} size={16} strokeWidth={1.75} />
        {syncHasError ? (
          <span className="app-titlebar__action-dot" data-testid="sidebar-sync" aria-label="Sync error" />
        ) : null}
      </button>
    </div>
  );
}
