import { describe, expect, it } from 'vitest';
import {
  addDays, DEFAULT_SETTINGS, difficultyPad, estimateTotal, perTaskDayCap, planDay, runwayMultiplier, workWindow,
  type CalEvent, type PlanResult, type Snapshot,
} from '../src/core/index';
import { AREA_IDS } from '../src/core/defaults';
import { COURSES, snapshot, task } from './fixtures';

const S = DEFAULT_SETTINGS;
const courses = new Map(COURSES.map((c) => [c.id, c]));

function run(snap: Snapshot, planDate: string): PlanResult {
  return planDay({ snap, planDate, now: { date: addDays(planDate, -1), minute: 22 * 60 }, generatedBy: 'cloud', generatedAt: 'x' });
}

/** Plan each night from `from` to `to`, doing every block, and record what happened. */
function simulate(snap: Snapshot, from: string, to: string) {
  const blocks: CalEvent[] = [];
  let s = snap;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const r = run(s, d);
    const work = r.upserts.filter((u) => u.calendar === 'work').map((u) => ({ ...u, done: true }));
    blocks.push(...work);
    s = { ...s, events: [...s.events, ...r.upserts.map((u) => ({ ...u, done: true }))] };
    // Tick a task off once its blocks add up to the whole estimate.
    s = {
      ...s,
      tasks: s.tasks.map((t) => {
        const did = blocks.filter((b) => b.task_id === t.id).reduce((a, b) => a + b.end_min! - b.start_min!, 0);
        return t.status !== 'done' && did >= estimateTotal(t, S, courses).minutes ? { ...t, status: 'done' as const } : t;
      }),
    };
  }
  const minutesOn = (taskId: string) => {
    const out: Record<string, number> = {};
    for (const b of blocks.filter((x) => x.task_id === taskId)) out[b.date] = (out[b.date] ?? 0) + b.end_min! - b.start_min!;
    return out;
  };
  return { blocks, minutesOn };
}

describe('formula pieces', () => {
  it('pads hard tasks and caps daily time by difficulty', () => {
    expect(difficultyPad(3, S)).toBe(1);
    expect(difficultyPad(5, S)).toBeCloseTo(1.16);
    expect([1, 3, 5].map((d) => perTaskDayCap(d, S))).toEqual([180, 150, 120]);
    expect(runwayMultiplier(3, 1, S)).toBe(1.5);
    expect(runwayMultiplier(5, 5, S)).toBe(3);
    expect(runwayMultiplier(1, 1, S)).toBe(1);
  });

  it('starts hard, dreaded work much earlier than easy work with the same deadline', () => {
    const base = { title: 'Essay', course_id: 'econ', due_date: '2027-02-05', size: 'L' as const };
    const easy = workWindow(task({ ...base, difficulty: 2, dread: 1 }), 400, 400, S, courses, '2027-01-11');
    const hard = workWindow(task({ ...base, difficulty: 5, dread: 5 }), 400, 400, S, courses, '2027-01-11');
    // Easy: finish 3 days early (Feb 2), 3 sessions x 1.25 runway = 4 workdays -> Jan 28.
    expect(easy.target).toBe('2027-02-02');
    expect(easy.start).toBe('2027-01-28');
    // Hard: finish 4 days early (Feb 1), 4 sessions x 3.0 runway = 12 workdays -> Jan 15.
    expect(hard.target).toBe('2027-02-01');
    expect(hard.start).toBe('2027-01-15');
  });

  it('gives exams three review sessions: the day before, and about 3 and 5 days out', () => {
    const exam = task({ title: 'ECON 181 Midterm', type: 'exam', course_id: 'econ', due_date: '2027-02-10', difficulty: 3, dread: 1 });
    const w = workWindow(exam, 270, 270, S, courses, '2027-01-25');
    // Wed exam: Tue (day before), then 2 days back is Sunday, so Friday, then Wednesday.
    expect(w.start).toBe('2027-02-03');
    expect(w.sessions).toEqual(['2027-02-03', '2027-02-05', '2027-02-09']);
    // Under 3.5 hours: two sessions.
    expect(workWindow(exam, 180, 180, S, courses, '2027-01-25').sessions).toEqual(['2027-02-05', '2027-02-09']);
    // Added late: only the days left.
    expect(workWindow(exam, 270, 270, S, courses, '2027-02-08').sessions).toEqual(['2027-02-09']);
  });

  it('gives quizzes two spaced sessions', () => {
    const w = workWindow(task({ title: 'Quiz 3', course_id: 'econ', due_date: '2027-02-12', difficulty: 2 }), 90, 90, S, courses, '2027-02-01');
    expect(w.sessions).toEqual(['2027-02-09', '2027-02-11']);
  });
});

describe('scheduling', () => {
  it('front-loads work and finishes well before the due date', () => {
    const t = task({ id: 'e', title: 'Essay 2', course_id: 'mgt', due_date: '2027-01-29', est_min: 300, difficulty: 3, size: 'L' });
    const { minutesOn } = simulate(snapshot([t]), '2027-01-11', '2027-01-28');
    const days = Object.keys(minutesOn('e')).sort();
    const total = Object.values(minutesOn('e')).reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual(375); // 300 x 1.25
    expect(days[days.length - 1] <= '2027-01-26').toBe(true); // done by finish-by (due - 3)
    // A 30-minute messy start comes first, then most of the work in the first half of its days.
    expect(minutesOn('e')[days[0]]).toBe(30);
    expect(minutesOn('e')[days[1]]).toBeGreaterThanOrEqual(120);
  });

  it('opens a dreaded task with a short "get started" block', () => {
    const t = task({ id: 'd', title: 'Cover letter', area_id: AREA_IDS.career, due_date: '2027-01-22', est_min: 180, difficulty: 3, dread: 4 });
    const { blocks } = simulate(snapshot([t]), '2027-01-11', '2027-01-21');
    const mine = blocks.filter((b) => b.task_id === 'd').sort((a, b) => a.date.localeCompare(b.date) || a.start_min! - b.start_min!);
    // The name stays short; "Get started" is in the notes.
    expect(mine[0].title).toBe('Cover letter');
    expect(mine[0].notes).toMatch(/^Get started: /);
    expect(mine[0].end_min! - mine[0].start_min!).toBe(30);
    expect(mine.filter((b) => (b.notes ?? '').startsWith('Get started')).length).toBe(1);
  });

  it('splits a big paper into messy start, rough draft, shape the argument and polish, in order', () => {
    const t = task({ id: 'p', title: 'Research paper', course_id: 'econ', due_date: '2027-02-12', est_min: 600, difficulty: 4, size: 'XL' });
    const { blocks } = simulate(snapshot([t]), '2027-01-11', '2027-02-11');
    const mine = blocks.filter((b) => b.task_id === 'p').sort((a, b) => a.date.localeCompare(b.date) || a.start_min! - b.start_min!);
    const names = ['Messy start', 'Rough draft (write as you read)', 'Shape the argument', 'Polish'];
    // Short names; the stage is the notes' first line.
    expect(mine.every((b) => b.title === 'ECON 181: Research paper')).toBe(true);
    const stageOf = (b: CalEvent) => names.indexOf((b.notes ?? '').split('\n')[0]);
    const seq = mine.map(stageOf);
    expect(seq.every((x) => x >= 0)).toBe(true);
    for (let i = 1; i < seq.length; i++) expect(seq[i]).toBeGreaterThanOrEqual(seq[i - 1]);
    const lastDayOf = (k: number) => mine.filter((b) => stageOf(b) === k).map((b) => b.date).sort().pop()!;
    const firstDayOf = (k: number) => mine.filter((b) => stageOf(b) === k).map((b) => b.date).sort()[0];
    // The messy start comes early: by 10 days before the due date, before the main work.
    expect(firstDayOf(0) <= '2027-02-02').toBe(true);
    expect(mine.filter((b) => stageOf(b) === 0).reduce((a, b) => a + b.end_min! - b.start_min!, 0)).toBe(30);
    expect(mine.find((b) => stageOf(b) === 0)!.notes).toMatch(/one source/);
    expect(firstDayOf(3) >= lastDayOf(2)).toBe(true); // polish after shaping
    expect(firstDayOf(1) >= lastDayOf(0)).toBe(true);
  });

  it('waits for a task it depends on', () => {
    const a = task({ id: 'a', title: 'Pick a topic and sources', course_id: 'hieu', due_date: '2027-01-20', est_min: 120, difficulty: 2 });
    const b = task({ id: 'b', title: 'Response essay', course_id: 'hieu', due_date: '2027-01-22', est_min: 120, difficulty: 3, after_id: 'a' });
    const { minutesOn } = simulate(snapshot([a, b]), '2027-01-11', '2027-01-21');
    const lastA = Object.keys(minutesOn('a')).sort().pop()!;
    const firstB = Object.keys(minutesOn('b')).sort()[0];
    expect(firstB > lastA).toBe(true);
  });

  it('puts school first but keeps a little protected personal time', () => {
    // Four problem sets that should be finished today fill the day...
    const school = Array.from({ length: 4 }, (_, i) =>
      task({ id: `s${i}`, title: `Problem set ${i}`, course_id: 'math', due_date: '2027-01-15', est_min: 150, difficulty: 3 }),
    );
    // ...but a big article whose window has opened still gets its protected slice.
    const personal = task({ id: 'g', title: 'Guardian article on housing', area_id: AREA_IDS.writing, due_date: '2027-01-25', est_min: 600, difficulty: 3, size: 'XL' });
    const r = run(snapshot([...school, personal]), '2027-01-12');
    const mins = (id: string) => r.upserts.filter((u) => u.task_id === id).reduce((a, u) => a + u.end_min! - u.start_min!, 0);
    expect(mins('g')).toBeGreaterThanOrEqual(30);
    expect(mins('g')).toBeLessThanOrEqual(60);
    expect(school.reduce((a, t) => a + mins(t.id), 0)).toBeGreaterThan(mins('g'));
  });

  it('gives up personal time when a school task is due within 2 days', () => {
    const school = task({ id: 's', title: 'Problem set 4', course_id: 'math', due_date: '2027-01-13', est_min: 300, difficulty: 3 });
    const personal = task({ id: 'g', title: 'Side writing', area_id: AREA_IDS.writing, due_date: '2027-02-05', est_min: 120, difficulty: 2 });
    const r = run(snapshot([school, personal]), '2027-01-12');
    expect(r.upserts.filter((u) => u.task_id === 'g')).toHaveLength(0);
  });

  it('uses the evening before the weekend when a deadline needs it', () => {
    // Due Monday morning and more than a day's work: Friday goes past its usual
    // per-task limit (the evening overflow) before Saturday and Sunday are touched.
    const t = task({ id: 'x', title: 'Case brief', course_id: 'econ', due_date: '2027-01-18', due_min: 9 * 60, est_min: 480, difficulty: 3, size: 'S' });
    const r = run(snapshot([t]), '2027-01-15');
    const fri = r.upserts.filter((u) => u.task_id === 'x').reduce((a, u) => a + u.end_min! - u.start_min!, 0);
    expect(fri).toBeGreaterThan(perTaskDayCap(3, S));
  });
});

describe('weeks of the quarter', () => {
  it('numbers weeks from the first Monday of classes, with finals as week 11', async () => {
    const { termWeek, inChosenWeeks } = await import('../src/core/recurrence');
    const { DEFAULT_TERMS } = await import('../src/core/defaults');
    expect(termWeek(DEFAULT_TERMS, '2027-01-04')).toBe(1); // Mon, first day of winter classes
    expect(termWeek(DEFAULT_TERMS, '2027-01-10')).toBe(1); // that Sunday
    expect(termWeek(DEFAULT_TERMS, '2027-01-11')).toBe(2);
    expect(termWeek(DEFAULT_TERMS, '2027-03-12')).toBe(10); // last day of classes
    expect(termWeek(DEFAULT_TERMS, '2027-03-15')).toBe(11); // finals week
    expect(termWeek(DEFAULT_TERMS, '2027-03-25')).toBeNull(); // spring break
    expect(inChosenWeeks([2, 4], DEFAULT_TERMS, '2027-01-12')).toBe(true);
    expect(inChosenWeeks([2, 4], DEFAULT_TERMS, '2027-01-19')).toBe(false);
    expect(inChosenWeeks(null, DEFAULT_TERMS, '2027-01-19')).toBe(true);
  });

  it('only puts a club meeting on the calendar in its weeks', async () => {
    const { expand } = await import('../src/core/recurrence');
    const club = {
      id: 'club', name: 'Pre-law society', days: ['Wed' as const], start_min: 18 * 60, end_min: 19 * 60,
      calendar: 'club' as const, active: true, weeks: [2, 4, 6],
    };
    const snap = { ...snapshot([]), routines: [club] };
    const dates = expand(snap, '2027-01-04', '2027-03-20').filter((o) => o.routineId === 'club').map((o) => o.date);
    expect(dates).toEqual(['2027-01-13', '2027-01-27', '2027-02-10']);
  });

  it('marks holidays inside class weeks as no-class days, and drops the classes', async () => {
    const { expand, noClassDays } = await import('../src/core/recurrence');
    const snap = snapshot([]);
    const off = noClassDays(snap, '2027-01-04', '2027-03-12');
    expect(off.get('2027-01-18')).toMatch(/King/);
    expect(off.get('2027-02-15')).toMatch(/Presidents/);
    expect(off.has('2027-01-17')).toBe(false); // Sunday: not a class day anyway
    const classesMon = (d: string) => expand(snap, d, d).filter((o) => o.calendar === 'class').length;
    expect(classesMon('2027-01-18')).toBe(0);
    expect(classesMon('2027-01-11')).toBeGreaterThan(0);
  });
});

describe('remembering difficulty', () => {
  it('suggests the difficulty you usually give, most specific match first', async () => {
    const { suggestDifficulty } = await import('../src/core/estimate');
    const past = [
      task({ id: '1', title: 'PS 1', course_id: 'econ', type: 'assignment', difficulty: 4 }),
      task({ id: '2', title: 'PS 2', course_id: 'econ', type: 'assignment', difficulty: 5 }),
      task({ id: '3', title: 'PS 3', course_id: 'econ', type: 'assignment', difficulty: 4 }),
      task({ id: '4', title: 'Ch 1', course_id: 'econ', type: 'reading', difficulty: 2 }),
      task({ id: '5', title: 'Ch 1', course_id: 'hieu', type: 'reading', difficulty: 3 }),
      task({ id: '6', title: 'Ch 2', course_id: 'hieu', type: 'reading', difficulty: 3 }),
    ];
    expect(suggestDifficulty(past, { id: 'n', course_id: 'econ', type: 'assignment' })).toBe(4);
    expect(suggestDifficulty(past, { id: 'n', course_id: 'econ', type: 'reading' })).toBe(2);
    expect(suggestDifficulty(past, { id: 'n', course_id: 'mgt', type: 'reading' })).toBe(3); // same type
    expect(suggestDifficulty(past, { id: 'n', course_id: 'mgt', type: 'exam' })).toBeNull();
  });
});
