// The Tasks page's "Priority" order: open tasks in the order the planner would
// actually get to them. Today's real plan comes first (in time order), then the
// outline's next few weeks, then tasks whose work hasn't started yet, by the
// day the formula says to start.

import { addDays } from './dates';
import { withDefaults } from './defaults';
import { estimateTotal, learnedMultipliers, workWindow } from './estimate';
import type { WeekOutline } from './outline';
import type { Snapshot } from './recurrence';
import type { Course, ISODate, Task } from './types';

export type QueueGroup = 'today' | 'next' | 'later' | 'undated';

export interface QueueEntry {
  task: Task;
  group: QueueGroup;
  /** The first block of work for it: today's plan, or the outline. */
  next: { date: ISODate; start_min: number; projected: boolean } | null;
  /** For later tasks: the day the formula says to start. */
  startBy: ISODate | null;
  /** Due before it would get any time (usually: added after today's plan was made). */
  late: boolean;
}

export function taskQueue(snap: Snapshot, now: { date: ISODate; minute: number }, outline: WeekOutline | null): QueueEntry[] {
  const s = withDefaults(snap.settings?.data);
  const courses = new Map<string, Course>(snap.courses.filter((c) => !c.deleted).map((c) => [c.id, c]));
  const learned = learnedMultipliers(snap.tasks.filter((t) => !t.deleted));
  const open = snap.tasks.filter((t) => !t.deleted && t.status !== 'done');

  const next = new Map<string, QueueEntry['next']>();
  const consider = (taskId: string | null | undefined, date: ISODate, start: number | null | undefined, projected: boolean) => {
    if (!taskId || start == null) return;
    const cur = next.get(taskId);
    if (!cur || date < cur.date || (date === cur.date && start < cur.start_min)) next.set(taskId, { date, start_min: start, projected });
  };
  // Today's real plan: blocks not done and not over yet.
  for (const e of snap.events) {
    if (e.deleted || e.source !== 'planner' || e.date !== now.date || e.done) continue;
    if ((e.end_min ?? 0) <= now.minute) continue;
    consider(e.task_id, e.date, e.start_min, false);
  }
  // The coming days: the real plan for tomorrow if it exists, then the outline.
  for (const d of outline?.days ?? []) {
    for (const b of d.blocks) if (!b.done || b.projected) consider(b.task_id, d.date, b.start_min, b.projected);
  }

  const doneMin = new Map<string, number>();
  for (const e of snap.events) {
    if (e.deleted || e.source !== 'planner' || !e.done || !e.task_id) continue;
    doneMin.set(e.task_id, (doneMin.get(e.task_id) ?? 0) + (e.end_min ?? 0) - (e.start_min ?? 0));
  }

  // The last day work can happen: the due day itself only if it's due in the afternoon or later.
  const dueMin = (t: Task) => t.due_min ?? s.defaultDueMin;
  const lastDay = (t: Task) =>
    t.due_date ? (dueMin(t) >= s.lightMorningUntil ? t.due_date : addDays(t.due_date, -1)) : null;

  const entries: QueueEntry[] = open.map((t) => {
    const n = next.get(t.id) ?? null;
    const last = lastDay(t);
    if (n) {
      const late = !!last && (n.date > last || (n.date === t.due_date && n.start_min >= dueMin(t)));
      return { task: t, group: n.date === now.date ? 'today' : 'next', next: n, startBy: null, late };
    }
    if (!t.due_date) return { task: t, group: 'undated', next: null, startBy: null, late: false };
    const total = estimateTotal(t, s, courses, learned).minutes;
    const left = Math.max(0, total - (doneMin.get(t.id) ?? 0));
    const w = workWindow(t, left, total, s, courses, now.date);
    return { task: t, group: 'later', next: null, startBy: w.start, late: !!last && last <= now.date };
  });

  const rank: Record<QueueGroup, number> = { today: 0, next: 1, later: 2, undated: 3 };
  const due = (t: Task) => (t.due_date ?? '9999') + String(t.due_min ?? 9999).padStart(4, '0');
  return entries.sort((a, b) => {
    if (a.group !== b.group) return rank[a.group] - rank[b.group];
    if (a.next && b.next) {
      return a.next.date.localeCompare(b.next.date) || a.next.start_min - b.next.start_min || due(a.task).localeCompare(due(b.task));
    }
    if (a.startBy && b.startBy) return a.startBy.localeCompare(b.startBy) || due(a.task).localeCompare(due(b.task));
    return due(a.task).localeCompare(due(b.task)) || a.task.title.localeCompare(b.task.title);
  });
}
