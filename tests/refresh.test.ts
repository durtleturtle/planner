import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/core/defaults';
import { liveSummary } from '../src/core/freshen';
import type { PlanSummary } from '../src/core/types';
import { db } from '../src/lib/db';
import { loadSnapshot } from '../src/lib/data';
import { rebuildWarnings } from '../src/lib/refresh';
import { remove, save } from '../src/lib/repo';
import { applyWinterBreak } from '../src/lib/vacation';

const at = (date: string, minute: number) => vi.spyOn(clock, 'appNow').mockReturnValue({ date, minute });
import * as clock from '../src/lib/clock';
vi.mock('../src/lib/clock', async (orig) => ({ ...(await orig<typeof import('../src/lib/clock')>()) }));

const task = (id: string, due: string, x: object = {}) =>
  ({ id, title: `Task ${id}`, type: 'assignment', status: 'todo', difficulty: 3, est_min: 120, due_date: due, ...x });
const block = (id: string, task_id: string, date: string, start: number, x: object = {}) =>
  ({ id, title: id, calendar: 'work', date, start_min: start, end_min: start + 60, source: 'planner', source_key: `plan:${date}:${task_id}:1`, task_id, ...x });
const summary = (x: Partial<PlanSummary> = {}): PlanSummary => ({
  totalWorkMin: 0, tasks: [], atRisk: [], overdue: [], doneToday: [], missedBlocks: [], dueTomorrow: [], notes: [], ...x,
});

beforeEach(async () => {
  await Promise.all([db.tasks.clear(), db.events.clear(), db.settings.clear(), db.plans.clear(), db.commitments.clear(), db.meta.clear()]);
  await save('settings', { id: 'settings', data: structuredClone(DEFAULT_SETTINGS) }, true);
});

describe('warnings after a change', () => {
  const risk = (id: string, dueDate: string) => ({ id, title: id, dueDate, shortMin: 60 });
  it('drops warnings about deleted, finished and moved tasks, and keeps the rest', async () => {
    await save('tasks', [task('gone', '2027-01-15'), task('done', '2027-01-15', { status: 'done' }), task('moved', '2027-01-20'), task('paper', '2027-01-15')] as never);
    await remove('tasks', 'gone');
    const s = liveSummary(summary({
      atRisk: [risk('gone', '2027-01-15'), risk('done', '2027-01-15'), risk('moved', '2027-01-15'), risk('paper#1', '2027-01-15')],
      skipped: [{ id: 'gone', title: 'gone', times: 2 }, { id: 'nohabit', title: 'x', times: 2, habit: true }],
    }), await loadSnapshot());
    expect(s.atRisk.map((a) => a.id)).toEqual(['paper#1']);
    expect(s.skipped).toEqual([]);
  });

  it('Refresh clears leftovers but leaves today’s other blocks alone', async () => {
    at('2027-01-12', 12 * 60);
    await save('tasks', [task('gone', '2027-01-15'), task('kept', '2027-01-15')] as never);
    await save('events', [block('b1', 'gone', '2027-01-12', 900), block('b2', 'kept', '2027-01-12', 1000), block('b3', 'gone', '2027-01-12', 600)] as never);
    await save('plans', { id: 'p', date: '2027-01-12', generated_at: 'x', generated_by: 'device', summary: summary({ atRisk: [risk('gone', '2027-01-15')], totalWorkMin: 120 }) } as never);
    await remove('tasks', 'gone');
    await rebuildWarnings();
    const snap = await loadSnapshot();
    expect(snap.events.filter((e) => e.date === '2027-01-12').map((e) => [e.id, e.start_min]).sort()).toEqual([['b2', 1000], ['b3', 600]]);
    expect(snap.plans.find((p) => p.date === '2027-01-12')!.summary.atRisk).toEqual([]);
  });

  it('late in the day, only what really won’t fit is called short', async () => {
    at('2027-01-12', 20 * 60 + 15);
    await save('tasks', [task('late', '2027-01-08'), task('soon', '2027-01-15'), task('huge', '2027-01-14', { est_min: 3000 })] as never);
    await save('plans', { id: 'p', date: '2027-01-12', generated_at: 'x', generated_by: 'device', summary: summary() } as never);
    await rebuildWarnings();
    const s = (await loadSnapshot()).plans.find((p) => p.date === '2027-01-12')!.summary;
    expect(s.atRisk.map((a) => a.id)).toEqual(['huge']);
    expect(s.overdue.map((a) => a.id)).toEqual(['late']);
  });

  it('Refresh rebuilds tomorrow without the deleted task', async () => {
    at('2027-01-12', 21 * 60 + 30);
    await save('tasks', [task('gone', '2027-01-14'), task('kept', '2027-01-14')] as never);
    await rebuildWarnings();
    expect((await loadSnapshot()).events.some((e) => e.task_id === 'gone')).toBe(true);
    await remove('tasks', 'gone');
    await rebuildWarnings();
    const ev = (await loadSnapshot()).events;
    expect(ev.some((e) => e.task_id === 'gone')).toBe(false);
    expect(ev.some((e) => e.task_id === 'kept' && e.date === '2027-01-13')).toBe(true);
  });
});

describe('winter break', () => {
  it('takes 23–27 Dec off, moves deadlines to the 28th, and runs once', async () => {
    at('2026-12-22', 21 * 60 + 30);
    await save('tasks', [task('a', '2026-12-24'), task('b', '2026-12-30'), task('task-nfl-intern-2027', '2026-12-22'), task('d', '2026-12-23', { status: 'done' }), task('old', '2026-12-19')] as never);
    await save('events', { id: 'dinner', title: 'Dinner', calendar: 'personal', date: '2026-12-24', start_min: 1080, end_min: 1200, source: 'manual' } as never);
    await rebuildWarnings(); // tonight's plan for the 23rd, made before the break was known
    const work = async (d: string) => (await loadSnapshot()).events.filter((e) => e.source === 'planner' && e.calendar === 'work' && e.date === d);
    expect((await work('2026-12-23')).length).toBeGreaterThan(0);

    expect(await applyWinterBreak()).toBe(true);
    const snap = await loadSnapshot();
    const due = Object.fromEntries(snap.tasks.map((t) => [t.id, t.due_date]));
    expect(due).toEqual({ a: '2026-12-28', b: '2026-12-30', 'task-nfl-intern-2027': '2026-12-22', d: '2026-12-23', old: '2026-12-19' });
    expect(snap.tasks.find((t) => t.id === 'a')!.notes).toContain('was due 2026-12-24');
    expect(snap.settings!.data.daysOff).toEqual(['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']);
    expect(await work('2026-12-23')).toEqual([]);
    expect(snap.events.some((e) => e.id === 'dinner' && e.date === '2026-12-24')).toBe(true);

    await save('settings', { id: 'settings', data: { ...snap.settings!.data, daysOff: [] } });
    expect(await applyWinterBreak()).toBe(false); // changing it yourself sticks, on every device
    expect((await loadSnapshot()).settings!.data.daysOff).toEqual([]);
  });

  it('plans the work from the 28th', async () => {
    at('2026-12-22', 20 * 60);
    await save('tasks', [task('a', '2026-12-24'), task('b', '2026-12-31')] as never);
    await applyWinterBreak();
    const { outlineWeek } = await import('../src/core/outline');
    const days = outlineWeek(await loadSnapshot(), { date: '2026-12-22', minute: 1200 }, '2026-12-30').days;
    expect(days.filter((d) => d.date < '2026-12-28').map((d) => d.workMin)).toEqual([0, 0, 0, 0, 0]);
    expect(days.find((d) => d.date === '2026-12-28')!.workMin).toBeGreaterThan(0);
    expect(days.flatMap((d) => d.due).length).toBe(1);
  });
});
