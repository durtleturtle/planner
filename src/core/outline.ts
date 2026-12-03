// The week outline: a rough look at the days ahead, assuming everything goes
// to plan. It plans each remaining day of the week in turn, as if every block
// before it got done, using the same rules as the nightly run. Nothing is
// saved: it's recalculated whenever you look, so adding a task changes it
// right away, and the real plan is still built each night for tomorrow only.

import { addDays, weekday } from './dates';
import { withDefaults } from './defaults';
import { estimateTotal, learnedMultipliers } from './estimate';
import { planDay } from './planner';
import type { Snapshot } from './recurrence';
import type { CalEvent, Course, ISODate, PlanSummary } from './types';

export interface OutlineDay {
  date: ISODate;
  /** Planned or projected blocks for the day (work and placed meals). */
  blocks: (CalEvent & { projected: boolean })[];
  workMin: number;
  /** Deadlines that day. */
  due: { id: string; title: string }[];
  /** True when this day already has a real plan (tonight's or earlier). */
  real: boolean;
}

export interface WeekOutline {
  from: ISODate;
  to: ISODate;
  days: OutlineDay[];
  totalWorkMin: number;
  /** Work that looks like it won't fit before its deadline, if nothing changes. */
  atRisk: (PlanSummary['atRisk'][number] & { seen: ISODate })[];
  /** Projects moved or skipped in a tight week. */
  projects: NonNullable<PlanSummary['projects']>;
}

/** The next Saturday on or after d. */
export const saturdayOf = (d: ISODate): ISODate => {
  let x = d;
  while (weekday(x) !== 'Sat') x = addDays(x, 1);
  return x;
};

/**
 * Outline from tomorrow through Saturday (on a Saturday: through next
 * Saturday). On Sunday evening that's Monday to Saturday.
 */
export function outlineWeek(snap: Snapshot, now: { date: ISODate; minute: number }, through?: ISODate): WeekOutline {
  const s = withDefaults(snap.settings?.data);
  const from = addDays(now.date, 1);
  const to = through ?? saturdayOf(weekday(now.date) === 'Sat' ? addDays(now.date, 1) : now.date);
  const courses = new Map<string, Course>(snap.courses.filter((c) => !c.deleted).map((c) => [c.id, c]));
  const learned = learnedMultipliers(snap.tasks.filter((t) => !t.deleted));

  // Assume today's remaining blocks get done.
  let sim: Snapshot = {
    ...snap,
    events: snap.events.map((e) => (e.source === 'planner' && e.date <= now.date && !e.deleted ? { ...e, done: true } : e)),
  };
  const finishTasks = () => {
    const doneBy = new Map<string, number>();
    for (const e of sim.events) {
      if (e.source !== 'planner' || !e.done || !e.task_id || e.deleted) continue;
      doneBy.set(e.task_id, (doneBy.get(e.task_id) ?? 0) + (e.end_min ?? 0) - (e.start_min ?? 0));
    }
    sim = {
      ...sim,
      tasks: sim.tasks.map((t) =>
        t.status !== 'done' && !t.deleted && (doneBy.get(t.id) ?? 0) >= estimateTotal(t, s, courses, learned).minutes - 10
          ? { ...t, status: 'done' as const }
          : t,
      ),
    };
  };
  finishTasks();

  const days: OutlineDay[] = [];
  const risk = new Map<string, WeekOutline['atRisk'][number]>();
  let projects: WeekOutline['projects'] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const hasPlan = snap.plans.some((p) => p.date === d);
    let blocks: OutlineDay['blocks'];
    if (hasPlan) {
      // A real plan already exists (tomorrow after 10 pm): show it as is.
      blocks = sim.events
        .filter((e) => e.source === 'planner' && e.date === d && !e.deleted)
        .map((e) => ({ ...e, projected: false }));
      sim = { ...sim, events: sim.events.map((e) => (e.source === 'planner' && e.date === d ? { ...e, done: true } : e)) };
      const plan = snap.plans.find((p) => p.date === d)!;
      if (!projects.length && plan.summary.projects) projects = plan.summary.projects;
    } else {
      const r = planDay({ snap: sim, planDate: d, now: { date: addDays(d, -1), minute: s.planAt }, generatedBy: 'device', generatedAt: 'outline' });
      blocks = r.upserts.map((u) => ({ ...u, projected: true }));
      const gone = new Set([...r.removeIds, ...r.upserts.map((u) => u.id)]);
      sim = {
        ...sim,
        events: [...sim.events.filter((e) => !gone.has(e.id)), ...r.upserts.map((u) => ({ ...u, done: true }))],
      };
      for (const a of r.plan.summary.atRisk) {
        const prev = risk.get(a.id);
        if (!prev || a.shortMin > prev.shortMin) risk.set(a.id, { ...a, seen: prev?.seen ?? d });
      }
      if (!projects.length && r.plan.summary.projects) projects = r.plan.summary.projects;
    }
    finishTasks();
    days.push({
      date: d,
      blocks,
      workMin: blocks.filter((b) => b.calendar === 'work').reduce((a, b) => a + (b.end_min ?? 0) - (b.start_min ?? 0), 0),
      due: snap.tasks.filter((t) => !t.deleted && t.status !== 'done' && t.due_date === d).map((t) => ({ id: t.id, title: t.title })),
      real: hasPlan,
    });
  }
  return {
    from,
    to,
    days,
    totalWorkMin: days.reduce((a, d) => a + d.workMin, 0),
    atRisk: [...risk.values()],
    projects,
  };
}
