import type { Course, ISODate, Settings, Size, Task, Workload } from './types';
import { addDays } from './dates';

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

const isExam = (k: Kind) => k === 'exam' || k === 'midterm';

export function workloadOf(task: Task, courses: Map<string, Course>): Workload {
  return (task.course_id && courses.get(task.course_id)?.workload) || 'Average';
}

/** "Took" ratings turn into a per-kind correction. */
const TOOK_RATIO = { less: 0.8, expected: 1, more: 1.3 } as const;
export function learnedMultipliers(tasks: Task[]): Partial<Record<Kind, number>> {
  const byKind = new Map<Kind, Task[]>();
  for (const t of tasks) {
    if (t.deleted || t.status !== 'done' || !t.took) continue;
    const k = classify(t);
    if (!byKind.has(k)) byKind.set(k, []);
    byKind.get(k)!.push(t);
  }
  const out: Partial<Record<Kind, number>> = {};
  for (const [k, list] of byKind) {
    const recent = list.sort((a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? '')).slice(0, 8);
    const sum = recent.reduce((s, t) => s + TOOK_RATIO[t.took!], 0);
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
  if (task.est_min && task.est_min > 0) {
    const m = round5(task.est_min * s.overrun * learn);
    return {
      minutes: m,
      kind,
      source: 'yours',
      breakdown: `your ${task.est_min} min × ${s.overrun} usual overrun${learn !== 1 ? ` × ${learn.toFixed(2)} learned` : ''}`,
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
 * The window the planner may work on a task in: earliest start and the date it
 * should be finished by (due date minus lead time, never before tomorrow).
 */
export function workWindow(
  task: Task,
  totalMin: number,
  s: Settings,
  courses: Map<string, Course>,
  planDate: ISODate,
): { start: ISODate; target: ISODate; overdue: boolean } {
  const kind = classify(task);
  const due = task.due_date;
  if (!due) {
    // No due date: treat as two weeks out so it gets steady attention.
    return { start: task.start_date ?? planDate, target: addDays(planDate, 14), overdue: false };
  }
  if (due < planDate) return { start: planDate, target: planDate, overdue: true };
  if (isExam(kind)) {
    const wl = workloadOf(task, courses);
    const start = addDays(due, -s.est.examStartDays[wl]);
    const target = addDays(due, -1) < planDate ? planDate : addDays(due, -1);
    return { start: task.start_date && task.start_date > start ? task.start_date : start, target, overdue: false };
  }
  const lead = s.leadDays[sizeOf(task, totalMin)];
  let target = addDays(due, -lead);
  if (target < planDate) target = due === planDate ? planDate : addDays(due, -1) < planDate ? planDate : addDays(due, -1);
  let start = task.start_date ?? planDate;
  // Quiz prep sticks better close to the quiz: start at most two days before.
  if (kind === 'quiz' && addDays(due, -2) > start) start = addDays(due, -2);
  if (start > target) start = target;
  return { start, target, overdue: false };
}
