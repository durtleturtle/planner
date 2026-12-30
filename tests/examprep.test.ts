import { describe, expect, it } from 'vitest';
import { addDays, planDay, type CalEvent, type Snapshot } from '../src/core/index';
import { examPrepId, examPrepTasks } from '../src/core/examprep';
import { snapshot, task } from './fixtures';

const ev = (id: string, title: string, date: string, extra: Partial<CalEvent> = {}): CalEvent => ({
  id, title, calendar: 'key', date, start_min: 10 * 60, end_min: 11 * 20, source: 'manual', ...extra,
});
const run = (s: Snapshot, d: string) =>
  planDay({ snap: s, planDate: d, now: { date: addDays(d, -1), minute: 22 * 60 }, generatedBy: 'cloud', generatedAt: 'x' });

describe('reviews for exams and quizzes on the calendar', () => {
  it('makes a Review task for exam, midterm, final, test and quiz events', () => {
    const snap = snapshot([], {
      events: [
        ev('a', 'ECON 100A Midterm', '2027-02-03'),
        ev('b', 'Final exam', '2027-03-18', { course_id: 'econ' }),
        ev('c', 'HIEU Quiz 2', '2027-01-21'),
        ev('d', 'Unit test', '2027-01-28'),
        ev('e', 'Final paper due', '2027-03-15'),
        ev('f', 'Dinner with family', '2027-01-20'),
        ev('g', 'Old midterm', '2027-01-02'),
      ],
    });
    const out = examPrepTasks(snap, '2027-01-11');
    expect(out.map((t) => [t.title, t.type, t.due_date])).toEqual([
      ['Review: ECON 100A Midterm', 'exam', '2027-02-03'],
      ['Review: Final exam', 'exam', '2027-03-18'],
      ['Review: HIEU Quiz 2', 'quiz', '2027-01-21'],
      ['Review: Unit test', 'exam', '2027-01-28'],
    ]);
    expect(out[0].due_min).toBe(10 * 60);
    expect(out[1].course_id).toBe('econ');
  });

  it("doesn't double up: an exam task already there, or a review you deleted", () => {
    const events = [ev('a', 'Midterm', '2027-02-03', { course_id: 'econ' }), ev('b', 'Quiz', '2027-02-05')];
    const mine = task({ title: 'ECON midterm', type: 'exam', course_id: 'econ', due_date: '2027-02-03' });
    const deleted = { ...task({ id: examPrepId('b'), title: 'Review: Quiz', type: 'quiz', due_date: '2027-02-05' }), deleted: true };
    expect(examPrepTasks(snapshot([mine, deleted], { events }), '2027-01-11')).toEqual([]);
    // The app's own snapshot leaves deleted tasks out and lists their ids instead.
    expect(examPrepTasks({ ...snapshot([mine], { events }), deletedTaskIds: [examPrepId('b')] }, '2027-01-11')).toEqual([]);
  });

  it('plans the reviews: 3 sessions for a midterm, the last the day before', () => {
    let s = snapshot([], { events: [ev('m', 'ECON 100A Midterm', '2027-02-04', { course_id: 'econ' })] });
    const perDay: Record<string, number> = {};
    for (let d = '2027-01-25'; d <= '2027-02-03'; d = addDays(d, 1)) {
      const r = run(s, d);
      // The new task is saved after the first night.
      s = { ...s, tasks: [...s.tasks, ...r.newTasks], events: [...s.events, ...r.upserts.map((u) => ({ ...u, done: true }))] };
      const m = r.upserts.filter((u) => u.task_id === examPrepId('m')).reduce((a, w) => a + w.end_min! - w.start_min!, 0);
      if (m) perDay[d] = m;
    }
    // Thu exam: Wed (day before), Mon, and the Friday before.
    expect(Object.keys(perDay)).toEqual(['2027-01-29', '2027-02-01', '2027-02-03']);
    const total = Object.values(perDay).reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual(240);
    expect(total).toBeLessThanOrEqual(300);
  });

  it('plans a quiz as two one-hour reviews', () => {
    let s = snapshot([], { events: [ev('q', 'HIEU Quiz 2', '2027-01-22', { course_id: 'econ' })] });
    const blocks: number[] = [];
    for (let d = '2027-01-15'; d <= '2027-01-21'; d = addDays(d, 1)) {
      const r = run(s, d);
      s = { ...s, tasks: [...s.tasks, ...r.newTasks], events: [...s.events, ...r.upserts.map((u) => ({ ...u, done: true }))] };
      for (const u of r.upserts.filter((x) => x.task_id === examPrepId('q'))) blocks.push(u.end_min! - u.start_min!);
    }
    expect(blocks).toEqual([60, 60]);
  });
});

describe('reviews for a deleted exam', () => {
  it('are not planned and their warnings drop out', async () => {
    const { orphanReviewIds } = await import('../src/core/examprep');
    const { liveSummary } = await import('../src/core/freshen');
    const kept = ev('a', 'ECON 120 Midterm', '2027-01-20');
    const review = (id: string) => ({ ...task({ id: examPrepId(id), title: `Review: ${id}`, type: 'exam' as const, due_date: '2027-01-20' }), notes: 'Made from the calendar event. Change the estimate for more or less review time.' });
    // 'gone' was deleted; the event isn't in the snapshot any more.
    const snap = snapshot([review('a'), review('gone')], { events: [kept] });
    expect(orphanReviewIds(snap)).toEqual([examPrepId('gone')]);
    const planned = run(snap, '2027-01-18').upserts.filter((u) => u.calendar === 'work').map((u) => u.task_id);
    expect(planned).not.toContain(examPrepId('gone'));
    const sum = liveSummary({
      totalWorkMin: 0, tasks: [], atRisk: [{ id: examPrepId('gone'), title: 'x', dueDate: '2027-01-20', shortMin: 60 }], overdue: [], doneToday: [], missedBlocks: [], dueTomorrow: [], notes: [],
      skipped: [{ id: examPrepId('gone'), title: 'x', times: 3 }],
    }, snap);
    expect(sum.atRisk).toEqual([]);
    expect(sum.skipped).toEqual([]);
    // A skipped day ("cancelled") counts as gone too.
    expect(orphanReviewIds(snapshot([review('a')], { events: [{ ...kept, cancelled: true }] }))).toEqual([examPrepId('a')]);
  });
});

describe('overdue work', () => {
  it('keeps getting planned every day until it is done', () => {
    const late = task({ id: 'late', title: 'Problem set 3', course_id: 'econ', due_date: '2027-01-08', est_min: 240, difficulty: 3 });
    for (const d of ['2027-01-11', '2027-01-12', '2027-01-13']) {
      const r = run(snapshot([late]), d);
      expect(r.upserts.some((u) => u.task_id === 'late'), d).toBe(true);
      expect(r.plan.summary.overdue.map((o) => o.id)).toEqual(['late']);
    }
  });
});
