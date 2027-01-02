import { useCallback, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, PanelLeft } from "./ui/icons";
import { Skeleton } from "./ui/Skeleton";

type AppTitlebarProps = {
  libraryOpen: boolean;
  onToggleLibrary: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack: () => void;
  onForward: () => void;
  title: string;
  /** When true, the title is a pulsing bar instead of placeholder text. */
  titlePending?: boolean;
  /** Opens conversation details when the title is clicked (chat thread only). */
  onTitleClick?: () => void;
  /** Drawn over the sidebar's column while open; sits beside the toggle while closed. */
  sidebarActions?: ReactNode;
  /** The current view's panel controls, at the left edge of the main area. */
  viewActions?: ReactNode;
  /** Pinned to the far right of the titlebar, whether or not the sidebar is open. */
  trailingActions?: ReactNode;
};

export function AppTitlebar({
  libraryOpen,
  onToggleLibrary,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  title,
  titlePending = false,
  onTitleClick,
  sidebarActions,
  viewActions,
  trailingActions,
}: AppTitlebarProps) {
  const onTitlebarMouseDown = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button")) return;

    void (async () => {
      try {
        const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
        await getCurrentWebviewWindow().startDragging();
      } catch {
        // Storybook / browser — no-op.
      }
    })();
  }, []);

  return (
    <header
      className="app-titlebar"
      data-tauri-drag-region
      onMouseDown={onTitlebarMouseDown}
    >
      <button
        type="button"
        className="app-titlebar__sidebar-toggle"
        data-tauri-drag-region={false}
        data-testid="library-toggle"
        aria-label={libraryOpen ? "Hide sidebar" : "Show sidebar"}
        aria-pressed={libraryOpen}
        aria-controls="app-sidebar"
        title={libraryOpen ? "Hide sidebar" : "Show sidebar"}
        onClick={onToggleLibrary}
      >
        <PanelLeft size={16} strokeWidth={1.75} aria-hidden />
      </button>
      <div className="app-titlebar__nav" data-tauri-drag-region={false}>
        <button
          type="button"
          className="app-titlebar__action"
          data-testid="nav-back"
          aria-label="Back"
          title="Back"
          disabled={!canGoBack}
          onClick={onBack}
        >
          <ArrowLeft size={16} strokeWidth={1.75} aria-hidden />
        </button>
        <button
          type="button"
          className="app-titlebar__action"
          data-testid="nav-forward"
          aria-label="Forward"
          title="Forward"
          disabled={!canGoForward}
          onClick={onForward}
        >
          <ArrowRight size={16} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      {sidebarActions}
      {viewActions ? (
        <div className="app-titlebar__view-actions" data-tauri-drag-region={false}>
          {viewActions}
        </div>
      ) : null}
      {trailingActions}
      {onTitleClick ? (
        <button
          type="button"
          className="app-titlebar__title app-titlebar__title--action"
          data-tauri-drag-region={false}
          data-testid="titlebar-title"
          title="Details"
          aria-busy={titlePending ? true : undefined}
          onClick={onTitleClick}
        >
          {titlePending ? (
            <Skeleton className="ui-skeleton--title" label="Generating title" />
          ) : (
            title
          )}
        </button>
      ) : (
        <div className="app-titlebar__title" data-testid="titlebar-title" title={title}>
          {title}
        </div>
      )}
    </header>
  );
}
