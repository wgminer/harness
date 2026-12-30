/** A code session as saved on this Mac: one agent, one model, one folder. */
export interface CodeToolCall {
  /** Pi's tool name: read, edit, write, bash, grep, find, or ls. */
  toolName: string;
  payload?: { path?: string; command?: string; pattern?: string; isError?: boolean };
}

export interface CodeMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  toolCalls?: CodeToolCall[];
  model?: string;
  timestamp: number;
}

export interface CodeTurnEnd {
  /** Interrupted means Harness quit during the turn. */
  outcome: "finished" | "failed" | "stopped" | "interrupted";
  endedAt: number;
}

export interface CodeSessionRecord {
  id: string;
  title: string;
  createdAt: number;
  /** The agent's workspace; fixed once the first message is sent. */
  folder: string | null;
  model: string;
  messages: CodeMessage[];
  working: boolean;
  /** How the latest turn ended; missing while one is running. */
  lastTurn?: CodeTurnEnd;
}

export interface CodeChange {
  path: string;
  added: number;
  removed: number;
}

/** What a session's folder holds right now. */
export interface CodeWorkspace {
  files: string[];
  /** The folder has more files than are listed. */
  truncated: boolean;
  branch: string | null;
  /** Uncommitted changes; empty when the folder is not a git repository. */
  changes: CodeChange[];
  instructions: { label: string; file: string }[];
  skills: string[];
}

/** One addition to the reply being written. */
export interface CodeStreamUpdate {
  sessionId: string;
  text?: string;
  reasoning?: string;
  toolCall?: CodeToolCall;
}
