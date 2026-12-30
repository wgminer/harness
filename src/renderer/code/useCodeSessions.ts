import { useCallback, useEffect, useRef, useState } from "react";
import type { CodeSessionRecord } from "../../shared/code";
import {
  WRITING_TOOLS,
  applyStream,
  isPage,
  mergeRecord,
  openTab,
  previewMade,
  type CodeSession,
} from "./codeSession";

/** Lets a burst of edits settle before the folder is read again. */
const REFRESH_DELAY_MS = 400;

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Every code session. Each runs on its own, so one keeps working while another is on screen. */
export function useCodeSessions() {
  const [sessions, setSessions] = useState<CodeSession[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const refreshTimers = useRef(new Map<string, number>());

  const update = useCallback((id: string, change: (session: CodeSession) => CodeSession) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? change(s) : s)));
  }, []);

  const receive = useCallback((record: CodeSessionRecord) => {
    setSessions((prev) =>
      prev.some((s) => s.id === record.id)
        ? prev.map((s) => (s.id === record.id ? mergeRecord(record, s) : s))
        : [mergeRecord(record), ...prev],
    );
  }, []);

  const refresh = useCallback(
    async (id: string) => {
      try {
        const workspace = await window.harness.code.getWorkspace(id);
        update(id, (s) => ({ ...s, workspace, revision: s.revision + 1 }));
      } catch (err) {
        update(id, (s) => ({ ...s, error: errorText(err) }));
      }
    },
    [update],
  );

  const refreshSoon = useCallback(
    (id: string) => {
      const timers = refreshTimers.current;
      window.clearTimeout(timers.get(id));
      timers.set(id, window.setTimeout(() => void refresh(id), REFRESH_DELAY_MS));
    },
    [refresh],
  );

  useEffect(() => {
    const timers = refreshTimers.current;
    const { code } = window.harness;
    void code.list().then(
      (records) =>
        setSessions((prev) => [
          ...prev,
          ...records.filter((r) => !prev.some((s) => s.id === r.id)).map((r) => mergeRecord(r)),
        ]),
      () => {},
    );
    const unsubChanged = code.onChanged((record) => {
      receive(record);
      refreshSoon(record.id);
    });
    const unsubStream = code.onStream((event) => {
      const { sessionId, toolCall } = event;
      update(sessionId, (s) => {
        const next = applyStream(s, event);
        const made = toolCall ? previewMade(toolCall) : null;
        if (!made) return next;
        // The first thing made opens by itself; after that a page may replace an image, nothing else.
        return !s.activeTab || (isPage(made) && !isPage(s.activeTab)) ? openTab(next, made) : next;
      });
      if (toolCall && WRITING_TOOLS.includes(toolCall.toolName)) refreshSoon(sessionId);
    });
    return () => {
      unsubChanged();
      unsubStream();
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, [receive, refreshSoon, update]);

  // Files can change outside Harness, so look again when a session or the window comes forward.
  useEffect(() => {
    if (!activeId) return;
    void refresh(activeId);
    const onFocus = () => void refresh(activeId);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [activeId, refresh]);

  /** Runs a request for a session and shows its error there. Resolves to whether it worked. */
  const attempt = useCallback(
    async (id: string, request: () => Promise<unknown>): Promise<boolean> => {
      update(id, (s) => ({ ...s, error: null }));
      try {
        await request();
        return true;
      } catch (err) {
        update(id, (s) => ({ ...s, error: errorText(err) }));
        return false;
      }
    },
    [update],
  );

  const { code } = window.harness;
  const send = useCallback((id: string, text: string) => attempt(id, () => code.send(id, text)), [attempt, code]);
  const stop = useCallback((id: string) => attempt(id, () => code.stop(id)), [attempt, code]);
  const setModel = useCallback(
    (id: string, model: string) => attempt(id, () => code.setModel(id, model)),
    [attempt, code],
  );
  /** Without a folder, opens the system dialog. */
  const chooseFolder = useCallback(
    (id: string, folder?: string) =>
      attempt(id, () => (folder ? code.useFolder(id, folder) : code.chooseFolder(id))),
    [attempt, code],
  );

  const create = useCallback(async () => {
    const record = await code.create();
    receive(record);
    setActiveId(record.id);
  }, [code, receive]);

  const remove = useCallback(
    async (id: string) => {
      if (!(await attempt(id, () => code.delete(id)))) return;
      setSessions((prev) => prev.filter((s) => s.id !== id));
      setActiveId((current) => (current === id ? null : current));
    },
    [attempt, code],
  );

  return {
    sessions,
    active: sessions.find((s) => s.id === activeId) ?? null,
    select: setActiveId,
    update,
    send,
    stop,
    setModel,
    chooseFolder,
    create,
    remove,
  };
}
