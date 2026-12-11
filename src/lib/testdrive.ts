// The test drive: a separate practice copy of the planner with its own clock.
// Load a scenario (or a copy of your real planner), move the clock to tonight
// at 10 pm, and watch it plan, warn, re-plan and roll forward day by day.
// It has its own database and never syncs, so nothing here reaches your real
// planner, your other devices, the cloud or your notifications.

import type { Table } from 'dexie';
import { addDays, weekday } from '../core/dates';
import { withDefaults } from '../core/defaults';
import { nightMessage } from '../core/notify';
import { instantiate } from '../core/templates';
import type { CalEvent, Commitment, Course, CourseMeeting, ISODate, Task } from '../core/types';
import { runPlanner } from './autoplan';
import { appNow, setTestClock, testClock, type Clock } from './clock';
import { loadSnapshot } from './data';
import { db, getMeta, openRealDb, setMeta, TABLES } from './db';
import { patch, save } from './repo';
import { migratePlans, migratePriorityOrder, seedIfEmpty } from './seed';
import { resetUndo } from './undo';

export type Scenario = 'normal' | 'crunch' | 'weekend' | 'overdue' | 'article' | 'exams';

export const SCENARIOS: { id: Scenario; title: string; shows: string }[] = [
  { id: 'normal', title: 'A normal week', shows: 'How the formula spreads a problem set, a reading, a paper, a quiz and a midterm (spaced reviews) across the week, and an essay\'s early "Messy start".' },
  { id: 'crunch', title: 'Crunch: too much due', shows: '"Doesn\'t fit" with its fix buttons, a "Tight week" (project minimums moved or skipped), and evenings used.' },
  { id: 'weekend', title: 'Weekend over 3 hours', shows: 'Friday night: "OK to work more on the weekend?" Answer it, then re-plan or move to Saturday.' },
  { id: 'overdue', title: 'Overdue and skipped', shows: 'The Overdue card (Done / New date) and "Keeps getting skipped".' },
  { id: 'exams', title: 'Midterm and quiz on the calendar', shows: 'Two calendar events (a Wed midterm, a Fri quiz) turn into "Review:" tasks: 3 sessions before the midterm, two 1-hour ones before the quiz, the last each the day before.' },
  { id: 'article', title: 'Guardian article week', shows: 'A Guardian piece started Monday: the requests go first, and the side project and Paralegal practice pause.' },
];

/** The Monday of the first full week of winter classes (a fixed date, so scenarios always line up). */
const WEEK1 = '2027-01-11';

// Made-up classes for the sample planner (not anyone's real schedule).
const SAMPLE_COURSES: Course[] = [
  { id: 'td-econ', code: 'ECON 120', title: 'Intermediate Micro', term: 'Winter 2027', workload: 'Heavy', color: 'orange' },
  { id: 'td-hist', code: 'HIST 150', title: 'Legal History Seminar', term: 'Winter 2027', workload: 'Average', color: 'purple' },
  { id: 'td-mgmt', code: 'MGMT 140', title: 'Business Law', term: 'Winter 2027', workload: 'Light', color: 'teal' },
  { id: 'td-econ2', code: 'ECON 130', title: 'Applied Econometrics', term: 'Winter 2027', workload: 'Heavy', color: 'blue' },
] as Course[];
const m = (id: string, course_id: string, kind: CourseMeeting['kind'], days: CourseMeeting['days'], s: number, e: number, location: string): CourseMeeting =>
  ({ id, course_id, kind, days, start_min: s, end_min: e, location }) as CourseMeeting;
const SAMPLE_MEETINGS: CourseMeeting[] = [
  m('td-m1', 'td-econ', 'Lecture', ['Tue', 'Thu'], 480, 560, 'Hall A'),
  m('td-m2', 'td-mgmt', 'Lecture', ['Tue', 'Thu'], 570, 650, 'Hall B'),
  m('td-m3', 'td-econ2', 'Lecture', ['Tue', 'Thu'], 750, 830, 'Hall C'),
  m('td-m4', 'td-hist', 'Seminar', ['Mon'], 780, 950, 'Room 2'),
  m('td-m5', 'td-econ', 'Discussion', ['Tue'], 1020, 1070, 'Room 5'),
];
const proj = (id: string, name: string, extra: Partial<Commitment>): Commitment => ({
  id, name, category: 'personal', focus: 'mixed', hours_per_week: 0, max_per_day_min: 120, days: [], preferred: 'afternoon', active: true, ...extra,
});
const SAMPLE_PROJECTS: Commitment[] = [
  proj('td-thesis', 'Thesis', { category: 'class', focus: 'drafting', hours_per_week: 4, end_date: '2027-03-12' }),
  proj('td-lsat', 'LSAT', { category: 'class', focus: 'practice', hours_per_week: 3.5, max_per_day_min: 30, preferred: 'morning',
    days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] }),
  proj('td-side', 'Side project', { focus: 'drafting', hours_per_week: 2, preferred: 'any', pause_for_articles: true }),
  proj('td-guardian', 'Guardian', { category: 'class', focus: 'drafting', preferred: 'any' }),
  proj('td-prospect', 'Prospect Journal', { category: 'class', focus: 'editing', preferred: 'any' }),
];

/** Start over: an empty practice planner, either the sample student or a copy of your real planner. */
export async function resetTestDrive(base: 'sample' | 'mine'): Promise<void> {
  await db.transaction('rw', [...TABLES.map((t) => db[t]), db.meta], async () => {
    for (const t of TABLES) await db[t].clear();
    await db.meta.clear();
  });
  if (base === 'mine') {
    const real = openRealDb();
    try {
      for (const t of TABLES) {
        const rows = (await real[t].toArray()).filter((r) => !(r as { deleted?: boolean }).deleted);
        await (db[t] as unknown as Table<Record<string, unknown>, string>).bulkPut(rows.map((r) => ({ ...r, _dirty: 0 })));
      }
    } finally {
      real.close();
    }
    // Your real plans are for real dates; the practice clock starts fresh.
    await db.plans.clear();
    const planned = (await db.events.toArray()).filter((e) => e.source === 'planner').map((e) => e.id);
    await db.events.bulkDelete(planned);
  } else {
    await seedIfEmpty();
    await save('courses', SAMPLE_COURSES, true);
    await save('meetings', SAMPLE_MEETINGS, true);
    await save('commitments', SAMPLE_PROJECTS, true);
  }
  // Templates, article-week pauses and the paralegal portfolio, as in your real planner.
  await setMeta('migrated:plans-v1', false);
  await migratePlans();
  // The sample student gets your priority order; a copy of yours keeps your own.
  if (base === 'sample') await migratePriorityOrder();
  await setMeta('testdrive:base', base);
  resetUndo();
  setTestClock({ date: addDays(WEEK1, -1), minute: 21 * 60 });
}

const t = (h: number, min = 0) => h * 60 + min;
let n = 0;
const tid = () => `td-task-${Date.now().toString(36)}-${(n++).toString(36)}`;

/** The scenario's tasks, on whichever classes the practice planner has. */
async function scenarioTasks(sc: Scenario): Promise<{ tasks: Task[]; events: CalEvent[]; clock: Clock; plan: ISODate }> {
  const courses = (await db.courses.toArray()).filter((c) => !c.deleted);
  const c = (i: number) => courses.length ? courses[i % courses.length].id : null;
  const code = (i: number) => courses.length ? courses[i % courses.length].code : 'Class';
  const task = (x: Partial<Task> & { title: string }): Task => ({
    id: tid(), type: 'assignment', status: 'todo', difficulty: 3, ...x,
  }) as Task;
  const M = WEEK1;
  const normal = [
    task({ title: `${code(0)}: Problem set 1`, course_id: c(0), due_date: addDays(M, 3), due_min: t(23, 59), est_min: 120, difficulty: 3 }),
    task({ title: `${code(1)}: Read ch. 1–2`, type: 'reading', course_id: c(1), due_date: addDays(M, 2), due_min: t(9), pages: 40, difficulty: 2 }),
    task({ title: `${code(1)}: Response paper`, course_id: c(1), due_date: addDays(M, 4), pages: 3, difficulty: 3, dread: 3 }),
    task({ title: `${code(2)}: Quiz 1`, type: 'quiz', course_id: c(2), due_date: addDays(M, 4), due_min: t(10), difficulty: 2 }),
    task({ title: `${code(0)}: Midterm`, type: 'exam', course_id: c(0), due_date: addDays(M, 16), due_min: t(8), difficulty: 4 }),
    // A bigger essay: a short "Messy start" this week, the main writing later.
    task({ title: `${code(3)}: Policy essay`, course_id: c(3), due_date: addDays(M, 12), est_min: 300, difficulty: 3 }),
  ];
  switch (sc) {
    case 'normal':
      return { tasks: normal, events: [], clock: { date: addDays(M, -1), minute: t(21, 30) }, plan: M };
    case 'crunch':
      return {
        tasks: [
          ...normal,
          task({ title: `${code(3)}: Group project report`, course_id: c(3), due_date: addDays(M, 2), est_min: 480, difficulty: 4 }),
          task({ title: `${code(2)}: Case write-up`, course_id: c(2), due_date: addDays(M, 3), est_min: 300, difficulty: 4 }),
          task({ title: `${code(0)}: Problem set 2`, course_id: c(0), due_date: addDays(M, 2), est_min: 240, difficulty: 4 }),
        ],
        events: [],
        clock: { date: addDays(M, -1), minute: t(21, 30) },
        plan: M,
      };
    case 'weekend': {
      const mon = addDays(M, 7);
      return {
        tasks: [
          task({ title: `${code(1)}: Seminar paper`, course_id: c(1), due_date: mon, due_min: t(9), est_min: 360, difficulty: 4 }),
          task({ title: `${code(0)}: Problem set 3`, course_id: c(0), due_date: mon, due_min: t(9), est_min: 300, difficulty: 4 }),
          task({ title: `${code(3)}: Data assignment`, course_id: c(3), due_date: mon, due_min: t(9), est_min: 240, difficulty: 3 }),
        ],
        events: [],
        clock: { date: addDays(M, 4), minute: t(21, 30) },
        plan: addDays(M, 5),
      };
    }
    case 'overdue': {
      const read = task({ title: `${code(1)}: Read ch. 3`, type: 'reading', course_id: c(1), due_date: addDays(M, 6), pages: 35, difficulty: 2 });
      const missed = (d: ISODate, i: number): CalEvent => ({
        id: `td-missed-${i}`, title: read.title, calendar: 'work', date: d, start_min: t(14), end_min: t(15), task_id: read.id,
        source: 'planner', source_key: `plan:${d}:t:${read.id}:${i}`, plan_date: d, done: false,
      });
      return {
        tasks: [
          read,
          task({ title: `${code(2)}: Discussion post`, course_id: c(2), due_date: addDays(M, 1), est_min: 45, difficulty: 2 }),
          task({ title: `${code(0)}: Problem set 1`, course_id: c(0), due_date: addDays(M, 4), est_min: 120, difficulty: 3 }),
        ],
        events: [missed(M, 1), missed(addDays(M, 1), 2)],
        clock: { date: addDays(M, 2), minute: t(8) },
        plan: addDays(M, 2),
      };
    }
    case 'exams': {
      const exam = (id: string, title: string, date: ISODate, course: string | null): CalEvent => ({
        id, title, calendar: 'key', date, start_min: t(10), end_min: t(11, 20), source: 'manual', course_id: course,
      });
      return {
        tasks: [],
        events: [exam('td-ev-midterm', `${code(0)} Midterm`, addDays(M, 9), c(0)), exam('td-ev-quiz', `${code(1)} Quiz 1`, addDays(M, 11), c(1))],
        clock: { date: addDays(M, 1), minute: t(21, 30) },
        plan: addDays(M, 2),
      };
    }
    case 'article': {
      const guardian = (await db.commitments.toArray()).find((p) => !p.deleted && /guardian/i.test(p.name));
      const pieces = guardian?.template?.length ? instantiate(guardian, guardian.template, M, { topic: 'Practice topic', idFn: tid }) : [];
      return { tasks: [...normal.slice(0, 2), ...pieces], events: [], clock: { date: addDays(M, -1), minute: t(21, 30) }, plan: M };
    }
  }
}

/** Start the scenario fresh (on the planner you started from), set the clock, and make the plan it's about. */
export async function loadScenario(sc: Scenario): Promise<void> {
  // Scenarios never stack: wipe back to the starting planner first.
  const base = await getMeta<'sample' | 'mine'>('testdrive:base', 'sample');
  await resetTestDrive(base);
  await setMeta('testdrive:scenario', sc);
  const { tasks, events, clock, plan } = await scenarioTasks(sc);
  await save('tasks', tasks, true);
  if (events.length) await save('events', events, true);
  setTestClock(clock);
  await runPlanner(plan);
  resetUndo();
}

/** Undo everything you did in the test drive: back to the start of the scenario (or the plain starting planner). */
export async function resetCurrent(): Promise<string> {
  const sc = await getMeta<Scenario | null>('testdrive:scenario', null);
  if (sc) {
    await loadScenario(sc);
    return SCENARIOS.find((x) => x.id === sc)!.title;
  }
  await resetTestDrive(await getMeta<'sample' | 'mine'>('testdrive:base', 'sample'));
  return 'the starting planner';
}

/** Like the 10 pm cloud run: move the clock to tonight at 10 and plan tomorrow. Returns the notification it would send. */
export async function tonight(): Promise<{ title: string; body: string }> {
  const s = withDefaults((await loadSnapshot()).settings?.data);
  const now = appNow(s.timezone);
  setTestClock({ date: now.date, minute: s.planAt });
  const tomorrow = addDays(now.date, 1);
  const r = await runPlanner(tomorrow);
  return nightMessage(r.plan.summary, await loadSnapshot(), tomorrow);
}

/** The next morning at 8 (planning the day first if tonight's plan was skipped). */
export async function nextMorning(): Promise<void> {
  const now = testClock() ?? appNow();
  const day = addDays(now.date, 1);
  setTestClock({ date: day, minute: 8 * 60 });
  const snap = await loadSnapshot();
  if (!snap.plans.some((p) => p.date === day && !p.deleted)) await runPlanner(day);
}

export function moveClock(minutes: number): void {
  const now = testClock() ?? appNow();
  let date = now.date;
  let minute = now.minute + minutes;
  while (minute >= 24 * 60) { minute -= 24 * 60; date = addDays(date, 1); }
  while (minute < 0) { minute += 24 * 60; date = addDays(date, -1); }
  setTestClock({ date, minute });
}

/** Tick off every work block planned for today, as if you followed the plan. */
/**
 * Follow today's plan: tick every work block, and tick a task done when today's
 * blocks finish it (the plan says nothing is left), as you would.
 */
export async function doTodaysBlocks(): Promise<{ blocks: number; tasks: number }> {
  const now = testClock() ?? appNow();
  const blocks = (await db.events.toArray()).filter((e) => !e.deleted && e.source === 'planner' && e.calendar === 'work' && e.date === now.date && !e.done);
  for (const b of blocks) await patch('events', b.id, { done: true });
  const plan = (await db.plans.toArray()).find((p) => !p.deleted && p.date === now.date);
  const left = new Map<string, number>();
  for (const x of plan?.summary.tasks ?? []) {
    const id = x.id.split('#')[0];
    left.set(id, Math.max(left.get(id) ?? 0, x.remainingAfter));
  }
  let tasks = 0;
  for (const [id, rem] of left) {
    const t = await db.tasks.get(id);
    if (rem > 0 || !t || t.deleted || t.status === 'done') continue;
    await patch('tasks', id, { status: 'done', done_at: new Date().toISOString() });
    tasks++;
  }
  return { blocks: blocks.length, tasks };
}

export const dayName = (d: ISODate) => weekday(d);
