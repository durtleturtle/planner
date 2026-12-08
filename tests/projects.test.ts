import { describe, expect, it } from 'vitest';
import {
  addDays, isWeekend, planDay, type CalEvent, type Commitment, type Course, type CourseMeeting, type Snapshot,
} from '../src/core/index';
import { isSchoolTask } from '../src/core/planner';
import { AREA_IDS, DEFAULT_AREAS, DEFAULT_SETTINGS } from '../src/core/defaults';
import { snapshot, task } from './fixtures';

const t = (h: number, m = 0) => h * 60 + m;
const courses: Course[] = [
  { id: 'e100', code: 'ECON 120', term: 'Winter 2027', workload: 'Heavy' },
  { id: 'e110', code: 'ECON 130', term: 'Winter 2027', workload: 'Heavy' },
  { id: 'hito', code: 'HIST 150', term: 'Winter 2027', workload: 'Average' },
  { id: 'mgt', code: 'MGMT 140', term: 'Winter 2027', workload: 'Light' },
];
const m = (id: string, course_id: string, days: CourseMeeting['days'], st: number, en: number): CourseMeeting =>
  ({ id, course_id, kind: 'Lecture', days, start_min: st, end_min: en });
const meetings = [
  m('1', 'e100', ['Tue', 'Thu'], t(8), t(9, 20)), m('2', 'e100', ['Tue'], t(17), t(17, 50)),
  m('3', 'mgt', ['Tue', 'Thu'], t(9, 30), t(10, 50)), m('4', 'e110', ['Tue', 'Thu'], t(12, 30), t(13, 50)),
  m('5', 'e110', ['Tue'], t(18), t(18, 50)), m('7', 'hito', ['Mon'], t(13), t(15, 50)),
];
const projects: Commitment[] = [
  { id: 'thesis', name: 'Thesis', category: 'class', focus: 'drafting', hours_per_week: 4, days: [], preferred: 'afternoon', active: true, end_date: '2027-03-12' },
  { id: 'sub', name: 'Side project', category: 'personal', focus: 'drafting', hours_per_week: 2, days: [], preferred: 'any', active: true },
  { id: 'club', name: 'Club work', category: 'club', focus: 'mixed', hours_per_week: 2, days: [], preferred: 'any', active: true },
  { id: 'guardian', name: 'Guardian', category: 'class', focus: 'drafting', hours_per_week: 0, days: [], preferred: 'any', active: true },
];
const snap = (tasks = [] as ReturnType<typeof task>[], extra: Partial<Snapshot> = {}) =>
  snapshot(tasks, { courses, meetings, commitments: projects, ...extra });
const run = (s: Snapshot, d: string) =>
  planDay({ snap: s, planDate: d, now: { date: addDays(d, -1), minute: 22 * 60 }, generatedBy: 'cloud', generatedAt: 'x' });
const bigLoad = (total: number) => [1, 2, 3, 4].map((i) => task({
  id: 'x' + i, title: 'Big set ' + i, course_id: 'e100', due_date: '2027-01-18', due_min: 8 * 60, est_min: total / 4 / 1.4 / 1.25, difficulty: 3, size: 'S',
}));

/** Plan each night through the week, doing every block. */
function week(s0: Snapshot, from: string, to: string) {
  let s = s0;
  const blocks: CalEvent[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const r = run(s, d);
    const work = r.upserts.filter((u) => u.calendar === 'work').map((u) => ({ ...u, done: true }));
    blocks.push(...work);
    s = { ...s, events: [...s.events, ...r.upserts.map((u) => ({ ...u, done: true }))] };
  }
  const minutes = (prefix: string) => blocks.filter((b) => b.title.startsWith(prefix)).reduce((a, b) => a + b.end_min! - b.start_min!, 0);
  return { blocks, minutes };
}

describe('projects', () => {
  it('gives each project its weekly minimum on weekdays, never in the evening', () => {
    const { blocks, minutes } = week(snap(), '2027-01-10', '2027-01-16');
    expect(minutes('Thesis')).toBeGreaterThanOrEqual(240);
    expect(minutes('Side project')).toBeGreaterThanOrEqual(120);
    expect(minutes('Club work')).toBeGreaterThanOrEqual(120);
    for (const b of blocks) {
      expect(isWeekend(b.date)).toBe(false);
      expect(b.end_min!).toBeLessThanOrEqual(t(20)); // minimums stay out of 8–10 pm
    }
    // Drafting is hard work: none before noon.
    for (const b of blocks.filter((x) => x.title.startsWith('Thesis'))) expect(b.start_min!).toBeGreaterThanOrEqual(t(12));
  });

  it("counts a milestone's time toward the weekly minimum", () => {
    const ms = task({ id: 'ch2', title: 'Chapter 2 outline', project_id: 'thesis', due_date: '2027-01-15', est_min: 120, difficulty: 3 });
    const { minutes } = week(snap([ms]), '2027-01-10', '2027-01-16');
    const thesisTotal = minutes('Thesis');
    const milestone = minutes('Chapter 2 outline');
    expect(milestone).toBeGreaterThanOrEqual(150); // 120 x 1.25
    expect(thesisTotal + milestone).toBeGreaterThanOrEqual(240);
    expect(thesisTotal + milestone).toBeLessThan(240 + 150); // not the minimum on top of the milestone
  });

  it('raises the weekly pace when a total and deadline say you need more', () => {
    const behind = projects.map((p) => (p.id === 'thesis' ? { ...p, total_hours: 60 } : p));
    const r = run(snap([], { commitments: behind }), '2027-01-12');
    // 60 h over the 9 weeks to Mar 12 = 6 h 40 m/week, above the 4 h minimum.
    expect(r.plan.summary.projects!.find((p) => p.id === 'thesis')!.targetMin).toBe(405);
  });
});

describe('the crunch ladder', () => {
  const status = (load: number) =>
    Object.fromEntries(run(snap(bigLoad(load)), '2027-01-12').plan.summary.projects!.map((p) => [p.name, p.status]));

  it('normal weeks keep every minimum on weekdays', () => {
    expect(status(600)).toMatchObject({ Thesis: 'normal', 'Side project': 'normal', 'Club work': 'normal' });
  });
  // Class work due Friday: its overflow can't use the weekend, so it takes weeknight evenings.
  const midweek = (load: number) =>
    Object.fromEntries(run(snap(bigLoad(load).map((x) => ({ ...x, due_date: '2027-01-15' }))), '2027-01-12')
      .plan.summary.projects!.map((p) => [p.name, p.status]));
  it('a tight week gives way from the bottom of the order up; class-level work stays', () => {
    // Unranked, so personal and club go before class-level, alphabetically: Club work first.
    expect(midweek(900)).toMatchObject({ Thesis: 'normal', 'Side project': 'weekend', 'Club work': 'dropped' });
  });
  it('your priority order decides which minimum gives way first', () => {
    const ranked = (order: Record<string, number>) => Object.fromEntries(
      run(snap(bigLoad(900).map((x) => ({ ...x, due_date: '2027-01-15' })), {
        commitments: projects.map((p) => ({ ...p, priority: order[p.id] ?? null })),
      }), '2027-01-12').plan.summary.projects!.map((p) => [p.name, p.status]));
    expect(ranked({ thesis: 1, club: 2, sub: 3 })).toMatchObject({ Thesis: 'normal', 'Club work': 'weekend', 'Side project': 'dropped' });
    // Thesis last in the order: it gives way first (it can't move to the weekend, so it's skipped).
    expect(ranked({ sub: 1, club: 2, thesis: 3 })).toMatchObject({ Thesis: 'dropped' });
  });
  it('an overloaded week drops the minimums', () => {
    expect(midweek(1500)).toMatchObject({ Thesis: 'dropped', 'Side project': 'dropped', 'Club work': 'dropped' });
  });
  it('class work gets first claim on the weekend hours; personal minimums yield', () => {
    expect(status(1200)).toMatchObject({ Thesis: 'normal', 'Side project': 'dropped', 'Club work': 'dropped' });
  });
  it('never plans past 10 pm, however behind you are', () => {
    for (const load of [1500, 2600, 5000]) {
      const r = run(snap(bigLoad(load)), '2027-01-12');
      for (const u of r.upserts) expect(u.end_min ?? 0).toBeLessThanOrEqual(t(22));
    }
    expect(run(snap(bigLoad(9000)), '2027-01-15').plan.summary.atRisk.length).toBeGreaterThan(0);
  });
  it('never puts hard work before noon in a crunch unless allowed', () => {
    // Far more hard work than Wednesday afternoon can hold, due Thursday.
    const crunch = [1, 2, 3, 4, 5].map((i) =>
      task({ id: 'c' + i, title: 'Problem set ' + i, course_id: 'e100', due_date: '2027-01-14', est_min: 300, difficulty: 4 }));
    const r = run(snap(crunch), '2027-01-13');
    expect(r.upserts.filter((u) => u.calendar === 'work' && u.start_min! < t(12)).length).toBe(0);
    const allow = { id: 'settings', data: { ...DEFAULT_SETTINGS, crunchHardMorning: true } };
    const r2 = run(snap(crunch, { settings: allow }), '2027-01-13');
    expect(r2.upserts.filter((u) => u.calendar === 'work' && u.start_min! < t(12)).length).toBeGreaterThan(0);
  });
});

describe('other hiccups', () => {
  it("only warns when work can't be done by the real due date, not the finish-early date", () => {
    // Due Saturday; finish-by is earlier, but Thursday and Friday still have room.
    const tasks = [
      task({ id: 'g', title: 'Housing piece', project_id: 'guardian', due_date: '2027-01-16', est_min: 300, difficulty: 3, size: 'L' }),
      task({ id: 'p2', title: 'Problem set 2', course_id: 'e100', due_date: '2027-01-14', est_min: 360, difficulty: 4 }),
    ];
    const r = run(snap(tasks), '2027-01-13');
    expect(r.plan.summary.atRisk.find((a) => a.id === 'g')).toBeUndefined();
  });

  it('treats Guardian and Prospect tasks like class work', () => {
    const areas = new Map(DEFAULT_AREAS.map((a) => [a.id, a]));
    const pmap = new Map(projects.map((p) => [p.id, p]));
    expect(isSchoolTask({ project_id: 'guardian', area_id: AREA_IDS.writing }, areas, pmap)).toBe(true);
    expect(isSchoolTask({ project_id: 'sub', area_id: AREA_IDS.writing }, areas, pmap)).toBe(false);
  });

  it('plans no work on a day off', () => {
    const off = { id: 'settings', data: { ...DEFAULT_SETTINGS, daysOff: ['2027-01-12'] } };
    const r = run(snap(bigLoad(600), { settings: off }), '2027-01-12');
    expect(r.upserts.filter((u) => u.calendar === 'work')).toHaveLength(0);
    expect(r.upserts.some((u) => u.title === 'Lunch')).toBe(true); // meals stay
  });

  it('flags a task whose blocks keep getting skipped', () => {
    const ps = task({ id: 'ps', title: 'Problem set 3', course_id: 'e100', due_date: '2027-01-20', est_min: 120, difficulty: 3 });
    const missed = ['2027-01-11', '2027-01-12'].map((d, i): CalEvent => ({
      id: 'm' + i, title: 'ECON 120: Problem set 3', calendar: 'work', date: d, start_min: t(14), end_min: t(15),
      source: 'planner', task_id: 'ps', done: false,
    }));
    const r = run(snap([ps], { events: missed }), '2027-01-13');
    expect(r.plan.summary.skipped).toEqual([{ id: 'ps', title: 'Problem set 3', times: 2 }]);
  });
});

describe('article weeks', () => {
  const pausing = projects.map((p) => (p.id === 'sub' ? { ...p, pause_for_articles: true } : p));
  const draft = task({ id: 'gd', title: 'Guardian: research & write', project_id: 'guardian', due_date: '2027-01-15', est_min: 180, difficulty: 3, main_push: true });

  it("pauses projects set to pause in a week with an article's main push", () => {
    const { minutes } = week(snap([draft], { commitments: pausing }), '2027-01-10', '2027-01-16');
    expect(minutes('Side project')).toBe(0);
    expect(minutes('Club work')).toBeGreaterThan(0); // not set to pause
    expect(minutes('Guardian')).toBeGreaterThanOrEqual(180);
    const r = run(snap([draft], { commitments: pausing }), '2027-01-12');
    expect(r.plan.summary.projects!.find((p) => p.id === 'sub')!.status).toBe('paused');
  });

  it('the next week, with the draft done, the project is back', () => {
    const { minutes } = week(snap([{ ...draft, status: 'done' }], { commitments: pausing }), '2027-01-17', '2027-01-23');
    expect(minutes('Side project')).toBeGreaterThan(0);
  });

  it('a task that is not the main push does not pause anything', () => {
    const edits = { ...draft, id: 'ge', title: 'Guardian: edits', main_push: false, est_min: 40 };
    const { minutes } = week(snap([edits], { commitments: pausing }), '2027-01-10', '2027-01-16');
    expect(minutes('Side project')).toBeGreaterThan(0);
  });
});

describe('a daily habit (LSAT practice)', () => {
  it('gets one 30-minute light session every day, weekends included, in the morning', () => {
    const lsat: Commitment = {
      id: 'lsat', name: 'LSAT', category: 'personal', focus: 'practice', hours_per_week: 3.5, max_per_day_min: 30,
      days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], preferred: 'morning', active: true,
    };
    const blocks = week(snap([], { commitments: [...projects, lsat] }), '2027-01-10', '2027-01-16')
      .blocks.filter((b) => b.title.startsWith('LSAT'));
    const byDay = new Map<string, number>();
    for (const b of blocks) byDay.set(b.date, (byDay.get(b.date) ?? 0) + (b.end_min! - b.start_min!));
    expect([...byDay.keys()].sort()).toEqual(['2027-01-10', '2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-16']);
    expect([...byDay.values()].every((m) => m === 30)).toBe(true);
    // Mornings: before noon every day (between classes on Tue/Thu).
    expect(blocks.every((b) => b.start_min! < 12 * 60)).toBe(true);
  });
});

describe('priority order between projects', () => {
  const P = (id: string, name: string, priority: number): Commitment => ({ id, name, category: 'class', focus: 'mixed', hours_per_week: 0, days: [], preferred: 'afternoon', active: true, priority });
  const today = (a: number, b: number) => {
    const s = snapshot([
      task({ id: 'a', title: 'Task A', type: 'assignment', project_id: 'pa', due_date: '2027-01-29', est_min: 900, difficulty: 3 }),
      task({ id: 'b', title: 'Task B', type: 'assignment', project_id: 'pb', due_date: '2027-01-29', est_min: 900, difficulty: 3 }),
    ], { commitments: [P('pa', 'A', a), P('pb', 'B', b)] });
    const r = run(s, '2027-01-13');
    return Object.fromEntries(r.plan.summary.tasks.map((x) => [x.title, x.minutes]));
  };
  it('with the same deadline, the higher-priority project gets more of today', () => {
    const up = today(1, 4);
    expect(up['Task A']).toBeGreaterThan(up['Task B']);
    const down = today(4, 1);
    expect(down['Task B']).toBeGreaterThan(down['Task A']);
  });
  it('a tight deadline still beats priority', () => {
    const s = snapshot([
      task({ id: 'a', title: 'Task A', type: 'assignment', project_id: 'pa', due_date: '2027-01-29', est_min: 600, difficulty: 3 }),
      task({ id: 'b', title: 'Task B', type: 'assignment', project_id: 'pb', due_date: '2027-01-14', est_min: 300, difficulty: 3 }),
    ], { commitments: [P('pa', 'A', 1), P('pb', 'B', 5)] });
    const r = run(s, '2027-01-13');
    const m = Object.fromEntries(r.plan.summary.tasks.map((x) => [x.title, x.minutes]));
    expect(m['Task B']).toBeGreaterThan(m['Task A'] ?? 0);
  });
});

describe('missed daily-habit sessions', () => {
  it('show up in "keeps getting skipped" after two or more in the last two weeks', () => {
    const lsat: Commitment = { id: 'lsat', name: 'LSAT', category: 'class', focus: 'practice', hours_per_week: 3.5, max_per_day_min: 30,
      days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], preferred: 'morning', active: true };
    const block = (d: string, done: boolean) => ({ id: 'b' + d, title: 'LSAT: Practice', calendar: 'work', date: d, start_min: 480, end_min: 510,
      source: 'planner', source_key: `plan:${d}:p:lsat:2027-01-10:1`, plan_date: d, done } as never);
    const skipped = (events: never[]) => run(snapshot([], { commitments: [lsat], events }), '2027-01-14').plan.summary.skipped ?? [];
    expect(skipped([block('2027-01-11', false), block('2027-01-12', true)])).toEqual([]);
    expect(skipped([block('2027-01-11', false), block('2027-01-12', false), block('2027-01-13', true)]))
      .toEqual([{ id: 'lsat', title: 'LSAT', times: 2, habit: true }]);
  });
});

describe('re-planning today after finishing early', () => {
  const done = (id: string, st: number, en: number) => ({ id, title: 'Problem set 1', calendar: 'work', date: '2027-01-13', start_min: st, end_min: en,
    source: 'planner', source_key: `plan:2027-01-13:${id}:1`, task_id: 'old', plan_date: '2027-01-13', done: true } as never);
  const later = [1, 2, 3].map((i) => task({ id: 'l' + i, title: 'Reading ' + i, type: 'reading', course_id: 'e100', due_date: '2027-01-22', est_min: 240, difficulty: 2 }));
  const replan = (events: never[]) => planDay({ snap: snapshot(later, { events }), planDate: '2027-01-13', now: { date: '2027-01-13', minute: 13 * 60 }, generatedBy: 'device' })
    .upserts.filter((u) => u.calendar === 'work' && !u.done);
  const mins = (us: { start_min?: number | null; end_min?: number | null }[]) => us.reduce((a, u) => a + (u.end_min! - u.start_min!), 0);
  const cap = DEFAULT_SETTINGS.weekdayCapMin;
  it('work done in its own time (before now) counts toward the day limit', () => {
    expect(mins(replan([done('a', 7 * 60, 7 * 60 + cap)]))).toBe(0);
  });
  it('blocks ticked ahead of their time free their slot and their share: new work goes on top of them', () => {
    // The whole day's 4 hours, planned for this afternoon, all ticked by 13:00.
    const ahead = replan([done('b', 14 * 60, 16 * 60), done('c', 16 * 60 + 10, 18 * 60 + 10)]);
    expect(mins(ahead)).toBeGreaterThanOrEqual(180);
    expect(ahead.some((u) => u.start_min! < 16 * 60)).toBe(true);
  });
});
