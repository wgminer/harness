import { useCallback, useEffect, useRef, useState } from "react";
import { streamText, waitMs } from "../dev/useMockAssistantStream";
import type { Message } from "../chat/chatHelpers";
import { SAMPLE_PROJECTS, codeProject, sampleSessions, sampleToolCall } from "./codeSamples";
import {
  CODE_MODEL_GROUPS,
  applyChange,
  openTab,
  titleFromPrompt,
  type CodeSession,
} from "./codeSession";

const STEP_MS = 1100;

/**
 * Sample coding sessions for the browser shell. Each runs on its own, so one keeps
 * working while another is on screen.
 */
export function useCodeSessions(enabled: boolean) {
  const [sessions, setSessions] = useState<CodeSession[]>(() =>
    enabled ? sampleSessions(Date.now()) : [],
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const runs = useRef(new Map<string, { cancelled: boolean }>());

  const update = useCallback((id: string, change: (session: CodeSession) => CodeSession) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? change(s) : s)));
  }, []);

  const stop = useCallback(
    (id: string) => {
      const run = runs.current.get(id);
      if (run) run.cancelled = true;
      runs.current.delete(id);
      update(id, (s) => ({ ...s, working: false }));
    },
    [update],
  );

  useEffect(() => {
    const active = runs.current;
    return () => active.forEach((run) => (run.cancelled = true));
  }, []);

  const send = useCallback(
    async (id: string) => {
      const session = sessionsRef.current.find((s) => s.id === id);
      const prompt = session?.draft.trim();
      if (!session || !prompt || session.working) return;

      const run = { cancelled: false };
      runs.current.set(id, run);
      const isCancelled = () => run.cancelled;
      const project = codeProject(session.projectId);
      const turn = project.turns[session.revision % project.turns.length];
      const now = Date.now();
      const replyId = `${id}-${now}-reply`;
      const patchReply = (change: (m: Message) => Message) =>
        update(id, (s) => ({
          ...s,
          messages: s.messages.map((m) => (m.id === replyId ? change(m) : m)),
        }));

      update(id, (s) => ({
        ...s,
        title: s.messages.length === 0 ? titleFromPrompt(prompt) : s.title,
        draft: "",
        working: true,
        messages: [
          ...s.messages,
          { id: `${id}-${now}`, role: "user", content: prompt, timestamp: now },
          { id: replyId, role: "assistant", content: "", model: s.model, timestamp: now },
        ],
      }));

      try {
        for (const step of turn.steps) {
          await waitMs(STEP_MS, isCancelled);
          patchReply((m) => ({ ...m, toolCalls: [...(m.toolCalls ?? []), sampleToolCall(step)] }));
          const { change } = step;
          if (change) update(id, (s) => applyChange(s, change));
        }
        const firstPage = Object.keys(project.pages)[0];
        update(id, (s) => {
          const changed = { ...s, revision: s.revision + 1 };
          return changed.activeTab ? changed : openTab(changed, firstPage);
        });
        await streamText(
          turn.reply,
          "normal",
          (content) => patchReply((m) => ({ ...m, content })),
          isCancelled,
        );
        update(id, (s) => ({ ...s, working: false }));
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "AbortError")) throw err;
      } finally {
        if (runs.current.get(id) === run) runs.current.delete(id);
      }
    },
    [update],
  );

  const create = useCallback(() => {
    const now = Date.now();
    const id = `code-${now}`;
    setSessions((prev) => [
      {
        id,
        title: "New code session",
        createdAt: now,
        projectId: SAMPLE_PROJECTS[0].id,
        model: CODE_MODEL_GROUPS.find((g) => g.id === "claude")?.models[0] ?? CODE_MODEL_GROUPS[0].models[0],
        messages: [],
        draft: "",
        working: false,
        revision: 0,
        changes: [],
        tabs: [],
        activeTab: null,
      },
      ...prev,
    ]);
    setActiveId(id);
  }, []);

  const remove = useCallback(
    (id: string) => {
      stop(id);
      setSessions((prev) => prev.filter((s) => s.id !== id));
      setActiveId((current) => (current === id ? null : current));
    },
    [stop],
  );

  return {
    sessions,
    active: sessions.find((s) => s.id === activeId) ?? null,
    select: setActiveId,
    update,
    send,
    stop,
    create,
    remove,
  };
}
