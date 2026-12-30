// The Dec 2026 scheduling upgrade: grade weight, hard/flexible deadlines, one sitting,
// "do next", small-task batching, daily slack and a lighter day after exams.
import { describe, expect, it } from 'vitest';
import { addDays, DEFAULT_SETTINGS, planDay, workWindow, type PlanResult, type Settings, type Snapshot, type Task } from '../src/core/index';
import { AREA_IDS, DEFAULT_AREAS } from '../src/core/defaults';
import { isFlexible } from '../src/core/planner';
import { COURSES, snapshot, task } from './fixtures';

const courses = new Map(COURSES.map((c) => [c.id, c]));
const MON = '2027-01-11';

function run(snap: Snapshot, planDate: string): PlanResult {
  return planDay({ snap, planDate, now: { date: addDays(planDate, -1), minute: 22 * 60 }, generatedBy: 'cloud', generatedAt: 'x' });
}
/** Fixture settings with some formula values changed. */
function withFormula(snap: Snapshot, f: Partial<Settings['formula']>): Snapshot {
  const data = snap.settings!.data as Settings;
  return { ...snap, settings: { id: 'settings', data: { ...data, formula: { ...data.formula, ...f } } } };
}
const work = (r: PlanResult) => r.upserts.filter((u) => u.calendar === 'work');

describe('grade weight', () => {
  it('a heavy task starts earlier than the same task worth little', () => {
    const base = { title: 'Problem set', course_id: 'econ', due_date: '2027-01-29', est_min: 600, difficulty: 3 as const };
    const heavy = workWindow(task({ ...base, weight: 30 }), 600, 600, DEFAULT_SETTINGS, courses, MON);
    const plain = workWindow(task({ ...base }), 600, 600, DEFAULT_SETTINGS, courses, MON);
    expect(heavy.start < plain.start).toBe(true);
    expect(heavy.target < plain.target).toBe(true); // one more finish-early day
  });

  it('between similar deadlines, the bigger share of the grade goes first', () => {
    const a = task({ id: 'light', title: 'Reading notes', course_id: 'econ', due_date: '2027-01-13', est_min: 120, difficulty: 3, weight: 2 });
    const b = task({ id: 'heavy', title: 'Lab report', course_id: 'econ', due_date: '2027-01-13', est_min: 120, difficulty: 3, weight: 25 });
    // (No extra finish-early day here, so both have the same finish-by date.)
    const blocks = work(run(withFormula(snapshot([a, b]), { weightLeadDays: 0 }), MON));
    const first = (id: string) => Math.min(...blocks.filter((u) => u.task_id === id).map((u) => u.start_min!));
    expect(first('heavy')).toBeLessThan(first('light'));
  });
});

describe('hard and flexible deadlines', () => {
  const areas = new Map(DEFAULT_AREAS.map((a) => [a.id, a]));
  it('personal tasks are flexible unless you say otherwise; class, project and work tasks are hard', () => {
    expect(isFlexible({ area_id: AREA_IDS.home }, areas)).toBe(true);
    expect(isFlexible({}, areas)).toBe(true);
    expect(isFlexible({ course_id: 'econ' }, areas)).toBe(false);
    expect(isFlexible({ area_id: AREA_IDS.career }, areas)).toBe(false);
    expect(isFlexible({ project_id: 'p1' }, areas)).toBe(false);
    expect(isFlexible({ area_id: AREA_IDS.home, deadline: 'hard' }, areas)).toBe(false);
    expect(isFlexible({ course_id: 'econ', deadline: 'flexible' }, areas)).toBe(true);
  });

  it('a passed flexible date is still in its slip days: planned, not ahead of everything', () => {
    const t = task({ title: 'Return library books', area_id: AREA_IDS.home, due_date: '2027-01-09', est_min: 60, difficulty: 1 });
    const w = workWindow(t, 60, 60, DEFAULT_SETTINGS, courses, MON, { flexible: true });
    expect(w).toMatchObject({ overdue: false, slipping: true, target: '2027-01-12' });
    expect(workWindow(t, 60, 60, DEFAULT_SETTINGS, courses, '2027-01-13', { flexible: true }).overdue).toBe(true);
  });

  it('when time runs short a hard deadline takes evening time; a flexible one slips a few days instead', () => {
    const due = '2027-01-12';
    const big = (deadline: Task['deadline']) =>
      task({ id: 'big', title: 'Clear out the garage', area_id: AREA_IDS.home, due_date: due, est_min: 600, difficulty: 2, deadline });
    const hard = run(snapshot([big('hard')]), MON);
    const flex = run(snapshot([big('flexible')]), MON);
    // Monday: the hard one is given its evening hours too; the flexible one only daytime.
    expect(hard.debug.demand.big).toBeGreaterThan(flex.debug.demand.big);
    expect(hard.plan.summary.slipped ?? []).toEqual([]);
    expect(flex.plan.summary.slipped?.[0]).toMatchObject({ id: 'big', dueDate: due });
    expect(flex.plan.summary.slipped![0].until > due).toBe(true);
    expect(flex.plan.summary.slipped![0].until <= addDays(due, 3)).toBe(true);
  });
});

describe('one sitting', () => {
  it('a timed assignment longer than the usual 2-hour block stays one block', () => {
    const t = task({ id: 'th', title: 'Timed problem set', course_id: 'econ', type: 'assignment', due_date: '2027-01-12', est_min: 100, difficulty: 4, one_sitting: true });
    const mine = work(run(snapshot([t]), MON)).filter((u) => u.task_id === 'th');
    expect(mine).toHaveLength(1);
    expect(mine[0].end_min! - mine[0].start_min!).toBeGreaterThan(120);
  });
});

describe('do next', () => {
  it('goes today and first, even with a far-off due date', () => {
    const later = task({ id: 'n', title: 'Read for seminar', course_id: 'hieu', due_date: '2027-02-05', est_min: 60, difficulty: 2, next_rank: 1 });
    const soon = task({ id: 's', title: 'Problem set', course_id: 'econ', due_date: '2027-01-12', est_min: 60, difficulty: 2 });
    const blocks = work(run(snapshot([later, soon]), MON));
    expect(blocks.some((u) => u.task_id === 'n')).toBe(true);
    const first = (id: string) => Math.min(...blocks.filter((u) => u.task_id === id).map((u) => u.start_min!));
    expect(first('n')).toBeLessThanOrEqual(first('s'));
  });
});

describe('day shaping', () => {
  it('small tasks go back to back', () => {
    const smalls = ['Email TA', 'Fill in form', 'Check portal'].map((title, i) =>
      task({ id: `q${i}`, title, area_id: AREA_IDS.home, type: 'task', due_date: '2027-01-11', est_min: 15, difficulty: 1 }));
    const snap = withFormula(snapshot(smalls), { batchSmallMin: 20 });
    const blocks = work(run(snap, MON)).filter((u) => u.task_id?.startsWith('q')).sort((a, b) => a.start_min! - b.start_min!);
    expect(blocks).toHaveLength(3);
    expect(blocks[1].start_min).toBe(blocks[0].end_min);
    expect(blocks[2].start_min).toBe(blocks[1].end_min);
    expect(blocks[0].notes).toMatch(/Quick tasks/);
  });

  it('daily slack keeps part of each weekday free', () => {
    const t = task({ title: 'Essay', course_id: 'econ', due_date: '2027-02-12', est_min: 300, difficulty: 3 });
    const off = run(snapshot([t]), MON).debug.capacity;
    const on = run(withFormula(snapshot([t]), { slackPct: 20 }), MON).debug.capacity;
    const day = '2027-01-13';
    expect(on[day]).toBeLessThan(off[day]);
    expect(Math.round(off[day] - on[day])).toBe(Math.round((off[day] * 0.2) / 5) * 5);
  });

  it('the day after an exam has a lower limit', () => {
    const exam = task({ title: 'ECON 181 Midterm', course_id: 'econ', type: 'exam', due_date: '2027-01-12', est_min: 240 });
    const off = run(snapshot([exam]), MON).debug.capacity;
    const on = run(withFormula(snapshot([exam]), { afterExamPct: 50 }), MON).debug.capacity;
    expect(on['2027-01-13']).toBeLessThan(off['2027-01-13']);
    expect(on['2027-01-14']).toBe(off['2027-01-14']);
  });
});

describe('evening check-in, timer and look-ahead', () => {
  const block = (p: Partial<import('../src/core/index').CalEvent>) => ({
    id: p.id ?? 'b', title: 'ECON 181: Problem set', calendar: 'work' as const, date: MON, start_min: 14 * 60, end_min: 15 * 60,
    source: 'planner' as const, task_id: 'ps', done: false, ...p,
  });

  it('lists unticked blocks that are over, and everything once check-in time comes', async () => {
    const { checkInBlocks, checkInMessage } = await import('../src/core/notify');
    const snap = snapshot([], {
      events: [block({ id: 'a' }), block({ id: 'b', start_min: 19 * 60 + 30, end_min: 20 * 60 + 30 }), block({ id: 'c', done: true }), block({ id: 'later', start_min: 21 * 60, end_min: 21 * 60 + 45 })],
    });
    expect(checkInBlocks(snap, MON, 16 * 60).map((e) => e.id)).toEqual(['a']);
    expect(checkInBlocks(snap, MON, 20 * 60).map((e) => e.id)).toEqual(['a', 'b']); // not the one still to come
    expect(checkInMessage(snap, MON, 20 * 60)?.body).toMatch(/2 blocks not ticked/);
    expect(checkInMessage(snapshot([]), MON, 20 * 60)).toBeNull();
  });

  it('"Partly" and timed minutes count as work done, ticked or not', () => {
    const t = task({ id: 'ps', title: 'Problem set', course_id: 'econ', due_date: '2027-01-15', est_min: 240, difficulty: 3 });
    const day = '2027-01-12';
    const plain = run(snapshot([t]), day);
    const partly = run(snapshot([t], { events: [block({ done: true, actual_min: 30 })] }), day);
    const timed = run(snapshot([t], { events: [block({ done: false, actual_min: 45 })] }), day);
    const left = (r: PlanResult) => r.plan.summary.tasks.find((x) => x.id === 'ps')!.remainingAfter + (r.debug.demand.ps ?? 0);
    expect(left(plain) - left(partly)).toBe(30);
    expect(left(plain) - left(timed)).toBe(45);
  });

  it('a finished task you timed teaches the estimates like a "took longer" rating', async () => {
    const { learnedMultipliers, timedRatio } = await import('../src/core/estimate');
    expect(timedRatio({ timed_min: 150, est_min: 100 })).toBe(1.5);
    expect(timedRatio({ timed_min: 30, est_min: 100 })).toBeNull(); // timed less than half of it
    const done = (i: number, timed: number) => task({ id: `d${i}`, title: 'Reading', type: 'reading', status: 'done', est_min: 60, timed_min: timed, done_at: `2027-01-0${i}T10:00:00Z` });
    expect(learnedMultipliers([done(1, 90), done(2, 90), done(3, 90)]).reading).toBeGreaterThan(1.2);
  });

  it('the week ahead names heavy days and what may not fit', async () => {
    const { weekAheadMessage } = await import('../src/core/notify');
    const m = weekAheadMessage(snapshot([task({ title: 'Essay', course_id: 'econ', due_date: '2027-01-15', est_min: 300, difficulty: 3 })]), { date: '2027-01-10', minute: 19 * 60 });
    expect(m.title).toBe('Your week ahead');
    expect(m.body).toMatch(/deadline/);
  });
});

describe('quick add', () => {
  it('reads share of the grade, flexible/hard and one sitting', async () => {
    const { parseQuickAdd } = await import('../src/core/index');
    const p = parseQuickAdd('ECON 181 take-home 1sit 25% hard due fri', { today: MON, courses: COURSES, areas: DEFAULT_AREAS });
    expect(p).toMatchObject({ weight: 25, deadline: 'hard', one_sitting: true, course_id: 'econ' });
    expect(parseQuickAdd('call bank flex tomorrow', { today: MON, courses: COURSES, areas: DEFAULT_AREAS }).deadline).toBe('flexible');
  });
});
