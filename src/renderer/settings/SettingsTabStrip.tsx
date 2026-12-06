import { useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { SETTINGS_TABS, stepSettingsTab, type SettingsTabId } from "./settingsNavConfig";

export interface SettingsTabStripProps {
  activeTab: SettingsTabId;
  onSelect: (tab: SettingsTabId) => void;
  label: string;
}

/** Header pill tabs. One pill slides under the active tab instead of each tab painting its own. */
export function SettingsTabStrip({ activeTab, onSelect, label }: SettingsTabStripProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const buttons = useRef<Partial<Record<SettingsTabId, HTMLButtonElement | null>>>({});
  const activeRef = useRef(activeTab);
  activeRef.current = activeTab;

  const placePill = useCallback((animate: boolean) => {
    const list = listRef.current;
    const pill = pillRef.current;
    const button = buttons.current[activeRef.current];
    if (!list || !pill || !button) return;
    pill.toggleAttribute("data-animate", animate);
    pill.style.setProperty("--pill-x", `${button.offsetLeft}px`);
    pill.style.setProperty("--pill-w", `${button.offsetWidth}px`);
    list.dataset.pillReady = "";
  }, []);

  // Slide on tab changes; the first placement snaps so the pill doesn't fly in from the left.
  const placedOnce = useRef(false);
  useLayoutEffect(() => {
    placePill(placedOnce.current);
    placedOnce.current = true;
    buttons.current[activeTab]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeTab, placePill]);

  // Font loads and window resizes change tab widths; follow them without animating.
  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    let width = list.scrollWidth;
    const observer = new ResizeObserver(() => {
      if (list.scrollWidth === width) return;
      width = list.scrollWidth;
      placePill(false);
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [placePill]);

  const select = (id: SettingsTabId) => {
    buttons.current[id]?.focus();
    onSelect(id);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, id: SettingsTabId) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      select(stepSettingsTab(id, 1));
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      select(stepSettingsTab(id, -1));
    } else if (e.key === "Home") {
      e.preventDefault();
      select(SETTINGS_TABS[0].id);
    } else if (e.key === "End") {
      e.preventDefault();
      select(SETTINGS_TABS[SETTINGS_TABS.length - 1].id);
    }
  };

  return (
    <div ref={listRef} className="settings-tabs settings-tabs--header" role="tablist" aria-label={label}>
      <span ref={pillRef} className="settings-tabs__pill" aria-hidden />
      {SETTINGS_TABS.map((tab) => (
        <button
          key={tab.id}
          ref={(el) => {
            buttons.current[tab.id] = el;
          }}
          id={`settings-tab-${tab.id}`}
          type="button"
          role="tab"
          className={`settings-tab${activeTab === tab.id ? " settings-tab--active" : ""}`}
          aria-selected={activeTab === tab.id}
          aria-controls={`settings-panel-${tab.id}`}
          tabIndex={activeTab === tab.id ? 0 : -1}
          onClick={() => onSelect(tab.id)}
          onKeyDown={(e) => handleKeyDown(e, tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
