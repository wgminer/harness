import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { memoryStorage } from "../browser/browserStore";
import { NOTE_WIDTH_STORAGE_KEY, readNoteWidth, writeNoteWidth } from "./useNoteWidth";

describe("note width storage", () => {
  const original = globalThis.localStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: memoryStorage() });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: original });
  });

  it("defaults to the 640px page width", () => {
    expect(readNoteWidth(null)).toBe("page");
    expect(readNoteWidth("n1")).toBe("page");
  });

  it("remembers a width per note and drops entries back at the default", () => {
    writeNoteWidth("n1", "full");
    expect(readNoteWidth("n1")).toBe("full");
    expect(readNoteWidth("n2")).toBe("page");
    writeNoteWidth("n1", "page");
    expect(globalThis.localStorage.getItem(NOTE_WIDTH_STORAGE_KEY)).toBe("{}");
  });

  it("ignores unknown stored values", () => {
    globalThis.localStorage.setItem(NOTE_WIDTH_STORAGE_KEY, JSON.stringify({ n1: "narrow" }));
    expect(readNoteWidth("n1")).toBe("page");
  });
});
