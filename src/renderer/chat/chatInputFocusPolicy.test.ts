import { describe, expect, it } from "vitest";
import { shouldFocusChatInputAfterTurn } from "./chatInputFocusPolicy";

describe("chatInputFocusPolicy", () => {
  it("focuses chat input only when the document already has focus", () => {
    expect(shouldFocusChatInputAfterTurn(true)).toBe(true);
    expect(shouldFocusChatInputAfterTurn(false)).toBe(false);
  });
});
