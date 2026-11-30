/** 13M-1: fired after a change that moves the student's counters (a course added, archived, finished or removed). */
export const LIMITS_EVENT = 'madar:limits';
export const refreshLimits = (): void => {
  try { window.dispatchEvent(new Event(LIMITS_EVENT)); } catch { /* no window (tests) */ }
};
