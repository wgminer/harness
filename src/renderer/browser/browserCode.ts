import type { CodeChange, CodeSessionRecord, CodeStreamUpdate, CodeWorkspace } from "../../shared/code";
import { CHAT_PROVIDERS } from "../../shared/chatProviders";
import type { HarnessAPI } from "../../shared/desktopAPI";
import {
  SAMPLE_CHANGES,
  SAMPLE_INSTRUCTIONS,
  SAMPLE_PROJECTS,
  SAMPLE_SKILLS,
  sampleProject,
  sampleSessions,
} from "../code/codeSamples";
import { streamText, waitMs } from "../dev/useMockAssistantStream";
import { emitBrowserEvent, onBrowserEvent } from "./browserEvents";

const STEP_MS = 1100;

/** Sample code sessions for the browser shell. Nothing here reads the disk or calls a model. */
export function createBrowserCode(): HarnessAPI["code"] {
  const sessions = new Map(sampleSessions(Date.now()).map((s) => [s.id, s]));
  const runs = new Map<string, { cancelled: boolean }>();
  /** Finished sample turns per folder; picks which version a page shows. */
  const revisions = new Map<string, number>();
  const changes = structuredClone(SAMPLE_CHANGES);

  const get = (id: string): CodeSessionRecord => {
    const session = sessions.get(id);
    if (!session) throw new Error("This session was deleted.");
    return session;
  };
  const change = (id: string, patch: Partial<CodeSessionRecord>): CodeSessionRecord => {
    const next = { ...get(id), ...patch };
    sessions.set(id, next);
    emitBrowserEvent<CodeSessionRecord>("code:changed", next);
    return next;
  };
  const stream = (update: CodeStreamUpdate) => {
    const session = sessions.get(update.sessionId);
    const reply = session?.messages[session.messages.length - 1];
    if (!session || !reply) return;
    const next = {
      ...reply,
      content: reply.content + (update.text ?? ""),
      toolCalls: update.toolCall ? [...(reply.toolCalls ?? []), update.toolCall] : reply.toolCalls,
    };
    sessions.set(session.id, { ...session, messages: [...session.messages.slice(0, -1), next] });
    emitBrowserEvent("code:stream", update);
  };
  const addChange = (folder: string, edit: CodeChange) => {
    const known = (changes[folder] ??= []);
    const previous = known.find((c) => c.path === edit.path);
    if (!previous) known.push({ ...edit });
    else {
      previous.added += edit.added;
      previous.removed += edit.removed;
    }
  };
  const pageHtml = (id: string, path: string) => {
    const { folder } = get(id);
    return sampleProject(folder).pages[path]?.(revisions.get(folder ?? "") ?? 0) ?? "";
  };

  const run = async (id: string, folder: string) => {
    const mine = { cancelled: false };
    runs.set(id, mine);
    const isCancelled = () => mine.cancelled;
    const revision = revisions.get(folder) ?? 0;
    const { turns } = sampleProject(folder);
    const turn = turns[revision % turns.length];
    try {
      for (const { call, change: edit } of turn.steps) {
        await waitMs(STEP_MS, isCancelled);
        if (edit) addChange(folder, edit);
        stream({ sessionId: id, toolCall: call });
      }
      revisions.set(folder, revision + 1);
      let shown = 0;
      await streamText(
        turn.reply,
        "normal",
        (content) => {
          stream({ sessionId: id, text: content.slice(shown) });
          shown = content.length;
        },
        isCancelled,
      );
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) throw err;
    } finally {
      if (runs.get(id) === mine) runs.delete(id);
      if (sessions.has(id)) {
        const outcome = mine.cancelled ? "stopped" : "finished";
        change(id, { working: false, lastTurn: { outcome, endedAt: Date.now() } });
      }
    }
  };

  return {
    list: async () => [...sessions.values()].sort((a, b) => b.createdAt - a.createdAt),
    create: async () => {
      const now = Date.now();
      const claude = CHAT_PROVIDERS.find((p) => p.id === "claude") ?? CHAT_PROVIDERS[0];
      const session: CodeSessionRecord = {
        id: `code-${now}`,
        title: "New code session",
        createdAt: now,
        folder: SAMPLE_PROJECTS[0].folder,
        model: claude.models[0],
        messages: [],
        working: false,
      };
      sessions.set(session.id, session);
      return session;
    },
    chooseFolder: async () => {
      throw new Error("Choosing a folder needs the desktop app. The browser shell has two sample folders.");
    },
    useFolder: async (id, folder) => {
      if (get(id).working) throw new Error("Stop the reply before changing folders.");
      return change(id, { folder });
    },
    setModel: async (id, model) => change(id, { model }),
    send: async (id, text) => {
      const session = get(id);
      if (session.working || !session.folder) return;
      const timestamp = Date.now();
      change(id, {
        title: session.messages.length === 0 ? text.split("\n")[0].slice(0, 48) : session.title,
        working: true,
        lastTurn: undefined,
        messages: [
          ...session.messages,
          { id: `${id}-${timestamp}`, role: "user", content: text, timestamp },
          { id: `${id}-${timestamp}-reply`, role: "assistant", content: "", model: session.model, timestamp },
        ],
      });
      void run(id, session.folder);
    },
    stop: async (id) => {
      const current = runs.get(id);
      if (current) current.cancelled = true;
    },
    delete: async (id) => {
      const current = runs.get(id);
      if (current) current.cancelled = true;
      sessions.delete(id);
    },
    getWorkspace: async (id): Promise<CodeWorkspace> => {
      const { folder } = get(id);
      return {
        files: sampleProject(folder).files,
        truncated: false,
        branch: "main",
        changes: structuredClone(changes[folder ?? ""] ?? []),
        instructions: SAMPLE_INSTRUCTIONS,
        skills: SAMPLE_SKILLS,
      };
    },
    openFile: async (id, path) => {
      const url = URL.createObjectURL(new Blob([pageHtml(id, path)], { type: "text/html" }));
      window.open(url, "_blank", "noopener");
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    previewUrl: (id, path) => `data:text/html;charset=utf-8,${encodeURIComponent(pageHtml(id, path))}`,
    onChanged: (cb) => onBrowserEvent("code:changed", cb),
    onStream: (cb) => onBrowserEvent("code:stream", cb),
  };
}
