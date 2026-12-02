import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { ChevronRight } from "../ui/icons";
import type { SystemPromptPreview } from "../../shared/types";
import { SettingsHint } from "./SettingsHint";

type PreviewPlatform = "desktop" | "ios";

function formatSize(text: string): string {
  const chars = text.length;
  if (chars < 1000) return `${chars} chars`;
  return `${(chars / 1000).toFixed(chars < 10_000 ? 1 : 0)}k chars`;
}

function PromptRow({
  id,
  title,
  meta,
  empty = false,
  children,
}: {
  id: string;
  title: string;
  meta: string;
  empty?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const headingId = useId();

  return (
    <div
      className={`settings-prompt-row${empty ? " settings-prompt-row--empty" : ""}`}
      data-testid={`settings-system-prompt-layer-${id}`}
    >
      <button
        type="button"
        className="settings-prompt-row__header"
        id={headingId}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="settings-prompt-row__title">{title}</span>
        <span className="settings-prompt-row__meta">{meta}</span>
        <ChevronRight
          size={14}
          strokeWidth={2}
          className={`settings-prompt-row__caret${open ? " settings-prompt-row__caret--open" : ""}`}
          aria-hidden
        />
      </button>
      <div
        id={panelId}
        role="region"
        aria-labelledby={headingId}
        hidden={!open}
        className="settings-prompt-row__body"
      >
        {children}
      </div>
    </div>
  );
}

function TextRow({ id, title, body }: { id: string; title: string; body: string }) {
  const empty = body.trim().length === 0;
  return (
    <PromptRow id={id} title={title} meta={empty ? "Empty" : formatSize(body)} empty={empty}>
      {empty ? (
        <p className="settings-prompt-row__empty">Nothing to add right now.</p>
      ) : (
        <pre className="settings-prompt-row__pre" aria-label={`${title} content`}>
          {body}
        </pre>
      )}
    </PromptRow>
  );
}

/** System prompt preview; the body of the Data tab's disclosure. */
export function SystemPromptPreviewPanel() {
  const [platform, setPlatform] = useState<PreviewPlatform>("desktop");
  const [preview, setPreview] = useState<SystemPromptPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPreview = useCallback(async (nextPlatform: PreviewPlatform) => {
    if (!window.harness?.settings?.getSystemPromptPreview) return;
    setLoading(true);
    setError(null);
    try {
      setPreview(await window.harness.settings.getSystemPromptPreview(nextPlatform));
    } catch (e) {
      setPreview(null);
      setError(e instanceof Error ? e.message : "Could not load system prompt preview");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPreview(platform);
  }, [loadPreview, platform]);

  const platformLabel = platform === "ios" ? "iOS" : "Desktop";
  const toolCount = preview?.tools.length ?? 0;

  return (
    <div className="settings-prompt-preview">
      <div className="settings-system-prompt-toggle" role="tablist" aria-label="Platform">
        {(["desktop", "ios"] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            className={`settings-system-prompt-toggle__btn${platform === value ? " settings-system-prompt-toggle__btn--active" : ""}`}
            aria-selected={platform === value}
            data-testid={`settings-system-prompt-${value}`}
            onClick={() => setPlatform(value)}
          >
            {value === "ios" ? "iOS" : "Desktop"}
          </button>
        ))}
      </div>

      {loading && <SettingsHint flush>Loading preview…</SettingsHint>}
      {error && <SettingsHint flush>{error}</SettingsHint>}

      {preview && !loading && (
        <>
          <div className="settings-prompt-list" aria-label="System prompt parts">
            <TextRow id="shared" title="Shared instructions" body={preview.shared} />
            <TextRow id="platform" title={`${platformLabel} instructions`} body={preview.platformOverlay} />
            <TextRow id="recent" title="Recent conversations" body={preview.recentConversationsBlock} />
            <TextRow id="temporal" title="Date and time" body={preview.temporalContext} />
          </div>

          <div className="settings-prompt-list" aria-label="What gets sent">
            <TextRow id="assembled" title="Full prompt" body={preview.assembledPrompt} />
            <PromptRow id="tools" title="Tools" meta={`${toolCount} tool${toolCount === 1 ? "" : "s"}`}>
              {toolCount > 0 ? (
                <ul className="settings-prompt-tools">
                  {preview.tools.map((tool) => (
                    <li key={tool.name} className="settings-prompt-tools__item">
                      <code className="settings-prompt-tools__name">{tool.name}</code>
                      {tool.description ? (
                        <span className="settings-prompt-tools__desc">{tool.description}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="settings-prompt-row__empty">No tools on this platform.</p>
              )}
            </PromptRow>
          </div>
        </>
      )}
    </div>
  );
}
