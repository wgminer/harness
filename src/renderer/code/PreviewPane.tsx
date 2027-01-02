import { ExternalLink, X } from "../ui/icons";

interface PreviewPaneProps {
  /** Where the open file loads from. */
  url: string | null;
  /** Changes when the file may have, to load it again. */
  revision: number;
  tabs: string[];
  activeTab: string | null;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onOpenExternally: (path: string) => void;
}

export function PreviewPane({
  url,
  revision,
  tabs,
  activeTab,
  onSelectTab,
  onCloseTab,
  onOpenExternally,
}: PreviewPaneProps) {
  if (!url || !activeTab) {
    return (
      <div className="code-preview code-preview--empty">
        <p>Pages and images open here</p>
      </div>
    );
  }

  return (
    <div className="code-preview">
      <div className="code-preview__bar">
        <div className="code-preview__tabs">
          {tabs.map((path) => {
            const name = path.split("/").pop();
            return (
              <div key={path} className="code-preview__tab" data-active={path === activeTab || undefined}>
                <button
                  type="button"
                  className="code-preview__tab-name"
                  aria-pressed={path === activeTab}
                  title={path}
                  onClick={() => onSelectTab(path)}
                >
                  {name}
                </button>
                <button
                  type="button"
                  className="code-preview__tab-close"
                  aria-label={`Close ${name}`}
                  onClick={() => onCloseTab(path)}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          className="app-titlebar__action"
          aria-label="Open in browser"
          title="Open in browser"
          onClick={() => onOpenExternally(activeTab)}
        >
          <ExternalLink size={16} />
        </button>
      </div>
      {/* Without allow-same-origin the page gets an origin of its own, so its scripts cannot reach the app. */}
      <iframe
        key={`${activeTab}:${revision}`}
        className="code-preview__page"
        title={`Preview of ${activeTab}`}
        sandbox="allow-scripts allow-forms"
        src={url}
      />
    </div>
  );
}
