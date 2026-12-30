import type { Course, ISODate, Settings, Size, Task, Workload } from './types';
import { addDays, isWeekend, weekday } from './dates';
import { weekendLimit } from './defaults';

/** What kind of work a task is, read from its type, title, size and pages. */
export type Kind =
  | 'exam' | 'midterm' | 'quiz' | 'reading' | 'paper' | 'short' | 'paragraph' | 'pset'
  | 'article' | 'presentation' | 'study' | 'admin' | 'errand' | 'assignment';

export const KIND_LABEL: Record<Kind, string> = {
  exam: 'Final / exam prep',
  midterm: 'Midterm prep',
  quiz: 'Quiz prep',
  reading: 'Reading',
  paper: 'Paper',
  short: 'Short writing',
  paragraph: 'Paragraph / post',
  pset: 'Problem set',
  article: 'Article',
  presentation: 'Presentation / debate',
  study: 'Study session',
  admin: 'Admin',
  errand: 'Errand',
  assignment: 'Assignment',
};

const has = (re: RegExp, s: string) => re.test(s);

const FINAL_NOT_EXAM =
  /\bfinal\s+(draft|paper|project|application|essay|report|presentation|version|submission|portfolio|copy)\b/;

export function classify(task: Pick<Task, 'title' | 'type' | 'pages' | 'size'>): Kind {
  const t = ` ${task.title.toLowerCase()} `;
  if (task.type === 'errand') return 'errand';
  if (task.type === 'task') return 'admin';
  const examWord = has(/\b(midterm|exam|test)\b/, t) || (has(/\bfinal\b/, t) && !has(FINAL_NOT_EXAM, t));
  if (task.type === 'exam' || (examWord && task.type !== 'writing' && task.type !== 'reading')) {
    return has(/\bmidterm\b/, t) ? 'midterm' : 'exam';
  }
  if (task.type === 'quiz' || has(/\bquiz\b/, t)) return 'quiz';
  if (task.type === 'writing' || has(/\b(article|story|op-?ed|column|feature piece)\b/, t)) return 'article';
  if (has(/\b(presentation|slides|debate|pitch|speech)\b/, t)) return 'presentation';
  // Writing words win over "reading" ("Response to the reading" is writing).
  if (has(/\b(paragraph|discussion post|forum post|post|comment)\b/, t)) return 'paragraph';
  if (has(/\b(paper|draft|research|report|thesis|proposal|capstone)\b/, t)) return 'paper';
  if (has(/\b(essay|response|reflection|memo|journal|summary|critique)\b/, t)) return 'short';
  if (task.type === 'reading' || has(/\b(read|reading|readings|chapters?|ch\.?\s*\d|pp\.?\s*\d)/, t)) return 'reading';
  if ((task.pages ?? 0) >= 3 && task.type !== 'study') return 'paper';
  if (has(/\b(homework|hw|problem set|pset|ps\s?\d|worksheet|exercises|webwork|problems)\b/, t)) return 'pset';
  if (task.type === 'study' || has(/\b(study|review for|prepare|prep)\b/, t)) return 'study';
  if (has(/\b(enroll|register|submit|email|apply|application|form|schedule|pay|sign up|book|call|renew)\b/, t)) {
    return 'admin';
  }
  return 'assignment';
}

export const INFERRED_DIFFICULTY: Record<Kind, 1 | 2 | 3 | 4 | 5> = {
  exam: 4, midterm: 4, paper: 5, pset: 4, study: 4, short: 3, article: 3, presentation: 3,
  assignment: 3, quiz: 2, reading: 2, paragraph: 2, admin: 1, errand: 1,
};

export function difficultyOf(task: Task, kind = classify(task)): number {
  return task.difficulty ?? INFERRED_DIFFICULTY[kind];
}

/** Light work is allowed in the morning; hard work prefers the afternoon peak. */
export function isLight(task: Task, kind = classify(task)): boolean {
  return difficultyOf(task, kind) <= 2;
}

export const isExam = (k: Kind) => k === 'exam' || k === 'midterm';

export function dreadOf(task: Task): number {
  return task.dread ?? 1;
}

/** Hard tasks run over more: +8% per difficulty point above 3 (Planner rules). */
export function difficultyPad(d: number, s: Settings): number {
  return 1 + s.formula.difficultyPad * Math.max(0, d - 3);
}

/** Most minutes a day on one task: 3 h when easy, 2 h when hard. */
export function perTaskDayCap(d: number, s: Settings): number {
  const f = s.formula;
  const step = (f.perTaskDayEasy - f.perTaskDayHard) / 4;
  return Math.round((f.perTaskDayEasy - step * (Math.min(5, Math.max(1, d)) - 1)) / 5) * 5;
}

/** Runway multiplier: how many times the needed sessions to allow before the finish-by date. */
export function runwayMultiplier(d: number, r: number, s: Settings, heavy = false): number {
  const f = s.formula;
  return Math.max(1, f.runwayBase + f.runwayPerDifficulty * (d - 3) + f.runwayPerDread * (r - 1) + (heavy ? f.weightRunway : 0));
}

/** Worth a big share of the grade (Setup: "Heavy at"). */
export const isHeavy = (t: Pick<Task, 'weight'>, s: Settings) => t.weight != null && t.weight >= s.formula.weightHighAt;
/** Worth only a little of the grade: gives way first when time is short. */
export const isLightWeight = (t: Pick<Task, 'weight'>, s: Settings) => t.weight != null && t.weight > 0 && t.weight <= s.formula.weightLowAt;

/** Step back n workdays (weekends skipped unless you work weekends). */
export function backWorkdays(from: ISODate, n: number, s: Settings): ISODate {
  let d = from;
  let left = n;
  while (left > 0) {
    d = addDays(d, -1);
    if (s.weekendMode === 'normal' || !isWeekend(d)) left--;
  }
  return d;
}

export function workloadOf(task: Task, courses: Map<string, Course>): Workload {
  return (task.course_id && courses.get(task.course_id)?.workload) || 'Average';
}

/** "Took" ratings turn into a per-kind correction. */
const TOOK_RATIO = { less: 0.8, expected: 1, more: 1.3 } as const;
/**
 * Timed minutes ÷ the estimate, for a finished task you timed for at least half of it
 * (kept between 0.5 and 2 so one odd day doesn't swing things).
 */
export function timedRatio(t: Pick<Task, 'timed_min' | 'est_min' | 'predicted_min'>): number | null {
  const est = t.est_min ?? t.predicted_min;
  if (!t.timed_min || !est || t.timed_min < est * 0.5) return null;
  return Math.min(2, Math.max(0.5, t.timed_min / est));
}

export function learnedMultipliers(tasks: Task[]): Partial<Record<Kind, number>> {
  const byKind = new Map<Kind, Task[]>();
  for (const t of tasks) {
    if (t.deleted || t.status !== 'done' || (!t.took && timedRatio(t) == null)) continue;
    const k = classify(t);
    if (!byKind.has(k)) byKind.set(k, []);
    byKind.get(k)!.push(t);
  }
  const out: Partial<Record<Kind, number>> = {};
  for (const [k, list] of byKind) {
    const recent = list.sort((a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? '')).slice(0, 8);
    // Your rating if you gave one, else what the block timer measured.
    const sum = recent.reduce((s, t) => s + (t.took ? TOOK_RATIO[t.took] : timedRatio(t)!), 0);
    // Shrink toward 1 so a single rating doesn't swing things too far.
    out[k] = (3 + sum) / (3 + recent.length);
  }
  return out;
}

const round5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);

export interface Estimate {
  kind: Kind;
  totalMin: number; // whole task
  remainingMin: number; // after progress and done blocks
  source: 'yours' | 'predicted';
  breakdown: string; // human-readable explanation
}

/** Total minutes a task should take, before progress. */
export function estimateTotal(
  task: Task,
  s: Settings,
  courses: Map<string, Course>,
  learned: Partial<Record<Kind, number>> = {},
): { minutes: number; kind: Kind; source: 'yours' | 'predicted'; breakdown: string } {
  const kind = classify(task);
  const learn = learned[kind] ?? 1;
  const pad = difficultyPad(difficultyOf(task, kind), s);
  const padTxt = pad !== 1 ? ` × ${pad.toFixed(2)} difficulty` : '';
  if (task.est_min && task.est_min > 0) {
    const m = round5(task.est_min * s.overrun * learn * pad);
    return {
      minutes: m,
      kind,
      source: 'yours',
      breakdown: `your ${task.est_min} min × ${s.overrun} usual overrun${learn !== 1 ? ` × ${learn.toFixed(2)} learned` : ''}${padTxt}`,
    };
  }
  const e = s.est;
  const wl = workloadOf(task, courses);
  let base: number;
  let why: string;
  let usedPages = false;
  switch (kind) {
    case 'exam':
      base = e.examPrep[wl];
      why = `${wl.toLowerCase()} course exam prep`;
      break;
    case 'midterm':
      base = e.examPrep[wl] * e.midtermRatio;
      why = `${wl.toLowerCase()} course midterm prep`;
      break;
    case 'quiz':
      base = e.quizPrep;
      why = 'quiz prep';
      break;
    case 'reading':
      if (task.pages) {
        base = (task.pages / e.pagesPerHour) * 60;
        why = `${task.pages} pages at ${e.pagesPerHour}/hour`;
        usedPages = true;
      } else {
        base = e.readingDefault;
        why = 'reading';
      }
      break;
    case 'paper':
      if (task.pages) {
        base = task.pages * e.paperPerPage;
        why = `${task.pages} pages at ${e.paperPerPage} min/page`;
        usedPages = true;
      } else {
        base = e.paper;
        why = 'paper';
      }
      break;
    case 'short':
      base = task.pages ? task.pages * e.shortWriting : e.shortWriting;
      usedPages = !!task.pages;
      why = 'short written response';
      break;
    case 'paragraph': base = e.paragraph; why = 'paragraph / post'; break;
    case 'pset': base = e.problemSet; why = 'problem set'; break;
    case 'article': base = e.article; why = 'article'; break;
    case 'presentation': base = e.presentation; why = 'presentation / debate'; break;
    case 'study': base = e.studySession; why = 'study session'; break;
    case 'admin': base = e.admin; why = 'admin'; break;
    case 'errand': base = e.errand; why = 'errand'; break;
    default: base = e.assignment; why = 'assignment';
  }
  // Reviews are a set amount of time (exams 4-5 h, quizzes two 1-hour sessions):
  // no overrun or difficulty padding. Set your own estimate on the task for more.
  if (isExam(kind) || kind === 'quiz') {
    return { minutes: round5(base), kind, source: 'predicted', breakdown: `${Math.round(base)} min ${why} (review sessions)` };
  }
  const parts = [`${Math.round(base)} min ${why}`];
  let m = base;
  if (task.size && !usedPages) {
    m *= s.sizeScale[task.size];
    if (s.sizeScale[task.size] !== 1) parts.push(`× ${s.sizeScale[task.size]} size ${task.size}`);
  }
  if (task.course_id && !isExam(kind) && kind !== 'admin' && kind !== 'errand') {
    const w = s.workloadScale[wl];
    m *= w;
    if (w !== 1) parts.push(`× ${w} ${wl.toLowerCase()} course`);
  }
  m *= s.overrun;
  parts.push(`× ${s.overrun} usual overrun`);
  if (learn !== 1) {
    m *= learn;
    parts.push(`× ${learn.toFixed(2)} learned`);
  }
  if (pad !== 1) {
    m *= pad;
    parts.push(`× ${pad.toFixed(2)} difficulty`);
  }
  return { minutes: round5(m), kind, source: 'predicted', breakdown: parts.join(' ') };
}

/** Infer a size from minutes when you didn't set one. */
export function sizeOf(task: Task, totalMin: number): Size {
  if (task.size) return task.size;
  if (totalMin <= 90) return 'S';
  if (totalMin <= 240) return 'M';
  if (totalMin <= 480) return 'L';
  return 'XL';
}

/**
 * The window the planner may work on a task in (see FORMULA.md):
 *   finish-by F = due − (size lead days + 1 if difficulty ≥ 4)
 *   start S     = F − ceil(sessions × runway) workdays
 * Exams and quizzes get review sessions on set days before instead.
 */
export function workWindow(
  task: Task,
  _remainingMin: number,
  totalMin: number,
  s: Settings,
  _courses: Map<string, Course>,
  planDate: ISODate,
  opts: { flexible?: boolean } = {},
): { start: ISODate; target: ISODate; overdue: boolean; sessions: ISODate[] | null; slipping?: boolean } {
  const kind = classify(task);
  const d = difficultyOf(task, kind);
  const r = dreadOf(task);
  const due = task.due_date;
  const floor = (x: ISODate) => (task.start_date && task.start_date > x ? task.start_date : x);
  const notBefore = (x: ISODate) => (x < planDate ? planDate : x);
  const works = (x: ISODate) => s.weekendMode === 'normal' || !isWeekend(x);
  if (!due) {
    // No due date: treat as two weeks out so it gets steady attention.
    return { start: notBefore(floor(planDate)), target: addDays(planDate, 14), overdue: false, sessions: null };
  }
  // A flexible deadline that has passed is still in its slip days: planned soon, but not ahead of everything.
  if (due < planDate && opts.flexible && !isExam(kind) && kind !== 'quiz' && addDays(due, s.formula.flexSlipDays) >= planDate)
    return { start: planDate, target: addDays(due, s.formula.flexSlipDays), overdue: false, sessions: null, slipping: true };
  if (due < planDate) return { start: planDate, target: planDate, overdue: true, sessions: null };
  const dayBefore = addDays(due, -1) < planDate ? planDate : addDays(due, -1);

  if (isExam(kind) || kind === 'quiz') {
    // Review sessions in the few days before, always one the day before.
    // Exams: 3 sessions (2 if under 3.5 h): the day before, ~3 and ~5 days out.
    // Quizzes: 2 one-hour sessions (1 if an hour or less): the day before and ~3 days out.
    const want = isExam(kind) ? (totalMin >= 210 ? 3 : totalMin >= 60 ? 2 : 1) : totalMin > 60 ? 2 : 1;
    // A Monday exam: the last session goes on Saturday when Sunday is kept free
    // (Sunday limit 0); Sunday only takes catch-up time, and only with your OK.
    let last = dayBefore;
    if (!works(last) && weekday(last) === 'Sun' && weekendLimit(s, last) === 0 && addDays(last, -1) >= planDate) last = addDays(last, -1);
    const sessions: ISODate[] = [last];
    let x = last;
    while (sessions.length < want) {
      x = addDays(x, -2);
      while (!works(x) && x >= planDate) x = addDays(x, -1);
      if (x < planDate || x < floor(x) || x >= sessions[sessions.length - 1]) break;
      sessions.push(x);
    }
    sessions.reverse();
    // Session days already behind you drop off; what's left shares the time.
    // If those can't hold it (you missed one), free days in the week before catch the rest.
    const catchUp = notBefore(floor(addDays(due, -7)));
    return { start: catchUp < sessions[0] ? catchUp : sessions[0], target: dayBefore, overdue: false, sessions };
  }

  const heavy = isHeavy(task, s);
  const lead = s.leadDays[sizeOf(task, totalMin)] + (d >= 4 ? s.formula.hardExtraLeadDays : 0) + (heavy ? s.formula.weightLeadDays : 0);
  let target = addDays(due, -lead);
  if (target < planDate) target = due === planDate ? planDate : dayBefore;
  // Sessions from the whole task, so the start date doesn't slide later as you make progress.
  const n = Math.max(1, Math.ceil(totalMin / perTaskDayCap(d, s)));
  const runway = Math.ceil(n * runwayMultiplier(d, r, s, heavy));
  // The finish-by day itself is a workday, so step back runway − 1 more.
  let start = notBefore(floor(backWorkdays(target, Math.max(0, runway - 1), s)));
  if (start > target) start = target;
  return { start, target, overdue: false, sessions: null };
}

/**
 * Difficulty you usually give this kind of task, learned from your own
 * ratings: the median of your last few tasks in the same course and type,
 * then the same course, then the same type. Null until there's history.
 */
export function suggestDifficulty(
  tasks: Task[],
  t: Pick<Task, 'id' | 'course_id' | 'type'>,
): Task['difficulty'] {
  const rated = tasks.filter((x) => !x.deleted && x.id !== t.id && x.difficulty);
  const recent = (xs: Task[]) => xs.slice(-5).map((x) => x.difficulty!);
  const median = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor((s.length - 1) / 2)] as Task['difficulty'];
  };
  const tiers = [
    rated.filter((x) => x.course_id === (t.course_id ?? null) && x.type === t.type && (t.course_id || !x.course_id)),
    t.course_id ? rated.filter((x) => x.course_id === t.course_id) : [],
    rated.filter((x) => x.type === t.type),
  ];
  for (const tier of tiers) if (tier.length >= 2 || (tier === tiers[0] && tier.length >= 1)) return median(recent(tier));
  return null;
}
