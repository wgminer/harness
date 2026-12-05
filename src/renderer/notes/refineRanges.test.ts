import { describe, expect, it } from "vitest";
import { isShortSpan, paragraphRangeAt, wordRangeAt } from "./refineRanges";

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

describe("paragraphRangeAt", () => {
  const doc = "# Title\n\nFirst line\nsecond line.\n\n- a bullet item\n\n";

  it("spans the run of non-blank lines", () => {
    const range = paragraphRangeAt(doc, 12);
    expect(range?.text).toBe("First line\nsecond line.");
    expect(doc.slice(range!.start, range!.end)).toBe(range!.text);
  });

  it("drops a heading or list marker", () => {
    expect(paragraphRangeAt(doc, 3)?.text).toBe("Title");
    expect(paragraphRangeAt(doc, doc.indexOf("bullet"))?.text).toBe("a bullet item");
  });

  it("returns null on a blank line", () => {
    expect(paragraphRangeAt(doc, 8)).toBeNull();
  });
});

describe("isShortSpan", () => {
  it("accepts words and short phrases only", () => {
    expect(isShortSpan("quickly")).toBe(true);
    expect(isShortSpan("in order to")).toBe(true);
    expect(isShortSpan("one two three four five six seven")).toBe(false);
    expect(isShortSpan("two\nlines")).toBe(false);
  });
});
