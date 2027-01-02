import { CHAT_PROVIDERS, type ChatProviderId } from "../../shared/chatProviders";
import type {
  CodeChange,
  CodeSessionRecord,
  CodeStreamUpdate,
  CodeToolCall,
  CodeWorkspace,
} from "../../shared/code";
import type { Message, ToolCallDisplay } from "../chat/chatHelpers";

export type { CodeChange } from "../../shared/code";

/** A saved session plus what only matters while the app is open. */
export interface CodeSession extends CodeSessionRecord {
  draft: string;
  error: string | null;
  workspace: CodeWorkspace | null;
  /** Goes up when files may have changed, so an open preview reloads. */
  revision: number;
  tabs: string[];
  activeTab: string | null;
}

/** Local models are left out: the point here is Claude, OpenAI, and Google side by side. */
export const CODE_MODEL_GROUPS = CHAT_PROVIDERS.filter((p) => p.id !== "local").map((p) => ({
  id: p.id,
  label: p.label,
  models: p.models,
}));

/** Null for a model that is no longer offered. */
export function modelProvider(model: string): ChatProviderId | null {
  return CODE_MODEL_GROUPS.find((group) => group.models.includes(model))?.id ?? null;
}

/** Tools that can change files; the rest only look. */
export const WRITING_TOOLS = ["edit", "write", "bash"];

export const isPage = (path: string) => /\.html?$/i.test(path);
export const isPreviewable = (path: string) =>
  isPage(path) || /\.(svg|png|jpe?g|gif|webp|avif)$/i.test(path);

/** The page or image a tool call made, if any. */
export function previewMade({ toolName, payload }: CodeToolCall): string | null {
  const path = payload?.path;
  const made = path && !path.startsWith("/") && !payload.isError && WRITING_TOOLS.includes(toolName);
  return made && isPreviewable(path) ? path : null;
}

/** The last page the agent made, so a reopened session shows its work. */
function lastPage(record: CodeSessionRecord): string | null {
  const made = record.messages.flatMap((m) => m.toolCalls ?? []).map(previewMade);
  return made.filter((path) => path != null && isPage(path)).pop() ?? null;
}

/** Takes a saved session's latest state and keeps the parts the app holds for it. */
export function mergeRecord(record: CodeSessionRecord, current?: CodeSession): CodeSession {
  const page = current ? null : lastPage(record);
  const local = current ?? {
    draft: "",
    error: null,
    workspace: null,
    revision: 0,
    tabs: page ? [page] : [],
    activeTab: page,
  };
  const { draft, error, workspace, revision, tabs, activeTab } = local;
  const moved = current != null && current.folder !== record.folder;
  return {
    ...record,
    draft,
    error,
    revision,
    // Files and tabs belong to the folder they came from.
    ...(moved ? { workspace: null, tabs: [], activeTab: null } : { workspace, tabs, activeTab }),
  };
}

export function applyStream(session: CodeSession, update: CodeStreamUpdate): CodeSession {
  const last = session.messages[session.messages.length - 1];
  if (last?.role !== "assistant") return session;
  const reply = {
    ...last,
    content: last.content + (update.text ?? ""),
    reasoning: update.reasoning ? (last.reasoning ?? "") + update.reasoning : last.reasoning,
    toolCalls: update.toolCall ? [...(last.toolCalls ?? []), update.toolCall] : last.toolCalls,
  };
  return { ...session, messages: [...session.messages.slice(0, -1), reply] };
}

export function openTab(session: CodeSession, path: string): CodeSession {
  const tabs = session.tabs.includes(path) ? session.tabs : [...session.tabs, path];
  return { ...session, tabs, activeTab: path };
}

export function closeTab(session: CodeSession, path: string): CodeSession {
  const index = session.tabs.indexOf(path);
  if (index < 0) return session;
  const tabs = session.tabs.filter((t) => t !== path);
  const activeTab =
    session.activeTab === path ? (tabs[Math.min(index, tabs.length - 1)] ?? null) : session.activeTab;
  return { ...session, tabs, activeTab };
}

export function totalChanges(changes: CodeChange[]): { added: number; removed: number } {
  return changes.reduce(
    (sum, c) => ({ added: sum.added + c.added, removed: sum.removed + c.removed }),
    { added: 0, removed: 0 },
  );
}

export function folderName(folder: string): string {
  return folder.split("/").pop() || folder;
}

/** The folder's parent, with the home folder shortened. */
export function folderLocation(folder: string): string {
  const parent = folder.slice(0, folder.lastIndexOf("/"));
  return parent.replace(/^\/Users\/[^/]+/, "~") || "/";
}

/** Folders already used by a session, most recent first. */
export function recentFolders(sessions: CodeSession[]): string[] {
  return [...new Set(sessions.flatMap((s) => (s.folder ? [s.folder] : [])))];
}

/** Another session at work in this folder, or in one that holds it or sits in it. */
export function workingNeighbor(session: CodeSession, sessions: CodeSession[]): CodeSession | null {
  const folder = session.folder;
  if (!folder) return null;
  const holds = (outer: string, inner: string) => `${inner}/`.startsWith(`${outer}/`);
  return (
    sessions.find(
      (s) =>
        s.id !== session.id && s.working && s.folder && (holds(s.folder, folder) || holds(folder, s.folder)),
    ) ?? null
  );
}

/** What each of Pi's tools did, and the form for when it failed. */
const TOOL_VERBS: Record<string, [done: string, failed: string]> = {
  read: ["Read", "Couldn't read"],
  edit: ["Edited", "Couldn't edit"],
  write: ["Wrote", "Couldn't write"],
  bash: ["Ran", "Command failed:"],
  grep: ["Searched for", "Couldn't search for"],
  find: ["Looked for", "Couldn't look for"],
  ls: ["Listed", "Couldn't list"],
};
const MAX_SUBJECT_CHARS = 80;

export function codeToolCall({ toolName, payload }: CodeToolCall): ToolCallDisplay {
  const verbs = TOOL_VERBS[toolName];
  if (!verbs) return { toolName };
  const { command, pattern, path, isError } = payload ?? {};
  const subject = (command ?? pattern ?? path ?? "").trim().split("\n")[0];
  const short = subject.length > MAX_SUBJECT_CHARS ? `${subject.slice(0, MAX_SUBJECT_CHARS - 1)}…` : subject;
  // The done verb groups rows in a collapsed summary: "Read (3), Edited (2)".
  return {
    toolName: verbs[0],
    label: `${verbs[isError ? 1 : 0]} ${short || "files"}`,
    ...(isError ? { failed: true } : {}),
  };
}

export function displayMessages(session: CodeSession): Message[] {
  return session.messages.map((m) => ({ ...m, toolCalls: m.toolCalls?.map(codeToolCall) }));
}
