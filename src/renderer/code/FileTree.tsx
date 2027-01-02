import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight, FileCode, FileText, FolderCode, FolderOpen, Image as ImageIcon } from "../ui/icons";
import { isPreviewable, type CodeChange } from "./codeSession";
import { parentFolders, visibleFileRows, type FileTreeRow } from "./fileRows";

function RowIcon({ row, open }: { row: FileTreeRow; open: boolean }) {
  if (row.kind === "folder") return open ? <FolderOpen size={16} /> : <FolderCode size={16} />;
  if (/\.(svg|png|jpe?g|gif|webp)$/.test(row.name)) return <ImageIcon size={16} />;
  if (/\.(html|css|jsx?|tsx?|json)$/.test(row.name)) return <FileCode size={16} />;
  return <FileText size={16} />;
}

interface FileTreeProps {
  name: string;
  files: string[];
  /** The folder has more files than are listed. */
  truncated: boolean;
  changes: CodeChange[];
  activePath: string | null;
  onOpen: (path: string) => void;
  footer: ReactNode;
}

export function FileTree({ name, files, truncated, changes, activePath, onOpen, footer }: FileTreeProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(activePath ? parentFolders(activePath) : []),
  );
  const [selected, setSelected] = useState<string | null>(activePath);
  const treeRef = useRef<HTMLUListElement>(null);

  // The preview's tabs can change the open file from outside the tree.
  const lastActive = useRef(activePath);
  if (lastActive.current !== activePath) {
    lastActive.current = activePath;
    setSelected(activePath);
    if (activePath) setExpanded(new Set([...expanded, ...parentFolders(activePath)]));
  }

  const rows = useMemo(() => visibleFileRows(files, expanded), [files, expanded]);
  const changed = useMemo(() => new Set(changes.map((c) => c.path)), [changes]);
  const changedInside = (folder: string) => [...changed].some((path) => path.startsWith(`${folder}/`));
  const tabStop = rows.some((r) => r.path === selected) ? selected : rows[0]?.path;

  const toggle = (path: string, open = !expanded.has(path)) => {
    const next = new Set(expanded);
    if (open) next.add(path);
    else next.delete(path);
    setExpanded(next);
  };

  const activate = (row: FileTreeRow) => {
    setSelected(row.path);
    if (row.kind === "folder") toggle(row.path);
    else if (isPreviewable(row.path)) onOpen(row.path);
  };

  const focusRow = (path: string | undefined) => {
    if (!path) return;
    setSelected(path);
    treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.focus();
  };

  const onKeyDown = (e: KeyboardEvent, row: FileTreeRow) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const index = rows.indexOf(row);
    const isFolder = row.kind === "folder";
    const isOpen = expanded.has(row.path);
    switch (e.key) {
      case "ArrowDown":
        focusRow(rows[index + 1]?.path);
        break;
      case "ArrowUp":
        focusRow(rows[index - 1]?.path);
        break;
      case "Home":
        focusRow(rows[0]?.path);
        break;
      case "End":
        focusRow(rows[rows.length - 1]?.path);
        break;
      case "ArrowRight":
        if (isFolder && !isOpen) toggle(row.path, true);
        else if (isFolder) focusRow(rows[index + 1]?.path);
        break;
      case "ArrowLeft":
        if (isFolder && isOpen) toggle(row.path, false);
        else focusRow(parentFolders(row.path).pop());
        break;
      case "Enter":
      case " ":
        activate(row);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  return (
    <div className="code-files">
      <div className="code-files__header">Files</div>
      <ul ref={treeRef} className="code-files__tree" role="tree" aria-label={`Files in ${name}`}>
        {rows.map((row) => {
          const isFolder = row.kind === "folder";
          const open = isFolder && expanded.has(row.path);
          const edited = isFolder ? !open && changedInside(row.path) : changed.has(row.path);
          return (
            <li
              key={row.path}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-expanded={isFolder ? open : undefined}
              aria-selected={selected === row.path}
              tabIndex={tabStop === row.path ? 0 : -1}
              className="code-files__row"
              data-path={row.path}
              data-kind={row.kind}
              style={{ paddingLeft: `calc(var(--space-2) + ${row.depth} * var(--space-4))` }}
              title={row.path}
              onClick={() => activate(row)}
              onKeyDown={(e) => onKeyDown(e, row)}
            >
              <span className="code-files__caret" data-open={open || undefined} aria-hidden>
                {isFolder ? <ChevronRight size={12} /> : null}
              </span>
              <span className="code-files__icon" aria-hidden>
                <RowIcon row={row} open={open} />
              </span>
              <span className="code-files__name">{row.name}</span>
              {edited ? (
                <span
                  className="code-files__edited"
                  role="img"
                  aria-label={isFolder ? "Has edited files" : "Edited"}
                  title={isFolder ? "Has edited files" : "Has uncommitted changes"}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      {truncated ? (
        <p className="code-files__note">Showing the first {files.length.toLocaleString()} files</p>
      ) : null}
      <div className="code-files__footer">{footer}</div>
    </div>
  );
}
