import { describe, expect, it } from "vitest";
import { countComposerWords, diffWords, spanForSelection, stepPreview, wordRangeAt } from "./composerText";

describe("wordRangeAt", () => {
  const doc = "We can't ship it -- not yet.";

  it("finds the word around the caret, keeping apostrophes inside it", () => {
    expect(wordRangeAt(doc, 5)?.text).toBe("can't");
    expect(wordRangeAt(doc, 3)?.text).toBe("can't");
    expect(wordRangeAt(doc, 2)?.text).toBe("We");
  });

  it("returns null between punctuation", () => {
    expect(wordRangeAt(doc, 18)).toBeNull();
  });

  it("trims a dangling hyphen", () => {
    expect(wordRangeAt("a well- b", 4)?.text).toBe("well");
  });
});

describe("spanForSelection", () => {
  const text = "We should move the review to Thursday.";

  it("opens the word at the caret when nothing is selected", () => {
    expect(spanForSelection(text, 11, 11)).toEqual({ start: 10, end: 14, text: "move" });
  });

  it("trims whitespace around a dragged selection", () => {
    expect(spanForSelection(text, 9, 19)).toEqual({ start: 10, end: 18, text: "move the" });
  });

  it("refuses a selection across a line break", () => {
    expect(spanForSelection("one\ntwo", 0, 7)).toBeNull();
  });

  it("returns null between spaces", () => {
    expect(spanForSelection("a  b", 2, 2)).toBeNull();
  });
});

describe("stepPreview", () => {
  it("moves down from the original into the options", () => {
    expect(stepPreview(-1, 1, 3)).toBe(0);
  });

  it("loops from the last option back to the original", () => {
    expect(stepPreview(2, 1, 3)).toBe(-1);
  });

  it("loops up from the original to the last option", () => {
    expect(stepPreview(-1, -1, 3)).toBe(2);
  });
});

describe("countComposerWords", () => {
  it("counts words and ignores extra whitespace", () => {
    expect(countComposerWords("  two   words ")).toBe(2);
    expect(countComposerWords("   ")).toBe(0);
  });
});

describe("diffWords", () => {
  it("marks cut and added words and keeps the rest", () => {
    const parts = diffWords("we should basically move it", "we should move it now");
    expect(parts).toEqual([
      { kind: "same", text: "we should " },
      { kind: "del", text: "basically " },
      { kind: "same", text: "move it" },
      { kind: "ins", text: " now" },
    ]);
  });

  it("rebuilds both texts from its parts", () => {
    const before = "Hey, so I think we should move the review.";
    const after = "Let's move the review to Thursday.";
    const parts = diffWords(before, after);
    expect(parts.filter((p) => p.kind !== "ins").map((p) => p.text).join("")).toBe(before);
    expect(parts.filter((p) => p.kind !== "del").map((p) => p.text).join("")).toBe(after);
  });
});
