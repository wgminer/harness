import { useState } from "react";
import { SettingsNote, SettingsPanelBlock, SettingsRow } from "./SettingsPanel";

type InstallState =
  | { kind: "idle" }
  | { kind: "installing" }
  | { kind: "done"; path: string; onPath: boolean }
  | { kind: "error"; message: string };

/** Panel row that installs the `harness <path>` shell command. */
export function CliInstallRow() {
  const [state, setState] = useState<InstallState>({ kind: "idle" });

  const install = async () => {
    setState({ kind: "installing" });
    try {
      const result = await window.harness.files.installCli();
      setState({ kind: "done", ...result });
    } catch (err) {
      setState({ kind: "error", message: String(err) });
    }
  };

  return (
    <>
      <SettingsRow
        label="Command line"
        description={
          <>
            In Terminal, run <code>harness notes.md</code> to open a file. Your edits save to the file.
          </>
        }
      >
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void install()}
          disabled={state.kind === "installing"}
          data-testid="settings-install-cli"
        >
          {state.kind === "done" ? "Reinstall" : "Install"}
        </button>
      </SettingsRow>
      {state.kind === "done" ? (
        <SettingsPanelBlock>
          <SettingsNote>
            Installed at <code>{state.path}</code>.
            {state.onPath ? null : " Add its folder to your PATH to use it."}
          </SettingsNote>
        </SettingsPanelBlock>
      ) : null}
      {state.kind === "error" ? (
        <SettingsPanelBlock>
          <SettingsNote tone="error">{state.message}</SettingsNote>
        </SettingsPanelBlock>
      ) : null}
    </>
  );
}
