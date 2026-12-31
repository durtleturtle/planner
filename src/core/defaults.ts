import { BRIEF_DEFAULTS } from './brief';
import type { Area, CalEvent, Routine, Settings, Term } from './types';
import { stableId } from './ids';
import { weekday } from './dates';

export const DEFAULT_SETTINGS: Settings = {
  practice: { intervals: [1, 3, 7, 14, 30], mcToWritten: 2, sessionCards: 20, newPerSession: 8, quickCards: 5, autoNext: true },
  timezone: 'America/Los_Angeles',
  weekStart: 'Sun',
  classTag: 'location',
  rememberDifficulty: true,
  outlineWeeks: 4,
  taskSort: 'priority',
  dayStart: 8 * 60,
  softEnd: 20 * 60,
  hardEnd: 22 * 60,
  lightMorningUntil: 12 * 60,
  peakStart: 12 * 60,
  peakEnd: 16 * 60,
  weekdayCapMin: 330,
  weekendMode: 'deadline-only',
  weekendSoftMin: 180,
  sundaySoftMin: 0,
  weekendStartMin: 9 * 60,
  weekendOk: [],
  weekendNo: [],
  maxBlockMin: 120,
  minBlockMin: 30,
  breakMin: 10,
  maxBigTasksPerDay: 3,
  smallTaskMin: 45,
  est: {
    shortWriting: 70,
    paragraph: 30,
    paper: 510,
    paperPerPage: 78,
    pagesPerHour: 32,
    readingDefault: 60,
    problemSet: 120,
    quizPrep: 120,
    examPrep: { Light: 240, Average: 270, Heavy: 300 },
    examStartDays: { Light: 7, Average: 10, Heavy: 14 },
    midtermRatio: 1,
    article: 270,
    presentation: 120,
    studySession: 90,
    admin: 30,
    errand: 45,
    assignment: 90,
  },
  overrun: 1.25,
  workloadScale: { Light: 0.75, Average: 1, Heavy: 1.4 },
  sizeScale: { S: 0.6, M: 1, L: 1.6, XL: 2.5 },
  leadDays: { S: 1, M: 2, L: 3, XL: 4 },
  formula: {
    difficultyPad: 0.08,
    hardExtraLeadDays: 1,
    perTaskDayEasy: 180,
    perTaskDayHard: 120,
    runwayBase: 1.5,
    runwayPerDifficulty: 0.25,
    runwayPerDread: 0.25,
    starterDreadAt: 3,
    starterMin: 30,
    personalMinPerWeek: 180,
    personalYieldDays: 2,
    priorityTieRoom: 0,
    splitPapersOverMin: 240,
    paperStartMin: 30,
    paperStartDaysBefore: 10,
    paperRoughShare: 0.55,
    paperShapeShare: 0.25,
    weightHighAt: 20,
    weightLowAt: 5,
    weightRunway: 0.25,
    weightLeadDays: 1,
    flexSlipDays: 3,
    slackPct: 15,
    batchSmallMin: 20,
    afterExamPct: 60,
  },
  checkIn: { enabled: true, at: 20 * 60, notify: true },
  weekAhead: { notify: true, day: 'Sun', at: 19 * 60 },
  brief: BRIEF_DEFAULTS,
  nightNotify: true,
  daysOff: [],
  crunchHardMorning: false,
  menubar: {
    enabled: false,
    key: null,
    kinds: ['class', 'key', 'club', 'work', 'personal', 'workout', 'travel', 'meal'],
    lookaheadMin: 120,
    doneText: 'Done for the day',
    maxChars: 24,
    showLeft: true,
    appUrl: null,
  },
  campus: {
    enabled: true,
    commuteMin: 20,
    arriveEarlyMin: 5,
    walkMin: 10,
    decompressMin: 30,
    hardGapMin: 150,
  },
  morning: {
    enabled: true,
    slots: [],
    commuteSameTime: true,
  },
  focus: {
    longBreakAfterMin: 120,
    longBreakMin: 15,
  },
  morningNotify: true,
  morningAt: 7 * 60 + 30,
  planAt: 22 * 60,
  clock24: true,
  defaultDueMin: 23 * 60 + 59,
};

/** Fill in any settings added in a newer version of the app. */
export function withDefaults(s: Partial<Settings> | null | undefined): Settings {
  const d = DEFAULT_SETTINGS;
  if (!s) return structuredClone(d);
  return {
    ...d,
    ...s,
    est: {
      ...d.est,
      ...(s.est ?? {}),
      examPrep: { ...d.est.examPrep, ...(s.est?.examPrep ?? {}) },
      examStartDays: { ...d.est.examStartDays, ...(s.est?.examStartDays ?? {}) },
    },
    workloadScale: { ...d.workloadScale, ...(s.workloadScale ?? {}) },
    sizeScale: { ...d.sizeScale, ...(s.sizeScale ?? {}) },
    leadDays: { ...d.leadDays, ...(s.leadDays ?? {}) },
    formula: { ...d.formula, ...(s.formula ?? {}) },
    practice: { ...d.practice, ...(s.practice ?? {}) },
    campus: { ...d.campus, ...(s.campus ?? {}) },
    morning: { ...d.morning, ...(s.morning ?? {}) },
    focus: { ...d.focus, ...(s.focus ?? {}) },
    menubar: { ...d.menubar, ...(s.menubar ?? {}) },
    checkIn: { ...d.checkIn, ...(s.checkIn ?? {}) },
    weekAhead: { ...d.weekAhead, ...(s.weekAhead ?? {}) },
    brief: { ...d.brief, ...(s.brief ?? {}) },
  };
}

const sid = (k: string) => stableId('seed:' + k);

export const AREA_IDS = {
  academics: sid('area:academics'),
  writing: sid('area:writing'),
  career: sid('area:career'),
  health: sid('area:health'),
  home: sid('area:home'),
};

export const DEFAULT_AREAS: Area[] = [
  { id: AREA_IDS.academics, name: 'Academics', kind: 'school', color: 'purple', sort: 1 },
  { id: AREA_IDS.writing, name: 'Writing', kind: 'personal', color: 'orange', sort: 2 },
  { id: AREA_IDS.career, name: 'Career & Law', kind: 'personal', color: 'red', sort: 3 },
  { id: AREA_IDS.health, name: 'Health & Fitness', kind: 'personal', color: 'pink', sort: 4 },
  { id: AREA_IDS.home, name: 'Home & Life', kind: 'personal', color: 'teal', sort: 5 },
];

export const DEFAULT_TERMS: Term[] = [
  {
    id: sid('term:winter2027'),
    name: 'Winter 2027',
    classes_start: '2027-01-04',
    classes_end: '2027-03-12',
    finals_start: '2027-03-13',
    finals_end: '2027-03-20',
  },
  {
    id: sid('term:spring2027'),
    name: 'Spring 2027',
    classes_start: '2027-03-29',
    classes_end: '2027-06-04',
    finals_start: '2027-06-05',
    finals_end: '2027-06-11',
  },
];

/** School breaks not in the built-in US holiday list (UC San Diego 2026–27). */
export const DEFAULT_BREAKS: CalEvent[] = [
  {
    id: sid('break:winter-break-2026'),
    title: 'Winter break',
    calendar: 'holiday',
    date: '2026-12-13',
    end_date: '2027-01-03',
    source: 'manual',
  },
  {
    id: sid('break:spring-break-2027'),
    title: 'Spring break',
    calendar: 'holiday',
    date: '2027-03-21',
    end_date: '2027-03-28',
    source: 'manual',
  },
  {
    id: sid('break:farmworkers-2027'),
    title: 'Farmworkers Day (no classes)',
    calendar: 'holiday',
    date: '2027-03-26',
    source: 'manual',
  },
];

const t = (h: number, m = 0) => h * 60 + m;

export const DEFAULT_ROUTINES: Routine[] = [
  {
    // Morning routines (workouts, Get ready, Breakfast) are timed each quarter from the
    // earliest class (Setup › Class days › Mornings); only their length counts then.
    id: sid('routine:upper'),
    name: 'Upper Workout + Intervals',
    days: ['Mon', 'Wed', 'Fri'],
    start_min: t(6),
    end_min: t(7),
    calendar: 'workout',
    area_id: AREA_IDS.health,
    active: true,
  },
  {
    id: sid('routine:lower'),
    name: 'Lower Workout',
    days: ['Tue', 'Thu', 'Sat'],
    start_min: t(6),
    end_min: t(7),
    calendar: 'workout',
    area_id: AREA_IDS.health,
    active: true,
  },
  {
    // Same time every morning, so an 8:00 class always works: leave by 7:35.
    id: sid('routine:get-ready'),
    name: 'Get ready',
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    start_min: t(7),
    end_min: t(7, 15),
    calendar: 'personal',
    area_id: AREA_IDS.health,
    active: true,
  },
  {
    id: sid('routine:breakfast'),
    name: 'Breakfast',
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    start_min: t(7, 15),
    end_min: t(7, 35),
    calendar: 'meal',
    area_id: AREA_IDS.health,
    active: true,
  },
  {
    id: sid('routine:breakfast-sun'),
    name: 'Breakfast',
    days: ['Sun'],
    start_min: t(8),
    end_min: t(8, 30),
    calendar: 'meal',
    area_id: AREA_IDS.health,
    active: true,
  },
  {
    id: sid('routine:lunch'),
    name: 'Lunch',
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    start_min: t(11, 30),
    end_min: t(14),
    flexible: true,
    duration_min: 40,
    preferred_min: t(12),
    calendar: 'meal',
    area_id: AREA_IDS.health,
    active: true,
  },
  {
    id: sid('routine:dinner'),
    name: 'Dinner',
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    start_min: t(17, 30),
    end_min: t(20),
    flexible: true,
    duration_min: 40,
    preferred_min: t(18),
    calendar: 'meal',
    area_id: AREA_IDS.health,
    active: true,
  },
  {
    id: sid('routine:guardian'),
    name: 'Guardian: News Meeting',
    days: ['Mon'],
    start_min: t(15),
    end_min: t(15, 30),
    calendar: 'club',
    area_id: AREA_IDS.writing,
    active: true,
    skip_holidays: true,
  },
  {
    id: sid('routine:prospect'),
    name: 'Prospect Journal Meeting',
    days: ['Mon'],
    start_min: t(18, 15),
    end_min: t(19, 15),
    calendar: 'club',
    location: 'Asante B',
    area_id: AREA_IDS.writing,
    active: true,
    skip_holidays: true,
  },
];

/** Weekend work a day may get before asking: Saturday uses the weekend limit, Sunday its own. */
export function weekendLimit(s: Settings, d: string): number {
  return weekday(d) === 'Sun' ? (s.sundaySoftMin ?? 0) : s.weekendSoftMin;
}
