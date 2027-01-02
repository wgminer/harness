import { describe, expect, it } from "vitest";
import type { CodeSessionRecord } from "../../shared/code";
import { toolCallLabel } from "../chat/chatHelpers";
import {
  applyStream,
  closeTab,
  codeToolCall,
  folderLocation,
  mergeRecord,
  modelProvider,
  openTab,
  workingNeighbor,
} from "./codeSession";

it("knows whose model it is, except for one no longer offered", () => {
  expect(["gpt-6.1-sol", "claude-opus-5-5", "gemini-pro-latest", "retired-model"].map(modelProvider)).toEqual([
    "openai",
    "claude",
    "google",
    null,
  ]);
});

const record = (patch: Partial<CodeSessionRecord> = {}): CodeSessionRecord => ({
  id: "a",
  title: "Home page",
  createdAt: 0,
  folder: "/Users/x/Projects/site",
  model: "claude-opus-5-5",
  messages: [],
  working: false,
  ...patch,
});
const withReply = record({
  messages: [
    {
      id: "1",
      role: "assistant",
      content: "Hi",
      timestamp: 0,
      toolCalls: [{ toolName: "write", payload: { path: "index.html" } }],
    },
  ],
});
const session = mergeRecord(withReply);

describe("tabs", () => {
  it("reopens a session on the last page it made", () => {
    expect(session.activeTab).toBe("index.html");
  });

  it("opens a file once and falls back to a neighbor when it closes", () => {
    const two = openTab(openTab(session, "about.html"), "about.html");
    expect(two.tabs).toEqual(["index.html", "about.html"]);
    const one = closeTab(two, "about.html");
    expect(one.activeTab).toBe("index.html");
    expect(closeTab(one, "index.html").activeTab).toBeNull();
  });
});

describe("mergeRecord", () => {
  it("keeps what is open, unless the folder changed", () => {
    const open = { ...openTab(session, "about.html"), draft: "next" };
    expect(mergeRecord(withReply, open).activeTab).toBe("about.html");
    const moved = mergeRecord({ ...withReply, folder: "/Users/x/Projects/other" }, open);
    expect(moved).toMatchObject({ draft: "next", tabs: [], activeTab: null, workspace: null });
  });
});

it("adds streamed pieces to the reply", () => {
  const next = applyStream(applyStream(session, { sessionId: "a", text: " there" }), {
    sessionId: "a",
    toolCall: { toolName: "bash", payload: { command: "ls" } },
  });
  expect(next.messages[0].content).toBe("Hi there");
  expect(next.messages[0].toolCalls).toHaveLength(2);
});

it("finds other sessions at work in an overlapping folder", () => {
  const other = (folder: string, working = true) =>
    mergeRecord(record({ id: "b", folder, working }));
  expect(workingNeighbor(session, [session, other("/Users/x/Projects/site")])?.id).toBe("b");
  expect(workingNeighbor(session, [other("/Users/x/Projects")])?.id).toBe("b");
  expect(workingNeighbor(session, [other("/Users/x/Projects/site/docs")])?.id).toBe("b");
  expect(workingNeighbor(session, [other("/Users/x/Projects/site-2")])).toBeNull();
  expect(workingNeighbor(session, [other("/Users/x/Projects/site", false)])).toBeNull();
});

it("labels tool rows with what they acted on", () => {
  const label = (toolName: string, payload: object) => toolCallLabel(codeToolCall({ toolName, payload }));
  expect(label("edit", { path: "src/my_file.ts" })).toBe("Edited src/my_file.ts");
  expect(label("bash", { command: "npm test\nnpm run lint", isError: true })).toBe("Command failed: npm test");
  expect(label("ls", {})).toBe("Listed files");
});

it("shortens the home folder", () => {
  expect(folderLocation("/Users/x/Projects/site")).toBe("~/Projects");
  expect(folderLocation("/Volumes/Work/site")).toBe("/Volumes/Work");
});
