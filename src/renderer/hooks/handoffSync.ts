/** Long enough for an open note's autosave to land before its sync reads the disk. */
export const LEAVE_DELAY_MS = 1_000;
/** Further looks after arriving, in case the other device was still sending. */
export const ARRIVE_RECHECKS_MS = [5_000, 15_000, 30_000];
/** Activity after this long counts as arriving: the window may have stayed focused throughout. */
export const IDLE_BEFORE_ARRIVAL_MS = 30_000;

/**
 * Harness is used on one device at a time, so it syncs when you switch rather than
 * on a timer: send when you leave this one, fetch when you come back to it.
 */
export function createHandoffSync(run: () => void) {
  let lastActivityAt = Date.now();
  let leaveTimer: ReturnType<typeof setTimeout> | undefined;
  let recheckTimers: ReturnType<typeof setTimeout>[] = [];

  const clearTimers = () => {
    clearTimeout(leaveTimer);
    recheckTimers.forEach(clearTimeout);
  };

  const arrive = () => {
    lastActivityAt = Date.now();
    clearTimers();
    run();
    recheckTimers = ARRIVE_RECHECKS_MS.map((ms) => setTimeout(run, ms));
  };

  const leave = () => {
    clearTimers();
    leaveTimer = setTimeout(run, LEAVE_DELAY_MS);
  };

  const activity = () => {
    const idleMs = Date.now() - lastActivityAt;
    lastActivityAt = Date.now();
    if (idleMs >= IDLE_BEFORE_ARRIVAL_MS) arrive();
  };

  return { arrive, leave, activity, dispose: clearTimers };
}
