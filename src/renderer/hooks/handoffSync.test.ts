import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ARRIVE_RECHECKS_MS,
  createHandoffSync,
  IDLE_BEFORE_ARRIVAL_MS,
  LEAVE_DELAY_MS,
} from "./handoffSync";

describe("createHandoffSync", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("syncs on arrival, then a few more times, then stops", () => {
    const run = vi.fn();
    createHandoffSync(run).arrive();
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10 * 60_000);
    expect(run).toHaveBeenCalledTimes(1 + ARRIVE_RECHECKS_MS.length);
  });

  it("syncs once after leaving, when autosave has landed", () => {
    const run = vi.fn();
    createHandoffSync(run).leave();
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(LEAVE_DELAY_MS);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("treats activity after a pause as an arrival, but not steady activity", () => {
    const run = vi.fn();
    const sync = createHandoffSync(run);
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(IDLE_BEFORE_ARRIVAL_MS / 2);
      sync.activity();
    }
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(IDLE_BEFORE_ARRIVAL_MS);
    sync.activity();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
