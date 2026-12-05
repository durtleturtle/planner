// The app's sense of "now". Normally the real time; in the test drive it's a
// practice clock you move with buttons (so you can watch a week of nightly
// plans in a few minutes).

import { nowIn } from '../core/dates';
import type { ISODate } from '../core/types';

/** Opened with ?testdrive: a separate practice copy that never syncs. */
export const isTestDrive = typeof location !== 'undefined' && new URLSearchParams(location.search).has('testdrive');

const CLOCK_KEY = 'wp.testdrive.clock';
export type Clock = { date: ISODate; minute: number };

export function testClock(): Clock | null {
  try {
    const v = JSON.parse(localStorage.getItem(CLOCK_KEY) ?? 'null');
    return v && typeof v.date === 'string' && typeof v.minute === 'number' ? v : null;
  } catch {
    return null;
  }
}

export function setTestClock(c: Clock): void {
  localStorage.setItem(CLOCK_KEY, JSON.stringify(c));
  window.dispatchEvent(new Event('wp-clock'));
}

/** Now: the real time, or the practice clock in the test drive. */
export function appNow(tz = 'America/Los_Angeles'): Clock {
  if (isTestDrive) {
    const c = testClock();
    if (c) return c;
  }
  return nowIn(tz);
}

export const testDriveUrl = () => location.origin + location.pathname + '?testdrive=1#today';
export const realUrl = () => location.origin + location.pathname + '#today';
