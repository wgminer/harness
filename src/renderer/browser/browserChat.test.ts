import { describe, expect, it } from "vitest";
import {
  consumeSseBuffer,
  createBrowserChat,
  extractDeltaContent,
  fallbackTitleFromMessages,
} from "./browserChat";
import { onBrowserEvent } from "./browserEvents";
import type { BrowserStore } from "./browserStore";

describe("consumeSseBuffer", () => {
  it("splits complete events and keeps a partial tail", () => {
    const { events, rest } = consumeSseBuffer("data: {\"a\":1}\n\ndata: {\"b\":2}\n\ndata: {\"c\"");
    expect(events).toEqual(['data: {"a":1}', 'data: {"b":2}']);
    expect(rest).toBe('data: {"c"');
  });
});

describe("extractDeltaContent", () => {
  it("reads streamed chat delta text", () => {
    expect(
      extractDeltaContent({
        choices: [{ delta: { content: "Hello" } }],
      }),
    ).toBe("Hello");
    expect(extractDeltaContent({ choices: [{ delta: {} }] })).toBe("");
  });
});

describe("fallbackTitleFromMessages", () => {
  it("uses the first user turn, trimmed and truncated", () => {
    expect(
      fallbackTitleFromMessages([
        { role: "assistant", content: "ignore" },
        { role: "user", content: "  Fix the sidebar scroll bug  " },
      ]),
    ).toBe("Fix the sidebar scroll bug");
  });
});

describe("replies in several conversations", () => {
  it("run at once and stop one at a time", async () => {
    const store = {
      secrets: () => ({ openaiApiKey: "" }),
      conversation: () => ({ title: "Set", messages: [{ role: "user", content: "Hi" }] }),
      conversations: () => [],
      appendMessage: () => {},
      setConversationTitle: () => {},
      settings: () => ({}),
    } as unknown as BrowserStore;
    const chat = createBrowserChat(store);
    let active: string[] = [];
    onBrowserEvent<{ conversationIds: string[] }>("chat:activeTurnsChanged", (p) => {
      active = p.conversationIds;
    });
    const first = chat.generateReply("a");
    const second = chat.generateReply("b");
    expect(active).toEqual(["a", "b"]);
    await chat.stop("a");
    await first;
    expect(active).toEqual(["b"]);
    expect(await chat.getActiveTurn("b")).not.toBeNull();
    await chat.stop("b");
    await second;
    expect(active).toEqual([]);
  });
});
