export interface FileTreeRow {
  path: string;
  name: string;
  kind: "folder" | "file";
  /** 0 at the workspace root. */
  depth: number;
}

interface TreeNode {
  path: string;
  name: string;
  children: Map<string, TreeNode> | null;
}

function buildTree(paths: string[]): Map<string, TreeNode> {
  const root = new Map<string, TreeNode>();
  for (const path of paths) {
    const parts = path.split("/");
    let level = root;
    parts.forEach((name, i) => {
      const isFile = i === parts.length - 1;
      let node = level.get(name);
      if (!node) {
        node = { path: parts.slice(0, i + 1).join("/"), name, children: isFile ? null : new Map() };
        level.set(name, node);
      }
      if (node.children) level = node.children;
    });
  }
  return root;
}

/** The rows on screen: folders first, then files, each by name, skipping collapsed folders. */
export function visibleFileRows(paths: string[], expanded: ReadonlySet<string>): FileTreeRow[] {
  const rows: FileTreeRow[] = [];
  const walk = (level: Map<string, TreeNode>, depth: number) => {
    const nodes = [...level.values()].sort(
      (a, b) =>
        Number(a.children == null) - Number(b.children == null) || a.name.localeCompare(b.name),
    );
    for (const node of nodes) {
      rows.push({ path: node.path, name: node.name, kind: node.children ? "folder" : "file", depth });
      if (node.children && expanded.has(node.path)) walk(node.children, depth + 1);
    }
  };
  walk(buildTree(paths), 0);
  return rows;
}

/** Folders that hold `path`, outermost first. */
export function parentFolders(path: string): string[] {
  const parts = path.split("/");
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
}
