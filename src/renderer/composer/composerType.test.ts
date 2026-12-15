import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(join(__dirname, path), "utf8");

/** A dictation opens in the Composer; its text must set exactly like a note's. */
describe("Composer and note editor type", () => {
  it("share font, size and line height tokens", () => {
    const composer = read("composer.css");
    const surface = composer.slice(composer.indexOf(".composer-surface {"));
    const block = surface.slice(0, surface.indexOf("}"));
    const editor = read("../notes/notesEditorExtensions.ts");
    const scroller = editor.slice(editor.indexOf('".cm-scroller"'));
    const theme = scroller.slice(0, scroller.indexOf("}"));

    expect(block).toContain("font-family: var(--font-family-mono)");
    expect(block).toContain("font-size: var(--font-size)");
    expect(block).toContain("line-height: var(--line-height-prose)");
    expect(theme).toContain('fontFamily: "var(--font-family-mono)"');
    expect(theme).toContain('fontSize: "var(--font-size)"');
    expect(theme).toContain('lineHeight: "var(--line-height-prose)"');
  });

  it("uses Menlo for every monospace stack", () => {
    expect(read("../base.css")).toContain("--font-family-mono: Menlo, monospace;");
  });
});
