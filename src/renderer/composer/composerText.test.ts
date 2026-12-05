import { describe, expect, it } from "vitest";
import { sentenceRangeAt, spanForSelection, stepPreview, wordRangeAt, wordRangeIn } from "./composerText";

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

describe("spanForSelection word limits", () => {
  const doc = "We should move the review to Thursday.";

  it("widens a partial selection to whole words", () => {
    expect(spanForSelection(doc, 11, 13)?.text).toBe("move");
  });

  it("refuses selections longer than a short phrase", () => {
    expect(spanForSelection(doc, 0, doc.length)).toBeNull();
    expect(spanForSelection(doc, 10, 24)?.text).toBe("move the review");
  });
});

describe("sentenceRangeAt", () => {
  it("finds the sentence around a word, with its closing mark", () => {
    const doc = "First one. We should move it! Last";
    const at = doc.indexOf("move");
    const range = sentenceRangeAt(doc, at, at + 4);
    expect(doc.slice(range.start, range.end)).toBe("We should move it!");
  });

  it("stops at line breaks", () => {
    const doc = "- move it\n- next";
    const range = sentenceRangeAt(doc, 2, 6);
    expect(doc.slice(range.start, range.end)).toBe("- move it");
  });
});

describe("wordRangeIn", () => {
  it("finds the new word ignoring case", () => {
    expect(wordRangeIn("Push the review back.", "push")).toEqual({ start: 0, end: 4 });
    expect(wordRangeIn("Reworded entirely.", "push")).toBeNull();
  });
});
