import { describe, expect, it } from "vitest";
import { markdownMarks } from "./composerMarkdown";

function marked(text: string, cls: string): string[] {
  return markdownMarks(text)
    .filter((m) => m.cls.split(" ").includes(cls))
    .map((m) => text.slice(m.start, m.end));
}

describe("markdownMarks", () => {
  it("marks headings and mutes their hashes", () => {
    const text = "Intro\n## Plan\nbody";
    expect(marked(text, "composer-md-h")).toEqual(["## Plan"]);
    expect(marked(text, "composer-md-marker")).toEqual(["## "]);
  });

  it("mutes list and quote markers", () => {
    expect(marked("- one\n2. two\n> said", "composer-md-marker")).toEqual(["- ", "2. ", "> "]);
  });

  it("marks bold, italic and code with their markers", () => {
    const text = "a **big** and *small* `x*y*`";
    expect(marked(text, "composer-md-strong")).toEqual(["**big**"]);
    expect(marked(text, "composer-md-em")).toEqual(["*small*"]);
    expect(marked(text, "composer-md-code")).toEqual(["`x*y*`"]);
  });

  it("leaves a lone asterisk alone", () => {
    expect(markdownMarks("5 * 3 = 15")).toEqual([]);
  });
});
