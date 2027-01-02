import { describe, expect, it } from "vitest";
import { findStep, visit, type NavHistory, type NavLocation } from "./useNavHistory";

const chat = (id: string | null): NavLocation => ({ view: "chat", id });
const note = (id: string): NavLocation => ({ view: "notes", id });
const empty: NavHistory = { entries: [], index: -1 };
const all = () => true;

describe("navigation history", () => {
  it("records each screen once and steps both ways", () => {
    let history = visit(visit(visit(empty, chat(null)), chat("a")), note("n"));
    expect(visit(history, note("n"))).toBe(history);
    expect(findStep(history, 1, all)).toBeNull();
    expect(findStep(history, -1, all)).toBe(1);
    history = { ...history, index: 0 };
    expect(findStep(history, -1, all)).toBeNull();
    expect(findStep(history, 1, all)).toBe(1);
  });

  it("drops forward screens after going somewhere new", () => {
    const history = { entries: [chat("a"), chat("b"), chat("c")], index: 0 };
    expect(visit(history, note("n"))).toEqual({ entries: [chat("a"), note("n")], index: 1 });
  });

  it("replaces a blank chat with the one created from it", () => {
    const history = visit(visit(empty, chat("a")), chat(null));
    expect(visit(history, chat("new"), true).entries).toEqual([chat("a"), chat("new")]);
    expect(visit(history, chat("b"), false).entries).toEqual([chat("a"), chat(null), chat("b")]);
  });

  it("skips deleted items and repeats of the current screen", () => {
    const history = { entries: [note("n"), chat("a"), note("gone"), chat("a")], index: 3 };
    expect(findStep(history, -1, (l) => l.id !== "gone")).toBe(0);
  });
});
