// Mornings: the workout, getting ready and breakfast at the same time every
// day (Monday–Saturday), timed backward from your earliest class of the
// quarter so the earliest day still works. On class days the commute in can
// follow straight after breakfast, so you leave at the same time too.
//
// Only the length of each morning routine counts; its start is worked out here.

import type { ISODate, Routine, Settings, Term } from './types';
import type { Snapshot } from './recurrence';

const alive = <T extends { deleted?: boolean }>(xs: T[]) => xs.filter((x) => !x.deleted);
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * The morning routines in order, first to last. Routines in one slot run on
 * different days (upper and lower workouts). Your saved order wins; with none
 * saved: workouts, then "Get ready", then breakfast.
 */
export function morningSlots(s: Settings, routines: Routine[]): Routine[][] {
  const live = alive(routines).filter((r) => r.active && !r.flexible);
  const saved = (s.morning.slots ?? [])
    .map((ids) => ids.map((id) => live.find((r) => r.id === id)).filter((r): r is Routine => !!r))
    .filter((slot) => slot.length);
  if (saved.length) return saved;
  const weekday = (r: Routine) => r.days.some((d) => WEEKDAYS.includes(d));
  const morning = (r: Routine) => r.start_min < 12 * 60 && weekday(r);
  return [
    live.filter((r) => r.calendar === 'workout' && morning(r)),
    live.filter((r) => /get ready/i.test(r.name) && morning(r)),
    live.filter((r) => r.calendar === 'meal' && /breakfast/i.test(r.name) && morning(r) && !r.days.every((d) => d === 'Sun')),
  ].filter((slot) => slot.length);
}

/** The quarter a date belongs to: the one it's in, else the next one, else the last one. */
export function termFor(terms: Term[], d: ISODate): Term | null {
  const live = alive(terms);
  const end = (t: Term) => t.finals_end ?? t.classes_end;
  const inside = live.find((t) => d >= t.classes_start && d <= end(t));
  if (inside) return inside;
  const next = live.filter((t) => t.classes_start > d).sort((a, b) => a.classes_start.localeCompare(b.classes_start))[0];
  if (next) return next;
  return live.filter((t) => end(t) < d).sort((a, b) => end(b).localeCompare(end(a)))[0] ?? null;
}

/** The earliest class start (Monday–Saturday) in a quarter, and its day. */
export function earliestClass(snap: Snapshot, term: Term): { start: number; day: string } | null {
  const courses = new Set(alive(snap.courses).filter((c) => c.term === term.name).map((c) => c.id));
  let best: { start: number; day: string } | null = null;
  for (const m of alive(snap.meetings)) {
    if (!courses.has(m.course_id)) continue;
    const day = m.days.find((x) => WEEKDAYS.includes(x));
    if (day && (!best || m.start_min < best.start)) best = { start: m.start_min, day };
  }
  return best;
}

export interface MorningTimes {
  term: Term;
  earliest: { start: number; day: string };
  /** When you leave for campus: the commute in starts here on class days. */
  leave: number;
  /** Each morning routine's start and end. */
  times: Map<string, [number, number]>;
  /** In order, for showing: one entry per slot. */
  slots: { names: string[]; start: number; end: number }[];
}

/** Morning times for a date's quarter, or null when off or there are no classes to time it from. */
export function morningTimes(snap: Snapshot, s: Settings, d: ISODate): MorningTimes | null {
  if (!s.morning.enabled) return null;
  const term = termFor(snap.terms, d);
  if (!term) return null;
  const earliest = earliestClass(snap, term);
  if (!earliest) return null;
  const commute = s.campus.enabled ? s.campus.commuteMin : 0;
  const leave = earliest.start - s.campus.arriveEarlyMin - commute;
  const times = new Map<string, [number, number]>();
  const slots: MorningTimes['slots'] = [];
  let end = leave;
  for (const slot of [...morningSlots(s, snap.routines)].reverse()) {
    const len = Math.max(...slot.map((r) => Math.max(0, r.end_min - r.start_min)));
    if (len <= 0) continue;
    const start = end - len;
    for (const r of slot) times.set(r.id, [start, start + Math.max(0, r.end_min - r.start_min)]);
    slots.unshift({ names: [...new Set(slot.map((r) => r.name))], start, end });
    end = start;
  }
  return { term, earliest, leave, times, slots };
}

/** A cache of morning times per quarter, for expanding many days at once. */
export function morningCache(snap: Snapshot, s: Settings): (d: ISODate) => MorningTimes | null {
  const byTerm = new Map<string, MorningTimes | null>();
  return (d) => {
    const term = termFor(snap.terms, d);
    if (!term) return null;
    if (!byTerm.has(term.id)) byTerm.set(term.id, morningTimes(snap, s, d));
    return byTerm.get(term.id) ?? null;
  };
}
