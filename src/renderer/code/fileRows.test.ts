import { describe, expect, it } from "vitest";
import { parentFolders, visibleFileRows } from "./fileRows";

const PATHS = ["index.html", "work/tide.html", "about.html", "work/img/a.svg"];

describe("visibleFileRows", () => {
  it("lists folders before files and hides collapsed children", () => {
    expect(visibleFileRows(PATHS, new Set()).map((r) => r.path)).toEqual([
      "work",
      "about.html",
      "index.html",
    ]);
  });

  it("nests the children of expanded folders", () => {
    const rows = visibleFileRows(PATHS, new Set(["work"]));
    expect(rows.map((r) => [r.path, r.depth])).toEqual([
      ["work", 0],
      ["work/img", 1],
      ["work/tide.html", 1],
      ["about.html", 0],
      ["index.html", 0],
    ]);
  });
});

describe("parentFolders", () => {
  it("returns every folder above a file", () => {
    expect(parentFolders("work/img/a.svg")).toEqual(["work", "work/img"]);
    expect(parentFolders("index.html")).toEqual([]);
  });
});
