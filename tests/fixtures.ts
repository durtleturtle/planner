import type { Course, CourseMeeting, Snapshot, Task } from '../src/core/index';
import { DEFAULT_AREAS, DEFAULT_BREAKS, DEFAULT_ROUTINES, DEFAULT_SETTINGS, DEFAULT_TERMS, AREA_IDS } from '../src/core/defaults';

const t = (h: number, m = 0) => h * 60 + m;

export const COURSES: Course[] = [
  { id: 'econ', code: 'ECON 181', term: 'Winter 2027', workload: 'Average', area_id: AREA_IDS.academics },
  { id: 'hieu', code: 'HIEU 124', term: 'Winter 2027', workload: 'Light', area_id: AREA_IDS.academics },
  { id: 'math', code: 'MATH 10C', term: 'Winter 2027', workload: 'Heavy', area_id: AREA_IDS.academics },
  { id: 'mgt', code: 'MGT 166', term: 'Winter 2027', workload: 'Average', area_id: AREA_IDS.academics },
];

export const MEETINGS: CourseMeeting[] = [
  { id: 'm-econ', course_id: 'econ', kind: 'Lecture', days: ['Tue', 'Thu'], start_min: t(9, 30), end_min: t(10, 50), location: 'COA 125' },
  { id: 'm-hieu', course_id: 'hieu', kind: 'Lecture', days: ['Tue', 'Thu'], start_min: t(11), end_min: t(12, 20), location: 'CSB 004' },
  { id: 'm-math', course_id: 'math', kind: 'Lecture', days: ['Mon', 'Wed', 'Fri'], start_min: t(10), end_min: t(10, 50), location: 'CENTR 101' },
  { id: 'm-math-s', course_id: 'math', kind: 'Section', days: ['Wed'], start_min: t(16), end_min: t(16, 50), location: 'APM 2301' },
  { id: 'm-mgt', course_id: 'mgt', kind: 'Lecture', days: ['Tue', 'Thu'], start_min: t(15, 30), end_min: t(16, 50), location: 'Otterson 1S113' },
];

let n = 0;
export function task(p: Partial<Task> & { title: string }): Task {
  return {
    id: p.id ?? `task-${++n}`,
    type: 'assignment',
    due_date: null,
    status: 'todo',
    ...p,
  } as Task;
}

export function snapshot(tasks: Task[], extra: Partial<Snapshot> = {}): Snapshot {
  return {
    areas: DEFAULT_AREAS,
    terms: DEFAULT_TERMS,
    courses: COURSES,
    meetings: MEETINGS,
    events: [...DEFAULT_BREAKS],
    tasks,
    routines: DEFAULT_ROUTINES,
    commitments: [],
    plans: [],
    // Routines at their saved times (tests/morning.test.ts covers timing them from the earliest class).
    // The Dec 2026 day-shaping rules (slack, batching, lighter day after exams) are off here so older
    // tests keep their numbers; tests/shaping.test.ts turns them on.
    settings: { id: 'settings', data: { ...DEFAULT_SETTINGS, morning: { ...DEFAULT_SETTINGS.morning, enabled: false }, formula: { ...DEFAULT_SETTINGS.formula, slackPct: 0, batchSmallMin: 0, afterExamPct: 100 } } },
    ...extra,
  };
}
