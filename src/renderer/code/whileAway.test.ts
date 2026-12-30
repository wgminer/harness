import { describe, expect, it } from "vitest";
import type { CodeSessionRecord, CodeTurnEnd } from "../../shared/code";
import { mergeRecord } from "./codeSession";
import { previewText } from "./replyPreview";
import { AWAY_MIN_MS, awayRows, awaySpan } from "./whileAway";

const span = { from: 1000, to: 2000, visibleId: null };
const session = (id: string, lastTurn?: CodeTurnEnd, patch: Partial<CodeSessionRecord> = {}) =>
  mergeRecord({ id, title: id, createdAt: 0, folder: "/x/site", model: "m", messages: [], working: false, lastTurn, ...patch });
const ids = (...args: Parameters<typeof awayRows>) => awayRows(...args).map((r) => r.id);

it("counts a break only after five minutes", () => {
  expect(awaySpan(null, AWAY_MIN_MS, null)).toBeNull();
  expect(awaySpan(1, AWAY_MIN_MS, null)).toBeNull();
  expect(awaySpan(1, AWAY_MIN_MS + 1, "a")).toEqual({ from: 1, to: AWAY_MIN_MS + 1, visibleId: "a" });
});

describe("awayRows", () => {
  const done = session("done", { outcome: "finished", endedAt: 1200 });
  const failed = session("failed", { outcome: "failed", endedAt: 1800 });
  const working = session("working", undefined, { working: true });

  it("lists what ended, newest first, then what is still running", () => {
    expect(ids([working, done, failed], span)).toEqual(["failed", "done", "working"]);
  });

  it("stays empty when nothing ended", () => {
    const before = session("before", { outcome: "finished", endedAt: 900 });
    const after = session("after", { outcome: "finished", endedAt: 2100 });
    const stopped = session("stopped", { outcome: "stopped", endedAt: 1500 });
    expect(ids([working, before, after, stopped, session("new")], span)).toEqual([]);
  });

  it("leaves out the session already on screen", () => {
    expect(ids([done, failed], { ...span, visibleId: "failed" })).toEqual(["done"]);
  });

  it("counts each edited file once, from the last turn", () => {
    const edit = (path: string, isError?: boolean) => ({ toolName: "edit", payload: { path, isError } });
    const reply = {
      id: "1",
      role: "assistant" as const,
      content: "Looking.\n\nDone.",
      timestamp: 0,
      toolCalls: [edit("a"), edit("a"), edit("b"), edit("c", true), { toolName: "read", payload: { path: "d" } }],
    };
    const [row] = awayRows([session("s", { outcome: "finished", endedAt: 1500 }, { messages: [reply] })], span);
    expect(row).toMatchObject({ filesChanged: 2, detail: "Done." });
  });
});

it("previews the last paragraph without markdown", () => {
  expect(previewText("Checking.\n\n## Result\n\nMoved **intro** to `about.html`, see [docs](x).\n\n```sh\nls\n```")).toBe(
    "Moved intro to about.html, see docs.",
  );
  expect(previewText("")).toBe("");
});
