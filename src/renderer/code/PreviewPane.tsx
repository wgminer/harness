import { useEffect, useState } from "react";
import { ExternalLink, X } from "../ui/icons";

/** Long enough to notice which file just opened. */
const REVEAL_MS = 1600;

interface PreviewPaneProps {
  html: string | null;
  tabs: string[];
  activeTab: string | null;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
}

function openInBrowser(html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  window.open(url, "_blank", "noopener");
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function PreviewPane({ html, tabs, activeTab, onSelectTab, onCloseTab }: PreviewPaneProps) {
  const [revealed, setRevealed] = useState(true);

  // The header is hidden at rest, so show it briefly whenever a file opens.
  useEffect(() => {
    if (!activeTab) return;
    setRevealed(true);
    const timer = window.setTimeout(() => setRevealed(false), REVEAL_MS);
    return () => window.clearTimeout(timer);
  }, [activeTab]);

  if (!html || !activeTab) {
    return (
      <div className="code-preview code-preview--empty">
        <p>Pages and images open here</p>
      </div>
    );
  }

  return (
    <div className="code-preview">
      {/* Sandboxed with no permissions: a preview cannot run scripts or reach the app. */}
      <iframe className="code-preview__page" title={`Preview of ${activeTab}`} sandbox="" srcDoc={html} />
      <div className="code-preview__header" data-revealed={revealed || undefined}>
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
            onClick={() => openInBrowser(html)}
          >
            <ExternalLink size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
