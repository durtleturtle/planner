import type { CalEvent, Commitment, Course, ISODate, Plan, PlanSummary, Routine, Settings } from './types';
import { addDays, dateRange, isWeekend, weekday } from './dates';
import { withDefaults } from './defaults';
import { difficultyOf, estimateTotal, isLight, learnedMultipliers, workWindow, type Kind } from './estimate';
import { stableId } from './ids';
import { expand, type Snapshot } from './recurrence';

/*
 How a night's planning works
 ----------------------------
 1. Review: count the work you marked done (blocks and task progress) and
    work out how much is left on every open task.
 2. Look ahead: simulate the next few weeks day by day, earliest deadline
    first, spreading big tasks over several days and keeping each day under
    your daily limit. This decides how many minutes each task needs tomorrow.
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
  spreadAll: boolean; // exams: spread across the whole study window
  courseId?: string | null;
  areaId?: string | null;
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

function routineActiveOn(r: Routine, d: ISODate): boolean {
  if (!r.active || r.deleted) return false;
  if (!r.days.includes(weekday(d))) return false;
  if (r.active_from && d < r.active_from) return false;
  if (r.active_until && d > r.active_until) return false;
  return true;
}

function commitmentActiveOn(c: Commitment, d: ISODate): boolean {
  if (!c.active || c.deleted) return false;
  if (c.days.length && !c.days.includes(weekday(d))) return false;
  if (c.start_date && d < c.start_date) return false;
  if (c.end_date && d > c.end_date) return false;
  return true;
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

  const items: WorkItem[] = [];
  const taskUpdates: PlanResult['taskUpdates'] = [];
  const predictedById = new Map<string, number>();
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
    const win = workWindow(t, est.minutes, s, courses, planDate);
    if (t.due_date && t.due_date < now.date && !t.urgent && remaining <= 0) continue;
    const kind = est.kind;
    items.push({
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
      difficulty: difficultyOf(t, kind),
      spreadAll: kind === 'exam' || kind === 'midterm',
      courseId: t.course_id,
      areaId: t.area_id,
    });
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

  const routines = alive(snap.routines);
  const mealMin = (d: ISODate) =>
    routines.filter((r) => r.flexible && routineActiveOn(r, d)).reduce((a, r) => a + (r.duration_min ?? 30), 0);

  const dayCap = (d: ISODate) => {
    if (!isWeekend(d)) return s.weekdayCapMin;
    if (s.weekendMode === 'normal') return s.weekdayCapMin;
    if (s.weekendMode === 'half') return Math.round(s.weekdayCapMin / 2);
    return 0;
  };
  const capacity: Record<ISODate, number> = {};
  const eveningCap: Record<ISODate, number> = {};
  const weekendReserve: Record<ISODate, number> = {};
  for (const d of days) {
    const busy = fixedBusy.get(d)!;
    const free = Math.max(0, freeMinutes(busy, s.dayStart, s.softEnd) - mealMin(d));
    capacity[d] = Math.min(dayCap(d), free);
    eveningCap[d] = freeMinutes(busy, s.softEnd, s.hardEnd);
    weekendReserve[d] = isWeekend(d) && s.weekendMode !== 'normal' ? Math.min(s.weekdayCapMin, free) - capacity[d] : 0;
  }

  const used: Record<ISODate, number> = Object.fromEntries(days.map((d) => [d, 0]));
  const bigOnDay: Record<ISODate, Set<string>> = Object.fromEntries(days.map((d) => [d, new Set<string>()]));
  const assign: Record<string, Record<ISODate, number>> = {};
  const add = (it: WorkItem, d: ISODate, m: number) => {
    assign[it.id] ??= {};
    assign[it.id][d] = (assign[it.id][d] ?? 0) + m;
    used[d] += m;
    if (isBig(it)) bigOnDay[d].add(it.id);
  };
  // The "2-3 tasks a day" limit is about focused work; quick items, errands
  // and admin don't count toward it.
  const isBig = (it: WorkItem) =>
    it.remaining > s.smallTaskMin && it.kind !== 'errand' && it.kind !== 'admin';
  const canTakeBig = (it: WorkItem, d: ISODate) =>
    !isBig(it) || bigOnDay[d].has(it.id) || bigOnDay[d].size < s.maxBigTasksPerDay;

  // Earliest deadline first; urgent and overdue jump the queue.
  const order = [...items].sort((a, b) => {
    const ua = a.overdue || a.urgent ? 0 : 1;
    const ub = b.overdue || b.urgent ? 0 : 1;
    if (ua !== ub) return ua - ub;
    if (a.target !== b.target) return a.target.localeCompare(b.target);
    if ((a.due ?? '9') !== (b.due ?? '9')) return (a.due ?? '9').localeCompare(b.due ?? '9');
    return b.remaining - a.remaining;
  });

  const shortfall = new Map<string, number>();
  for (const it of order) {
    if (it.remaining <= 0) continue;
    const window = days.filter((d) => d >= it.start && d <= it.target);
    if (!window.length) continue;
    // The due date itself, if it's the target, only counts the hours before it's due.
    let left = it.remaining;
    const room = (d: ISODate) => Math.max(0, capacity[d] - used[d]);

    if (it.remaining <= s.maxBlockMin && !it.spreadAll) {
      // Small enough to do in one sitting: first day with room.
      const d = window.find((x) => room(x) >= Math.min(left, s.minBlockMin) && canTakeBig(it, x));
      if (d) {
        const m = Math.min(left, room(d));
        add(it, d, m);
        left -= m;
      }
    } else {
      // Spread: sessions of at least an hour, on the earliest days with room,
      // so you stay ahead. Exams spread across the whole study window.
      const usable = window.filter((d) => room(d) >= s.minBlockMin && canTakeBig(it, d));
      const k = it.spreadAll
        ? Math.max(1, usable.length)
        : Math.max(1, Math.min(usable.length, Math.floor(it.remaining / 60)));
      const per = Math.ceil(it.remaining / k / 15) * 15;
      for (const d of usable) {
        if (left <= 0) break;
        const m = Math.min(left, per, room(d));
        if (m < Math.min(left, s.minBlockMin)) continue;
        add(it, d, m);
        left -= m;
      }
      // Second pass: anything left goes wherever there's room.
      for (const d of window) {
        if (left <= 0) break;
        const m = Math.min(left, room(d));
        if (m >= Math.min(left, s.minBlockMin) && canTakeBig(it, d)) {
          add(it, d, m);
          left -= m;
        }
      }
    }
    // Overflow: weekends you'd normally keep free, then evenings (8-10 pm).
    for (const d of window) {
      if (left <= 0) break;
      const extra = Math.max(0, weekendReserve[d]);
      const m = Math.min(left, extra);
      if (m > 0) {
        weekendReserve[d] -= m;
        capacity[d] += m;
        add(it, d, m);
        left -= m;
      }
    }
    for (const d of window) {
      if (left <= 0) break;
      const m = Math.min(left, eveningCap[d]);
      if (m > 0) {
        eveningCap[d] -= m;
        capacity[d] += m;
        add(it, d, m);
        left -= m;
      }
    }
    if (left > 0) shortfall.set(it.id, left);
  }

  // Standing commitments (e.g. LSAT prep) take tomorrow's leftover time.
  const commitItems: WorkItem[] = [];
  for (const c of alive(snap.commitments)) {
    if (!commitmentActiveOn(c, planDate)) continue;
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
      spreadAll: false,
      areaId: c.area_id,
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
  for (const r of routines.filter((x) => x.flexible && routineActiveOn(x, planDate))) {
    const dur = r.duration_min ?? 30;
    const pref = r.preferred_min ?? r.start_min;
    const free = gaps(busy, r.start_min, r.end_min).filter(([a, b]) => b - a >= dur);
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
  const blockCount: Record<string, number> = {};
  const byId = new Map([...order, ...commitItems].map((i) => [i.id, i]));
  const placeOrder = [...order, ...commitItems].filter((i) => demand[i.id]);
  // Hard work first, so it gets your peak hours.
  placeOrder.sort((a, b) => {
    const pa = a.overdue || a.urgent ? 0 : 1;
    const pb = b.overdue || b.urgent ? 0 : 1;
    if (pa !== pb) return pa - pb;
    if (a.light !== b.light) return a.light ? 1 : -1;
    return a.target.localeCompare(b.target);
  });

  for (const it of placeOrder) {
    let need = demand[it.id];
    const mustDo = it.overdue || it.urgent || it.target <= planDate || shortfall.has(it.id);
    const latest = it.due === planDate && it.dueMin != null ? Math.min(it.dueMin, s.hardEnd) : s.hardEnd;
    let guard = 0;
    const whole = need;
    // Leftovers under 20 minutes are rounding, not worth their own block.
    while (need > 0 && (need >= 20 || need === whole) && guard++ < 8) {
      const want = Math.min(need, s.maxBlockMin);
      // Never make a block shorter than the minimum unless it's the whole job.
      const shortest = Math.min(want, s.minBlockMin);
      let best: { st: number; en: number; p: number } | null = null;
      for (const [a, b] of gaps(busy, s.dayStart, latest)) {
        const room = b - a;
        if (room < shortest) continue;
        const L = Math.min(want, room);
        const cands = new Set([a, b - L, s.peakStart, s.lightMorningUntil, s.peakEnd]);
        for (const st of cands) {
          if (st < a || st + L > b) continue;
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
      const title =
        course && !it.title.toUpperCase().includes(course.code.toUpperCase().replace(/\s+/g, ' '))
          ? `${course.code}: ${it.title}`
          : it.title;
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
      placed[it.id] = (placed[it.id] ?? 0) + (best.en - best.st);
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
      do_date: placed[t.id] ? planDate : t.do_date && t.do_date > planDate ? t.do_date : null,
    });
  }

  const todayBlocks = plannerRows.filter((e) => e.date === now.date && e.calendar === 'work');
  const summary: PlanSummary = {
    totalWorkMin: Object.values(placed).reduce((a, b) => a + b, 0),
    tasks: Object.entries(placed)
      .map(([id, minutes]) => {
        const it = byId.get(id)!;
        return { id, title: it.title, minutes, remainingAfter: Math.max(0, it.remaining - minutes), dueDate: it.due };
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
