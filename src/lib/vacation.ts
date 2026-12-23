import { addDays } from '../core/dates';
import { withDefaults } from '../core/defaults';
import type { ISODate, Task } from '../core/types';
import { appNow } from './clock';
import { runPlanner } from './autoplan';
import { loadSnapshot } from './data';
import { SETTINGS_ID } from './seed';
import { save } from './repo';

export const WINTER_BREAK = { from: '2026-12-23', back: '2026-12-28', keepDue: ['task-nfl-intern-2027'] };
const MARK = 'vacation-2026-12';

/**
 * Dec 2026, his ask: this week is vacation, so everything planned moves to 28 Dec
 * or later. 23–27 Dec become days off, and open tasks due 22–27 Dec are due on the
 * 28th (the old date goes in the task's notes). Calendar events stay. The NFL
 * internship keeps its date: that deadline is the NFL's, not the planner's.
 * Runs once for all devices: the mark is in the synced settings.
 */
export async function applyWinterBreak(today?: ISODate): Promise<boolean> {
  const snap = await loadSnapshot();
  const row = snap.settings;
  if (!row) return false;
  const s = withDefaults(row.data);
  const day = today ?? appNow(s.timezone).date;
  const { from, back, keepDue } = WINTER_BREAK;
  if ((s.applied ?? []).includes(MARK) || day >= back) return false;

  const off = new Set(s.daysOff);
  for (let d = from; d < back; d = addDays(d, 1)) if (d >= day) off.add(d);
  const moved: Task[] = snap.tasks
    .filter((t) => t.status !== 'done' && t.due_date && t.due_date >= addDays(from, -1) && t.due_date < back && !keepDue.includes(t.id))
    // A review belongs to an exam on the calendar, which hasn't moved.
    .filter((t) => !['exam', 'quiz'].includes(t.type))
    .map((t) => ({ ...t, due_date: back, notes: [t.notes?.trim(), `Moved for vacation: was due ${t.due_date}.`].filter(Boolean).join('\n') }));
  if (moved.length) await save('tasks', moved, true);
  await save('settings', { id: SETTINGS_ID, data: { ...s, daysOff: [...off].sort(), applied: [...(s.applied ?? []), MARK] } }, true);
  // Plans already made for those days are rebuilt empty.
  for (const p of snap.plans) if (off.has(p.date) && p.date >= day && p.date < back) await runPlanner(p.date);
  return true;
}
