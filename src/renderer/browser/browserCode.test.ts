import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBrowserCode } from "./browserCode";
import { resetBrowserEvents } from "./browserEvents";

beforeEach(() => {
  vi.stubGlobal("window", globalThis);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetBrowserEvents();
});

describe("sample code sessions", () => {
  it("run side by side, and stopping one leaves the other working", async () => {
    vi.useFakeTimers();
    const code = createBrowserCode();
    const [first, second] = await code.list();
    await code.send(first.id, "Change the layout");
    await code.send(second.id, "Add a goal line");
    await code.stop(first.id);
    await vi.advanceTimersByTimeAsync(1500);

    const working = async () =>
      Object.fromEntries((await code.list()).map((s) => [s.id, s.working]));
    expect(await working()).toEqual({ [first.id]: false, [second.id]: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await working()).toEqual({ [first.id]: false, [second.id]: false });
    const done = (await code.list()).find((s) => s.id === second.id);
    expect(done?.messages[done.messages.length - 1].content).toContain("goal line");
  });

  it("only previews and edits files that are in the tree", async () => {
    const code = createBrowserCode();
    for (const { id } of await code.list()) {
      const { files, changes } = await code.getWorkspace(id);
      for (const { path } of changes) expect(files).toContain(path);
    }
  });
});
