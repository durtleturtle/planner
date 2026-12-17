// Project templates: a list of steps that "Start…" turns into dated tasks, so
// signing up for an article puts every step on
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

/** The default template for a project, by its name (Guardian, Prospect). */
export function defaultTemplateFor(name: string): TemplateStep[] | null {
  if (/guardian/i.test(name)) return GUARDIAN_TEMPLATE;
  if (/prospect/i.test(name)) return PROSPECT_TEMPLATE;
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

/** One entry of the law school plan: a goal row worded as something to do, with first steps. */
interface PlanSeed {
  key: string;
  title: string;
  horizon: Goal['horizon'];
  area: 'academics' | 'career' | 'writing';
  target_date?: ISODate;
  why: string;
  steps: string[];
}

/** The paralegal job search: cold outreach to small firms, plus other routes. */
export const PARALEGAL_JOB_STEPS: string[] = [
  'Finish two work samples: the IRAC brief and the research memo',
  'Write the outreach email and cover letter',
  'List 30–40 small firms (personal injury, family law, criminal defense, estate planning) around UTC, La Jolla, Sorrento Valley and downtown',
  'Optional: send a small first batch before mid-December',
  'Send the main batch, 4–8 Jan',
  'Follow up after a week; phone the firms that haven\'t replied',
  'Check UCSD Handshake and the career center',
  'Contact one or two legal staffing agencies',
  'Look into the San Diego Paralegal Association (fee, whether a recent certificate graduate qualifies) and go to one event',
  'Ask legal aid organizations and the court self-help centers about volunteer or part-time work',
];

/** Dated tasks for the January outreach push (each due by 23:59 on its day). */
export const PARALEGAL_OUTREACH_TASKS: { id: string; title: string; type: Task['type']; hours: number; difficulty: 1 | 2 | 3 | 4 | 5; due: ISODate; start?: ISODate; after?: string }[] = [
  { id: 'task-para-sdpa', title: 'Paralegal job: check San Diego Paralegal Association membership (fee, eligibility)', type: 'task', hours: 0.25, difficulty: 1, due: '2026-12-18' },
  { id: 'task-para-samples', title: 'Paralegal job: finish two work samples (IRAC brief, research memo)', type: 'writing', hours: 6, difficulty: 3, due: '2027-01-03' },
  { id: 'task-para-firms', title: 'Paralegal job: list 30–40 small firms to email', type: 'task', hours: 2, difficulty: 2, due: '2027-01-03' },
  { id: 'task-para-letters', title: 'Paralegal job: write the outreach email and cover letter', type: 'writing', hours: 2, difficulty: 3, due: '2027-01-03' },
  { id: 'task-para-send', title: 'Paralegal job: send the main outreach batch', type: 'task', hours: 2, difficulty: 2, due: '2027-01-08', start: '2027-01-04', after: 'task-para-letters' },
  { id: 'task-para-follow', title: 'Paralegal job: follow up (email, then phone firms with no reply)', type: 'task', hours: 1, difficulty: 2, due: '2027-01-15', start: '2027-01-13', after: 'task-para-send' },
];

export function paralegalOutreachTasks(areaId: string | null): Task[] {
  return PARALEGAL_OUTREACH_TASKS.map((t): Task => ({
    id: t.id, title: t.title, type: t.type, status: 'todo', difficulty: t.difficulty, est_min: Math.round(t.hours * 60),
    due_date: t.due, due_min: 23 * 60 + 59, start_date: t.start ?? null, after_id: t.after ?? null, area_id: areaId,
  }));
}

/** Steps the updates look up by their wording. */
export const LAW_STEPS = {
  thesisSubmit: 'Once it is done: submit it to 2–3 undergraduate history journals (e.g. Clio\'s Scroll, Yale Historical Review)',
  thesisAdvisor: 'Send Mark Hendrickson a short progress update (he is my strongest letter writer)',
  raEcon: 'Aim for an econ professor who could later advise the Econ 191 senior essay',
  lsatDiagnostic: 'Take a timed practice test on LawHub (scored 161, Dec 2026)',
  lsatCheck: 'Take another timed practice test at the end of winter quarter to check progress',
  econSections: 'Take the two honors sections: ECON 110BH this winter, then one more (100AH–CH, 110AH, 120AH–CH)',
};

/**
 * Dec 2026: the law school plan, in his priority order (sort 1–7): classes/GPA,
 * history thesis, paralegal job, research assistant, LSAT practice, Guardian and
 * Prospect, then Econ honors (fall 2027). Each one is a plan to carry out.
 */
export const LAW_SCHOOL_PLAN: PlanSeed[] = [
  {
    key: 'gpa', title: 'Protect my GPA: grades come first every quarter', horizon: 'long', area: 'academics',
    why: 'Law school plan, first priority. The biggest number I control for admissions, and every quarter is permanent. Business Economics honors also needs a 3.5 upper-division major GPA.',
    steps: ['Before spring quarter: decide whether to keep the Accounting minor (drop it if the courses are only for the title or put grades at risk)'],
  },
  {
    key: 'thesis', title: 'Finish the history honors thesis well', horizon: 'short', area: 'academics', target_date: '2027-03-12',
    why: 'Law school plan. My strongest letter writer, a writing sample, and a possible journal publication. At least 4 hours every week.',
    steps: ['Turn in the current stage (due Fri 12 Mar)', LAW_STEPS.thesisAdvisor, LAW_STEPS.thesisSubmit],
  },
  {
    key: 'paralegal-job', title: 'Land a part-time paralegal job', horizon: 'short', area: 'career',
    why: 'Law school plan. Real legal work now, then full-time in the gap year: better letters and personal statement material. Most small-firm jobs are never posted, so email firms directly and ask about paralegal, legal assistant, legal secretary or file clerk work. Main push the first week of January. Favor a job where attorneys hand over real drafting and research over a big name.',
    steps: PARALEGAL_JOB_STEPS,
  },
  {
    key: 'research-assistant', title: 'Get a research assistant position with a professor', horizon: 'short', area: 'career',
    why: 'Law school plan. Research experience, a second strong letter writer, and networking. Spring or summer 2027, between the two honors projects, a few hours a week.',
    steps: [
      'Ask Mark Hendrickson whether a colleague needs research help (legal, economic or business history)',
      'Browse profiles.ucsd.edu for faculty working on antitrust, regulation or economic history',
      LAW_STEPS.raEcon,
      'Read the Faculty Mentor Program page on the Undergraduate Research Hub site (10+ h a week)',
      'Subscribe to the Undergraduate Research Hub newsletter',
      'Once a professor is interested: ask whether it is paid, for course credit (199) or volunteer',
    ],
  },
  {
    key: 'lsat-diagnostic', title: 'Practice the LSAT 30 minutes every morning', horizon: 'long', area: 'career',
    why: 'Law school plan. Started at 161 cold; goal 170 or higher. The LSAT project schedules the daily session. No test date or heavier prep yet: the real push is the gap year, unless practice scores make a mid-2027 test realistic.',
    steps: [LAW_STEPS.lsatDiagnostic, LAW_STEPS.lsatCheck],
  },
  {
    key: 'campus-writing', title: 'Keep the Guardian and Prospect light', horizon: 'long', area: 'writing',
    why: 'Law school plan. Experience and a resume line, not a big time sink. Stay a writer at Prospect (its editor role is peer-level, so it adds little). Take a Guardian editor role only if it means running a section and the hours fit.',
    steps: [
      'Ask a current Guardian editor what the editor role involves and how many hours a week it takes',
      'Decide whether to apply for Guardian editor when applications open',
    ],
  },
  {
    key: 'econ-honors', title: 'Econ honors (Business Economics), from fall 2027', horizon: 'long', area: 'academics',
    why: 'Law school plan, for later. A second honors project in a second field: another strong letter and an economics writing sample. Requires two honors sections, the Econ 191A/B Senior Essay Seminar (by application) and a 3.5 upper-division major GPA.',
    steps: [
      'Earn an A- or better in ECON 100A and 110B this winter (keeps the option of taking their honors sections later)',
      'Ask an econ advisor (VAC) to confirm the honors requirements for my catalog year (and that 110BH counts)',
      'Find out when the Econ 191A/B application opens and apply',
      'Line up a likely 191 essay advisor (ideally through research assistant work in spring)',
      LAW_STEPS.econSections,
    ],
  },
];

/** Old wording from earlier versions of the plan, so updates only change what you haven't edited. */
export const LAW_PLAN_V1 = {
  paralegalWhy: 'Law school plan. Real legal work now, then full-time in the gap year: better letters and personal statement material. Favor a job where attorneys hand over real drafting and research over a big name.',
  gpaWhy: 'Law school plan, first priority. The biggest number I control for admissions, and every quarter is permanent. Nothing else comes at its expense.',
  thesisTitle: 'Finish the honors thesis well',
  thesisJournalStep: 'Pick an undergraduate journal for a condensed version of the thesis',
  raWhy: 'Law school plan. Research experience, a second strong letter writer, and networking. Likely starting spring or summer once the job schedule is clear, a few hours a week.',
};
export const LAW_PLAN_V2 = {
  lsatTitle: 'Take one timed practice LSAT in 2027',
  lsatWhy: 'Law school plan. Only to learn my starting point and budget gap-year prep. No test date or prep commitment yet.',
  lsatTestStep: 'Take a full timed practice test on LawHub',
  lsatScoreStep: 'Write down the score and decide how much gap-year prep to budget',
  econSections: 'Take the two honors sections (from 100AH–CH, 110AH–BH, 120AH–CH)',
  econVac: 'Ask an econ advisor (VAC) to confirm the honors requirements for my catalog year',
  econWhy: 'Law school plan. A second honors project in a second field: another strong letter and an economics writing sample. Requires two honors sections, the Econ 191A/B Senior Essay Seminar (by application) and a 3.5 upper-division major GPA.',
  campusWhy: 'Law school plan. Experience and a resume line, not a big time sink. Stay a writer at Prospect. Take a Guardian editor role only if it means running a section and the hours fit.',
};

export const lawPlanId = (key: string) => `plan-law-${key}`;

/** The law school plan as goal rows. `areaIds` maps each plan's area to your area id (or null). */
export function lawSchoolPlans(areaIds: Record<PlanSeed['area'], string | null>): Goal[] {
  return LAW_SCHOOL_PLAN.map((p, i): Goal => {
    const id = lawPlanId(p.key);
    return {
      id, title: p.title, horizon: p.horizon, area_id: areaIds[p.area], target_date: p.target_date ?? null, why: p.why,
      steps: p.steps.map((text, j): GoalStep => ({ id: `${id}:s${j + 1}`, text, done: false })),
      sort: i + 1,
    };
  });
}
