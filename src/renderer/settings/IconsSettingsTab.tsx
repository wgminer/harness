import { IconStudio } from "../ui/icons/IconStudio";
import { SettingsTabPanel } from "./SettingsTabPanel";

/** The icon studio: every glyph on its grid, plus the weight, corner, and line-end knobs. */
export function IconsSettingsTab() {
  return (
    <SettingsTabPanel id="icons">
      <IconStudio />
    </SettingsTabPanel>
  );
}
