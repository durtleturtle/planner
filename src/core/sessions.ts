// Numbers the planner's work blocks for each task (1, 2, 3 …) so several blocks
// with the same title read as sessions of one task, not repeats. Blocks you
// missed don't get a number (they show "moved"); the outline's guesses carry on
// the count after the real plan. A task with a single block gets no number.
// Weekly project time (thesis, paralegal practice…) is numbered within each week.

import { startOfWeek } from './dates';
import type { CalEvent, Commitment, ISODate } from './types';

export interface SessionBlock {
  /** The event id, or "outline:<id>" for an outline block. */
  key: string;
  task_id?: string | null;
  title: string;
  date: ISODate;
  start_min: number;
  end_min: number;
  done?: boolean;
}

export function sessionNumbers(
  events: CalEvent[],
  now: { date: ISODate; minute: number },
  outline: SessionBlock[] = [],
  weekStart: 'Sun' | 'Mon' = 'Sun',
  /** When today's unticked blocks count as missed: the nightly plan time (22:00). */
  missedAfter = 22 * 60,
): Map<string, number> {
  // Not done and the day is over (or tonight's plan has run): it was moved.
  const missed = (b: SessionBlock) => !b.done && (b.date < now.date || (b.date === now.date && now.minute >= missedAfter));
  const real: SessionBlock[] = events
    .filter((e) => !e.deleted && e.source === 'planner' && e.calendar === 'work' && e.start_min != null)
    .map((e) => ({ key: e.id, task_id: e.task_id, title: e.title, date: e.date, start_min: e.start_min!, end_min: e.end_min ?? e.start_min!, done: e.done }));
  const groups = new Map<string, SessionBlock[]>();
  const add = (b: SessionBlock) => {
    const k = b.task_id ? `${b.task_id}|${b.title}` : `week|${b.title}|${startOfWeek(b.date, weekStart)}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(b);
  };
  real.filter((b) => !missed(b)).forEach(add);
  // Outline guesses (days without a real plan yet) come after the real plan.
  outline.forEach(add);
  const out = new Map<string, number>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.date.localeCompare(b.date) || a.start_min - b.start_min || Number(!!b.done) - Number(!!a.done));
    list.forEach((b, i) => out.set(b.key, i + 1));
  }
  return out;
}

/**
 * Blocks of a daily habit (a project set to specific days, like LSAT). A missed
 * habit session isn't doubled up the next day, so it shows "missed", not "moved".
 */
export function habitBlockIds(events: CalEvent[], projects: Commitment[]): Set<string> {
  const habits = new Set(projects.filter((p) => !p.deleted && p.days.length > 0).map((p) => p.id));
  const out = new Set<string>();
  for (const e of events) {
    const m = e.source === 'planner' ? /^plan:[^:]+:p:([^:]+):/.exec(e.source_key ?? '') : null;
    if (m && habits.has(m[1])) out.add(e.id);
  }
  return out;
}
