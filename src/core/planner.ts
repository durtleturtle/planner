import type { Area, CalEvent, Commitment, Course, ISODate, Plan, PlanSummary, Routine, Settings, Task, Term } from './types';
import { addDays, dateRange, isWeekend, weekday } from './dates';
import { withDefaults } from './defaults';
import {
  difficultyOf, dreadOf, estimateTotal, isLight, learnedMultipliers, perTaskDayCap, workWindow, type Kind,
} from './estimate';
import { stableId } from './ids';
import { expand, inChosenWeeks, type Snapshot } from './recurrence';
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
  cap: number; // most minutes per day on this task
  starter: number; // short first session for dreaded tasks (0 = none)
  sessions: ISODate[] | null; // spaced study days (exams, quizzes)
  after: { id: string; nextDay: boolean }[]; // must follow these items
  stage?: number; // paper stages: 0 research, 1 outline, 2 draft, 3 revise
}

const PAPER_STAGES: { name: string; share: number; nextDay: boolean }[] = [
  { name: 'Research', share: 0.25, nextDay: false },
  { name: 'Outline', share: 0.15, nextDay: false },
  { name: 'Draft', share: 0.4, nextDay: true },
  { name: 'Revise', share: 0.2, nextDay: true },
];

/** School work: has a course, or sits in a school area. */
export function isSchoolTask(t: Pick<Task, 'course_id' | 'area_id'>, areas: Map<string, Area>): boolean {
  if (t.course_id) return true;
  return !!t.area_id && areas.get(t.area_id)?.kind === 'school';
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

function commitmentActiveOn(c: Commitment, d: ISODate, terms: Term[]): boolean {
  if (!c.active || c.deleted) return false;
  if (c.days.length && !c.days.includes(weekday(d))) return false;
  if (c.start_date && d < c.start_date) return false;
  if (c.end_date && d > c.end_date) return false;
  return inChosenWeeks(c.weeks, terms, d);
}

export function planDay(input: PlanInput): PlanResult {
  const { snap, planDate, now } = input;
  const s: Settings = withDefaults(snap.settings?.data);
  const courses = new Map<string, Course>(alive(snap.courses).map((c) => [c.id, c]));
  const tasks = alive(snap.tasks);
  const learned = learnedMultipliers(tasks);
  const events = alive(snap.events);
  const plannerRows = events.filter((e) => e.source === 'planner');

  // ---------- 1. Review: minutes already done per task ----------
  const doneMinByTask = new Map<string, number>();
  for (const e of plannerRows) {
    if (!e.task_id || !e.done) continue;
    doneMinByTask.set(e.task_id, (doneMinByTask.get(e.task_id) ?? 0) + len(e));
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
  const items: WorkItem[] = [];
  const taskUpdates: PlanResult['taskUpdates'] = [];
  const predictedById = new Map<string, number>();
  const lastItemOfTask = new Map<string, string>();
  const openTaskIds = new Set(tasks.filter((t) => t.status !== 'done').map((t) => t.id));
  for (const t of tasks) {
    if (t.status === 'done') continue;
    const est = estimateTotal(t, s, courses, learned);
    predictedById.set(t.id, est.minutes);
    const doneMin = doneMinByTask.get(t.id) ?? 0;
    let remaining: number;
    if (t.progress != null && t.progress > 0) remaining = est.minutes * (1 - Math.min(100, t.progress) / 100);
    else remaining = est.minutes - doneMin;
    // Planned time is used up but you didn't mark it done: assume a bit more.
    if (remaining <= 10) remaining = Math.max(15, r5(est.minutes * 0.25));
    remaining = r5(remaining);
    if (t.due_date && t.due_date < now.date && !t.urgent && remaining <= 0) continue;
    const kind = est.kind;
    const win = workWindow(t, remaining, est.minutes, s, courses, planDate);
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
      dueMin: t.due_min ?? null,
      overdue: win.overdue,
      urgent: !!t.urgent,
      light: isLight(t, kind),
      difficulty,
      courseId: t.course_id,
      areaId: t.area_id,
      school: isSchoolTask(t, areas),
      cap: perTaskDayCap(difficulty, s),
      starter:
        !started && !win.sessions && dreadOf(t) >= s.formula.starterDreadAt && remaining > s.formula.starterMin
          ? s.formula.starterMin
          : 0,
      sessions: win.sessions,
      after: [],
    };
    // Big papers become research → outline → draft → revise.
    if (kind === 'paper' && est.minutes >= s.formula.splitPapersOverMin && !win.overdue) {
      let consumed = est.minutes - remaining;
      let prev: string | null = null;
      let given = 0;
      PAPER_STAGES.forEach((st, i) => {
        // The last stage takes whatever rounding left over.
        const share = i === PAPER_STAGES.length - 1 ? est.minutes - given : r5(est.minutes * st.share);
        given += share;
        const use = Math.min(consumed, share);
        consumed -= use;
        const left = r5(share - use);
        if (left < 10) return;
        const id = `${t.id}#${i}`;
        items.push({
          ...base,
          id,
          title: `${t.title}: ${st.name}`,
          remaining: left,
          starter: prev ? 0 : base.starter,
          after: prev ? [{ id: prev, nextDay: st.nextDay }] : [],
          stage: i,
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
    if (t.status === 'done' || !t.after_id || !openTaskIds.has(t.after_id)) continue;
    const pred = lastItemOfTask.get(t.after_id);
    if (!pred) continue;
    const firstOwn = items.find((i) => i.taskId === t.id && !i.after.length);
    if (firstOwn) firstOwn.after.push({ id: pred, nextDay: true });
  }

  // ---------- 2. Look ahead ----------
  const maxTarget = items.reduce((m, i) => (i.target > m ? i.target : m), addDays(planDate, 7));
  const horizon = maxTarget > addDays(planDate, 28) ? addDays(planDate, 28) : maxTarget;
  const days = dateRange(planDate, horizon);
  const occ = expand(snap, planDate, horizon).filter((o) => o.source !== 'planner' || keepIds.has(o.eventId ?? ''));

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

  const dayCap = (d: ISODate) => {
    if (!isWeekend(d)) return s.weekdayCapMin;
    if (s.weekendMode === 'normal') return s.weekdayCapMin;
    if (s.weekendMode === 'half') return Math.round(s.weekdayCapMin / 2);
    return 0;
  };
  const isWorkday = (d: ISODate) => dayCap(d) > 0;
  const capacity: Record<ISODate, number> = {};
  const hardCap: Record<ISODate, number> = {}; // hard work can't use the light-only morning
  const eveningCap: Record<ISODate, number> = {};
  const weekendReserve: Record<ISODate, number> = {};
  for (const d of days) {
    const busy = fixedBusy.get(d)!;
    const free = Math.max(0, freeMinutes(busy, s.dayStart, s.softEnd) - mealMin(d));
    capacity[d] = Math.min(dayCap(d), free);
    // Afternoon room, less meals and a break between blocks.
    const afternoon = freeMinutes(hardBusy(d, busy), Math.max(s.dayStart, s.lightMorningUntil), s.softEnd) - mealMin(d);
    hardCap[d] = Math.max(0, Math.min(capacity[d], afternoon - 2 * s.breakMin));
    eveningCap[d] = freeMinutes(busy, s.softEnd, s.hardEnd);
    weekendReserve[d] = isWeekend(d) && s.weekendMode !== 'normal' ? Math.min(s.weekdayCapMin, free) - capacity[d] : 0;
  }

  // Protected personal time: a share of each workday that school can't take,
  // unless a school task is due within a couple of days.
  const personalReserve: Record<ISODate, number> = {};
  const workdaysPerWeek = s.weekendMode === 'normal' ? 7 : 5;
  const perDayPersonal = r5(s.formula.personalMinPerWeek / workdaysPerWeek);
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
    const held = it.school ? Math.max(0, personalReserve[d] - personalUsed[d]) : 0;
    const total = capacity[d] - used[d];
    const free = it.light ? total : Math.min(total, hardCap[d] - hardUsed[d]);
    return Math.max(0, free - held);
  };
  const capLeft = (it: WorkItem, d: ISODate) => Math.max(0, it.cap - (taskDay[bigKey(it)]?.[d] ?? 0));

  // Who gets time first: overdue/urgent, personal things due within a day,
  // then school, then personal. Within each, the least slack first
  // (critical ratio = workdays left before finish-by ÷ sessions still needed).
  const workdaysBetween = (a: ISODate, b: ISODate) =>
    a > b ? 0 : dateRange(a, b).filter((d) => isWorkday(d)).length || 1;
  const tier = (i: WorkItem) => {
    if (i.overdue || i.urgent) return 0;
    if (!i.school && i.due != null && i.due <= addDays(planDate, 1)) return 1;
    return i.school ? 2 : 3;
  };
  const ratio = (i: WorkItem) =>
    workdaysBetween(i.start > planDate ? i.start : planDate, i.target) / Math.max(1, Math.ceil(i.remaining / i.cap));
  const order = withDepsFirst(
    [...items].sort((a, b) => {
      const ta = tier(a);
      const tb = tier(b);
      if (ta !== tb) return ta - tb;
      const ra = ratio(a);
      const rb = ratio(b);
      if (ra !== rb) return ra - rb;
      if ((a.due ?? '9') !== (b.due ?? '9')) return (a.due ?? '9').localeCompare(b.due ?? '9');
      return (a.stage ?? 0) - (b.stage ?? 0) || b.remaining - a.remaining;
    }),
  );

  const firstDay = new Map<string, ISODate>();
  const lastDay = new Map<string, ISODate>();
  const itemById = new Map(items.map((i) => [i.id, i]));
  const shortfall = new Map<string, number>();
  const overtime = new Set<string>(); // needs tomorrow's evening or weekend time
  for (const it of order) {
    if (it.remaining <= 0) continue;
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
    const window = days.filter((d) => d >= earliest && d <= target);
    if (!window.length) {
      shortfall.set(it.id, it.remaining);
      continue;
    }
    let left = it.remaining;
    const give = (d: ISODate, m: number) => {
      add(it, d, m);
      left -= m;
      if (!firstDay.has(it.id) || d < firstDay.get(it.id)!) firstDay.set(it.id, d);
      if (!lastDay.has(it.id) || d > lastDay.get(it.id)!) lastDay.set(it.id, d);
    };
    const tryDay = (d: ISODate, most: number) => {
      if (left <= 0) return;
      // Protected personal time isn't blocked by the big-tasks-per-day limit.
      const reserveLeft = it.school ? 0 : Math.max(0, personalReserve[d] - personalUsed[d]);
      if (!canTakeBig(it, d)) most = Math.min(most, reserveLeft);
      const limit = Math.min(most, capLeft(it, d), room(it, d));
      let m = Math.min(left, limit);
      // Don't leave a scrap smaller than a block: take it all now, or leave a proper block for later.
      const tail = left - m;
      if (tail > 0 && tail < s.minBlockMin) {
        if (tail <= 15 && most === Infinity && room(it, d) >= left) m = left; // up to 15 min over the cap
        else if (m - (s.minBlockMin - tail) >= s.minBlockMin) m -= s.minBlockMin - tail;
      }
      if (m > 0 && m >= Math.min(left, s.minBlockMin)) give(d, m);
    };

    // a. Spaced study days (exams, quizzes): an even share on each.
    if (it.sessions) {
      const sessionDays = it.sessions.filter((d) => window.includes(d));
      const per = Math.ceil(left / Math.max(1, sessionDays.length) / 15) * 15;
      for (const d of sessionDays) tryDay(d, per);
    }
    // b. Front-loaded: as much as the daily cap allows, earliest days first.
    //    Dreaded tasks open with a short "get started" session.
    for (const d of window) {
      if (left <= 0) break;
      const first = !firstDay.has(it.id);
      tryDay(d, first && it.starter ? it.starter : Infinity);
    }
    // c. Still short: pull it earlier than its start date where there's room.
    if (left > 0 && !it.sessions) {
      for (const d of days.filter((x) => x >= floor && x < earliest)) tryDay(d, Infinity);
    }
    // d. Overflow: evenings (8-10 pm) first, then weekends you'd normally keep free.
    for (const d of window) {
      if (left <= 0) break;
      const m = Math.min(left, eveningCap[d]);
      if (m > 0 && m >= Math.min(left, s.minBlockMin)) {
        eveningCap[d] -= m;
        capacity[d] += m;
        hardCap[d] += m;
        give(d, m);
        if (d === planDate) overtime.add(it.id);
      }
    }
    for (const d of window) {
      if (left <= 0) break;
      const extra = Math.max(0, weekendReserve[d]);
      const m = Math.min(left, extra);
      if (m > 0 && m >= Math.min(left, s.minBlockMin)) {
        weekendReserve[d] -= m;
        capacity[d] += m;
        hardCap[d] += m;
        give(d, m);
        if (d === planDate) overtime.add(it.id);
      }
    }
    if (left > 0) shortfall.set(it.id, left);
  }

  // Standing commitments (e.g. LSAT prep) take tomorrow's leftover time.
  const commitItems: WorkItem[] = [];
  for (const c of alive(snap.commitments)) {
    if (!commitmentActiveOn(c, planDate, snap.terms)) continue;
    const perDay = Math.min(
      c.max_per_day_min ?? 120,
      r5((c.hours_per_week * 60) / Math.max(1, c.days.length || 5)),
    );
    const it: WorkItem = {
      id: 'c:' + c.id,
      taskId: null,
      title: c.name,
      kind: 'commitment',
      remaining: perDay,
      total: perDay,
      start: planDate,
      target: planDate,
      due: null,
      dueMin: null,
      overdue: false,
      urgent: false,
      light: (c.difficulty ?? 3) <= 2,
      difficulty: c.difficulty ?? 3,
      preferred: c.preferred,
      areaId: c.area_id,
      school: false,
      cap: perDay,
      starter: 0,
      sessions: null,
      after: [],
    };
    const m = Math.min(perDay, Math.max(0, capacity[planDate] - used[planDate]));
    if (m >= s.minBlockMin) add(it, planDate, m);
    commitItems.push(it);
  }

  const demand: Record<string, number> = {};
  for (const it of [...order, ...commitItems]) {
    const m = assign[it.id]?.[planDate] ?? 0;
    if (m > 0) demand[it.id] = m;
  }

  // ---------- 3. Lay out tomorrow ----------
  const busy: Interval[] = [...(fixedBusy.get(planDate) ?? [])];
  const upserts: CalEvent[] = [];
  const stamp = input.generatedAt ?? new Date().toISOString();

  // Meals first, as close to their preferred time as possible.
  for (const r of routines.filter((x) => x.flexible && routineActiveOn(x, planDate, snap.terms))) {
    const dur = r.duration_min ?? 30;
    const pref = r.preferred_min ?? r.start_min;
    let free = gaps(busy, r.start_min, r.end_min).filter(([a, b]) => b - a >= dur);
    // A packed day (classes until 7, then the commute home) still gets the meal:
    // let it slide up to an hour outside its usual window.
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
    const z = zone(st);
    let p: number;
    if (it.preferred && it.preferred !== 'any') {
      const want = it.preferred === 'afternoon' ? ['peak', 'afternoon'] : [it.preferred];
      p = want.includes(z) ? 0 : 2;
    } else if (it.light) {
      p = { morning: 0, afternoon: 1, peak: 2, evening: 5 }[z];
    } else {
      p = { peak: 0, afternoon: 1, morning: mustDo ? 4 : Infinity, evening: 5 }[z];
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
          i.overdue || i.urgent ? 0 : !i.school && i.kind !== 'commitment' && demand[i.id] <= perDayPersonal + 5 ? 1 : 2;
        const pa = rank(a);
        const pb = rank(b);
        if (pa !== pb) return pa - pb;
        if (a.light !== b.light) return a.light ? 1 : -1;
        return a.target.localeCompare(b.target);
      }),
  );
  const endOf = new Map<string, number>(); // last block end per item today
  const hardPlaced: Interval[] = []; // hard work placed today, for the long-break rule

  for (const it of placeOrder) {
    let need = demand[it.id];
    const mustDo = it.overdue || it.urgent || it.target <= planDate || shortfall.has(it.id) || overtime.has(it.id);
    const latest = it.due === planDate && it.dueMin != null ? Math.min(it.dueMin, s.hardEnd) : s.hardEnd;
    // A stage done the same day as the one before it goes after it.
    const from = Math.max(s.dayStart, ...it.after.map((a) => endOf.get(a.id) ?? 0));
    const starting = it.starter > 0 && firstDay.get(it.id) === planDate && need <= it.starter;
    let guard = 0;
    const whole = need;
    // Scraps aren't worth their own block; tonight's re-plan picks them up.
    while (need > 0 && (need >= (mustDo ? 15 : s.minBlockMin) || need === whole) && guard++ < 8) {
      const want = Math.min(need, s.maxBlockMin);
      // Never make a block shorter than the minimum unless it's the whole job.
      const shortest = Math.min(want, s.minBlockMin);
      let best: { st: number; en: number; p: number } | null = null;
      const hard = !it.light;
      for (const [a, b] of gaps(hard ? hardBusy(planDate, busy) : busy, from, latest)) {
        const room = b - a;
        if (room < shortest) continue;
        const L = Math.min(want, room);
        // Right after a long break is a natural start too.
        const afterBreaks = hard ? hardPlaced.map(([, e]) => e + s.focus.longBreakMin) : [];
        const cands = new Set([a, b - L, s.peakStart, s.lightMorningUntil, s.peakEnd, ...afterBreaks]);
        for (const st of cands) {
          if (st < a || st + L > b) continue;
          // No more than ~2 hours of hard work in a row without a longer break.
          if (hard && !hardRunOk(hardPlaced, st, st + L, s)) continue;
          const p = penalty(it, st, st + L, mustDo);
          if (p === Infinity) continue;
          // A shorter block than wanted is a little worse.
          // Splitting something that fits in one sitting is much worse.
          const score = p + (L < want ? (need <= s.maxBlockMin ? 3 : 0.5) + (want - L) / 120 : 0);
          if (!best || score < best.p) best = { st, en: st + L, p: score };
        }
      }
      if (!best) break;
      const n = (blockCount[it.id] = (blockCount[it.id] ?? 0) + 1);
      const key = `plan:${planDate}:${it.id}:${n}`;
      const course = it.courseId ? courses.get(it.courseId) : undefined;
      const name = starting ? `Get started: ${it.title}` : it.title;
      const title =
        course && !it.title.toUpperCase().includes(course.code.toUpperCase().replace(/\s+/g, ' '))
          ? `${course.code}: ${name}`
          : name;
      upserts.push({
        id: stableId(key),
        title,
        calendar: 'work',
        date: planDate,
        start_min: best.st,
        end_min: best.en,
        source: 'planner',
        source_key: key,
        task_id: it.taskId,
        course_id: it.courseId ?? null,
        area_id: it.areaId ?? null,
        plan_date: planDate,
        notes: it.kind === 'commitment' ? 'Standing commitment' : null,
        done: false,
      });
      busy.push([best.st, best.en + s.breakMin]);
      if (hard) hardPlaced.push([best.st, best.en]);
      placed[it.id] = (placed[it.id] ?? 0) + (best.en - best.st);
      if (it.taskId) placedTask.add(it.taskId);
      endOf.set(it.id, Math.max(endOf.get(it.id) ?? 0, best.en));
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
    atRisk: [...shortfall.entries()]
      .filter(([, m]) => m >= 15)
      .map(([id, m]) => ({ id, title: byId.get(id)?.title ?? '', dueDate: byId.get(id)?.due ?? null, shortMin: r5(m) })),
    overdue: items.filter((i) => i.overdue).map((i) => ({ id: i.id, title: i.title, dueDate: i.due })),
    doneToday: tasks
      .filter((t) => t.status === 'done' && t.done_at && isSameLocalDay(t.done_at, now.date, s.timezone))
      .map((t) => ({ id: t.id, title: t.title })),
    missedBlocks: todayBlocks
      .filter((e) => !e.done && now.date < planDate)
      .map((e) => ({ taskId: e.task_id ?? null, title: e.title, minutes: len(e) })),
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
    plan,
    debug: { demand, horizon, capacity },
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
