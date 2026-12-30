import { describe, expect, it } from "vitest";
import { SAMPLE_PROJECTS, sampleSessions } from "./codeSamples";
import { applyChange, chooseProject, closeTab, openTab, previewHtml } from "./codeSession";

const [session] = sampleSessions(0);

describe("tabs", () => {
  it("opens a file once and moves to it", () => {
    const next = openTab(openTab(session, "about.html"), "about.html");
    expect(next.tabs).toEqual(["index.html", "about.html"]);
    expect(next.activeTab).toBe("about.html");
  });

  it("falls back to a neighbor when the active tab closes", () => {
    const next = closeTab(openTab(session, "about.html"), "about.html");
    expect(next.activeTab).toBe("index.html");
    expect(closeTab(next, "index.html").activeTab).toBeNull();
  });
});

describe("workspace", () => {
  it("cannot change folder after the first message", () => {
    expect(chooseProject(session, "sleep-log")).toBe(session);
    expect(chooseProject({ ...session, messages: [] }, "sleep-log").projectId).toBe("sleep-log");
  });

  it("adds repeat edits to a file together", () => {
    const edit = { path: "new.css", added: 3, removed: 1 };
    const next = applyChange(applyChange({ ...session, changes: [] }, edit), edit);
    expect(next.changes).toEqual([{ path: "new.css", added: 6, removed: 2 }]);
  });
});

describe("samples", () => {
  it("only previews and edits files that are in the tree", () => {
    for (const project of SAMPLE_PROJECTS) {
      for (const path of Object.keys(project.pages)) expect(project.files).toContain(path);
      for (const turn of project.turns) {
        for (const step of turn.steps) {
          if (step.change) expect(project.files).toContain(step.change.path);
        }
      }
    }
    for (const s of sampleSessions(0)) expect(previewHtml(s)).toBeTruthy();
  });
});
