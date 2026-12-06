// Project templates: a list of steps that "Start…" turns into dated tasks, so
// signing up for an article (or starting a Substack piece) puts every step on
// the calendar at once. Each step is due `day` days after the start date.
// Edit the steps in Setup › Projects; the defaults below are only a start.

import { addDays, daysBetween } from './dates';
import { newId } from './ids';
import type { Commitment, Goal, GoalStep, ISODate, Task, TemplateStep } from './types';

/** Guardian: the topic comes out Monday; one week to draft, one week of edits, then it's published. */
export const GUARDIAN_TEMPLATE: TemplateStep[] = [
  { title: 'Send interview & comment requests', day: 0, hours: 0.25, difficulty: 1, type: 'task', urgent: true },
  { title: 'Research & write the draft', day: 4, hours: 3, difficulty: 3, type: 'writing', main_push: true },
  { title: 'Edits, round 1', day: 8, hours: 0.75, difficulty: 2, type: 'writing' },
  { title: 'Edits, round 2', day: 10, hours: 0.75, difficulty: 2, type: 'writing' },
  { title: 'Final read-through', day: 12, hours: 0.5, difficulty: 1, type: 'writing' },
];

/** Prospect: about 12 hours of writing in the first week, then light edits each week until it's published. */
export const PROSPECT_TEMPLATE: TemplateStep[] = [
  { title: 'Research', day: 2, hours: 4, difficulty: 3, type: 'writing', main_push: true },
  { title: 'Outline', day: 3, hours: 1.5, difficulty: 3, type: 'writing', main_push: true },
  { title: 'Draft', day: 6, hours: 5, difficulty: 4, type: 'writing', main_push: true },
  { title: 'Revise for the editors', day: 7, hours: 1.5, difficulty: 3, type: 'writing', main_push: true },
  { title: 'Weekly edits', day: 14, hours: 1.5, difficulty: 2, type: 'writing', repeat_weekly_until_end: true },
];

/** Substack: a ~2,000-word researched piece every 3–4 weeks. */
export const SUBSTACK_TEMPLATE: TemplateStep[] = [
  { title: 'Pick the topic & gather sources', day: 2, hours: 1, difficulty: 2, type: 'writing' },
  { title: 'Research', day: 9, hours: 4, difficulty: 3, type: 'writing' },
  { title: 'Draft (~2,000 words)', day: 17, hours: 4, difficulty: 4, type: 'writing' },
  { title: 'Edit & publish', day: 21, hours: 1.5, difficulty: 2, type: 'writing' },
];

/** A litigation-first paralegal portfolio (criminal and torts), as goal steps to check off. */
export const PARALEGAL_PORTFOLIO_STEPS: string[] = [
  'IRAC brief of a California torts case (e.g. Rowland v. Christian (1968) 69 Cal.2d 108, duty of care)',
  'Citation drill: 20 citations in California Style Manual and Bluebook form',
  'Objective research memo on a negligence issue (e.g. comparative fault, Li v. Yellow Cab Co. (1975) 13 Cal.3d 804)',
  'Personal-injury demand letter',
  'Complaint on Judicial Council form PLD-PI-001 (personal injury)',
  'Discovery set: Form Interrogatories (DISC-001), special interrogatories, requests for production',
  'Deposition summary from a public transcript',
  'Medical records chronology for a personal-injury file',
  'Motion to compel discovery responses: notice, points & authorities, declaration',
  'Criminal: elements chart and case summary for a Penal Code offense',
  'Criminal: outline a motion to suppress under Penal Code § 1538.5',
  'Trial binder: exhibit list, witness list and index',
];

export function portfolioGoal(id: string, areaId: string | null): Goal {
  return {
    id,
    title: 'Paralegal portfolio (litigation)',
    horizon: 'short',
    area_id: areaId,
    target_date: null,
    why: 'Real work samples to show interviewers: research, citations, IRAC briefs and litigation documents. Criminal and torts first; corporate and sports law later.',
    steps: PARALEGAL_PORTFOLIO_STEPS.map((text, i): GoalStep => ({ id: `${id}:s${i + 1}`, text, done: false })),
    sort: 0,
  };
}

/** The default template for a project, by its name (Guardian, Prospect, Substack). */
export function defaultTemplateFor(name: string): TemplateStep[] | null {
  if (/guardian/i.test(name)) return GUARDIAN_TEMPLATE;
  if (/prospect/i.test(name)) return PROSPECT_TEMPLATE;
  if (/substack/i.test(name)) return SUBSTACK_TEMPLATE;
  return null;
}

/** When a piece started on `start` should be finished by default (the last step's day + 1). */
export function defaultEnd(steps: TemplateStep[], start: ISODate): ISODate {
  return addDays(start, Math.max(0, ...steps.map((s) => s.day)) + 1);
}

/**
 * The tasks a template makes. Steps in order each wait for the one before;
 * "weekly until the end" steps repeat every 7 days until `end`.
 */
export function instantiate(
  project: Commitment,
  steps: TemplateStep[],
  start: ISODate,
  opts: { topic?: string; end?: ISODate | null; idFn?: () => string } = {},
): Task[] {
  const id = opts.idFn ?? newId;
  const topic = opts.topic?.trim();
  const out: Task[] = [];
  let prev: string | null = null;
  for (const st of [...steps].sort((a, b) => a.day - b.day)) {
    const dates: ISODate[] = [];
    if (st.repeat_weekly_until_end && opts.end) {
      for (let d = addDays(start, st.day); d < opts.end; d = addDays(d, 7)) dates.push(d);
      if (!dates.length && daysBetween(start, opts.end) > 0) dates.push(addDays(opts.end, -1));
    } else dates.push(addDays(start, st.day));
    dates.forEach((due, i) => {
      const t: Task = {
        id: id(),
        title: `${project.name}: ${st.title}${dates.length > 1 ? ` (week ${i + 1})` : ''}${topic ? ` · ${topic}` : ''}`,
        type: st.type ?? 'writing',
        status: 'todo',
        difficulty: st.difficulty,
        est_min: Math.round(st.hours * 60),
        due_date: due,
        // A step's day means "done by the end of that day" (a date alone would mean its start).
        due_min: 23 * 60 + 59,
        project_id: project.id,
        area_id: project.area_id ?? null,
        main_push: st.main_push ?? false,
        urgent: st.urgent ?? false,
        after_id: !st.repeat_weekly_until_end && prev ? prev : null,
      } as Task;
      out.push(t);
      if (!st.repeat_weekly_until_end) prev = t.id;
    });
  }
  return out;
}
