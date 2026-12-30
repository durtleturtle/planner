import type { Area, Course, Day, ISODate, Size, Task, TaskType } from './types';
import { DAYS } from './types';
import { addDays, parseTime, weekday } from './dates';

/*
 Quick add understands lines like:
   ECON 181 essay 3 due fri L
   HIEU 124 reading ch 4-5 40p due 1/12
   MATH 10C homework 2 due tue 11:59pm
   Guardian article on housing due 1/20 #writing 4h
   buy groceries tomorrow !
 Pieces: a course code, a due date (today, tomorrow, mon..sun, next fri, 1/12,
 jan 12), a time (11:59pm), a size (S M L XL), pages (40p), your own estimate
 (2h, 90m, 1h30), difficulty d1-d5, dread dr1-dr5, ! for urgent, share of the
 grade (30%), flex or hard (deadline), 1sit (one sitting), and
 #school #writing #career #health #home.
*/

export interface Parsed {
  title: string;
  course_id: string | null;
  area_id: string | null;
  due_date: ISODate | null;
  due_min: number | null;
  size: Size | null;
  pages: number | null;
  est_min: number | null;
  type: TaskType;
  urgent: boolean;
  difficulty: Task['difficulty'];
  dread: Task['dread'];
  weight: number | null;
  deadline: Task['deadline'];
  one_sitting: boolean;
  /** Bits of the line that were understood, for the preview chips. */
  chips: string[];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY_WORDS: Record<string, Day> = {
  mon: 'Mon', monday: 'Mon', tue: 'Tue', tues: 'Tue', tuesday: 'Tue', wed: 'Wed', weds: 'Wed', wednesday: 'Wed',
  thu: 'Thu', thur: 'Thu', thurs: 'Thu', thursday: 'Thu', fri: 'Fri', friday: 'Fri', sat: 'Sat', saturday: 'Sat',
  sun: 'Sun', sunday: 'Sun',
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function nextWeekday(today: ISODate, day: Day, skipWeek = false): ISODate {
  const diff = (DAYS.indexOf(day) - DAYS.indexOf(weekday(today)) + 7) % 7 || 7;
  return addDays(today, diff + (skipWeek ? 7 : 0));
}

function resolveMonthDay(today: ISODate, m: number, d: number, y?: number): ISODate | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  let year = y ?? Number(today.slice(0, 4));
  if (y != null && y < 100) year = 2000 + y;
  const pad = (n: number) => String(n).padStart(2, '0');
  let iso = `${year}-${pad(m)}-${pad(d)}`;
  // No year given and the date already passed by more than a month: next year.
  if (y == null && iso < addDays(today, -30)) iso = `${year + 1}-${pad(m)}-${pad(d)}`;
  return iso;
}

export function parseQuickAdd(
  input: string,
  ctx: { today: ISODate; courses: Course[]; areas: Area[]; defaultCourseId?: string | null },
): Parsed {
  let text = ` ${input.trim()} `;
  const chips: string[] = [];
  const take = (re: RegExp, fn: (m: RegExpMatchArray) => boolean | void) => {
    const m = text.match(re);
    if (m && fn(m) !== false) text = text.replace(m[0], ' ');
  };

  // Course code: try each course's code with flexible spacing.
  let course: Course | null = null;
  for (const c of [...ctx.courses].sort((a, b) => b.code.length - a.code.length)) {
    const letters = c.code.replace(/\s+/g, '').replace(/([A-Za-z]+)(\d.*)/, '$1\\s*$2');
    const re = new RegExp(`(^|\\s)${letters}(?=[\\s:,-]|$)[:,-]?`, 'i');
    if (re.test(text)) {
      course = c;
      text = text.replace(re, ' ');
      chips.push(c.code);
      break;
    }
  }
  if (!course && ctx.defaultCourseId) course = ctx.courses.find((c) => c.id === ctx.defaultCourseId) ?? null;

  // Tags
  let areaId: string | null = null;
  const tagToArea: Record<string, string> = {
    school: 'Academics', writing: 'Writing', career: 'Career & Law', law: 'Career & Law', lsat: 'Career & Law',
    health: 'Health & Fitness', fitness: 'Health & Fitness', home: 'Home & Life', life: 'Home & Life',
  };
  take(/\s#(\w+)/, (m) => {
    const name = tagToArea[m[1].toLowerCase()];
    const area = ctx.areas.find((a) => a.name === name);
    if (!area) return false;
    areaId = area.id;
    chips.push('#' + m[1].toLowerCase());
  });

  let urgent = false;
  take(/\s(!+|urgent)(?=\s)/i, () => {
    urgent = true;
    chips.push('urgent');
  });
  let weight: number | null = null;
  take(/\s(\d{1,3})%(?=\s)/, (m) => {
    weight = Math.min(100, Number(m[1]));
    chips.push(`${weight}% of grade`);
  });
  let deadline: Task['deadline'] = null;
  take(/\s(flex|flexible|hard)(?=\s)/i, (m) => {
    deadline = m[1].toLowerCase() === 'hard' ? 'hard' : 'flexible';
    chips.push(`${deadline} deadline`);
  });
  let oneSitting = false;
  take(/\s(1sit|onesitting)(?=\s)/i, () => {
    oneSitting = true;
    chips.push('one sitting');
  });

  // Dread (dr1-dr5) before difficulty (d1-d5), so "dr4" isn't read as d + r4.
  let dread: Task['dread'] = null;
  take(/\s(?:dr|dread)\s?([1-5])(?=\s)/i, (m) => {
    dread = Number(m[1]) as Task['dread'];
    chips.push(`dread ${dread}`);
  });
  let difficulty: Task['difficulty'] = null;
  take(/\s(?:d|diff|difficulty)\s?([1-5])(?=\s)/i, (m) => {
    difficulty = Number(m[1]) as Task['difficulty'];
    chips.push(`difficulty ${difficulty}`);
  });

  // Due date
  let due: ISODate | null = null;
  const dueWord = '(?:due\\s+|by\\s+|on\\s+)?';
  take(new RegExp(`\\s${dueWord}(today|tonight)(?=\\s)`, 'i'), () => {
    due = ctx.today;
  });
  if (!due) take(new RegExp(`\\s${dueWord}(tomorrow|tmrw|tmr)(?=\\s)`, 'i'), () => {
    due = addDays(ctx.today, 1);
  });
  if (!due) take(new RegExp(`\\s${dueWord}(next\\s+)?(${Object.keys(DAY_WORDS).join('|')})\\.?(?=\\s)`, 'i'), (m) => {
    due = nextWeekday(ctx.today, DAY_WORDS[m[2].toLowerCase()], !!m[1]);
  });
  if (!due) take(new RegExp(`\\s${dueWord}(\\d{1,2})/(\\d{1,2})(?:/(\\d{2,4}))?(?=\\s)`, 'i'), (m) => {
    due = resolveMonthDay(ctx.today, Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : undefined);
    return due != null;
  });
  if (!due) take(new RegExp(`\\s${dueWord}(${MONTHS.join('|')})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?=\\s)`, 'i'), (m) => {
    due = resolveMonthDay(ctx.today, MONTHS.indexOf(m[1].toLowerCase()) + 1, Number(m[2]));
    return due != null;
  });
  if (!due) take(/\sin\s+(\d+)\s+days?(?=\s)/i, (m) => {
    due = addDays(ctx.today, Number(m[1]));
  });
  if (due) chips.push(`due ${due}`);

  // Time it's due
  let dueMin: number | null = null;
  take(/\s(?:at\s+|@)?(\d{1,2}(?::\d{2})?\s?(?:am|pm|a|p))(?=\s)/i, (m) => {
    dueMin = parseTime(m[1]);
    if (dueMin == null) return false;
    chips.push(m[1].replace(/\s/g, ''));
  });
  // 24-hour times work with or without "at": "at 14:00", "23:59".
  if (dueMin == null) take(/\s(?:(?:at|@)\s*)?(\d{1,2}:\d{2})(?=\s)/i, (m) => {
    dueMin = parseTime(m[1]);
    if (dueMin == null) return false;
    chips.push(m[1]);
  });

  // Your own estimate: 2h, 90m, 1h30, 1.5h
  let est: number | null = null;
  take(/\s~?(\d+(?:\.\d+)?)\s?h(?:rs?|ours?)?\s?(\d{1,2})?\s?(?:m(?:in)?)?(?=\s)/i, (m) => {
    est = Math.round(Number(m[1]) * 60 + (m[2] ? Number(m[2]) : 0));
    chips.push(`${est} min est.`);
  });
  if (est == null) take(/\s~?(\d{1,3})\s?(?:m|min|mins|minutes)(?=\s)/i, (m) => {
    est = Number(m[1]);
    chips.push(`${est} min est.`);
  });

  // Pages: 40p, 40pp, 40 pages, 12 pgs
  let pages: number | null = null;
  take(/\s(\d{1,4})\s?(?:p|pp|pg|pgs|pages?)(?=\s)/i, (m) => {
    pages = Number(m[1]);
    chips.push(`${pages} pages`);
  });

  // Size
  let size: Size | null = null;
  take(/\s(XL|S|M|L)(?=\s)/, (m) => {
    size = m[1] as Size;
    chips.push(`size ${size}`);
  });
  if (!size) take(/\ssize[:\s]*(xl|s|m|l)(?=\s)/i, (m) => {
    size = m[1].toUpperCase() as Size;
    chips.push(`size ${size}`);
  });

  let title = text.replace(/\s+/g, ' ').trim().replace(/^[:\-,]\s*/, '');
  if (!title) title = course ? `${course.code} task` : 'New task';
  title = title.charAt(0).toUpperCase() + title.slice(1);

  const low = ` ${title.toLowerCase()} `;
  let type: TaskType;
  if (/\b(midterm|exam|test)\b/.test(low) || (/\bfinal\b/.test(low) && !/\bfinal\s+(draft|paper|project|essay)/.test(low))) type = 'exam';
  else if (/\bquiz\b/.test(low)) type = 'quiz';
  else if (
    /\b(read|reading|chapter|ch\s?\d)/.test(low) ||
    (pages && !/\b(write|paper|essay|draft|report|response|reflection|article|proposal)\b/.test(low))
  ) type = 'reading';
  else if (/\b(article|story|op-?ed|column)\b/.test(low)) type = 'writing';
  else if (/\b(study|review|prepare|prep)\b/.test(low)) type = 'study';
  else if (/\b(buy|pick up|groceries|store|laundry|return|errand|post office|pharmacy)\b/.test(low)) type = 'errand';
  else if (/\b(enroll|register|submit|email|apply|form|pay|sign up|book|call|renew|schedule)\b/.test(low)) type = 'task';
  // Real school-style work, even without a course code.
  else if (/\b(paper|essay|report|response|reflection|draft|proposal|homework|hw|problem set|pset|assignment|project|presentation|thesis|memo|brief|outline)\b/.test(low)) type = 'assignment';
  else type = course ? 'assignment' : 'task';

  if (!areaId && course) areaId = course.area_id ?? ctx.areas.find((a) => a.kind === 'school')?.id ?? null;

  return {
    title,
    course_id: course?.id ?? null,
    area_id: areaId,
    due_date: due,
    due_min: dueMin,
    size,
    pages,
    est_min: est,
    type,
    urgent,
    difficulty,
    dread,
    weight,
    deadline,
    one_sitting: oneSitting,
    chips,
  };
}

export function parsedToTask(p: Parsed, id: string): Task {
  return {
    id,
    title: p.title,
    type: p.type,
    course_id: p.course_id,
    area_id: p.area_id,
    due_date: p.due_date,
    due_min: p.due_min,
    size: p.size,
    pages: p.pages,
    est_min: p.est_min,
    status: 'todo',
    urgent: p.urgent,
    difficulty: p.difficulty,
    dread: p.dread,
    progress: null,
    weight: p.weight,
    deadline: p.deadline,
    one_sitting: p.one_sitting || null,
  };
}

export { norm };
