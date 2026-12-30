import { AppWindow, ListTree } from "../ui/icons";
import { EnvironmentMenu } from "./EnvironmentMenu";
import { codeProject } from "./codeSamples";
import { openTab, type CodeSession } from "./codeSession";
import type { CodeLayout } from "./useCodeLayout";

interface CodeTitlebarActionsProps {
  session: CodeSession;
  layout: CodeLayout;
  onUpdate: (id: string, change: (session: CodeSession) => CodeSession) => void;
}

export function CodeTitlebarActions({ session, layout, onUpdate }: CodeTitlebarActionsProps) {
  const { pages } = codeProject(session.projectId);
  const toggle = (label: string, open: boolean, onClick: () => void, icon: JSX.Element) => (
    <button
      type="button"
      className="app-titlebar__action"
      aria-label={label}
      aria-pressed={open}
      title={`${open ? "Hide" : "Show"} ${label.toLowerCase()}`}
      onClick={onClick}
    >
      {icon}
    </button>
  );
  return (
    <>
      {toggle("Files", layout.filesOpen, layout.toggleFiles, <ListTree size={16} />)}
      {toggle("Preview", layout.previewOpen, layout.togglePreview, <AppWindow size={16} />)}
      <EnvironmentMenu
        session={session}
        onModelChange={(model) => onUpdate(session.id, (s) => ({ ...s, model }))}
        previewable={(path) => path in pages}
        onOpenFile={(path) => {
          onUpdate(session.id, (s) => openTab(s, path));
          if (!layout.previewOpen) layout.togglePreview();
        }}
      />
    </>
  );
}
