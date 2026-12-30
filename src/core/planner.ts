import type {
  Area, CalEvent, Commitment, Course, ISODate, Plan, PlanSummary, ProjectFocus, Routine, Settings, Task, Term,
} from './types';
import { addDays, dateRange, daysBetween, fmtDay, fmtDuration, fmtTime, isWeekend, startOfWeek, weekday } from './dates';
import { weekendLimit, withDefaults } from './defaults';
import {
  classify, difficultyOf, dreadOf, estimateTotal, isExam, isHeavy, isLight, isLightWeight, learnedMultipliers, perTaskDayCap, workWindow, type Kind,
} from './estimate';
import { AREA_IDS } from './defaults';
import { stableId } from './ids';
import { expand, inChosenWeeks, type Snapshot } from './recurrence';
import { examPrepTasks, orphanReviewIds } from './examprep';
import { campusDay, campusPadding, hardRunOk, shortGaps } from './campus';

/*
 How a night's planning works
 ----------------------------
 1. Review: count the work you marked done (blocks and task progress) and
    work out how much is left on every open task.
 2. Look ahead: simulate the next few weeks day by day using the scheduling
    formula in FORMULA.md: each task gets a start date pushed earlier by its
    size, difficulty and dread; school goes first (with a little protected
    personal time); work is front-loaded. This decides how many minutes each
    task needs tomorrow.
 3. Lay out tomorrow: place meals, then the work blocks around your classes,
    routines and events: light work in the morning, hard work in your peak
    hours, the evening only when a deadline needs it.
*/

export interface PlanInput {
  snap: Snapshot;
  planDate: ISODate;
  now: { date: ISODate; minute: number };
  generatedBy: 'cloud' | 'device';
  generatedAt?: string;
}

export interface PlanResult {
  upserts: CalEvent[]; // planner rows for planDate (work blocks + meals)
  removeIds: string[]; // old planner rows for planDate that no longer apply
  taskUpdates: { id: string; predicted_min: number | null; do_date: ISODate | null }[];
  /** "Review: …" tasks made from exam and quiz events on the calendar (save them). */
  newTasks: Task[];
  plan: Plan;
  debug: { demand: Record<string, number>; horizon: ISODate; capacity: Record<ISODate, number> };
}

interface WorkItem {
  id: string; // task id, or "c:<commitmentId>"
  taskId: string | null;
  title: string;
  kind: Kind | 'commitment';
  remaining: number;
  total: number;
  start: ISODate;
  target: ISODate;
  due: ISODate | null;
  dueMin: number | null;
  overdue: boolean;
  urgent: boolean;
  light: boolean;
  difficulty: number;
  preferred?: 'morning' | 'afternoon' | 'evening' | 'any';
  courseId?: string | null;
  areaId?: string | null;
  school: boolean;
  /** Your priority: 0 = classes, then projects in your order, then everything else. Lower goes first. */
  rank: number;
  cap: number; // most minutes per day on this task
  starter: number; // short first session for dreaded tasks (0 = none)
  sessions: ISODate[] | null; // spaced study days (exams, quizzes)
  after: { id: string; nextDay: boolean }[]; // must follow these items
  stage?: number; // paper stages: 0 messy start, 1 rough draft, 2 shape the argument, 3 polish
  /** What this block is for (a paper stage, a project's goal step): goes in the block's notes, so its name stays short. */
  detail?: string;
  /** Flexible deadline: in a full week it slips a few days instead of taking evenings or weekend time. */
  flexible?: boolean;
  /** Share of the grade (%), and whether that makes it heavy or light. */
  weight?: number | null;
  heavy?: boolean;
  weightLow?: boolean;
  /** One sitting: never split across blocks or days. */
  oneSitting?: boolean;
  /** "Do next": ahead of everything, lowest first. */
  nextRank?: number | null;
  /** The due date has passed but a flexible deadline is still within its slip days. */
  slipping?: boolean;
  project?: string; // project this work belongs to
  floor?: { week: ISODate; days: ISODate[]; weekend: boolean }; // a project's weekly minimum
}

export const FOCUS_LABEL: Record<ProjectFocus, string> = {
  research: 'Research', drafting: 'Drafting', editing: 'Editing', mixed: 'Work session', practice: 'Practice',
};
/** Session type sets difficulty: drafting is hard, research medium, editing light. */
export const FOCUS_DIFFICULTY: Record<ProjectFocus, number> = { research: 3, drafting: 4, editing: 2, mixed: 3, practice: 2 };

/**
 * Papers follow how you write: you think by writing. A short "messy start"
 * early (one source, rough paragraphs as you read, no quality bar), then the
 * rough draft written as you read, then shaping the argument (filling gaps,
 * finding what's missing), then polish.
 */
export const PAPER_STAGE_NAMES = ['Messy start', 'Rough draft (write as you read)', 'Shape the argument', 'Polish'];
export const MESSY_START_NOTE = 'Open one source and write rough paragraphs as you read. No quality bar; you can stop when the block ends.';
function paperStages(s: Settings, total: number): { name: string; minutes: number; nextDay: boolean }[] {
  const start = Math.min(s.formula.paperStartMin, total);
  const rest = total - start;
  const rough = r5(rest * s.formula.paperRoughShare);
  const shape = r5(rest * s.formula.paperShapeShare);
  return [
    { name: PAPER_STAGE_NAMES[0], minutes: start, nextDay: false },
    { name: PAPER_STAGE_NAMES[1], minutes: rough, nextDay: false }, // can carry straight on from the messy start
    { name: PAPER_STAGE_NAMES[2], minutes: shape, nextDay: false },
    { name: PAPER_STAGE_NAMES[3], minutes: Math.max(0, rest - rough - shape), nextDay: false },
  ];
}

/**
 * School-level work: has a course, sits in a school area, or belongs to a
 * project treated like class work (thesis, Guardian, Prospect).
 */
export function isSchoolTask(
  t: Pick<Task, 'course_id' | 'area_id' | 'project_id'>,
  areas: Map<string, Area>,
  projects: Map<string, Commitment> = new Map(),
): boolean {
  if (t.course_id) return true;
  if (t.project_id && projects.get(t.project_id)?.category === 'class') return true;
  return !!t.area_id && areas.get(t.area_id)?.kind === 'school';
}

/**
 * Flexible deadline? Your choice on the task, else: class work, project tasks and anything in
 * Academics, Career & Law or Writing are hard; personal tasks are flexible.
 */
export function isFlexible(
  t: Pick<Task, 'deadline' | 'course_id' | 'area_id' | 'project_id'>,
  areas: Map<string, Area>,
  projects: Map<string, Commitment> = new Map(),
): boolean {
  if (t.deadline) return t.deadline === 'flexible';
  if (t.course_id || t.project_id || isSchoolTask(t, areas, projects)) return false;
  return !t.area_id || ![AREA_IDS.academics, AREA_IDS.career, AREA_IDS.writing].includes(t.area_id);
}

/** "Do next" places: a new one goes to the end of the line. */
export function nextRankAfter(tasks: Pick<Task, 'next_rank' | 'status' | 'deleted'>[]): number {
  return Math.max(0, ...tasks.filter((t) => !t.deleted && t.status !== 'done' && t.next_rank != null).map((t) => t.next_rank!)) + 1;
}

/** Where a project sits in your priority order (classes are 0). Unranked projects come after the ranked ones. */
export function projectRank(p: Pick<Commitment, 'priority'> | undefined): number {
  return p?.priority != null && p.priority > 0 ? p.priority : RANK_UNRANKED;
}
const RANK_UNRANKED = 500;
const RANK_OTHER = 1000;
/** A task's priority: classes first, then its project's place in your order, then everything else. */
export function taskRank(
  t: Pick<Task, 'course_id' | 'area_id' | 'project_id'>,
  areas: Map<string, Area>,
  projects: Map<string, Commitment> = new Map(),
): number {
  if (t.course_id) return 0;
  if (t.project_id && projects.has(t.project_id)) return projectRank(projects.get(t.project_id));
  return !!t.area_id && areas.get(t.area_id)?.kind === 'school' ? 0 : RANK_OTHER;
}
/** Projects from the bottom of your priority order up: the first to give way in a tight week. */
export function lowestFirst<P extends Pick<Commitment, 'priority' | 'name' | 'category'>>(ps: P[]): P[] {
  // Same place in the order: personal and club give way before "Like class work".
  const cls = (p: P) => ((p.category ?? 'personal') === 'class' ? 1 : 0);
  return [...ps].sort((a, b) => projectRank(b) - projectRank(a) || cls(a) - cls(b) || a.name.localeCompare(b.name));
}

/** Order items so anything they depend on comes first, otherwise keeping the given order. */
function withDepsFirst<T extends { id: string; after: { id: string }[] }>(xs: T[]): T[] {
  const byId = new Map(xs.map((x) => [x.id, x]));
  const out: T[] = [];
  const seen = new Set<string>();
  const visiting = new Set<string>();
  const visit = (x: T) => {
    if (seen.has(x.id) || visiting.has(x.id)) return;
    visiting.add(x.id);
    for (const a of x.after) {
      const p = byId.get(a.id);
      if (p) visit(p);
    }
    visiting.delete(x.id);
    seen.add(x.id);
    out.push(x);
  };
  xs.forEach(visit);
  return out;
}

type Interval = [number, number];

const alive = <T extends { deleted?: boolean }>(xs: T[]) => xs.filter((x) => !x.deleted);
const len = (e: { start_min?: number | null; end_min?: number | null }) =>
  e.start_min != null && e.end_min != null ? Math.max(0, e.end_min - e.start_min) : 0;
const r5 = (n: number) => Math.round(n / 5) * 5;

function mergeIntervals(xs: Interval[]): Interval[] {
  const s = xs.filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  const out: Interval[] = [];
  for (const iv of s) {
    const last = out[out.length - 1];
    if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
    else out.push([iv[0], iv[1]]);
  }
  return out;
}

/** Free gaps inside [from, to] given busy intervals. */
function gaps(busy: Interval[], from: number, to: number): Interval[] {
  const out: Interval[] = [];
  let cur = from;
  for (const [a, b] of mergeIntervals(busy)) {
    if (b <= cur) continue;
    if (a >= to) break;
    if (a > cur) out.push([cur, Math.min(a, to)]);
    cur = Math.max(cur, b);
  }
  if (cur < to) out.push([cur, to]);
  return out;
}

function freeMinutes(busy: Interval[], from: number, to: number): number {
  return gaps(busy, from, to).reduce((s, [a, b]) => s + (b - a), 0);
}

function routineActiveOn(r: Routine, d: ISODate, terms: Term[]): boolean {
  if (!r.active || r.deleted) return false;
  if (!r.days.includes(weekday(d))) return false;
  if (r.active_from && d < r.active_from) return false;
  if (r.active_until && d > r.active_until) return false;
  return inChosenWeeks(r.weeks, terms, d);
}


export function planDay(input: PlanInput): PlanResult {
  const { planDate, now } = input;
  // Exams and quizzes on the calendar get a review task (and so review sessions).
  const newTasks = examPrepTasks(input.snap, now.date);
  const snap = newTasks.length ? { ...input.snap, tasks: [...input.snap.tasks, ...newTasks] } : input.snap;
  const s: Settings = withDefaults(snap.settings?.data);
  const courses = new Map<string, Course>(alive(snap.courses).map((c) => [c.id, c]));
  // Reviews for an exam you've deleted or skipped aren't planned or warned about.
  const orphans = new Set(orphanReviewIds(snap));
  const tasks = alive(snap.tasks).filter((t) => !orphans.has(t.id));
  const learned = learnedMultipliers(tasks);
  const events = alive(snap.events);
  const plannerRows = events.filter((e) => e.source === 'planner');

  // ---------- 1. Review: minutes already done per task ----------
  const doneMinByTask = new Map<string, number>();
  for (const e of plannerRows) {
    if (!e.task_id) continue;
    // Minutes you actually worked (timer, evening check-in) count instead of the block's length,
    // even on a block you didn't tick.
    const m = e.done ? (e.actual_min ?? len(e)) : (e.actual_min ?? 0);
    if (m > 0) doneMinByTask.set(e.task_id, (doneMinByTask.get(e.task_id) ?? 0) + m);
  }

  // Rows for the plan date we keep: anything already marked done, and when
  // planning today, anything already in the past.
  const keep = plannerRows.filter(
    (e) => e.date === planDate && (e.done || (planDate === now.date && (e.end_min ?? 0) <= now.minute)),
  );
  const keepIds = new Set(keep.map((e) => e.id));
  // Work in kept rows for the plan date counts as done already (above) only if
  // marked done; past-but-unmarked rows are treated as not done.

  const areas = new Map<string, Area>(alive(snap.areas).map((a) => [a.id, a]));
  const allProjects = new Map(alive(snap.commitments).map((p) => [p.id, p]));
  const items: WorkItem[] = [];
  const taskUpdates: PlanResult['taskUpdates'] = [];
  const predictedById = new Map<string, number>();
  const lastItemOfTask = new Map<string, string>();
  const openTaskIds = new Set(tasks.filter((t) => t.status !== 'done').map((t) => t.id));
  const workDone = new Set<string>(); // all planned time done, just not ticked
  for (const t of tasks) {
    if (t.status === 'done') continue;
    const est = estimateTotal(t, s, courses, learned);
    predictedById.set(t.id, est.minutes);
    const doneMin = doneMinByTask.get(t.id) ?? 0;
    let remaining: number;
    if (t.progress != null && t.progress > 0) remaining = est.minutes * (1 - Math.min(100, t.progress) / 100);
    else remaining = est.minutes - doneMin;
    // Exam and quiz reviews: once the exam has passed, or you've done the review
    // time, there's nothing left to plan (no "Overdue", no extra time).
    const reviewKind = est.kind === 'exam' || est.kind === 'midterm' || est.kind === 'quiz';
    if (reviewKind && ((t.due_date && t.due_date < planDate) || remaining <= 10)) continue;
    // Planned time is used up but you didn't mark it done. A short task (under an
    // hour), or one already 1.5x past its estimate, gets nothing more: it waits in
    // "Check off today" for your tick. A longer one gets a bit more time. Either way,
    // steps that come after it no longer wait on it.
    if (remaining <= 10) {
      workDone.add(t.id);
      if (est.minutes < 60 || doneMin >= est.minutes * 1.5) continue;
      remaining = Math.max(15, r5(est.minutes * 0.25));
    }
    remaining = r5(remaining);
    if (t.due_date && t.due_date < now.date && !t.urgent && remaining <= 0) continue;
    const kind = est.kind;
    const flexible = isFlexible(t, areas, allProjects);
    const win = workWindow(t, remaining, est.minutes, s, courses, planDate, { flexible });
    // "Do next": as soon as possible, whatever its start date would have been.
    if (t.next_rank != null && !win.sessions) win.start = planDate;
    const oneSitting = !!t.one_sitting;
    const difficulty = difficultyOf(t, kind);
    const started = doneMin > 0 || (t.progress ?? 0) > 0;
    const base: WorkItem = {
      id: t.id,
      taskId: t.id,
      title: t.title,
      kind,
      remaining,
      total: est.minutes,
      start: win.start,
      target: win.target,
      due: t.due_date,
      dueMin: t.due_min ?? s.defaultDueMin,
      overdue: win.overdue,
      urgent: !!t.urgent,
      light: isLight(t, kind),
      difficulty,
      courseId: t.course_id,
      areaId: t.area_id,
      school: isSchoolTask(t, areas, allProjects),
      rank: taskRank(t, areas, allProjects),
      project: t.project_id ?? undefined,
      cap: oneSitting ? Math.max(remaining, perTaskDayCap(difficulty, s)) : perTaskDayCap(difficulty, s),
      starter:
        !oneSitting && !started && !win.sessions && dreadOf(t) >= s.formula.starterDreadAt && remaining > s.formula.starterMin
          ? s.formula.starterMin
          : 0,
      sessions: oneSitting ? null : win.sessions,
      after: [],
      flexible,
      weight: t.weight ?? null,
      heavy: isHeavy(t, s),
      weightLow: isLightWeight(t, s),
      oneSitting,
      nextRank: t.next_rank ?? null,
      slipping: !!win.slipping,
    };
    // Big writing (papers, essays, articles) becomes messy start → rough draft → shape the argument → polish.
    // A class "writing" task is an essay too; articles for Guardian/Prospect keep their own main-push flow.
    const writing = kind === 'paper' || kind === 'short' || (kind === 'article' && !!t.course_id);
    if (writing && !oneSitting && est.minutes >= s.formula.splitPapersOverMin && !win.overdue) {
      let consumed = est.minutes - remaining;
      let prev: string | null = null;
      // The messy start is due by a fixed day before the due date (skipping it doesn't push it back),
      // and never later than when the main work would start anyway.
      const startBy = (() => {
        const fixed = t.due_date ? addDays(t.due_date, -s.formula.paperStartDaysBefore) : win.start;
        const x = fixed < win.start ? fixed : win.start;
        return x < planDate ? planDate : x;
      })();
      paperStages(s, est.minutes).forEach((st, i) => {
        const share = st.minutes;
        const use = Math.min(consumed, share);
        consumed -= use;
        const left = r5(share - use);
        if (left < 10) return;
        const id = `${t.id}#${i}`;
        items.push({
          ...base,
          id,
          title: t.title,
          detail: st.name,
          remaining: left,
          starter: 0,
          after: prev ? [{ id: prev, nextDay: st.nextDay }] : [],
          stage: i,
          // Once you've started, the rough draft may begin the day after the messy start's day, if that's
          // earlier than it would have anyway: more room, and writing carries on while the start is fresh.
          ...(i === 1 && addDays(startBy, 1) < base.start ? { start: addDays(startBy, 1) < planDate ? planDate : addDays(startBy, 1) } : {}),
          ...(i === 0 ? (() => {
            // In the week before that day: early, but not weeks before you'd do anything with it.
            const opens = addDays(startBy, -6);
            let from = opens > planDate ? opens : planDate;
            if (t.start_date && t.start_date > from) from = t.start_date;
            return { start: from, target: startBy < from ? from : startBy };
          })() : {}),
        });
        prev = id;
      });
      if (prev) lastItemOfTask.set(t.id, prev);
      continue;
    }
    items.push(base);
    lastItemOfTask.set(t.id, t.id);
  }
  // "After" links between tasks: start the day after the earlier one is finished.
  for (const t of tasks) {
    if (t.status === 'done' || !t.after_id || !openTaskIds.has(t.after_id) || workDone.has(t.after_id)) continue;
    const pred = lastItemOfTask.get(t.after_id);
    if (!pred) continue;
    const firstOwn = items.find((i) => i.taskId === t.id && !i.after.length);
    if (firstOwn) firstOwn.after.push({ id: pred, nextDay: true });
  }

  // ---------- 2. Look ahead ----------
  const maxTarget = items.reduce((m, i) => (i.target > m ? i.target : m), addDays(planDate, 7));
  const horizon = maxTarget > addDays(planDate, 28) ? addDays(planDate, 28) : maxTarget;
  const days = dateRange(planDate, horizon);
  // Ticked blocks stay on the calendar but no longer hold their time: finish early, re-plan, and
  // the next work can go in the slots you freed (shown alongside what you ticked).
  const doneKept = new Set(keep.filter((e) => e.done).map((e) => e.id));
  // Toward the day's limit, a ticked block counts only for its scheduled time that has already passed.
  // Ticked blocks scheduled for later (you finished early: the estimate was too big) free both their
  // slot and their share of the limit, so a re-plan keeps the streak going in that time.
  const passed = (e: CalEvent) =>
    planDate < now.date ? len(e) : planDate > now.date ? 0 : Math.max(0, Math.min(e.end_min ?? 0, now.minute) - (e.start_min ?? 0));
  const tickedMin = keep.filter((e) => e.done && e.calendar === 'work').reduce((a, e) => a + passed(e), 0);
  // A streak: re-planning today with blocks ticked before their scheduled time.
  const streak = planDate === now.date && keep.some((e) => e.done && e.calendar === 'work' && (e.start_min ?? 0) >= now.minute);
  const ticked = (d: ISODate) => (d === planDate ? tickedMin : 0);
  const occ = expand(snap, planDate, horizon).filter(
    (o) => o.source !== 'planner' || (keepIds.has(o.eventId ?? '') && !doneKept.has(o.eventId ?? '')),
  );

  const fixedBusy = new Map<ISODate, Interval[]>();
  for (const d of days) fixedBusy.set(d, []);
  for (const o of occ) {
    if (o.start_min == null || o.end_min == null) continue;
    fixedBusy.get(o.date)?.push([o.start_min, o.end_min]);
  }
  if (planDate === now.date) fixedBusy.get(planDate)!.push([0, Math.min(s.hardEnd, now.minute + 15)]);

  // Class days: walking time after each class and arriving early to the next;
  // gaps between classes that are too short for hard work.
  const tooShortForHard = new Map<ISODate, Interval[]>();
  if (s.campus.enabled) {
    const classTimes = new Map<ISODate, Interval[]>();
    for (const o of occ) {
      if (o.source !== 'class' || o.start_min == null || o.end_min == null) continue;
      if (!classTimes.has(o.date)) classTimes.set(o.date, []);
      classTimes.get(o.date)!.push([o.start_min, o.end_min]);
    }
    for (const [d, times] of classTimes) {
      const cd = campusDay(times);
      if (!cd || !fixedBusy.has(d)) continue;
      fixedBusy.get(d)!.push(...campusPadding(cd, s));
      tooShortForHard.set(d, shortGaps(cd, s));
    }
  }
  const hardBusy = (d: ISODate, busy: Interval[]) => [...busy, ...(tooShortForHard.get(d) ?? [])];

  const routines = alive(snap.routines);
  const mealMin = (d: ISODate) =>
    routines.filter((r) => r.flexible && routineActiveOn(r, d, snap.terms)).reduce((a, r) => a + (r.duration_min ?? 30), 0);

  const daysOff = new Set(s.daysOff ?? []);
  // The day after an exam, a midterm or a big paper is lighter (Setup: "Day after an exam").
  const afterBig = new Set<ISODate>();
  if (s.formula.afterExamPct < 100) {
    for (const t of alive(snap.tasks)) {
      if (!t.due_date) continue;
      const k = classify(t);
      const bigPaper = k === 'paper' && (isHeavy(t, s) || (t.est_min ?? t.predicted_min ?? 0) >= s.formula.splitPapersOverMin);
      if (isExam(k) || bigPaper) afterBig.add(addDays(t.due_date, 1));
    }
  }
  const dayCap = (d: ISODate) => {
    if (daysOff.has(d)) return 0;
    if (!isWeekend(d) && afterBig.has(d)) return r5((s.weekdayCapMin * s.formula.afterExamPct) / 100);
    if (!isWeekend(d)) return s.weekdayCapMin;
    if (s.weekendMode === 'normal') return s.weekdayCapMin;
    if (s.weekendMode === 'half') return Math.round(s.weekdayCapMin / 2);
    return 0;
  };
  const isWorkday = (d: ISODate) => dayCap(d) > 0;
  // Weekend overflow tries Saturdays before Sundays (Sunday is your chore/reset day).
  const satFirst = (ds: ISODate[]) => [...ds.filter((d) => weekday(d) !== 'Sun'), ...ds.filter((d) => weekday(d) === 'Sun')];
  const weekOf = (d: ISODate) => startOfWeek(d, s.weekStart);

  // Protected personal time: a share of each workday that school can't take,
  // unless a school task is due within a couple of days.
  const workdaysPerWeek = s.weekendMode === 'normal' ? 7 : 5;
  const perDayPersonal = r5(s.formula.personalMinPerWeek / workdaysPerWeek);

  // ---- Projects: what each one has done, and what it needs per week ----
  const projects = alive(snap.commitments).filter((p) => p.active && p.hours_per_week > 0);
  const taskProject = new Map(tasks.filter((t) => t.project_id).map((t) => [t.id, t.project_id!]));
  const projectDoneMin = (pid: string, from?: ISODate, to?: ISODate) =>
    plannerRows
      .filter((e) => e.done && e.calendar === 'work' && (!from || e.date >= from) && (!to || e.date <= to))
      .filter((e) => (e.source_key ?? '').includes(`:p:${pid}:`) || (e.task_id != null && taskProject.get(e.task_id) === pid))
      .reduce((a, e) => a + len(e), 0);
  const projectWeekly = (p: Commitment) => {
    const floorMin = p.hours_per_week * 60;
    if (!p.total_hours || !p.end_date) return floorMin;
    // Catch-up: hours left ÷ weeks left, if that's more than the minimum.
    const left = p.total_hours * 60 - projectDoneMin(p.id);
    const weeksLeft = Math.max(1, Math.floor(daysBetween(weekOf(planDate), weekOf(p.end_date)) / 7) + 1);
    return Math.max(floorMin, Math.ceil(left / weeksLeft / 15) * 15);
  };
  const projectOn = (p: Commitment, d: ISODate) =>
    (!p.start_date || d >= p.start_date) && (!p.end_date || d <= p.end_date) && inChosenWeeks(p.weeks, snap.terms, d);
  // A project linked to a goal names its sessions after the goal's next unchecked step.
  const goalStepTitle = (p: Commitment): string | null => {
    if (!p.goal_id) return null;
    const g = (snap.goals ?? []).find((x) => x.id === p.goal_id && !x.deleted);
    const next = g?.steps.find((st) => !st.done);
    // Long examples in parentheses stay in Goals; the block gets the short name.
    return next ? next.text.replace(/\s*\(e\.g\..*$/i, '').trim() : null;
  };
  const isMilestone = (i: WorkItem) => !!i.project && projects.some((p) => p.id === i.project) && !i.floor;

  /**
   * One run of the look-ahead. `levels` says, per week and project (key
   * "week|project"), how far a crunch has pushed it: 0 normal, 1 its minimum
   * moved to the weekend, 2 its minimum dropped this week.
   */
  function simulate(levels: Map<string, number>, extraOk: (d: ISODate) => boolean) {
    const capacity: Record<ISODate, number> = {};
    const hardCap: Record<ISODate, number> = {}; // hard work can't use the light-only morning
    const eveningCap: Record<ISODate, number> = {};
    // Weekend time you'd normally keep free, in two parts: up to your weekend
    // limit (used before evenings), and the rest (only on days you've OK'd).
    const weekendSoft: Record<ISODate, number> = {};
    const weekendExtra: Record<ISODate, number> = {};
    for (const d of days) {
      const busy = fixedBusy.get(d)!;
      const startOfDay = isWeekend(d) && s.weekendMode !== 'normal' ? s.weekendStartMin : s.dayStart;
      const free = Math.max(0, freeMinutes(busy, startOfDay, s.softEnd) - mealMin(d));
      capacity[d] = Math.min(Math.max(0, dayCap(d) - ticked(d)), free);
      // Afternoon room, less meals and a break between blocks.
      const afternoon = freeMinutes(hardBusy(d, busy), Math.max(s.dayStart, s.lightMorningUntil), s.softEnd) - mealMin(d);
      hardCap[d] = Math.max(0, Math.min(capacity[d], afternoon - 2 * s.breakMin));
      // Weekend days count as weekend time, evenings included: "evenings" means weeknights.
      const weekendDay = isWeekend(d) && s.weekendMode !== 'normal';
      eveningCap[d] = daysOff.has(d) || weekendDay ? 0 : freeMinutes(busy, s.softEnd, s.hardEnd);
      const reserve = isWeekend(d) && s.weekendMode !== 'normal' && !daysOff.has(d) ? Math.max(0, Math.min(s.weekdayCapMin, free) - capacity[d]) : 0;
      weekendSoft[d] = Math.min(reserve, Math.max(0, weekendLimit(s, d) - ticked(d) - capacity[d]));
      weekendExtra[d] = reserve - weekendSoft[d];
    }
    // Daily slack: part of each weekday stays unplanned, so a block that runs long doesn't push
    // everything later. A deadline that needs it gets it back before any evening or weekend.
    const slack: Record<ISODate, number> = {};
    for (const d of days) {
      slack[d] = !isWeekend(d) && capacity[d] > 0 ? r5((capacity[d] * s.formula.slackPct) / 100) : 0;
      capacity[d] -= slack[d];
      hardCap[d] = Math.min(hardCap[d], capacity[d]);
    }
    const releaseSlack = (d: ISODate) => {
      if (!slack[d]) return;
      capacity[d] += slack[d];
      hardCap[d] += slack[d];
      slack[d] = 0;
    };
    const extraUsed: Record<ISODate, number> = {};

    const personalReserve: Record<ISODate, number> = {};
    for (const d of days) {
      const wanted = items.some((i) => !i.school && i.remaining > 0 && i.start <= d && d <= i.target);
      const schoolCrunch = items.some(
        (i) => i.school && i.remaining > 0 && (i.overdue || (i.due != null && i.due >= d && i.due <= addDays(d, s.formula.personalYieldDays))),
      );
      personalReserve[d] = wanted && !schoolCrunch && isWorkday(d) ? Math.min(perDayPersonal, capacity[d], hardCap[d]) : 0;
    }
    const personalUsed: Record<ISODate, number> = Object.fromEntries(days.map((d) => [d, 0]));

    const used: Record<ISODate, number> = Object.fromEntries(days.map((d) => [d, 0]));
    const hardUsed: Record<ISODate, number> = Object.fromEntries(days.map((d) => [d, 0]));
    const bigOnDay: Record<ISODate, Set<string>> = Object.fromEntries(days.map((d) => [d, new Set<string>()]));
    const assign: Record<string, Record<ISODate, number>> = {};
    const taskDay: Record<string, Record<ISODate, number>> = {}; // per task (stages share the daily cap)
    const bigKey = (it: WorkItem) => it.taskId ?? it.id;
    const add = (it: WorkItem, d: ISODate, m: number) => {
      assign[it.id] ??= {};
      assign[it.id][d] = (assign[it.id][d] ?? 0) + m;
      const k = bigKey(it);
      taskDay[k] ??= {};
      taskDay[k][d] = (taskDay[k][d] ?? 0) + m;
      used[d] += m;
      if (!it.light) hardUsed[d] += m;
      if (!it.school) personalUsed[d] += m;
      if (isBig(it)) bigOnDay[d].add(k);
    };
    // The "2-3 tasks a day" limit is about focused work; quick items, errands
    // and admin don't count toward it.
    const isBig = (it: WorkItem) =>
      it.total > s.smallTaskMin && it.kind !== 'errand' && it.kind !== 'admin';
    const canTakeBig = (it: WorkItem, d: ISODate) =>
      !isBig(it) || bigOnDay[d].has(bigKey(it)) || bigOnDay[d].size < s.maxBigTasksPerDay;
    const room = (it: WorkItem, d: ISODate) => {
      // A personal or club minimum moved to the weekend uses weekend time (within the weekend limit).
      if (it.floor?.weekend && dayCap(d) === 0) return Math.max(0, weekendSoft[d]);
      const held = it.school ? Math.max(0, personalReserve[d] - personalUsed[d]) : 0;
      const total = capacity[d] - used[d];
      // Hard work keeps to the afternoon, unless you've allowed mornings in a crunch and it's due now.
      const morningOk = it.light || (s.crunchHardMorning && (it.overdue || it.target <= d));
      const free = morningOk ? total : Math.min(total, hardCap[d] - hardUsed[d]);
      return Math.max(0, free - held);
    };
    // One sitting needs one stretch long enough (meals can move, so they don't count).
    const longestGap = (it: WorkItem, d: ISODate) =>
      Math.max(0, ...gaps(it.light ? fixedBusy.get(d)! : hardBusy(d, fixedBusy.get(d)!), it.light ? s.dayStart : s.lightMorningUntil, s.hardEnd).map(([a, b]) => b - a));
    const capLeft = (it: WorkItem, d: ISODate) => Math.max(0, it.cap - (taskDay[bigKey(it)]?.[d] ?? 0));

    const firstDay = new Map<string, ISODate>();
    const lastDay = new Map<string, ISODate>();
    const itemById = new Map(items.map((i) => [i.id, i]));
    const shortfall = new Map<string, number>();
    const overtime = new Set<string>(); // needs tomorrow's evening or weekend time
    const weekendInvaded = new Set<ISODate>(); // weeks where class work needed more weekend than your limit, or didn't fit
    const eveningsTaken = new Set<ISODate>(); // weeks where class work needed 8-10 pm

    const allocate = (it: WorkItem) => {
      if (it.remaining <= 0) return;
      // Can't start before what it depends on is done.
      let earliest = it.start;
      let floor = planDate;
      for (const a of it.after) {
        const pred = itemById.get(a.id);
        if (!pred) continue;
        const end = lastDay.get(a.id) ?? (pred.remaining > 0 ? pred.target : null);
        if (!end) continue;
        const bound = a.nextDay ? addDays(end, 1) : end;
        if (bound > earliest) earliest = bound;
        if (bound > floor) floor = bound;
      }
      const target = it.target >= earliest ? it.target : earliest;
      const window = it.floor ? it.floor.days : days.filter((d) => d >= earliest && d <= target);
      if (!window.length) {
        // Can't start until after the look-ahead (4 weeks): not in view yet, not short.
        if (earliest > horizon) return;
        shortfall.set(it.id, it.remaining);
        return;
      }
      let left = it.remaining;
      const give = (d: ISODate, m: number) => {
        if (it.floor?.weekend && dayCap(d) === 0) {
          weekendSoft[d] -= m;
          capacity[d] += m;
          hardCap[d] += m;
        }
        add(it, d, m);
        left -= m;
        if (!firstDay.has(it.id) || d < firstDay.get(it.id)!) firstDay.set(it.id, d);
        if (!lastDay.has(it.id) || d > lastDay.get(it.id)!) lastDay.set(it.id, d);
      };
      const tryDay = (d: ISODate, most: number, ignoreBigLimit = false) => {
        if (left <= 0) return;
        // Protected personal time isn't blocked by the big-tasks-per-day limit.
        const reserveLeft = it.school ? 0 : Math.max(0, personalReserve[d] - personalUsed[d]);
        if (!canTakeBig(it, d) && !it.floor && !ignoreBigLimit) most = Math.min(most, reserveLeft);
        const limit = Math.min(most, capLeft(it, d), room(it, d));
        let m = Math.min(left, limit);
        // Don't leave a scrap smaller than a block: take it all now, or leave a proper block for later.
        const tail = left - m;
        if (tail > 0 && tail < s.minBlockMin) {
          if (tail <= 15 && most === Infinity && room(it, d) >= left) m = left; // up to 15 min over the cap
          else if (m - (s.minBlockMin - tail) >= s.minBlockMin) m -= s.minBlockMin - tail;
        }
        // One sitting: all of it on one day, or none.
        if (it.oneSitting && (m < left || longestGap(it, d) < left)) return;
        if (m > 0 && m >= Math.min(left, s.minBlockMin)) give(d, m);
      };

      // a. Spaced days (exams, quizzes, project sessions): an even share on each.
      if (it.sessions) {
        const sessionDays = it.sessions.filter((d) => window.includes(d));
        const per = Math.ceil(left / Math.max(1, sessionDays.length) / 15) * 15;
        for (const d of sessionDays) {
          if ((!it.floor || !it.floor.weekend) && dayCap(d) === 0 && !daysOff.has(d)) {
            // A review session on a weekend (the day before a Monday exam) uses your
            // weekend morning, within that day's limit. A habit's session on a day you
            // picked for it (LSAT every day) doesn't count against the limit.
            const habit = !!it.floor;
            const m = Math.min(left, per, capLeft(it, d), habit ? Infinity : Math.max(0, weekendSoft[d]));
            if (m > 0 && m >= Math.min(left, s.minBlockMin)) {
              if (!habit) weekendSoft[d] -= m;
              capacity[d] += m;
              hardCap[d] += m;
              give(d, m);
              if (d === planDate) overtime.add(it.id);
            }
          } else tryDay(d, per, !it.floor); // a review session isn't held back by the big-tasks-a-day limit
        }
      }
      // b. Front-loaded: as much as the daily cap allows, earliest days first.
      //    Dreaded tasks open with a short "get started" session.
      // (Reviews that didn't fit their session days go as close to the exam as possible.)
      const review = it.sessions && !it.floor;
      for (const d of review ? [...window].reverse() : window) {
        if (left <= 0) break;
        const first = !firstDay.has(it.id);
        tryDay(d, first && it.starter ? it.starter : Infinity, !!review);
      }
      // Project minimums never spill into evenings or weekends: those are for deadlines.
      if (it.floor) return;
      // c. Still short: pull it earlier than its start date where there's room.
      if (left > 0 && !it.sessions) {
        for (const d of days.filter((x) => x >= floor && x < earliest)) tryDay(d, Infinity);
      }
      // The days between finish-by and the real due date (used last, but their
      // weekend hours still come before any evening).
      const dueLast = it.due ? (it.dueMin != null && it.dueMin >= s.lightMorningUntil ? it.due : addDays(it.due, -1)) : null;
      const extDays = dueLast && it.due && it.due > target ? days.filter((d) => d > target && d <= dueLast) : [];
      const squeeze = (win: ISODate[], weekendFirst: ISODate[] = win) => {
        // c2. A deadline beats the "3 big tasks a day" limit and the daily slack: use free daytime before evenings.
        for (const d of win) {
          if (left <= 0) break;
          tryDay(d, Infinity, true);
          if (left > 0 && slack[d]) {
            releaseSlack(d);
            tryDay(d, Infinity, true);
          }
        }
        // A flexible deadline doesn't take evenings or weekend time: it slips instead (below).
        if (it.flexible) return;
        // d. Overflow, in your order: weekend days up to your weekend limit (3h),
        //    then evenings (8-10 pm), then more weekend time only on days you've OK'd.
        const useWeekend = (pool: Record<ISODate, number>, isExtra: boolean, over: ISODate[] = win) => {
          for (const d of over) {
            if (left <= 0) break;
            if (isExtra && !extraOk(d)) continue;
            const m = Math.min(left, Math.max(0, pool[d]));
            if (m > 0 && m >= Math.min(left, s.minBlockMin)) {
              pool[d] -= m;
              capacity[d] += m;
              hardCap[d] += m;
              give(d, m);
              if (d === planDate) overtime.add(it.id);
              if (isExtra) {
                extraUsed[d] = (extraUsed[d] ?? 0) + m;
                if (it.school) weekendInvaded.add(weekOf(d));
              }
            }
          }
        };
        useWeekend(weekendSoft, false, satFirst(weekendFirst));
        for (const d of win) {
          if (left <= 0) break;
          const m = Math.min(left, eveningCap[d]);
          if (m > 0 && m >= Math.min(left, s.minBlockMin)) {
            eveningCap[d] -= m;
            capacity[d] += m;
            hardCap[d] += m;
            give(d, m);
            if (d === planDate) overtime.add(it.id);
            // Class work needing evenings is a tight week: personal minimums move to the weekend.
            if (it.school) eveningsTaken.add(weekOf(d));
          }
        }
        // Saturday before Sunday (your chore/reset day).
        useWeekend(weekendExtra, true, satFirst(win));
      };
      squeeze(window, [...window, ...extDays]);
      // e. Missing the finish-by date isn't missing the deadline: use the days
      //    between finish-by and the due date before calling it short.
      if (left > 0 && extDays.length) {
        for (const d of extDays) {
          if (left <= 0) break;
          tryDay(d, Infinity);
        }
        squeeze(extDays);
      }
      // f. Flexible: the few days after the due date, daytime only (and their slack if needed).
      let lastPossible = dueLast ?? target;
      if (left > 0 && it.flexible && it.due) {
        const until = addDays(it.due, s.formula.flexSlipDays);
        const slipDays = days.filter((d) => d > (dueLast ?? target) && d <= until && d >= floor);
        for (const d of slipDays) {
          if (left <= 0) break;
          tryDay(d, Infinity, true);
          if (left > 0 && slack[d]) {
            releaseSlack(d);
            tryDay(d, Infinity, true);
          }
        }
        lastPossible = until;
      }
      // Only short if the last day it could be worked on is within the look-ahead;
      // days past it aren't modelled yet, so what's left simply comes later.
      if (left > 0 && lastPossible <= horizon) {
        shortfall.set(it.id, left);
        if (it.school) weekendInvaded.add(weekOf(target));
      }
    };

    // Who gets time first: overdue/urgent; project milestones; project weekly
    // minimums; personal things due within a day; school; personal. Within
    // each, the least slack first (critical ratio = workdays left before
    // finish-by ÷ sessions still needed).
    const sorted = (xs: WorkItem[]) => withDepsFirst([...xs].sort(byPriority));
    const urgent = items.filter((i) => tier(i) <= 0);
    const milestones = items.filter((i) => tier(i) > 0 && isMilestone(i));
    // Exam and quiz reviews claim their session days before project minimums.
    const isReview = (i: WorkItem) => !!i.sessions && (i.kind === 'exam' || i.kind === 'midterm' || i.kind === 'quiz');
    const reviews = items.filter((i) => tier(i) > 0 && !isMilestone(i) && isReview(i));
    const rest = items.filter((i) => tier(i) > 0 && !isMilestone(i) && !isReview(i));
    sorted(urgent).forEach(allocate);
    sorted(milestones).forEach(allocate);
    sorted(reviews).forEach(allocate);

    // Weeks with an article's main push: its due week, and any week it gets time.
    const pushWeeks = new Set<ISODate>();
    for (const t of tasks) {
      if (!t.main_push || t.status === 'done') continue;
      if (t.due_date) pushWeeks.add(weekOf(t.due_date));
      for (const it of items.filter((i) => i.taskId === t.id)) for (const d of Object.keys(assign[it.id] ?? {})) pushWeeks.add(weekOf(d));
    }

    // Weekly minimums, less what this week's milestones already cover.
    const floors: WorkItem[] = [];
    const status = new Map<string, 'normal' | 'weekend' | 'dropped' | 'paused'>();
    for (const p of projects) {
      const weekly = projectWeekly(p);
      const focus = (p.focus ?? 'mixed') as ProjectFocus;
      // Session type sets difficulty; older commitments may have their own rating.
      const difficulty = p.focus ? FOCUS_DIFFICULTY[focus] : p.difficulty ?? FOCUS_DIFFICULTY.mixed;
      for (const wk of [...new Set(days.map(weekOf))]) {
        const level = levels.get(`${wk}|${p.id}`) ?? 0;
        const inWeek = days.filter((d) => weekOf(d) === wk && projectOn(p, d) && !daysOff.has(d));
        const weekend = level === 1;
        if (wk === weekOf(planDate)) status.set(p.id, level >= 2 ? 'dropped' : weekend ? 'weekend' : 'normal');
        if (level >= 2) continue;
        // A project set to specific days (a daily habit) uses exactly those, weekends included;
        // otherwise its sessions go on weekdays.
        const explicitDays = p.days.length > 0;
        const candidates = weekend
          ? inWeek.filter((d) => isWeekend(d))
          : inWeek.filter((d) => (explicitDays ? p.days.includes(weekday(d)) && (isWeekend(d) || isWorkday(d)) : !isWeekend(d) && isWorkday(d)));
        if (!candidates.length) continue;
        // Article weeks: while an article's main push is due or being worked on, this project waits.
        if (p.pause_for_articles && pushWeeks.has(wk)) {
          if (wk === weekOf(planDate)) status.set(p.id, 'paused');
          continue;
        }
        const milestoneMin = items
          .filter((i) => i.project === p.id)
          .reduce((a, i) => a + Object.entries(assign[i.id] ?? {}).filter(([d]) => weekOf(d) === wk).reduce((x, [, m]) => x + m, 0), 0);
        const doneThisWeek = wk === weekOf(planDate) ? projectDoneMin(p.id, wk, addDays(wk, 6)) : 0;
        const need = r5(Math.max(0, weekly - doneThisWeek - milestoneMin));
        if (need < s.minBlockMin) continue;
        const cap = p.max_per_day_min ?? 120;
        // A few real sessions (an hour or more each), spread across the week;
        // a short daily cap (a 30-minute habit) means one short session a day.
        const sessionLen = Math.min(cap, Math.max(Math.min(60, cap), need / candidates.length));
        const k = Math.max(1, Math.min(candidates.length, Math.round(need / sessionLen)));
        const picks = Array.from({ length: k }, (_, i) => candidates[Math.floor((i * candidates.length) / k)]);
        floors.push({
          id: `p:${p.id}:${wk}`,
          taskId: null,
          title: p.name,
          detail: goalStepTitle(p) ?? FOCUS_LABEL[focus],
          kind: 'commitment',
          remaining: need,
          total: need,
          start: candidates[0],
          target: candidates[candidates.length - 1],
          due: null,
          dueMin: null,
          overdue: false,
          urgent: false,
          light: difficulty <= 2,
          difficulty,
          preferred: p.preferred,
          areaId: p.area_id,
          school: (p.category ?? 'personal') === 'class',
          rank: projectRank(p),
          cap,
          starter: 0,
          sessions: picks,
          after: [],
          project: p.id,
          floor: { week: wk, days: candidates, weekend },
        });
      }
    }
    // Weekday minimums are protected before class work; minimums moved to the
    // weekend in a tight week get what's left of the weekend after class work.
    const weekdayFloors = floors.filter((f) => !f.floor?.weekend);
    const weekendFloors = floors.filter((f) => f.floor?.weekend);
    weekdayFloors.forEach(allocate);
    sorted(rest).forEach(allocate);
    weekendFloors.forEach(allocate);
    // On a streak: you re-planned today after ticking blocks ahead of their time. Keep it
    // going: pull the next work from later days into today's freed room, in priority order.
    if (streak) {
      const today = planDate;
      for (const it of [...sorted(urgent), ...sorted(milestones), ...sorted(rest), ...weekdayFloors]) {
        if (it.sessions || it.after.length || it.floor?.weekend) continue;
        const later = Object.keys(assign[it.id] ?? {}).filter((d) => d > today).sort().reverse();
        for (const d of later) {
          const m = Math.min(assign[it.id][d], room(it, today), capLeft(it, today));
          if (m < s.minBlockMin || !canTakeBig(it, today)) break;
          assign[it.id][d] -= m;
          if (!assign[it.id][d]) delete assign[it.id][d];
          taskDay[bigKey(it)][d] -= m;
          used[d] -= m;
          if (!it.light) hardUsed[d] -= m;
          if (!it.school) personalUsed[d] -= m;
          add(it, today, m);
          if (!firstDay.has(it.id) || firstDay.get(it.id)! > today) firstDay.set(it.id, today);
        }
      }
    }
    for (const f of weekendFloors) {
      const got = Object.values(assign[f.id] ?? {}).reduce((a, m) => a + m, 0);
      if (got === 0 && f.floor!.week === weekOf(planDate) && f.project) status.set(f.project, 'dropped');
    }
    const order = [...sorted(urgent), ...sorted(milestones), ...sorted(reviews), ...weekdayFloors, ...sorted(rest), ...weekendFloors];
    return { assign, firstDay, lastDay, shortfall, overtime, weekendInvaded, eveningsTaken, order, floors, status, capacity, used, extraUsed };
  }

  const tier = (i: WorkItem) => {
    if (i.nextRank != null) return -1; // "Do next" comes before everything
    if (i.overdue || i.urgent) return 0;
    if (!i.school && i.due != null && i.due <= addDays(planDate, 1)) return 1;
    return i.school ? 2 : 3;
  };
  const workdaysBetween = (a: ISODate, b: ISODate) =>
    a > b ? 0 : dateRange(a, b).filter((d) => isWorkday(d)).length || 1;
  // Room left (critical ratio). Grade weight nudges it: a heavy task counts as a little tighter,
  // a light one as a little looser, so between similar deadlines the light one gives way.
  const ratio = (i: WorkItem) =>
    workdaysBetween(i.start > planDate ? i.start : planDate, i.target) / Math.max(1, Math.ceil(i.remaining / i.cap)) +
    (i.weightLow ? 0.5 : 0) - (i.heavy ? 0.5 : 0);
  const byPriority = (a: WorkItem, b: WorkItem) => {
    const ta = tier(a);
    const tb = tier(b);
    if (ta !== tb) return ta - tb;
    if (ta === -1 && a.nextRank !== b.nextRank) return (a.nextRank ?? 0) - (b.nextRank ?? 0);
    const ra = ratio(a);
    const rb = ratio(b);
    // Deadlines first: the one with less room goes first. When two have about
    // the same room (within your tolerance), your priority order decides.
    if (a.rank !== b.rank && Math.abs(ra - rb) <= s.formula.priorityTieRoom) return a.rank - b.rank;
    if (ra !== rb) return ra - rb;
    if ((a.weight ?? 0) !== (b.weight ?? 0)) return (b.weight ?? 0) - (a.weight ?? 0); // the bigger share of the grade
    if (a.rank !== b.rank) return a.rank - b.rank;
    if ((a.due ?? '9') !== (b.due ?? '9')) return (a.due ?? '9').localeCompare(b.due ?? '9');
    return (a.stage ?? 0) - (b.stage ?? 0) || b.remaining - a.remaining;
  };

  // The crunch ladder: start normal; any week where class work still needs the
  // weekend moves personal and club minimums to the weekend; if it still does,
  // that week's project minimums are dropped (and you're told).
  const ok = new Set(s.weekendOk ?? []);
  const no = new Set(s.weekendNo ?? []);
  // Projects from the bottom of your priority order up. Personal and club
  // minimums (not daily habits) can move to Saturday; "Like class work" ones
  // stay on weekdays until they're skipped.
  const giveWay = lowestFirst(projects);
  const movable = (p: Commitment) => (p.category ?? 'personal') !== 'class' && !p.days.length;
  const runLadder = (extraOk: (d: ISODate) => boolean) => {
    const levels = new Map<string, number>();
    let run = simulate(levels, extraOk);
    // One step per tight week per pass, from the bottom of your order up, until
    // the week fits: once 20:00-22:00 is taken by class work, the lowest
    // movable minimum moves to the weekend; if class work still needs more
    // weekend than your limit, the lowest minimum still standing is skipped.
    for (let pass = 0; pass < 2 * giveWay.length + 1 && giveWay.length; pass++) {
      let changed = false;
      for (const wk of new Set([...run.eveningsTaken, ...run.weekendInvaded])) {
        const lv = (p: Commitment) => levels.get(`${wk}|${p.id}`) ?? 0;
        if (run.weekendInvaded.has(wk)) {
          const p = giveWay.find((x) => lv(x) < 2);
          if (p) { levels.set(`${wk}|${p.id}`, 2); changed = true; }
        } else {
          const p = giveWay.find((x) => lv(x) === 0 && movable(x));
          if (p) { levels.set(`${wk}|${p.id}`, 1); changed = true; }
        }
      }
      if (!changed) break;
      run = simulate(levels, extraOk);
    }
    return run;
  };
  // First, as if you'd OK every weekend day you haven't decided on: that shows
  // which ones would need more than your weekend limit, so the app can ask.
  // Until you say yes, those days stay at the limit.
  let sim = runLadder((d) => !no.has(d));
  const weekendAsk = Object.entries(sim.extraUsed)
    .filter(([d, m]) => m > 0 && !ok.has(d) && d >= planDate)
    .map(([date]) => ({ date, minutes: r5(sim.used[date]) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (weekendAsk.length) sim = runLadder((d) => ok.has(d));
  const { assign, firstDay, lastDay, shortfall, overtime, order } = sim;
  const commitItems: WorkItem[] = [];

  const demand: Record<string, number> = {};
  for (const it of [...order, ...commitItems]) {
    const m = assign[it.id]?.[planDate] ?? 0;
    if (m > 0) demand[it.id] = m;
  }

  // ---------- 3. Lay out tomorrow ----------
  const busy: Interval[] = [...(fixedBusy.get(planDate) ?? [])];
  const upserts: CalEvent[] = [];
  const stamp = input.generatedAt ?? new Date().toISOString();

  // Weekend days: work starts at your weekend start (9 am) and fills the morning
  // first, up to your weekend limit plus the usual long break every 2 hours, so
  // 3 hours from 9 runs to about 12:15. Lunch waits until it's done; anything
  // beyond the limit (days you've OK'd) goes after lunch.
  const weekendMorning = isWeekend(planDate) && s.weekendMode !== 'normal' && !daysOff.has(planDate);
  let morningEnd = -1;
  if (weekendMorning) {
    const total = Object.values(demand).reduce((a, m) => a + m, 0);
    // A habit's session (LSAT) doesn't count against the limit, so the morning holds it too.
    const habit = order.filter((it) => it.floor && !it.floor.weekend).reduce((a, it) => a + (demand[it.id] ?? 0), 0);
    const work = Math.min(total, Math.max(s.weekendSoftMin, weekendLimit(s, planDate)) + habit);
    if (work > 0) {
      // The work, the long break every 2 hours, and a short break between different items.
      const runs = Math.ceil(work / s.focus.longBreakAfterMin);
      const items = Object.values(demand).filter((m) => m > 0).length;
      morningEnd = s.weekendStartMin + work + (runs - 1) * s.focus.longBreakMin + Math.max(0, items - 1) * s.breakMin;
    }
  }
  const mealBusy = (): Interval[] => (morningEnd > 0 ? [...busy, [s.weekendStartMin, morningEnd]] : busy);

  // Meals first, as close to their preferred time as possible.
  for (const r of routines.filter((x) => x.flexible && routineActiveOn(x, planDate, snap.terms))) {
    const dur = r.duration_min ?? 30;
    const pref = r.preferred_min ?? r.start_min;
    let free = gaps(mealBusy(), r.start_min, r.end_min).filter(([a, b]) => b - a >= dur);
    // A packed day (classes until 7, then the commute home) still gets the meal:
    // let it slide up to an hour outside its usual window.
    if (!free.length) free = gaps(mealBusy(), r.start_min - 60, Math.min(s.hardEnd, r.end_min + 60)).filter(([a, b]) => b - a >= dur);
    if (!free.length) free = gaps(busy, r.start_min - 60, Math.min(s.hardEnd, r.end_min + 60)).filter(([a, b]) => b - a >= dur);
    if (!free.length) continue;
    let best = -1;
    let bestDist = Infinity;
    for (const [a, b] of free) {
      const st = Math.min(Math.max(pref, a), b - dur);
      const dist = Math.abs(st - pref);
      if (dist < bestDist) {
        bestDist = dist;
        best = st;
      }
    }
    const id = stableId(`plan:${planDate}:meal:${r.id}`);
    const existing = keep.find((e) => e.id === id);
    if (existing) continue;
    upserts.push({
      id,
      title: r.name,
      calendar: 'meal',
      date: planDate,
      start_min: best,
      end_min: best + dur,
      source: 'planner',
      source_key: `plan:${planDate}:meal:${r.id}`,
      area_id: r.area_id,
      plan_date: planDate,
      done: false,
    });
    busy.push([best, best + dur]);
  }

  const zone = (t: number): 'morning' | 'peak' | 'afternoon' | 'evening' => {
    if (t >= s.softEnd) return 'evening';
    if (t < s.lightMorningUntil) return 'morning';
    if (t >= s.peakStart && t < s.peakEnd) return 'peak';
    return 'afternoon';
  };
  const penalty = (it: WorkItem, st: number, en: number, mustDo: boolean): number => {
    if (en > s.softEnd) {
      if (!mustDo) return Infinity;
      return 6 + (en - s.softEnd) / 60;
    }
    // Weekend: the morning first (hard work too), then after lunch.
    // (After lunch scores worse than splitting a task, so the morning always fills first.)
    if (weekendMorning) return (st < morningEnd ? 0 : 5) + st / 100000;
    const z = zone(st);
    // Hard work before noon only if you've allowed it for a crunch, whatever the preferred time.
    if (!it.light && z === 'morning' && !(mustDo && s.crunchHardMorning)) return Infinity;
    let p: number;
    if (it.preferred && it.preferred !== 'any') {
      const want = it.preferred === 'afternoon' ? ['peak', 'afternoon'] : [it.preferred];
      p = want.includes(z) ? 0 : 2;
    } else if (it.light) {
      p = { morning: 0, afternoon: 1, peak: 2, evening: 5 }[z];
    } else {
      // Hard work before noon only if you've allowed it for a crunch.
      p = { peak: 0, afternoon: 1, morning: mustDo && s.crunchHardMorning ? 4 : Infinity, evening: 5 }[z];
    }
    return p + st / 100000; // earlier is slightly better
  };

  const placed: Record<string, number> = {};
  const placedTask = new Set<string>();
  const blockCount: Record<string, number> = {};
  const byId = new Map([...order, ...commitItems].map((i) => [i.id, i]));
  // Hard work first, so it gets your peak hours; paper stages stay in order.
  const placeOrder = withDepsFirst(
    [...order, ...commitItems]
      .filter((i) => demand[i.id])
      .sort((a, b) => {
        // Urgent first, then the protected personal slot, then hard work (it gets your peak hours).
        const rank = (i: WorkItem) =>
          i.nextRank != null ? -1 : i.overdue || i.urgent ? 0 : !i.school && i.kind !== 'commitment' && demand[i.id] <= perDayPersonal + 5 ? 1 : 2;
        const pa = rank(a);
        const pb = rank(b);
        if (pa !== pb) return pa - pb;
        if (pa === -1) return (a.nextRank ?? 0) - (b.nextRank ?? 0);
        if (a.light !== b.light) return a.light ? 1 : -1;
        // Same finish-by day: the sooner deadline gets the better time.
        return a.target.localeCompare(b.target) || (a.due ?? '9999').localeCompare(b.due ?? '9999') ||
          (b.weight ?? 0) - (a.weight ?? 0); // the bigger share of the grade gets the better time
      }),
  );
  const endOf = new Map<string, number>(); // last block end per item today
  const hardPlaced: Interval[] = []; // hard work placed today, for the long-break rule

  // One work block on the calendar.
  const emit = (it: WorkItem, st: number, en: number, starting: boolean, extra: string | null = null) => {
    // Re-planning a day: never reuse the key of a block you kept (a ticked one), or it would be overwritten.
    let n = (blockCount[it.id] ?? 0) + 1;
    while (keepIds.has(stableId(`plan:${planDate}:${it.id}:${n}`))) n++;
    blockCount[it.id] = n;
    const key = `plan:${planDate}:${it.id}:${n}`;
    const course = it.courseId ? courses.get(it.courseId) : undefined;
    // A short name ("ECON 120: Response paper"); the stage, step and due date go in the notes.
    const title =
      course && !it.title.toUpperCase().includes(course.code.toUpperCase().replace(/\s+/g, ' '))
        ? `${course.code}: ${it.title}`
        : it.title;
    const notes = [
      starting ? `Get started: a short first session (${fmtDuration(en - st)})` : null,
      it.detail ?? null,
      it.kind === 'commitment' && !it.detail ? 'Standing commitment' : null,
      it.stage === 0 ? MESSY_START_NOTE : null,
      it.oneSitting ? 'One sitting' : null,
      extra,
      it.due ? `Due ${fmtDay(it.due)} ${fmtTime(it.dueMin ?? s.defaultDueMin, true)}${it.overdue ? ' (overdue)' : ''}` : null,
    ].filter(Boolean).join('\n') || null;
    upserts.push({
      id: stableId(key),
      title,
      calendar: 'work',
      date: planDate,
      start_min: st,
      end_min: en,
      source: 'planner',
      source_key: key,
      task_id: it.taskId,
      course_id: it.courseId ?? null,
      area_id: it.areaId ?? null,
      plan_date: planDate,
      notes,
      done: false,
    });
    placed[it.id] = (placed[it.id] ?? 0) + (en - st);
    if (it.taskId) placedTask.add(it.taskId);
    endOf.set(it.id, Math.max(endOf.get(it.id) ?? 0, en));
  };

  // Small tasks (a few minutes each: emails, forms, checks) go back to back in one stretch
  // instead of being scattered between bigger blocks.
  const batched = new Set<string>();
  const dependedOn = new Set(placeOrder.flatMap((i) => i.after.map((a) => a.id)));
  const small = s.formula.batchSmallMin > 0
    ? placeOrder.filter(
      (i) => i.taskId && i.kind !== 'commitment' && !i.oneSitting && !i.after.length && !dependedOn.has(i.id) &&
        demand[i.id] <= s.formula.batchSmallMin && i.remaining <= s.formula.batchSmallMin,
    )
    : [];
  if (small.length >= 2) {
    const total = small.reduce((a, i) => a + demand[i.id], 0);
    const light = small.every((i) => i.light);
    const mustDo = small.some((i) => i.overdue || i.urgent || i.target <= planDate);
    const pseudo = { ...small[0], light, preferred: undefined } as WorkItem;
    const from = weekendMorning ? s.weekendStartMin : s.dayStart;
    let best: { st: number; p: number } | null = null;
    for (const [a, b] of gaps(light ? busy : hardBusy(planDate, busy), from, s.hardEnd)) {
      if (b - a < total) continue;
      for (const st of new Set([a, b - total, s.lightMorningUntil, s.peakEnd, s.softEnd - total])) {
        if (st < a || st + total > b) continue;
        if (!light && !hardRunOk(hardPlaced, st, st + total, s)) continue;
        const p = penalty(pseudo, st, st + total, mustDo);
        if (p !== Infinity && (!best || p < best.p)) best = { st, p };
      }
    }
    if (best) {
      let cur = best.st;
      for (const it of small) {
        emit(it, cur, cur + demand[it.id], false, `Quick tasks: ${small.length} short tasks back to back`);
        cur += demand[it.id];
        batched.add(it.id);
      }
      busy.push([best.st, cur + s.breakMin]);
      if (!light) hardPlaced.push([best.st, cur]);
    }
  }

  for (const it of placeOrder) {
    if (batched.has(it.id)) continue;
    let need = demand[it.id];
    const mustDo = it.overdue || it.urgent || it.target <= planDate || shortfall.has(it.id) || overtime.has(it.id);
    const latest = it.due === planDate && it.dueMin != null ? Math.min(it.dueMin, s.hardEnd) : s.hardEnd;
    // A stage done the same day as the one before it goes after it.
    const from = Math.max(weekendMorning ? s.weekendStartMin : s.dayStart, ...it.after.map((a) => endOf.get(a.id) ?? 0));
    const starting = it.starter > 0 && firstDay.get(it.id) === planDate && need <= it.starter;
    let guard = 0;
    const whole = need;
    // Scraps aren't worth their own block; tonight's re-plan picks them up.
    while (need > 0 && (need >= (mustDo ? 15 : s.minBlockMin) || need === whole) && guard++ < 8) {
      // One sitting: the whole thing as one block, however long.
      const want = it.oneSitting ? need : Math.min(need, s.maxBlockMin);
      // Never make a block shorter than the minimum unless it's the whole job.
      const shortest = it.oneSitting ? need : Math.min(want, s.minBlockMin);
      let best: { st: number; en: number; p: number } | null = null;
      const hard = !it.light;
      for (const [a, b] of gaps(hard ? hardBusy(planDate, busy) : busy, from, latest)) {
        const room = b - a;
        if (room < shortest) continue;
        // Full length first; if the break rule rules that out, a shorter block
        // (in 15-minute steps, never below the minimum) beats no block at all.
        for (let step = Math.min(want, room); ; step -= 15) {
          const L = Math.max(step, shortest);
          // Right after a long break is a natural start too.
          const afterBreaks = hard ? hardPlaced.map(([, e]) => e + s.focus.longBreakMin) : [];
          const cands = new Set([a, b - L, s.peakStart, s.lightMorningUntil, s.peakEnd, ...afterBreaks]);
          for (const st of cands) {
            // Weekend morning: a block may shrink to fit exactly (2h, break, then the last hour to lunch).
            const fit = weekendMorning && !it.oneSitting && st >= a && st + L > b && b - st >= shortest;
            const Lx = fit ? b - st : L;
            if (st < a || st + Lx > b) continue;
            // No more than ~2 hours of hard work in a row without a longer break (one sitting is the exception).
            if (hard && !it.oneSitting && !hardRunOk(hardPlaced, st, st + Lx, s)) continue;
            const p = penalty(it, st, st + Lx, mustDo);
            if (p === Infinity) continue;
            // A shorter block than wanted is a little worse.
            // Splitting something that fits in one sitting is much worse.
            const score = p + (Lx < want ? (need <= s.maxBlockMin ? 3 : 0.5) + (want - Lx) / 120 : 0);
            if (!best || score < best.p) best = { st, en: st + Lx, p: score };
          }
          // Only the break rule makes a shorter block worth trying.
          if (!hard || L === shortest) break;
        }
      }
      if (!best) break;
      emit(it, best.st, best.en, starting);
      busy.push([best.st, best.en + s.breakMin]);
      if (hard) hardPlaced.push([best.st, best.en]);
      need -= best.en - best.st;
    }
    if (need > 0 && mustDo) shortfall.set(it.id, (shortfall.get(it.id) ?? 0) + need);
  }

  // ---------- Results ----------
  const upsertIds = new Set(upserts.map((u) => u.id));
  const removeIds = plannerRows
    .filter((e) => e.date === planDate && !keepIds.has(e.id) && !upsertIds.has(e.id))
    .map((e) => e.id);

  for (const t of tasks) {
    if (t.status === 'done') continue;
    taskUpdates.push({
      id: t.id,
      predicted_min: t.est_min ? null : predictedById.get(t.id) ?? null,
      do_date: placedTask.has(t.id) ? planDate : t.do_date && t.do_date > planDate ? t.do_date : null,
    });
  }

  const todayBlocks = plannerRows.filter((e) => e.date === now.date && e.calendar === 'work');
  const summary: PlanSummary = {
    weekendAsk,
    // Flexible deadlines finishing after their date: one row per task, with its last planned day.
    slipped: [...items.filter((i) => i.flexible && i.due && (lastDay.get(i.id) ?? '') > i.due).reduce((acc, i) => {
      const key = i.taskId ?? i.id;
      const until = lastDay.get(i.id)!;
      const cur = acc.get(key);
      if (!cur || until > cur.until) acc.set(key, { id: key, title: i.title, dueDate: i.due!, until });
      return acc;
    }, new Map<string, { id: string; title: string; dueDate: ISODate; until: ISODate }>()).values()],
    totalWorkMin: Object.values(placed).reduce((a, b) => a + b, 0),
    // One row per task (paper stages are added together).
    tasks: [...new Set(Object.keys(placed).map((id) => byId.get(id)!.taskId ?? id))]
      .map((key) => {
        const parts = [...byId.values()].filter((i) => (i.taskId ?? i.id) === key);
        const minutes = parts.reduce((a, i) => a + (placed[i.id] ?? 0), 0);
        const left = parts.reduce((a, i) => a + i.remaining, 0);
        const title = tasks.find((t) => t.id === key)?.title ?? parts[0].title;
        return { id: key, title, minutes, remainingAfter: Math.max(0, left - minutes), dueDate: parts[0].due };
      })
      .sort((a, b) => b.minutes - a.minutes),
    // One row per task: a paper's stages are added together.
    atRisk: [...[...shortfall.entries()]
      .filter(([id]) => !id.startsWith('p:')) // project minimums are reported as "tight week", not at risk
      .reduce((acc, [id, m]) => {
        const key = byId.get(id)?.taskId ?? id;
        const cur = acc.get(key);
        acc.set(key, { id: key, title: byId.get(id)?.title ?? '', dueDate: byId.get(id)?.due ?? null, shortMin: (cur?.shortMin ?? 0) + m });
        return acc;
      }, new Map<string, { id: string; title: string; dueDate: ISODate | null; shortMin: number }>()).values()]
      .filter((a) => a.shortMin >= 15)
      .map((a) => ({ ...a, shortMin: r5(a.shortMin) })),
    // One row per task (paper stages are one task).
    overdue: [...new Map(items.filter((i) => i.overdue).map((i) => [i.taskId ?? i.id, { id: i.taskId ?? i.id, title: i.title, dueDate: i.due }])).values()],
    doneToday: tasks
      .filter((t) => t.status === 'done' && t.done_at && isSameLocalDay(t.done_at, now.date, s.timezone))
      .map((t) => ({ id: t.id, title: t.title })),
    missedBlocks: todayBlocks
      .filter((e) => !e.done && now.date < planDate)
      .map((e) => ({ taskId: e.task_id ?? null, title: e.title, minutes: len(e) })),
    skipped: tasks
      .filter((t) => t.status !== 'done')
      .map((t) => ({
        id: t.id,
        title: t.title,
        times: plannerRows.filter(
          (e) => e.task_id === t.id && e.calendar === 'work' && !e.done && e.date < planDate && e.date >= addDays(planDate, -14),
        ).length,
      }))
      .filter((x) => x.times >= 2)
      .concat(
        // Daily habits (LSAT): a missed session isn't made up, but missing a few
        // lately is worth knowing about.
        projects
          .filter((p) => p.days.length > 0)
          .map((p) => ({
            id: p.id,
            title: p.name,
            times: plannerRows.filter(
              (e) => e.calendar === 'work' && !e.done && e.date < planDate && e.date >= addDays(planDate, -14) &&
                (e.source_key ?? '').startsWith(`plan:${e.date}:p:${p.id}:`),
            ).length,
            habit: true,
          }))
          .filter((x) => x.times >= 2),
      ),
    projects: projects.map((p) => {
      const wk = startOfWeek(planDate, s.weekStart);
      return {
        id: p.id,
        name: p.name,
        targetMin: projectWeekly(p),
        doneMin: projectDoneMin(p.id, wk, addDays(wk, 6)),
        status: sim.status.get(p.id) ?? 'normal',
      };
    }),
    dueTomorrow: tasks
      .filter((t) => t.status !== 'done' && t.due_date === planDate)
      .map((t) => ({ id: t.id, title: t.title })),
    firstItem: null,
    notes: [],
  };
  const dayItems = [
    ...occ.filter((o) => o.date === planDate && o.start_min != null && o.calendar !== 'meal' && o.calendar !== 'workout'),
    ...upserts.filter((u) => u.calendar === 'work'),
  ].sort((a, b) => (a.start_min ?? 0) - (b.start_min ?? 0));
  if (dayItems[0]) summary.firstItem = { title: dayItems[0].title, start_min: dayItems[0].start_min! };
  if (isWeekend(planDate) && s.weekendMode === 'deadline-only') {
    summary.notes.push(
      summary.totalWorkMin
        ? 'Weekend: only work a deadline needs is scheduled.'
        : 'Weekend: nothing needs to be done. Enjoy it.',
    );
  }

  const plan: Plan = {
    id: stableId(`plan:${planDate}`),
    date: planDate,
    generated_at: stamp,
    generated_by: input.generatedBy,
    summary,
    notified_night: false,
    notified_morning: false,
  };

  return {
    upserts,
    removeIds,
    taskUpdates,
    newTasks,
    plan,
    debug: { demand, horizon, capacity: sim.capacity },
  };
}

function isSameLocalDay(iso: string, date: ISODate, tz: string): boolean {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(iso));
    return parts === date;
  } catch {
    return iso.slice(0, 10) === date;
  }
}

/** Which day the nightly run should plan: tomorrow, or today if it's early morning and none exists. */
export function dayToPlan(now: { date: ISODate; minute: number }, s: Settings): ISODate {
  return now.minute >= s.planAt - 180 ? addDays(now.date, 1) : now.date;
}
