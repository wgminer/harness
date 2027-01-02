import { describe, expect, it } from "vitest";
import { recordVersion, stepHistory } from "./composerVersions";

const start = { versions: ["a"], at: 0 };

describe("composer versions", () => {
  it("steps back and forward", () => {
    const h = recordVersion(start, "a", "b");
    const back = stepHistory(h, "b", -1);
    expect(back).toEqual({ versions: ["a", "b"], at: 0 });
    expect(stepHistory(back!, "a", 1)).toEqual(h);
    expect(stepHistory(back!, "a", -1)).toBeNull();
  });

  it("goes back to the text a rewrite came from, not to one already undone", () => {
    const undone = stepHistory(recordVersion(start, "a", "b"), "b", -1)!;
    const h = recordVersion(undone, "a", "c");
    expect(stepHistory(h, "c", -1)).toEqual({ versions: ["a", "c"], at: 0 });
  });

  it("undoes typing before the rewrite under it, and can bring it back", () => {
    const back = stepHistory(recordVersion(start, "a", "b"), "b typed", -1)!;
    expect(back.versions[back.at]).toBe("b");
    expect(stepHistory(back, "b", 1)).toEqual({ versions: ["a", "b", "b typed"], at: 2 });
  });

  it("follows native undo back to an earlier version", () => {
    expect(stepHistory(recordVersion(start, "a", "b"), "a", -1)).toBeNull();
  });

  it("leaves typing alone until there is a rewrite", () => {
    expect(stepHistory(start, "a typed", -1)).toBeNull();
  });
});
