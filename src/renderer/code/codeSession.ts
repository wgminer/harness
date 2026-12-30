import { CHAT_PROVIDERS } from "../../shared/chatProviders";
import type { Message } from "../chat/chatHelpers";
import { codeProject } from "./codeSamples";

export interface CodeChange {
  path: string;
  added: number;
  removed: number;
}

/** One agent, one model, one folder. */
export interface CodeSession {
  id: string;
  title: string;
  createdAt: number;
  /** Fixed once the first message is sent: the folder is the agent's workspace. */
  projectId: string;
  model: string;
  messages: Message[];
  draft: string;
  working: boolean;
  /** How many canned turns have changed the project; picks which version the preview shows. */
  revision: number;
  changes: CodeChange[];
  tabs: string[];
  activeTab: string | null;
}

/** Local models are left out: the point here is Claude, OpenAI, and Google side by side. */
export const CODE_MODEL_GROUPS = CHAT_PROVIDERS.filter((p) => p.id !== "local").map((p) => ({
  id: p.id,
  label: p.label,
  models: p.models,
}));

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

/** A different folder starts clean; the tabs belonged to the old one. */
export function chooseProject(session: CodeSession, projectId: string): CodeSession {
  if (session.messages.length > 0 || session.projectId === projectId) return session;
  return { ...session, projectId, tabs: [], activeTab: null, changes: [], revision: 0 };
}

export function applyChange(session: CodeSession, change: CodeChange): CodeSession {
  const previous = session.changes.find((c) => c.path === change.path);
  const merged = previous
    ? { ...change, added: previous.added + change.added, removed: previous.removed + change.removed }
    : change;
  const changes = previous
    ? session.changes.map((c) => (c.path === change.path ? merged : c))
    : [...session.changes, merged];
  return { ...session, changes };
}

export function totalChanges(changes: CodeChange[]): { added: number; removed: number } {
  return changes.reduce(
    (sum, c) => ({ added: sum.added + c.added, removed: sum.removed + c.removed }),
    { added: 0, removed: 0 },
  );
}

export function titleFromPrompt(prompt: string): string {
  const line = prompt.trim().split("\n")[0];
  return line.length > 48 ? `${line.slice(0, 47).trimEnd()}…` : line;
}

export function previewHtml(session: CodeSession): string | null {
  if (!session.activeTab) return null;
  return codeProject(session.projectId).pages[session.activeTab]?.(session.revision) ?? null;
}
