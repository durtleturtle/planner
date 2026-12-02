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

  it('spaces exam study every other day with a final review the day before', () => {
    const w = workWindow(
      task({ title: 'ECON 181 Midterm', type: 'exam', course_id: 'econ', due_date: '2027-02-10', difficulty: 3, dread: 1 }),
      600, 600, S, courses, '2027-01-25',
    );
    // Opens 10 days out (Sun Jan 31) for an average course; reviews on every other workday.
    expect(w.start).toBe('2027-02-01');
    expect(w.sessions).toEqual(['2027-02-01', '2027-02-03', '2027-02-05', '2027-02-09']);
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
    // Most of the work happens in the first half of its days.
    const first = minutesOn('e')[days[0]];
    expect(first).toBeGreaterThanOrEqual(120);
  });

  it('opens a dreaded task with a short "get started" block', () => {
    const t = task({ id: 'd', title: 'Cover letter', area_id: AREA_IDS.career, due_date: '2027-01-22', est_min: 180, difficulty: 3, dread: 4 });
    const { blocks } = simulate(snapshot([t]), '2027-01-11', '2027-01-21');
    const mine = blocks.filter((b) => b.task_id === 'd').sort((a, b) => a.date.localeCompare(b.date) || a.start_min! - b.start_min!);
    expect(mine[0].title).toMatch(/^Get started: /);
    expect(mine[0].end_min! - mine[0].start_min!).toBe(30);
    expect(mine.filter((b) => b.title.startsWith('Get started')).length).toBe(1);
  });

  it('splits a big paper into research, outline, draft and revise, in order', () => {
    const t = task({ id: 'p', title: 'Research paper', course_id: 'econ', due_date: '2027-02-12', est_min: 600, difficulty: 4, size: 'XL' });
    const { blocks } = simulate(snapshot([t]), '2027-01-11', '2027-02-11');
    const mine = blocks.filter((b) => b.task_id === 'p').sort((a, b) => a.date.localeCompare(b.date) || a.start_min! - b.start_min!);
    const stageOf = (b: CalEvent) => ['Research', 'Outline', 'Draft', 'Revise'].findIndex((n) => b.title.endsWith(`: ${n}`));
    const seq = mine.map(stageOf);
    expect(seq.every((x) => x >= 0)).toBe(true);
    for (let i = 1; i < seq.length; i++) expect(seq[i]).toBeGreaterThanOrEqual(seq[i - 1]);
    const lastDayOf = (k: number) => mine.filter((b) => stageOf(b) === k).map((b) => b.date).sort().pop()!;
    const firstDayOf = (k: number) => mine.filter((b) => stageOf(b) === k).map((b) => b.date).sort()[0];
    expect(firstDayOf(2) > lastDayOf(1)).toBe(true); // draft the day after the outline
    expect(firstDayOf(3) > lastDayOf(2)).toBe(true); // revise the day after the draft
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
    const personal = task({ id: 'g', title: 'Substack post', area_id: AREA_IDS.writing, due_date: '2027-02-05', est_min: 120, difficulty: 2 });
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
