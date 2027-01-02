import { FolderCode, FolderOpen } from "../ui/icons";
import { MenuCheckItem, MenuItem, MenuSeparator } from "../ui/Menu";
import { folderLocation, folderName, recentFolders, type CodeSession } from "./codeSession";
import { PickerButton } from "./PickerButton";

interface FolderPickerProps {
  session: CodeSession;
  sessions: CodeSession[];
  onChooseFolder: (id: string, folder?: string) => Promise<boolean>;
  /** As the title of the files panel, where the folder needs no label. */
  inFiles?: boolean;
}

export function FolderPicker({ session, sessions, onChooseFolder, inFiles = false }: FolderPickerProps) {
  const folders = recentFolders(sessions);
  return (
    <PickerButton
      label="Folder"
      value={session.folder ? folderName(session.folder) : "Choose a folder"}
      icon={<FolderCode size={16} />}
      hideLabel={inFiles}
      placement={inFiles ? "bottom-start" : undefined}
      disabled={session.working}
      title={session.working ? "Stop the reply before changing folders" : session.folder ?? "Choose a folder"}
    >
      {(close) => (
        <>
          {folders.map((folder) => (
            <MenuCheckItem
              key={folder}
              checked={folder === session.folder}
              trailing={folderLocation(folder)}
              onSelect={() => void onChooseFolder(session.id, folder)}
              onClose={close}
            >
              {folderName(folder)}
            </MenuCheckItem>
          ))}
          {folders.length > 0 ? <MenuSeparator /> : null}
          <MenuItem
            icon={<FolderOpen size={16} />}
            onSelect={() => {
              close();
              void onChooseFolder(session.id);
            }}
          >
            Other folder…
          </MenuItem>
        </>
      )}
    </PickerButton>
  );
}
