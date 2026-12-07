import { describe, expect, it } from 'vitest';
import {
  addDays, classify, DEFAULT_SETTINGS, estimateTotal, expand, fmtTime, planDay, type CalEvent, type PlanResult,
  type Snapshot,
} from '../src/core/index';
import { COURSES, snapshot, task } from './fixtures';

const S = DEFAULT_SETTINGS;
const courses = new Map(COURSES.map((c) => [c.id, c]));

function run(snap: Snapshot, planDate: string, nowDate = addDays(planDate, -1), nowMin = 22 * 60): PlanResult {
  return planDay({ snap, planDate, now: { date: nowDate, minute: nowMin }, generatedBy: 'cloud', generatedAt: 'x' });
}

/** Checks every plan must pass. */
function checkInvariants(snap: Snapshot, r: PlanResult, planDate: string) {
  const fixed = expand(snap, planDate, planDate).filter((o) => o.source !== 'planner' && o.start_min != null);
  const work = r.upserts.filter((u) => u.calendar === 'work');
  const all = [...r.upserts];
  for (const b of all) {
    expect(b.date).toBe(planDate);
    expect(b.start_min!).toBeGreaterThanOrEqual(S.dayStart - (b.calendar === 'meal' ? 0 : 0));
    expect(b.end_min!).toBeLessThanOrEqual(S.hardEnd);
    expect(b.end_min! - b.start_min!).toBeGreaterThan(0);
    for (const f of fixed) {
      const overlap = b.start_min! < f.end_min! && f.start_min! < b.end_min!;
      if (overlap) throw new Error(`${b.title} ${fmtTime(b.start_min!)} overlaps ${f.title} ${fmtTime(f.start_min!)}`);
    }
  }
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      const overlap = a.start_min! < b.end_min! && b.start_min! < a.end_min!;
      if (overlap) throw new Error(`${a.title} overlaps ${b.title}`);
    }
  for (const w of work) expect(w.end_min! - w.start_min!).toBeLessThanOrEqual(S.maxBlockMin);
}

const show = (r: PlanResult) =>
  r.upserts
    .slice()
    .sort((a, b) => a.start_min! - b.start_min!)
    .map((u) => `${fmtTime(u.start_min!)}-${fmtTime(u.end_min!)} ${u.title}`)
    .join('\n');

describe('estimates', () => {
  it('classifies titles the way you write them', () => {
    expect(classify({ title: 'Essay #5 – response to Bill Gates', type: 'assignment' })).toBe('short');
    expect(classify({ title: 'Final Draft', type: 'assignment' })).toBe('paper');
    expect(classify({ title: 'Submit the UCCS final application', type: 'task' })).toBe('admin');
    expect(classify({ title: 'ECON 181 Final', type: 'exam' })).toBe('exam');
    expect(classify({ title: 'Midterm 1', type: 'assignment' })).toBe('midterm');
    expect(classify({ title: 'Homework 9', type: 'assignment' })).toBe('pset');
    expect(classify({ title: 'Week 10 Quiz', type: 'quiz' })).toBe('quiz');
    expect(classify({ title: 'Gibbon ch. 4-5', type: 'reading', pages: 40 })).toBe('reading');
    expect(classify({ title: 'Discussion post 3', type: 'assignment' })).toBe('paragraph');
    expect(classify({ title: 'Housing story for the Guardian', type: 'writing' })).toBe('article');
    expect(classify({ title: 'Debate H', type: 'assignment' })).toBe('presentation');
  });

  it('scales by course workload, size and the 25% overrun', () => {
    const pset = estimateTotal(task({ title: 'Homework 2', course_id: 'math' }), S, courses);
    // 120 min x 1.4 heavy x 1.25 overrun x 1.08 (difficulty 4) = 226.8 -> 225
    expect(pset.minutes).toBe(225);
    const reading = estimateTotal(task({ title: 'Reading', type: 'reading', pages: 40, course_id: 'hieu' }), S, courses);
    // 40/32*60 = 75 x 0.75 light x 1.25 = 70.3 -> 70
    expect(reading.minutes).toBe(70);
    const mine = estimateTotal(task({ title: 'Anything', est_min: 60 }), S, courses);
    expect(mine.minutes).toBe(75);
    expect(mine.source).toBe('yours');
    const finalHeavy = estimateTotal(task({ title: 'MATH 10C Final', type: 'exam', course_id: 'math' }), S, courses);
    expect(finalHeavy.minutes).toBe(300); // a set 5 h of review for a heavy course, no padding
    expect(estimateTotal(task({ title: 'Quiz 2', course_id: 'math' }), S, courses).minutes).toBe(120);
  });

  it('learns from Took ratings', () => {
    const done = Array.from({ length: 4 }, (_, i) =>
      task({ title: `Homework ${i}`, status: 'done', took: 'more', done_at: `2027-01-0${i + 1}T20:00:00Z`, course_id: 'econ' }),
    );
    const snap = snapshot(done);
    const r = run({ ...snap, tasks: [...done, task({ id: 'hw', title: 'Homework 5', course_id: 'econ', due_date: '2027-01-15' })] }, '2027-01-11');
    // 4 "more" ratings: (3 + 4*1.3)/7 = 1.171 -> 120 x 1.25 x 1.171 x 1.08 (difficulty 4) = 189.8 -> 190
    expect(r.taskUpdates.find((u) => u.id === 'hw')!.predicted_min).toBe(190);
  });
});

describe('calendar expansion', () => {
  it('generates lectures only in term, skipping holidays and finals week', () => {
    const snap = snapshot([]);
    const occ = expand(snap, '2027-01-11', '2027-01-22');
    const econ = occ.filter((o) => o.title === 'ECON 181 Lecture').map((o) => o.date);
    expect(econ).toEqual(['2027-01-12', '2027-01-14', '2027-01-19', '2027-01-21']);
    const math = occ.filter((o) => o.title === 'MATH 10C Lecture').map((o) => o.date);
    expect(math).not.toContain('2027-01-18'); // MLK Day
    const finals = expand(snap, '2027-03-13', '2027-03-20').filter((o) => o.source === 'class');
    expect(finals).toHaveLength(0);
    const winterBreak = expand(snap, '2026-12-28', '2027-01-03').filter((o) => o.source === 'class');
    expect(winterBreak).toHaveLength(0);
  });

  it('applies a one-off change to a single occurrence', () => {
    const ov: CalEvent = {
      id: 'ov', title: 'ECON 181 Lecture (Zoom)', calendar: 'class', date: '2027-01-12', source: 'override',
      source_key: 'class:m-econ:2027-01-12', start_min: 570, end_min: 650, location: 'Zoom',
    };
    const cancel: CalEvent = {
      id: 'cx', title: '', calendar: 'club', date: '2027-01-11', source: 'override',
      source_key: 'routine:' + snapshot([]).routines.find((r) => r.name.startsWith('Guardian'))!.id + ':2027-01-11', cancelled: true,
    };
    const snap = snapshot([], { events: [ov, cancel] });
    const occ = expand(snap, '2027-01-11', '2027-01-12');
    expect(occ.find((o) => o.key === 'class:m-econ:2027-01-12')!.location).toBe('Zoom');
    expect(occ.find((o) => o.title.startsWith('Guardian'))).toBeUndefined();
  });
});

describe('planning a weekday', () => {
  const tasks = [
    task({ id: 'paper', title: 'Final paper', course_id: 'econ', due_date: '2027-01-22', size: 'XL', pages: 8 }),
    task({ id: 'hw', title: 'Homework 2', course_id: 'math', due_date: '2027-01-15' }),
    task({ id: 'essay', title: 'Essay 1: response to reading', course_id: 'mgt', due_date: '2027-01-13' }),
    task({ id: 'read', title: 'Reading ch. 1-3', type: 'reading', pages: 45, course_id: 'hieu', due_date: '2027-01-12' }),
    task({ id: 'enroll', title: 'Enroll for the February LSAT', type: 'task', due_date: '2027-01-20' }),
  ];
  const snap = snapshot(tasks);
  const r = run(snap, '2027-01-11');

  it('respects classes, routines, meals and hours', () => {
    checkInvariants(snap, r, '2027-01-11');
    console.log('Mon Jan 11\n' + show(r));
  });

  it('places lunch and dinner inside their windows', () => {
    const meals = r.upserts.filter((u) => u.calendar === 'meal');
    expect(meals.map((m) => m.title).sort()).toEqual(['Dinner', 'Lunch']);
    const lunch = meals.find((m) => m.title === 'Lunch')!;
    expect(lunch.start_min!).toBeGreaterThanOrEqual(11 * 60 + 30);
    expect(lunch.end_min!).toBeLessThanOrEqual(14 * 60);
  });

  it('keeps hard work out of the morning and stays under the daily limit', () => {
    const work = r.upserts.filter((u) => u.calendar === 'work');
    const total = work.reduce((s, w) => s + w.end_min! - w.start_min!, 0);
    // The daily limit, plus any overtime the look-ahead gave a deadline (never past the soft end here).
    expect(total).toBeLessThanOrEqual(r.debug.capacity['2027-01-11']);
    for (const w of work) {
      if (['paper', 'hw', 'essay'].includes(w.task_id!)) expect(w.start_min!).toBeGreaterThanOrEqual(12 * 60);
      expect(w.end_min!).toBeLessThanOrEqual(S.softEnd);
    }
    const distinctBig = new Set(work.filter((w) => w.end_min! - w.start_min! > 45).map((w) => w.task_id));
    expect(distinctBig.size).toBeLessThanOrEqual(3);
  });

  it('does the reading due tomorrow and starts the essay early', () => {
    const ids = new Set(r.upserts.map((u) => u.task_id));
    expect(ids.has('read')).toBe(true);
    expect(r.plan.summary.atRisk).toHaveLength(0);
  });

  it('splits the big paper into sessions over several days', () => {
    const paperToday = r.upserts.filter((u) => u.task_id === 'paper').reduce((s, w) => s + w.end_min! - w.start_min!, 0);
    const paperTotal = r.taskUpdates.find((u) => u.id === 'paper')!.predicted_min!;
    expect(paperTotal).toBeGreaterThan(600);
    expect(paperToday).toBeLessThan(paperTotal);
  });

  it('is stable: running twice gives the same rows', () => {
    const again = run(snap, '2027-01-11');
    expect(again.upserts.map((u) => [u.id, u.start_min])).toEqual(r.upserts.map((u) => [u.id, u.start_min]));
  });
});

describe('review of the day', () => {
  it('counts blocks you marked done and re-plans only what is left', () => {
    const t1 = task({ id: 'p', title: 'Research paper', course_id: 'econ', due_date: '2027-01-25', est_min: 400 });
    const doneBlock: CalEvent = {
      id: 'b1', title: 'Research paper', calendar: 'work', date: '2027-01-11', start_min: 780, end_min: 900,
      source: 'planner', task_id: 'p', plan_date: '2027-01-11', done: true,
    };
    const missed: CalEvent = { ...doneBlock, id: 'b2', start_min: 930, end_min: 990, done: false };
    const snap = snapshot([t1], { events: [doneBlock, missed] });
    const r = run(snap, '2027-01-12', '2027-01-11');
    checkInvariants(snap, r, '2027-01-12');
    // 400 x 1.25 x 1.16 (difficulty 5) = 580 total, 120 done -> 460 left
    const row = r.plan.summary.tasks.find((x) => x.id === 'p')!;
    expect(row.remainingAfter + row.minutes).toBe(460);
    expect(r.plan.summary.missedBlocks).toHaveLength(1);
  });

  it('uses your Progress % instead when you set it', () => {
    const t1 = task({ id: 'p', title: 'Research paper', course_id: 'econ', due_date: '2027-01-25', est_min: 400, progress: 50 });
    const r = run(snapshot([t1]), '2027-01-12');
    const row = r.plan.summary.tasks.find((x) => x.id === 'p')!;
    // 580 total, half done
    expect(row.minutes + row.remainingAfter).toBe(290);
  });
});

describe('weekends and deadlines', () => {
  it('leaves a weekend empty when nothing needs it', () => {
    const snap = snapshot([task({ title: 'Homework 3', course_id: 'math', due_date: '2027-01-22' })]);
    const r = run(snap, '2027-01-16');
    expect(r.upserts.filter((u) => u.calendar === 'work')).toHaveLength(0);
  });

  it('uses the weekend when a big deadline would otherwise be missed', () => {
    // Paper due Tuesday that needs ~10 hours; only Monday is left as a weekday before the target.
    const snap = snapshot([task({ id: 'big', title: 'Final paper', course_id: 'econ', due_date: '2027-01-19', est_min: 480 })]);
    const r = run(snap, '2027-01-16');
    checkInvariants(snap, r, '2027-01-16');
    expect(r.upserts.filter((u) => u.task_id === 'big').length).toBeGreaterThan(0);
  });

  it('gives a final three review sessions in the days before', () => {
    // The weekend before the exam needs more than 3 hours a day: you've said yes to it.
    const ok = { id: 'settings', data: { ...DEFAULT_SETTINGS, weekendOk: ['2027-03-13', '2027-03-14'] } };
    const snap = snapshot([task({ id: 'fin', title: 'MATH 10C Final', type: 'exam', course_id: 'math', due_date: '2027-03-15', due_min: 8 * 60 })], { settings: ok });
    const perDay: number[] = [];
    let s2 = snap;
    for (let d = '2027-03-08'; d <= '2027-03-14'; d = addDays(d, 1)) {
      const r = run(s2, d);
      checkInvariants(s2, r, d);
      const m = r.upserts.filter((u) => u.task_id === 'fin').reduce((a, w) => a + w.end_min! - w.start_min!, 0);
      perDay.push(m);
      // Pretend you did it all.
      s2 = { ...s2, events: [...s2.events, ...r.upserts.map((u) => ({ ...u, done: true }))] };
    }
    console.log('Final exam study minutes, Mar 8-14:', perDay.join(', '));
    // Mon exam, Sunday kept free: Tue, Thu and Sat, 5 hours in all.
    expect(perDay.map((m) => m > 0)).toEqual([false, true, false, true, false, true, false]);
    expect(perDay.reduce((a, b) => a + b, 0)).toBe(300);
  });

  it('asks before the weekend before an exam goes past 3 hours a day', () => {
    // You've set 10 hours of review and done none of it by Friday: Sunday would need more than 3 hours.
    const snap = snapshot([task({ id: 'fin', title: 'MATH 10C Final', type: 'exam', course_id: 'math', due_date: '2027-03-15', due_min: 8 * 60, est_min: 600 })]);
    const r = run(snap, '2027-03-12');
    expect(r.plan.summary.weekendAsk!.map((a) => a.date)).toContain('2027-03-14');
  });

  it('flags work that cannot fit before its deadline', () => {
    const snap = snapshot([task({ id: 'x', title: 'Huge project', course_id: 'econ', due_date: '2027-01-12', est_min: 1000 })]);
    const r = run(snap, '2027-01-11');
    checkInvariants(snap, r, '2027-01-11');
    expect(r.plan.summary.atRisk.map((a) => a.id)).toContain('x');
  });
});

describe('commitments', () => {
  it('fits a standing commitment into leftover time at the preferred time of day', () => {
    const snap = snapshot([], {
      commitments: [{
        id: 'lsat', name: 'LSAT prep', hours_per_week: 5, max_per_day_min: 60, days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        preferred: 'afternoon', active: true, difficulty: 4,
      }],
    });
    const r = run(snap, '2027-01-11');
    checkInvariants(snap, r, '2027-01-11');
    const b = r.upserts.filter((u) => u.title.startsWith('LSAT prep'));
    expect(b.reduce((a, w) => a + w.end_min! - w.start_min!, 0)).toBe(60);
    expect(b[0].start_min!).toBeGreaterThanOrEqual(12 * 60);
  });
});

describe('two things to finish today', () => {
  it('gives the sooner deadline the good time, and the other one the evening', () => {
    const tasks = [
      task({ id: 'ps', title: 'Problem set 1', course_id: 'econ', due_date: '2027-01-12', difficulty: 3, est_min: 90 }),
      task({ id: 'essay2', title: 'Essay 1', course_id: 'hieu', due_date: '2027-01-15', difficulty: 4, est_min: 240 }),
    ];
    const r = run(snapshot(tasks), '2027-01-11');
    const ps = r.upserts.filter((u) => u.task_id === 'ps');
    expect(ps.reduce((a, b) => a + b.end_min! - b.start_min!, 0)).toBeGreaterThanOrEqual(90);
    expect(ps[0].start_min!).toBeGreaterThanOrEqual(12 * 60);
    expect(ps[0].end_min!).toBeLessThanOrEqual(S.softEnd);
    expect(r.plan.summary.atRisk).toHaveLength(0);
    for (const u of r.upserts) expect(u.end_min!).toBeLessThanOrEqual(S.hardEnd);
  });
});

describe('default due time', () => {
  it('a due date with no time means 23:59 that day, so the day itself can still be used', () => {
    // Due Tuesday, no time; planning Tuesday: it gets time that day.
    const r = run(snapshot([task({ id: 'ps', title: 'Problem set 2', course_id: 'math', due_date: '2027-01-12', difficulty: 2, est_min: 60 })]), '2027-01-12');
    expect(r.upserts.some((u) => u.task_id === 'ps')).toBe(true);
    expect(r.plan.summary.atRisk).toEqual([]);
    // With a morning due time instead, Tuesday afternoon is too late.
    const early = run(snapshot([task({ id: 'ps', title: 'Problem set 2', course_id: 'math', due_date: '2027-01-12', due_min: 9 * 60, difficulty: 2, est_min: 60 })]), '2027-01-12');
    expect(early.upserts.filter((u) => u.task_id === 'ps').every((u) => (u.end_min ?? 0) <= 9 * 60)).toBe(true);
  });
});

describe('the 4-week look-ahead', () => {
  it("doesn't flag work that can't start until after it, or is due after it", () => {
    const later = task({ id: 'later', title: 'Follow up with firms', due_date: '2027-02-26', start_date: '2027-02-24', est_min: 60, difficulty: 2 });
    const longOne = task({ id: 'long', title: 'Big research memo', due_date: '2027-03-05', est_min: 40 * 60, difficulty: 3 });
    const r = run(snapshot([later, longOne]), '2027-01-12');
    expect(r.plan.summary.atRisk).toEqual([]);
  });
});
