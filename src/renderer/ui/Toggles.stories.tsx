import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { SettingsSegmented } from "../settings/SettingsPanel";
import { SettingsSwitch } from "../settings/SettingsSwitch";
import { SettingsSwitchProvider } from "../settings/SettingsSwitchContext";
import { Section } from "./storyHelpers";

function TogglesGallery() {
  const [sidebar, setSidebar] = useState<"left" | "right">("left");
  const [platform, setPlatform] = useState<"desktop" | "ios">("desktop");
  const [tab, setTab] = useState("general");
  const [syncOn, setSyncOn] = useState(true);
  const [toolsOn, setToolsOn] = useState(false);

  return (
    <div>
      <Section title="Settings segmented" stack>
        <SettingsSegmented
          label="Sidebar position"
          options={[
            { value: "left", label: "Left" },
            { value: "right", label: "Right" },
          ]}
          value={sidebar}
          onChange={setSidebar}
        />
        <SettingsSegmented
          kind="tabs"
          label="Platform"
          options={[
            { value: "desktop", label: "Desktop" },
            { value: "ios", label: "iOS" },
          ]}
          value={platform}
          onChange={setPlatform}
        />
      </Section>

      <Section title="Settings header tabs" stack>
        <div className="settings-tabs settings-tabs--header" role="tablist">
          {["general", "models", "data", "memory"].map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              className={`settings-tab${tab === id ? " settings-tab--active" : ""}`}
              aria-selected={tab === id}
              onClick={() => setTab(id)}
            >
              {id[0]!.toUpperCase() + id.slice(1)}
            </button>
          ))}
        </div>
      </Section>

      <Section title="Settings switches" stack>
        <SettingsSwitchProvider animationsReady={false}>
          <SettingsSwitch
            id="story-sync"
            label="Sync conversations"
            checked={syncOn}
            onChange={(e) => setSyncOn(e.target.checked)}
          />
          <SettingsSwitch
            id="story-tools"
            label="Enable tools"
            checked={toolsOn}
            onChange={(e) => setToolsOn(e.target.checked)}
          />
          <SettingsSwitch
            id="story-disabled"
            label="Disabled switch"
            checked={false}
            onChange={() => {}}
            disabled
          />
        </SettingsSwitchProvider>
      </Section>

      <Section title="Image canvas segmented" stack>
        <div className="image-canvas__segmented" role="group" aria-label="Generate mode">
          <button type="button" className="image-canvas__segment image-canvas__segment--active">
            Draft
          </button>
          <button type="button" className="image-canvas__segment">
            Final
          </button>
        </div>
        <div className="image-canvas__segmented" role="group" aria-label="Aspect ratio">
          <button type="button" className="image-canvas__segment image-canvas__segment--active">
            Square
          </button>
          <button type="button" className="image-canvas__segment">
            Landscape
          </button>
          <button type="button" className="image-canvas__segment">
            Portrait
          </button>
        </div>
      </Section>

      <Section title="Tooltip">
        <span className="tooltip">
          <button type="button" className="btn">
            Hover me
          </button>
          <span className="tooltip__label">Tooltip label</span>
        </span>
      </Section>
    </div>
  );
}

const meta = {
  title: "UI/Toggles",
  component: TogglesGallery,
} satisfies Meta<typeof TogglesGallery>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Gallery: Story = {};
