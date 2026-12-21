// Days on campus: getting there, getting around, and getting home.
//
// On a day with class you commute in so you're in your seat a few minutes
// before the first class, stay on campus between classes, and head home right
// after the last one, then take some time to decompress before any work.

import type { Settings } from './types';

export type Interval = [number, number];

export interface CampusDay {
  classes: Interval[]; // class times, sorted
  first: number; // first class start
  last: number; // last class end
}

/** The campus day for a date, from its class times. Null when there's no class. */
export function campusDay(classTimes: Interval[]): CampusDay | null {
  const classes = classTimes.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  if (!classes.length) return null;
  return { classes, first: classes[0][0], last: Math.max(...classes.map((c) => c[1])) };
}

/** Commute in, commute home and decompress time, as fixed blocks. */
export function travelBlocks(cd: CampusDay, s: Settings, leaveAt?: number | null): { kind: 'in' | 'home' | 'decompress'; start: number; end: number }[] {
  const c = s.campus;
  const inEnd = cd.first - c.arriveEarlyMin;
  const out: { kind: 'in' | 'home' | 'decompress'; start: number; end: number }[] = [];
  if (c.commuteMin > 0) {
    // Leave at your usual time (straight after breakfast) when that still gets you there early enough.
    const start = leaveAt != null && leaveAt + c.commuteMin <= inEnd ? leaveAt : inEnd - c.commuteMin;
    out.push({ kind: 'in', start, end: start + c.commuteMin });
    out.push({ kind: 'home', start: cd.last, end: cd.last + c.commuteMin });
  }
  if (c.decompressMin > 0) {
    const st = cd.last + c.commuteMin;
    out.push({ kind: 'decompress', start: st, end: st + c.decompressMin });
  }
  return out;
}

/**
 * Time on campus nothing else may use: walking after each class, and being in
 * your seat a few minutes before each one.
 */
export function campusPadding(cd: CampusDay, s: Settings): Interval[] {
  const out: Interval[] = [];
  for (const [a, b] of cd.classes) {
    if (a > cd.first) out.push([a - s.campus.arriveEarlyMin, a]);
    if (b < cd.last) out.push([b, b + s.campus.walkMin]);
  }
  return out;
}

/** Gaps between classes too short for hard work (light work is fine there). */
export function shortGaps(cd: CampusDay, s: Settings): Interval[] {
  const out: Interval[] = [];
  let end = cd.classes[0][1];
  for (const [a, b] of cd.classes.slice(1)) {
    if (a > end && a - end < s.campus.hardGapMin) out.push([end, a]);
    end = Math.max(end, b);
  }
  return out;
}

/**
 * True when adding [st, en] keeps every run of hard work under the limit:
 * work separated by less than a long break counts as one run.
 */
export function hardRunOk(placed: Interval[], st: number, en: number, s: Settings): boolean {
  const all = [...placed, [st, en] as Interval].sort((a, b) => a[0] - b[0]);
  let run = 0;
  let prevEnd = -Infinity;
  for (const [a, b] of all) {
    run = a - prevEnd >= s.focus.longBreakMin ? b - a : run + (b - a);
    if (run > s.focus.longBreakAfterMin) return false;
    prevEnd = Math.max(prevEnd, b);
  }
  return true;
}
