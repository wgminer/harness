import { describe, expect, it } from "vitest";
import contract from "../../resources/contracts/chatModes.json";
import { chatPlaceholder } from "./chatModes";

describe("chatModes contract", () => {
  it("has only the Chat mode, with no overlay", () => {
    expect(contract.modes.map((m) => m.id)).toEqual(["chat"]);
    expect(contract.modes[0]?.systemOverlay).toBeNull();
  });

  it("uses the contract's first Chat line as the placeholder", () => {
    expect(chatPlaceholder()).toBe("Write a message…");
  });
});
