import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  Books,
  ChevronRight,
  FolderCode,
  GitBranch,
  PlusMinus,
  SlidersHorizontal,
  StickyNote,
} from "../ui/icons";
import { Menu, MenuHeader, MenuItem, MenuSeparator } from "../ui/Menu";
import { folderLocation, folderName, isPreviewable, totalChanges, type CodeSession } from "./codeSession";
import { ModelIcon } from "./ModelIcon";
import { ModelMenuItems } from "./ModelMenuItems";

type Flyout = "model" | "instructions" | "skills" | "changes";

/** Lets the pointer cross a neighboring row on its way into an open flyout. */
const FLYOUT_SWITCH_DELAY_MS = 140;

function ChangeCount({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="code-change-count">
      <span className="code-change-count__added">+{added}</span>
      <span className="code-change-count__removed">−{removed}</span>
    </span>
  );
}

interface EnvironmentMenuProps {
  session: CodeSession;
  onModelChange: (model: string) => void;
  onOpenFile: (path: string) => void;
}

/** What this session's agent runs with: folder, branch, model, instructions, skills, and changes. */
export function EnvironmentMenu({ session, onModelChange, onOpenFile }: EnvironmentMenuProps) {
  const [open, setOpen] = useState(false);
  const [flyout, setFlyout] = useState<Flyout | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const rowRefs: Record<Flyout, RefObject<HTMLButtonElement>> = {
    model: useRef<HTMLButtonElement>(null),
    instructions: useRef<HTMLButtonElement>(null),
    skills: useRef<HTMLButtonElement>(null),
    changes: useRef<HTMLButtonElement>(null),
  };
  const switchTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(switchTimer.current), []);

  const close = useCallback(() => {
    window.clearTimeout(switchTimer.current);
    setFlyout(null);
    setOpen(false);
  }, []);

  const hoverRow = (key: Flyout) => {
    window.clearTimeout(switchTimer.current);
    if (flyout === null) setFlyout(key);
    else if (flyout !== key) {
      switchTimer.current = window.setTimeout(() => setFlyout(key), FLYOUT_SWITCH_DELAY_MS);
    }
  };

  const { branch = null, changes = [], instructions = [], skills = [] } = session.workspace ?? {};
  const total = totalChanges(changes);

  const row = (key: Flyout, label: string, icon: ReactNode, value: ReactNode) => (
    <MenuItem
      itemRef={rowRefs[key]}
      icon={icon}
      hasSubmenu
      submenuOpen={flyout === key}
      trailing={
        <>
          {value}
          <ChevronRight size={12} />
        </>
      }
      testId={`code-environment-${key}`}
      onMouseEnter={() => hoverRow(key)}
      onSelect={() => setFlyout((f) => (f === key ? null : key))}
      onKeyDown={(e) => {
        if (e.key !== "ArrowRight") return;
        e.preventDefault();
        e.stopPropagation();
        setFlyout(key);
      }}
    >
      {label}
    </MenuItem>
  );

  const flyoutMenu = (key: Flyout, label: string, children: ReactNode) => (
    <Menu
      open={open && flyout === key}
      onClose={() => setFlyout(null)}
      anchorRef={rowRefs[key]}
      placement="right-start"
      gap={6}
      label={label}
      submenu
      onMouseEnter={() => window.clearTimeout(switchTimer.current)}
    >
      {children}
    </Menu>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="app-titlebar__action"
        aria-label="Environment"
        title="Environment"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="code-environment"
        onClick={() => (open ? close() : setOpen(true))}
      >
        <SlidersHorizontal size={16} />
      </button>
      <Menu
        open={open}
        onClose={close}
        anchorRef={triggerRef}
        placement="bottom-end"
        label="Environment"
        className="code-environment"
      >
        <MenuHeader label="Workspace">
          <div className="code-environment__fact" title="Folder">
            <FolderCode size={16} />
            <span>{session.folder ? folderName(session.folder) : "No folder"}</span>
            {session.folder ? (
              <span className="code-environment__aside">{folderLocation(session.folder)}</span>
            ) : null}
          </div>
          {branch ? (
            <div className="code-environment__fact" title="Branch">
              <GitBranch size={16} />
              <span>{branch}</span>
            </div>
          ) : null}
        </MenuHeader>
        {row("model", "Model", <ModelIcon model={session.model} size={16} />, session.model)}
        {instructions.length > 0
          ? row("instructions", "Instructions", <StickyNote size={16} />, instructions.length)
          : null}
        {skills.length > 0 ? row("skills", "Skills", <Books size={16} />, skills.length) : null}
        {changes.length > 0 ? (
          <>
            <MenuSeparator />
            {row("changes", "Changes", <PlusMinus size={16} />, <ChangeCount {...total} />)}
          </>
        ) : null}
      </Menu>
      {flyoutMenu(
        "model",
        "Model",
        <ModelMenuItems model={session.model} onSelect={onModelChange} onClose={close} />,
      )}
      {flyoutMenu(
        "instructions",
        "Instructions",
        instructions.map(({ label, file }) => (
          <div key={file} className="code-menu-fact">
            <span>{label}</span>
            <span className="code-environment__aside">{file}</span>
          </div>
        )),
      )}
      {flyoutMenu(
        "skills",
        "Skills",
        skills.map((skill) => (
          <div key={skill} className="code-menu-fact">
            {skill}
          </div>
        )),
      )}
      {flyoutMenu(
        "changes",
        "Changes",
        changes.map((change) =>
          isPreviewable(change.path) ? (
            <MenuItem
              key={change.path}
              trailing={<ChangeCount {...change} />}
              onSelect={() => {
                onOpenFile(change.path);
                close();
              }}
            >
              {change.path}
            </MenuItem>
          ) : (
            <div key={change.path} className="code-menu-fact">
              <span>{change.path}</span>
              <span className="code-environment__aside">
                <ChangeCount {...change} />
              </span>
            </div>
          ),
        ),
      )}
    </>
  );
}
