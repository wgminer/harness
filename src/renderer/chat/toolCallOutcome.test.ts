import { describe, expect, it } from "vitest";
import { toolCallOutcome } from "./toolCallOutcome";

const add = (payload: object) => toolCallOutcome({ toolName: "todoist_add_tasks", payload });

describe("toolCallOutcome", () => {
  it("folds a lookup that worked", () => {
    expect(toolCallOutcome({ toolName: "web_search", payload: { results: [] } })).toMatchObject({
      state: "done",
      title: "Searched the web",
      canFold: true,
    });
  });

  it("gives the reason when a tool failed", () => {
    expect(toolCallOutcome({ toolName: "note_delete", payload: { error: "Disk is full" } })).toEqual({
      state: "failed",
      title: "Couldn’t delete the note",
      detail: "Disk is full",
      canFold: false,
    });
  });

  it("keeps a Todoist add in view with its count", () => {
    expect(add({ created: [{ content: "A" }, { content: "B" }] })).toMatchObject({
      state: "done",
      title: "Added 2 tasks to Todoist",
      canFold: false,
    });
  });

  it("names the tasks that were not added", () => {
    expect(
      add({ created: [{ content: "A" }], failed: [{ content: "B", error: "Invalid date" }] }),
    ).toMatchObject({
      state: "partial",
      title: "Added 1 of 2 tasks to Todoist",
      detail: "Not added: B. Invalid date",
    });
    expect(add({ created: [], failed: [{ content: "B" }] }).state).toBe("failed");
  });

  it("says how far a stopped add got", () => {
    expect(
      add({
        stopped: true,
        created: [{ content: "A" }],
        unconfirmed: [{ content: "B" }],
        notAdded: [{ content: "C" }],
      }),
    ).toMatchObject({
      state: "stopped",
      title: "Stopped after adding 1 of 3 tasks",
      detail: "Added: A. Not added: C. May have been added: B.",
    });
  });

  it("uses a caller's label, and its failed flag", () => {
    expect(toolCallOutcome({ toolName: "Ran", label: "Command failed: npm test", failed: true })).toMatchObject({
      state: "failed",
      title: "Command failed: npm test",
    });
  });
});
