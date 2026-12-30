import { toolCallLabel, toolFailedLabel, toolStoppedLabel, type ToolCallDisplay } from "./chatHelpers";

export type ToolCallState = "done" | "partial" | "failed" | "stopped";

export interface ToolCallOutcome {
  state: ToolCallState;
  title: string;
  detail?: string;
  /** Lookups that worked can fold into a summary. Problems and Todoist adds stay in view. */
  canFold: boolean;
}

const ADD_TASKS = "todoist_add_tasks";

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function rows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((row) => row && typeof row === "object") : [];
}

function names(value: unknown): string[] {
  return rows(value).map((row) => text(row.content) ?? "Untitled task");
}

function countTasks(count: number): string {
  return count === 1 ? "1 task" : `${count} tasks`;
}

function sentence(lead: string, items: string[]): string | undefined {
  return items.length > 0 ? `${lead}: ${items.join(", ")}.` : undefined;
}

function join(...parts: (string | undefined)[]): string | undefined {
  return parts.filter(Boolean).join(" ") || undefined;
}

/**
 * Whether a call worked, and what its row says. Mirrors `ToolCallOutcome` in
 * `ios/HarnessMobile/Chat/ToolCallLabels.swift`; synced chats carry either app's payloads.
 */
export function toolCallOutcome(call: ToolCallDisplay): ToolCallOutcome {
  if (call.label) {
    return { state: call.failed ? "failed" : "done", title: call.label, canFold: !call.failed };
  }

  const payload = (call.payload && typeof call.payload === "object" ? call.payload : {}) as Record<
    string,
    unknown
  >;
  const isAdd = call.toolName === ADD_TASKS;
  const added = names(payload.created);
  const failed = names(payload.failed);
  const notAdded = names(payload.notAdded);
  const unconfirmed = names(payload.unconfirmed);
  const total = added.length + failed.length + notAdded.length + unconfirmed.length;

  if (payload.stopped === true) {
    if (!isAdd || total === 0) {
      return { state: "stopped", title: toolStoppedLabel(call.toolName), canFold: false };
    }
    return {
      state: "stopped",
      title: `Stopped after adding ${added.length} of ${countTasks(total)}`,
      detail: join(
        sentence("Added", added),
        sentence("Not added", [...failed, ...notAdded]),
        sentence("May have been added", unconfirmed),
      ),
      canFold: false,
    };
  }

  const error = text(payload.error);
  if (error) {
    return { state: "failed", title: toolFailedLabel(call.toolName), detail: error, canFold: false };
  }

  if (isAdd && failed.length > 0) {
    const reason = rows(payload.failed).map((row) => text(row.error)).find(Boolean);
    return {
      state: added.length > 0 ? "partial" : "failed",
      title:
        added.length > 0
          ? `Added ${added.length} of ${countTasks(total)} to Todoist`
          : toolFailedLabel(call.toolName),
      detail: join(sentence("Not added", failed), reason),
      canFold: false,
    };
  }

  return {
    state: "done",
    title: isAdd && added.length > 0 ? `Added ${countTasks(added.length)} to Todoist` : toolCallLabel(call),
    canFold: !isAdd,
  };
}
