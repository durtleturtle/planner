import { describe, expect, it } from 'vitest';
import { outlineWeek, planDay, taskQueue, type CalEvent } from '../src/core/index';
import { snapshot, task } from './fixtures';

const t = (h: number, m = 0) => h * 60 + m;
// Monday Jan 11, 2027, 9 am: today has a real plan; the outline covers the next 4 weeks.
const now = { date: '2027-01-11', minute: t(9) };

function setup() {
  const tasks = [
    task({ id: 'ps', title: 'Problem set 1', course_id: 'econ', due_date: '2027-01-12', difficulty: 3, est_min: 90 }),
    task({ id: 'essay', title: 'Essay 1', course_id: 'hieu', due_date: '2027-01-15', difficulty: 4, est_min: 240 }),
    task({ id: 'paper', title: 'Final paper', course_id: 'mgt', due_date: '2027-05-28', difficulty: 4, est_min: 600 }),
    task({ id: 'idea', title: 'Someday idea', difficulty: 2, est_min: 60, area_id: null }),
  ];
  let snap = snapshot(tasks);
  // Build today's real plan, the way the app does each night.
  const r = planDay({ snap, planDate: now.date, now: { date: '2027-01-10', minute: t(22) }, generatedBy: 'device' });
  snap = { ...snap, events: [...snap.events, ...r.upserts], plans: [r.plan] };
  return snap;
}

describe('Tasks page priority order', () => {
  it("puts today's planned work first, in time order, then the outline, then later work by start day", () => {
    const snap = setup();
    const outline = outlineWeek(snap, now, '2027-02-07');
    const q = taskQueue(snap, now, outline);
    const groups = q.map((e) => `${e.task.id}:${e.group}`);
    expect(groups[0]).toMatch(/:today$/);
    // Today's entries are in time order.
    const today = q.filter((e) => e.group === 'today');
    for (let i = 1; i < today.length; i++) expect(today[i].next!.start_min).toBeGreaterThanOrEqual(today[i - 1].next!.start_min);
    // The far-off paper isn't in the next 4 weeks: it's "later", with the day it should start.
    const paper = q.find((e) => e.task.id === 'paper')!;
    expect(paper.group).toBe('later');
    expect(paper.startBy! > '2027-02-07').toBe(true);
    // Due date order is not the same thing: the problem set due tomorrow is in today's plan.
    expect(q.find((e) => e.task.id === 'ps')!.group).toBe('today');
  });

  it('leaves out done tasks and blocks that are already over', () => {
    const snap = setup();
    const late = { date: now.date, minute: t(23) };
    const q = taskQueue({ ...snap, tasks: snap.tasks.map((x) => (x.id === 'essay' ? { ...x, status: 'done' as const } : x)) }, late, null);
    expect(q.some((e) => e.task.id === 'essay')).toBe(false);
    expect(q.some((e) => e.group === 'today')).toBe(false);
  });

  it('without an outline, still orders by when work should start', () => {
    const snap = setup();
    const q = taskQueue({ ...snap, events: snap.events.filter((e: CalEvent) => e.source !== 'planner') }, now, null);
    const later = q.filter((e) => e.group === 'later');
    for (let i = 1; i < later.length; i++) expect(later[i].startBy! >= later[i - 1].startBy!).toBe(true);
    expect(q[q.length - 1].task.id).toBe('idea');
  });
});

describe('due before it would get time', () => {
  it('flags work added after today\'s plan that is due first thing tomorrow', () => {
    const snap = setup();
    const added = task({ id: 'new', title: 'Problem set 2', course_id: 'math', due_date: '2027-01-12', due_min: 8 * 60, difficulty: 3, est_min: 60 });
    const s2 = { ...snap, tasks: [...snap.tasks, added] };
    const q = taskQueue(s2, now, outlineWeek(s2, now, '2027-01-20'));
    expect(q.find((e) => e.task.id === 'new')!.late).toBe(true);
    // Due tomorrow at 5 pm is fine to do tomorrow afternoon.
    const s3 = { ...snap, tasks: [...snap.tasks, { ...added, due_min: 17 * 60 }] };
    const q3 = taskQueue(s3, now, outlineWeek(s3, now, '2027-01-20'));
    const e = q3.find((x) => x.task.id === 'new')!;
    expect(e.late).toBe(e.next!.start_min >= 17 * 60);
  });
});
