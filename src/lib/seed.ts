import { nowIn } from '../core/dates';
import {
  AREA_IDS, DEFAULT_AREAS, DEFAULT_BREAKS, DEFAULT_ROUTINES, DEFAULT_SETTINGS, DEFAULT_TERMS,
} from '../core/defaults';
import { GUARDIAN_TEMPLATE, LAW_PLAN_V1, LAW_PLAN_V2, LAW_STEPS, lawPlanId, lawSchoolPlans, NFL_CBA_DRILLS, NFL_INTERN_TITLE_V2, NFL_PLANS, NFL_TASKS, SPORTS_INTERN_TASKS, PARALEGAL_JOB_STEPS, PARALEGAL_OUTREACH_TASKS, paralegalOutreachTasks, portfolioGoal, PROSPECT_TEMPLATE } from '../core/templates';
import type { Commitment, Goal, ISODate, Routine, Task, TemplateStep } from '../core/types';
import { stableId } from '../core/ids';
import { db, getMeta, setMeta } from './db';
import { patch, remove, save } from './repo';

export const SETTINGS_ID = 'settings';

/** First run: fill in your areas, quarter dates, routines and planner settings. */
export async function seedIfEmpty(): Promise<boolean> {
  const existing = await db.settings.get(SETTINGS_ID);
  if (existing) return false;
  await save('areas', DEFAULT_AREAS, true);
  await save('terms', DEFAULT_TERMS, true);
  await save('events', DEFAULT_BREAKS, true);
  await save('routines', DEFAULT_ROUTINES, true);
  await save('settings', { id: SETTINGS_ID, data: structuredClone(DEFAULT_SETTINGS) }, true);
  return true;
}

/**
 * One-time updates to routines that still have their original default times,
 * so new defaults reach an app that was set up before them. Anything you've
 * edited yourself is left alone.
 */
export async function migrateDefaults(): Promise<void> {
  await migrateMenubarMeals();
  await migrateReviews();
  await migrateThesisToSchool();
  await migrateTemplateDueTimes();
  await addLsatPractice();
  await migratePlans();
  await migrateLawSchoolPlan();
  await migrateLawPlanV2();
  await migrateParalegalJobPlan();
  await migrateLawPlanV3();
  await migrateGuardianWinter();
  await migrateCareerPriority();
  await migratePriorityOrder();
  await migrateNflCareerPlan();
  await migrateSportsInternships();
  await migratePracticeProjects();
  await migrateMorningWorkouts();
  await migrateThesisProject();
  await migrateShortTaskTitles();
  if (await getMeta<boolean>('migrated:morning-v2', false)) return;
  const t = (h: number, m = 0) => h * 60 + m;
  const byId = new Map(DEFAULT_ROUTINES.map((r) => [r.id, r]));
  // Old default → new default for the morning routine (Dec 2026).
  const moves: [string, [number, number]][] = [
    ['Upper Workout + Intervals', [t(6), t(7, 30)]],
    ['Lower Workout', [t(6), t(7, 30)]],
    ['Breakfast', [t(7, 30), t(8)]],
  ];
  for (const r of await db.routines.toArray()) {
    const def = byId.get(r.id);
    if (!def || r.deleted) continue;
    const old = moves.find(([name]) => name === def.name)?.[1];
    if (old && r.start_min === old[0] && r.end_min === old[1] && def.days.join() === r.days.join()) {
      await patch('routines', r.id, { start_min: def.start_min, end_min: def.end_min });
    }
  }
  const ready = DEFAULT_ROUTINES.find((r) => r.name === 'Get ready');
  if (ready && !(await db.routines.get(ready.id)) && (await db.settings.get(SETTINGS_ID))) await save('routines', ready);
  await setMeta('migrated:morning-v2', true);
}

/** Dec 2026: meals count in the Mac menu bar by default. Only changes the old default list, never one you picked. */
async function migrateMenubarMeals(): Promise<void> {
  if (await getMeta<boolean>('migrated:menubar-meals', false)) return;
  const row = await db.settings.get(SETTINGS_ID);
  const kinds = row?.data?.menubar?.kinds as string[] | undefined;
  const oldDefault = ['class', 'key', 'club', 'work', 'personal', 'workout', 'travel'];
  if (row && kinds && kinds.length === oldDefault.length && oldDefault.every((k) => kinds.includes(k))) {
    const data = row.data!;
    // Saved as the planner's own change, so it isn't an undo step.
    await save('settings', { ...row, data: { ...data, menubar: { ...data.menubar!, kinds: [...data.menubar!.kinds, 'meal'] } } }, true);
  }
  await setMeta('migrated:menubar-meals', true);
}

/**
 * Dec 2026: exam and quiz reviews became set amounts (exams 4-5 h in 2-3
 * sessions, quizzes two 1-hour sessions). Swaps the old defaults if you never
 * changed them.
 */
async function migrateReviews(): Promise<void> {
  if (await getMeta<boolean>('migrated:reviews-v1', false)) return;
  const row = await db.settings.get(SETTINGS_ID);
  const est = row?.data?.est;
  if (row && est) {
    const ep = est.examPrep;
    const next = { ...est };
    if (ep && ep.Light === 300 && ep.Average === 480 && ep.Heavy === 720) next.examPrep = { ...DEFAULT_SETTINGS.est.examPrep };
    if (est.quizPrep === 90) next.quizPrep = DEFAULT_SETTINGS.est.quizPrep;
    if (next.examPrep !== est.examPrep || next.quizPrep !== est.quizPrep) await save('settings', { ...row, data: { ...row.data!, est: next } }, true);
  }
  await setMeta('migrated:reviews-v1', true);
}

export const LSAT_PROJECT_ID = 'project-lsat-practice';
/** Dec 2026: LSAT practice, 30 light minutes every day (mornings), from the day it's added. */
async function addLsatPractice(): Promise<void> {
  if (await getMeta<boolean>('migrated:lsat-practice-v1', false)) return;
  const have = (await db.commitments.toArray()).some((c) => !c.deleted && /\blsat\b/i.test(c.name));
  if (!have) {
    const area = (await db.areas.get(AREA_IDS.career)) ? AREA_IDS.career : null;
    await save('commitments', {
      id: LSAT_PROJECT_ID, name: 'LSAT', category: 'class', focus: 'practice',
      hours_per_week: 3.5, max_per_day_min: 30, days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      preferred: 'morning', active: true, start_date: nowIn('America/Los_Angeles').date, area_id: area,
      notes: 'Consistency first: 30 minutes a day, light, in the morning.',
    } as Commitment, true);
  }
  await setMeta('migrated:lsat-practice-v1', true);
}

/**
 * Dec 2026: your priority order. Classes always come first; then honors thesis,
 * paralegal (practice and job tasks), research position, LSAT, Guardian,
 * Prospect, then everything else. The job-search tasks join Paralegal practice
 * so they share its place. Reorder any time in Setup › Projects.
 */
export const PRIORITY_ORDER: RegExp[] = [/thesis/i, /paralegal/i, /research (assistant|position)/i, /\blsat\b/i, /guardian/i, /prospect/i];
export async function migratePriorityOrder(): Promise<void> {
  if (await getMeta<boolean>('migrated:priority-order-v1', false)) return;
  const all = (await db.commitments.toArray()).filter((c) => !c.deleted);
  const ranked: Commitment[] = [];
  for (const re of PRIORITY_ORDER) for (const c of all.filter((x) => re.test(x.name) && !ranked.includes(x))) ranked.push(c);
  const rest = all.filter((c) => !ranked.includes(c)).sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
  const order = [...ranked, ...rest];
  await save('commitments', order.map((c, i) => ({ ...c, priority: i + 1 })), true);
  const para = all.find((c) => c.id === PARALEGAL_PROJECT_ID);
  if (para) {
    const job = (await db.tasks.toArray()).filter((t) => !t.deleted && t.id.startsWith('task-para-') && !t.project_id);
    if (job.length) await save('tasks', job.map((t) => ({ ...t, project_id: para.id })), true);
  }
  await setMeta('migrated:priority-order-v1', true);
}

/**
 * Dec 2026: LSAT and Paralegal practice are as important as classes, so they're
 * "Like class work" (they stay on weekdays in a tight week). Spanish is added,
 * paused, as a Personal habit to switch on when there's room (not this winter).
 */
export const SPANISH_PROJECT_ID = 'project-spanish';
async function migrateCareerPriority(): Promise<void> {
  if (await getMeta<boolean>('migrated:career-priority-v1', false)) return;
  const all = (await db.commitments.toArray()).filter((c) => !c.deleted);
  const up = all.filter((c) => (c.id === LSAT_PROJECT_ID || c.id === PARALEGAL_PROJECT_ID || /\blsat\b|paralegal practice/i.test(c.name)) && c.category !== 'class');
  if (up.length) await save('commitments', up.map((c) => ({ ...c, category: 'class' as const })), true);
  if (!all.some((c) => c.id === SPANISH_PROJECT_ID || /spanish/i.test(c.name))) {
    const area = (await db.areas.get(AREA_IDS.career)) ? AREA_IDS.career : null;
    await save('commitments', {
      id: SPANISH_PROJECT_ID, name: 'Spanish', category: 'personal', focus: 'practice',
      hours_per_week: 3.5, max_per_day_min: 30, days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      preferred: 'morning', active: false, area_id: area,
      notes: 'Paused until there is room (spring or later). Tick Active to start: 30 minutes a day. Sessions under 30 minutes are never planned.',
    } as Commitment, true);
  }
  await setMeta('migrated:career-priority-v1', true);
}

/**
 * Dec 2026: from winter quarter (4 Jan 2027) the Guardian news meeting is Mon
 * 15:00–15:30. Fall keeps its old time: the old routine ends 3 Jan, a copy at
 * the new time starts 4 Jan. Both stay editable in Setup › Routines.
 */
export const GUARDIAN_WINTER_FROM = '2027-01-04';
async function migrateGuardianWinter(): Promise<void> {
  if (await getMeta<boolean>('migrated:guardian-winter27', false)) return;
  const newId = stableId('routine:guardian:winter27');
  const old = (await db.routines.toArray()).find(
    (r) => !r.deleted && r.id !== newId && /guardian/i.test(r.name) && r.days.includes('Mon') && !r.flexible,
  );
  if (old && !(await db.routines.get(newId))) {
    const until = old.active_until ?? null;
    if (!until || until >= GUARDIAN_WINTER_FROM) {
      const next: Routine = { ...old, id: newId, start_min: 15 * 60, end_min: 15 * 60 + 30, active_from: GUARDIAN_WINTER_FROM, active_until: until };
      await save('routines', [{ ...old, active_until: '2027-01-03' }, next], true);
    }
  }
  await setMeta('migrated:guardian-winter27', true);
}

/** Dec 2026: template steps are due by the end of their day (they were due at its start). */
async function migrateTemplateDueTimes(): Promise<void> {
  if (await getMeta<boolean>('migrated:template-due-v1', false)) return;
  const projects = (await db.commitments.toArray()).filter((c) => !c.deleted && c.template?.length);
  const fixes: Task[] = [];
  for (const t of await db.tasks.toArray()) {
    if (t.deleted || t.status === 'done' || t.due_min != null || !t.due_date || !t.project_id) continue;
    const p = projects.find((x) => x.id === t.project_id);
    if (p && p.template!.some((st) => t.title.startsWith(`${p.name}: ${st.title}`))) fixes.push({ ...t, due_min: 23 * 60 + 59 });
  }
  if (fixes.length) await save('tasks', fixes, true);
  await setMeta('migrated:template-due-v1', true);
}

/** Dec 2026: the thesis is school work, not personal (project kind, area, goal and tasks). */
async function migrateThesisToSchool(): Promise<void> {
  if (await getMeta<boolean>('migrated:thesis-school-v1', false)) return;
  const areas = (await db.areas.toArray()).filter((a) => !a.deleted);
  const academics = areas.find((a) => a.id === AREA_IDS.academics) ?? areas.find((a) => a.kind === 'school');
  const personalAreas = new Set(areas.filter((a) => a.kind !== 'school').map((a) => a.id));
  const isThesis = (s?: string | null) => !!s && /\bthesis\b/i.test(s);
  const toSchool = (id?: string | null) => (academics && (!id || personalAreas.has(id)) ? academics.id : id ?? null);
  const projects = (await db.commitments.toArray()).filter((c) => !c.deleted && isThesis(c.name));
  if (projects.length) await save('commitments', projects.map((c) => ({ ...c, category: 'class' as const, area_id: toSchool(c.area_id) })), true);
  const goals = (await db.goals.toArray()).filter((g) => !g.deleted && isThesis(g.title) && (!g.area_id || personalAreas.has(g.area_id)));
  if (goals.length) await save('goals', goals.map((g) => ({ ...g, area_id: toSchool(g.area_id) })), true);
  const tasks = (await db.tasks.toArray()).filter((t) => !t.deleted && t.status !== 'done' && isThesis(t.title) && (!t.area_id || personalAreas.has(t.area_id)) && !t.course_id);
  if (tasks.length) await save('tasks', tasks.map((t) => ({ ...t, area_id: toSchool(t.area_id) })), true);
  await setMeta('migrated:thesis-school-v1', true);
}

export const PORTFOLIO_GOAL_ID = 'goal-paralegal-portfolio';
export const PARALEGAL_PROJECT_ID = 'project-paralegal-practice';

/**
 * Dec 2026: the plan for writing and paralegal practice. Guardian and Prospect
 * get step templates; a Paralegal practice project (2.5 h/week from the first day
 * of winter classes, pausing in article weeks) names its sessions after the next
 * unchecked step of a litigation portfolio goal. Only fills in what's missing;
 * never undoes your edits.
 */
export async function migratePlans(): Promise<void> {
  if (await getMeta<boolean>('migrated:plans-v1', false)) return;
  const projects = (await db.commitments.toArray()).filter((p) => !p.deleted);
  const terms = (await db.terms.toArray()).filter((t) => !t.deleted);
  const classesStart = terms.find((t) => /winter\s*2027/i.test(t.name))?.classes_start ?? '2027-01-04';
  const find = (re: RegExp) => projects.find((p) => re.test(p.name));
  const writes: Commitment[] = [];
  for (const [re, tpl] of [[/guardian/i, GUARDIAN_TEMPLATE], [/prospect/i, PROSPECT_TEMPLATE]] as [RegExp, TemplateStep[]][]) {
    const p = find(re);
    if (p && !p.template?.length) writes.push({ ...p, template: tpl });
  }
  const career = (await db.areas.get(AREA_IDS.career)) ? AREA_IDS.career : null;
  if (!(await db.goals.get(PORTFOLIO_GOAL_ID))) await save('goals', portfolioGoal(PORTFOLIO_GOAL_ID, career), true);
  if (!(await db.commitments.get(PARALEGAL_PROJECT_ID))) {
    writes.push({
      id: PARALEGAL_PROJECT_ID, name: 'Paralegal practice', category: 'class', focus: 'mixed',
      hours_per_week: 2.5, max_per_day_min: 120, days: [], preferred: 'afternoon', active: true,
      start_date: classesStart, pause_for_articles: true, goal_id: PORTFOLIO_GOAL_ID, area_id: career,
      notes: 'Portfolio pieces to show interviewers. Check steps off in Goals; the next session moves on.',
    });
  }
  if (writes.length) await save('commitments', writes, true);
  await setMeta('migrated:plans-v1', true);
}

/**
 * Dec 2026: the law school plan in Goals (GPA, thesis, paralegal job, research
 * assistant, practice LSAT, campus writing, journal pieces). Adds only what's
 * missing. If you already have an open thesis goal, its steps are added to that
 * goal instead of making a second one. Runs once; never undoes your edits.
 */
export async function migrateLawSchoolPlan(): Promise<void> {
  if (await getMeta<boolean>('migrated:law-plan-v1', false)) return;
  const areas = (await db.areas.toArray()).filter((a) => !a.deleted);
  const has = (id: string) => (areas.some((a) => a.id === id) ? id : null);
  const plans = lawSchoolPlans({ academics: has(AREA_IDS.academics), career: has(AREA_IDS.career), writing: has(AREA_IDS.writing) });
  const goals = (await db.goals.toArray()).filter((g) => !g.deleted);
  const thesis = goals.find((g) => !g.done && /\bthesis\b/i.test(g.title) && !g.id.startsWith('plan-law-'));
  const writes: Goal[] = [];
  for (const p of plans) {
    if (goals.some((g) => g.id === p.id)) continue;
    if (p.id === lawPlanId('thesis') && thesis) {
      const have = new Set(thesis.steps.map((s) => s.text.trim().toLowerCase()));
      const extra = p.steps.filter((s) => !have.has(s.text.trim().toLowerCase()));
      writes.push({ ...thesis, why: thesis.why?.trim() ? thesis.why : p.why, steps: [...thesis.steps, ...extra], done: false });
      continue;
    }
    writes.push(p);
  }
  if (writes.length) await save('goals', writes, true);
  await setMeta('migrated:law-plan-v1', true);
}

/**
 * Dec 2026, second version of the law school plan: the Substack project and its
 * tasks are removed; the separate "journal pieces" plan becomes a thesis step
 * (submit the finished thesis to history journals); Econ honors (fall 2027) is
 * added; the research assistant plan aims at a future 191 advisor; plans are
 * re-ordered (GPA, history thesis, econ honors, research assistant, then the rest).
 * Only text you haven't edited is changed. Runs once.
 */
export async function migrateLawPlanV2(): Promise<void> {
  if (await getMeta<boolean>('migrated:law-plan-v2', false)) return;
  // Substack: gone entirely (project and its tasks).
  const subs = (await db.commitments.toArray()).filter((p) => !p.deleted && /substack/i.test(p.name));
  const subIds = new Set(subs.map((p) => p.id));
  const subTasks = (await db.tasks.toArray()).filter((t) => !t.deleted && ((t.project_id && subIds.has(t.project_id)) || /^substack\b/i.test(t.title)));
  if (subTasks.length) await remove('tasks', subTasks.map((t) => t.id), true);
  if (subs.length) await remove('commitments', [...subIds], true);

  const goals = (await db.goals.toArray()).filter((g) => !g.deleted);
  const byId = new Map(goals.map((g) => [g.id, g]));
  const areas = (await db.areas.toArray()).filter((a) => !a.deleted);
  const has = (id: string) => (areas.some((a) => a.id === id) ? id : null);
  const fresh = new Map(lawSchoolPlans({ academics: has(AREA_IDS.academics), career: has(AREA_IDS.career), writing: has(AREA_IDS.writing) }).map((g) => [g.id, g]));
  const writes = new Map<string, Goal>();
  const put = (g: Goal) => writes.set(g.id, g);

  // The separate journal-pieces plan is folded into the thesis.
  const journal = byId.get(lawPlanId('research-writing'));
  if (journal) await remove('goals', journal.id, true);

  // Thesis: the plan's own entry, or the thesis goal it was merged into.
  const thesis = byId.get(lawPlanId('thesis'))
    ?? goals.find((g) => !g.done && /\bthesis\b/i.test(g.title) && g.steps.some((s) => s.text === LAW_PLAN_V1.thesisJournalStep))
    ?? goals.find((g) => !g.done && /\bthesis\b/i.test(g.title) && !g.id.startsWith('plan-law-'));
  const submitStep = LAW_STEPS.thesisSubmit;
  if (thesis) {
    let steps = thesis.steps;
    if (!steps.some((s) => s.text === submitStep)) {
      const old = steps.findIndex((s) => s.text === LAW_PLAN_V1.thesisJournalStep && !s.done);
      steps = old >= 0 ? steps.map((s, i) => (i === old ? { ...s, text: submitStep } : s)) : [...steps, { id: `${thesis.id}:submit`, text: submitStep, done: false }];
    }
    const title = thesis.title === LAW_PLAN_V1.thesisTitle ? fresh.get(lawPlanId('thesis'))!.title : thesis.title;
    put({ ...thesis, steps, title });
  }

  // GPA wording.
  const gpa = byId.get(lawPlanId('gpa'));
  if (gpa && gpa.why === LAW_PLAN_V1.gpaWhy) put({ ...gpa, why: fresh.get(gpa.id)!.why });

  // Research assistant: aim at a future econ honors advisor.
  const ra = byId.get(lawPlanId('research-assistant'));
  if (ra) {
    const want = fresh.get(ra.id)!;
    const aim = LAW_STEPS.raEcon;
    const steps = ra.steps.some((s) => s.text === aim) ? ra.steps : [...ra.steps.slice(0, 2), { id: `${ra.id}:econ`, text: aim, done: false }, ...ra.steps.slice(2)];
    put({ ...ra, steps, why: ra.why === LAW_PLAN_V1.raWhy ? want.why : ra.why });
  }

  // Econ honors: new.
  const econ = fresh.get(lawPlanId('econ-honors'))!;
  if (!byId.has(econ.id)) put(econ);

  // Priority order.
  [...fresh.keys()].forEach((id, i) => {
    const g = writes.get(id) ?? byId.get(id);
    if (g && g.sort !== i + 1) put({ ...g, sort: i + 1 });
  });
  if (thesis && !thesis.id.startsWith('plan-law-')) put({ ...(writes.get(thesis.id) ?? thesis), sort: 2 });

  if (writes.size) await save('goals', [...writes.values()], true);
  await setMeta('migrated:law-plan-v2', true);
}

/**
 * Dec 2026: the paralegal job search. Steps for the plan in Goals (cold outreach
 * to small firms, plus Handshake, staffing agencies, the San Diego Paralegal
 * Association and legal aid) and dated tasks for the January push. Adds only
 * what's missing. Runs once.
 */
export async function migrateParalegalJobPlan(): Promise<void> {
  if (await getMeta<boolean>('migrated:paralegal-job-v1', false)) return;
  const career = (await db.areas.get(AREA_IDS.career)) ? AREA_IDS.career : null;
  const plan = await db.goals.get(lawPlanId('paralegal-job'));
  if (plan && !plan.deleted) {
    const have = new Set(plan.steps.map((s) => s.text));
    const extra = PARALEGAL_JOB_STEPS.filter((t) => !have.has(t)).map((text, i) => ({ id: `${plan.id}:j${i + 1}`, text, done: false }));
    const fresh = lawSchoolPlans({ academics: null, career, writing: null }).find((g) => g.id === plan.id)!;
    await save('goals', { ...plan, steps: [...plan.steps, ...extra], done: false, why: plan.why === LAW_PLAN_V1.paralegalWhy ? fresh.why : plan.why }, true);
  }
  const tasks: Task[] = [];
  for (const t of paralegalOutreachTasks(career)) if (!(await db.tasks.get(t.id))) tasks.push(t);
  if (tasks.length) await save('tasks', tasks, true);
  await setMeta('migrated:paralegal-job-v1', true);
}

/**
 * Dec 2026, third version of the law school plan: his priority order (GPA,
 * thesis, paralegal job, research assistant, LSAT, Guardian/Prospect, then Econ
 * honors for later); the LSAT plan becomes daily practice (the 161 practice test
 * is ticked); the thesis gets a step to update his advisor; Econ honors counts
 * ECON 110BH this winter. Only text you haven't edited is changed. Runs once.
 */
export async function migrateLawPlanV3(): Promise<void> {
  if (await getMeta<boolean>('migrated:law-plan-v3', false)) return;
  const goals = (await db.goals.toArray()).filter((g) => !g.deleted);
  const byId = new Map(goals.map((g) => [g.id, g]));
  const fresh = new Map(lawSchoolPlans({ academics: null, career: null, writing: null }).map((g) => [g.id, g]));
  const writes = new Map<string, Goal>();
  const cur = (id: string) => writes.get(id) ?? byId.get(id);
  const put = (g: Goal) => writes.set(g.id, g);
  const swap = (g: Goal, from: string, to: string, done?: boolean): Goal => ({
    ...g, steps: g.steps.map((s) => (s.text === from && (done !== undefined || !s.done) ? { ...s, text: to, ...(done !== undefined ? { done } : {}) } : s)),
  });

  // LSAT: daily practice; the first practice test is done.
  const lsatId = lawPlanId('lsat-diagnostic');
  let lsat = cur(lsatId);
  if (lsat) {
    const want = fresh.get(lsatId)!;
    lsat = swap(lsat, LAW_PLAN_V2.lsatTestStep, LAW_STEPS.lsatDiagnostic, true);
    lsat = { ...lsat, steps: lsat.steps.map((s) => (s.text === LAW_STEPS.lsatDiagnostic ? { ...s, done: true } : s)) };
    lsat = swap(lsat, LAW_PLAN_V2.lsatScoreStep, LAW_STEPS.lsatCheck);
    if (lsat.title === LAW_PLAN_V2.lsatTitle) lsat = { ...lsat, title: want.title };
    if (lsat.why === LAW_PLAN_V2.lsatWhy) lsat = { ...lsat, why: want.why };
    put(lsat);
  }

  // Thesis (the plan's own entry, or the thesis goal it was merged into): advisor update before submitting.
  const thesis = byId.get(lawPlanId('thesis'))
    ?? goals.find((g) => !g.done && /\bthesis\b/i.test(g.title) && g.steps.some((s) => s.text === LAW_STEPS.thesisSubmit));
  if (thesis && !thesis.steps.some((s) => s.text === LAW_STEPS.thesisAdvisor)) {
    const at = thesis.steps.findIndex((s) => s.text === LAW_STEPS.thesisSubmit);
    const step = { id: `${thesis.id}:advisor`, text: LAW_STEPS.thesisAdvisor, done: false };
    put({ ...thesis, steps: at >= 0 ? [...thesis.steps.slice(0, at), step, ...thesis.steps.slice(at)] : [...thesis.steps, step] });
  }

  // Econ honors: 110BH this winter counts toward the two honors sections.
  const econId = lawPlanId('econ-honors');
  let econ = cur(econId);
  if (econ) {
    econ = swap(econ, LAW_PLAN_V2.econSections, LAW_STEPS.econSections);
    econ = swap(econ, LAW_PLAN_V2.econVac, fresh.get(econId)!.steps[1].text);
    if (econ.why === LAW_PLAN_V2.econWhy) econ = { ...econ, why: fresh.get(econId)!.why };
    put(econ);
  }

  // Guardian/Prospect wording.
  const campus = cur(lawPlanId('campus-writing'));
  if (campus && campus.why === LAW_PLAN_V2.campusWhy) put({ ...campus, why: fresh.get(campus.id)!.why });

  // His priority order.
  [...fresh.keys()].forEach((id, i) => {
    const g = id === lawPlanId('thesis') && thesis ? cur(thesis.id) : cur(id);
    if (g && g.sort !== i + 1) put({ ...g, sort: i + 1 });
  });

  if (writes.size) await save('goals', [...writes.values()], true);
  await setMeta('migrated:law-plan-v3', true);
}

/**
 * Dec 2026: NFL legal careers. Two goals (the rough path, and learning the CBA
 * and salary cap), a union-side step for the paralegal firm list, and dated
 * tasks for the applications. A task whose day has already passed is skipped.
 * Adds only what's missing. Runs once.
 */
export async function migrateNflCareerPlan(today: ISODate = nowIn('America/Los_Angeles').date): Promise<void> {
  if (await getMeta<boolean>('migrated:nfl-career-v1', false)) return;
  const career = (await db.areas.get(AREA_IDS.career)) ? AREA_IDS.career : null;
  const goals = (await db.goals.toArray()).filter((g) => !g.deleted);
  const last = Math.max(0, ...goals.map((g) => g.sort ?? 0));
  const writes: Goal[] = [];
  NFL_PLANS.forEach((p, i) => {
    if (goals.some((g) => g.id === p.id)) return;
    writes.push({
      id: p.id, title: p.title, horizon: p.horizon, area_id: career, target_date: null, why: p.why,
      steps: p.steps.map((text, j) => ({ id: `${p.id}:s${j + 1}`, text, done: false })), sort: last + i + 1,
    });
  });
  const para = goals.find((g) => g.id === lawPlanId('paralegal-job'));
  const laborStep = PARALEGAL_JOB_STEPS.find((t) => /represent unions/.test(t))!;
  if (para && !para.steps.some((s) => s.text === laborStep)) {
    const at = para.steps.findIndex((s) => /^List 30/.test(s.text));
    const step = { id: `${para.id}:labor`, text: laborStep, done: false };
    const steps = at >= 0 ? [...para.steps.slice(0, at + 1), step, ...para.steps.slice(at + 1)] : [...para.steps, step];
    writes.push({ ...para, steps });
  }
  if (writes.length) await save('goals', writes, true);
  const paraProject = (await db.commitments.get(PARALEGAL_PROJECT_ID)) ? PARALEGAL_PROJECT_ID : null;
  const tasks: Task[] = [];
  for (const t of NFL_TASKS) {
    if (t.due < today || (await db.tasks.get(t.id))) continue;
    tasks.push({
      id: t.id, title: t.title, type: 'task', status: 'todo', difficulty: t.difficulty, est_min: Math.round(t.hours * 60),
      due_date: t.due, due_min: 23 * 60 + 59, area_id: career, project_id: t.paralegal ? paraProject : null,
    });
  }
  if (tasks.length) await save('tasks', tasks, true);
  await setMeta('migrated:nfl-career-v1', true);
}

/**
 * Dec 2026: more sports internships as dated tasks, the NFL internship task
 * names its two best departments (only if you haven't renamed it), and the CBA
 * goal gets practice drills. Adds only what's missing. Runs once.
 */
export async function migrateSportsInternships(today: ISODate = nowIn('America/Los_Angeles').date): Promise<void> {
  if (await getMeta<boolean>('migrated:sports-internships-v1', false)) return;
  const career = (await db.areas.get(AREA_IDS.career)) ? AREA_IDS.career : null;
  const nfl = await db.tasks.get('task-nfl-intern-2027');
  const original = NFL_TASKS.find((t) => t.id === 'task-nfl-intern-2027')!.title;
  if (nfl && !nfl.deleted && nfl.title === original) await save('tasks', [{ ...nfl, title: NFL_INTERN_TITLE_V2 }], true);
  const tasks: Task[] = [];
  for (const t of SPORTS_INTERN_TASKS) {
    if (t.due < today || (await db.tasks.get(t.id))) continue;
    tasks.push({
      id: t.id, title: t.title, type: 'task', status: 'todo', difficulty: t.difficulty, est_min: Math.round(t.hours * 60),
      due_date: t.due, due_min: 23 * 60 + 59, area_id: career, project_id: null,
    });
  }
  if (tasks.length) await save('tasks', tasks, true);
  const cba = await db.goals.get('plan-nfl-cba');
  if (cba && !cba.deleted) {
    const have = new Set(cba.steps.map((s) => s.text));
    const add = NFL_CBA_DRILLS.filter((t) => !have.has(t)).map((text, i) => ({ id: `${cba.id}:drill${i + 1}`, text, done: false }));
    if (add.length) await save('goals', [{ ...cba, steps: [...cba.steps, ...add] }], true);
  }
  await setMeta('migrated:sports-internships-v1', true);
}

export const FO_PRACTICE_PROJECT_ID = 'project-fo-practice';
export const PARA_DRILLS_PROJECT_ID = 'project-para-drills';

/**
 * Dec 2026: the Practice tab. Two light projects, 1 hour a week each, put practice
 * time on the calendar: Paralegal drills (on top of Paralegal practice) and Front
 * office practice. Both rank after your other projects. Change them in Setup › Projects.
 */
export async function migratePracticeProjects(today: ISODate = nowIn('America/Los_Angeles').date): Promise<void> {
  if (await getMeta<boolean>('migrated:practice-projects-v1', false)) return;
  const all = (await db.commitments.toArray()).filter((c) => !c.deleted);
  const career = (await db.areas.get(AREA_IDS.career)) ? AREA_IDS.career : null;
  let last = Math.max(0, ...all.map((c) => c.priority ?? 0));
  const add: Commitment[] = [];
  const base = {
    category: 'class' as const, focus: 'practice' as const, hours_per_week: 1, max_per_day_min: 60, days: [],
    preferred: 'afternoon' as const, active: true, start_date: today, pause_for_articles: true, area_id: career,
  };
  if (!all.some((c) => c.id === PARA_DRILLS_PROJECT_ID)) {
    add.push({ ...base, id: PARA_DRILLS_PROJECT_ID, name: 'Paralegal drills', priority: ++last,
      notes: 'Open Practice › Paralegal: flashcards (citation, procedure, discovery, evidence) and drafting drills.' });
  }
  if (!all.some((c) => c.id === FO_PRACTICE_PROJECT_ID)) {
    add.push({ ...base, id: FO_PRACTICE_PROJECT_ID, name: 'Front office practice', priority: ++last,
      notes: 'Open Practice › Front office: flashcards, the contract drill and a transaction of the day.' });
  }
  if (add.length) await save('commitments', add, true);
  await setMeta('migrated:practice-projects-v1', true);
}

/**
 * Dec 2026: one-hour workouts (Upper Monday/Wednesday/Friday with intervals at
 * the end, Lower Tuesday/Thursday/Saturday), timed with Get ready and Breakfast
 * from the earliest class (Setup › Class days › Mornings). Workouts keep their
 * start time here; only the length changes. Runs once.
 */
export async function migrateMorningWorkouts(): Promise<void> {
  if (await getMeta<boolean>('migrated:morning-workouts-v1', false)) return;
  const workouts = (await db.routines.toArray()).filter((r) => !r.deleted && r.calendar === 'workout' && !r.flexible && r.start_min < 12 * 60);
  const writes: Routine[] = workouts.map((r) => ({
    ...r,
    end_min: r.start_min + 60,
    name: r.name === 'Upper Workout + Swim' ? 'Upper Workout + Intervals' : r.name,
  }));
  if (writes.length) await save('routines', writes, true);
  await setMeta('migrated:morning-workouts-v1', true);
}

/**
 * Dec 2026: the thesis gets its own project (it was only a Goals entry, so it
 * never got weekly time): 4 h a week from the first day of winter classes until
 * it's due on 12 Mar 2027, top of your priority order. Open thesis tasks count
 * toward it. Skipped if you already have a thesis project.
 */
export const THESIS_PROJECT_ID = 'project-thesis';
export async function migrateThesisProject(): Promise<void> {
  if (await getMeta<boolean>('migrated:thesis-project-v1', false)) return;
  const all = (await db.commitments.toArray()).filter((c) => !c.deleted);
  if (!all.some((c) => c.id === THESIS_PROJECT_ID || /\bthesis\b/i.test(c.name))) {
    const terms = (await db.terms.toArray()).filter((t) => !t.deleted);
    const start = terms.find((t) => /winter\s*2027/i.test(t.name))?.classes_start ?? '2027-01-04';
    const academics = (await db.areas.get(AREA_IDS.academics)) ? AREA_IDS.academics : null;
    const thesis: Commitment = {
      id: THESIS_PROJECT_ID, name: 'History honors thesis', category: 'class', focus: 'drafting', difficulty: 4,
      hours_per_week: 4, max_per_day_min: 120, days: [], preferred: 'afternoon', active: true,
      start_date: start, end_date: '2027-03-12', area_id: academics, priority: 1,
      notes: 'Current stage due Fri 12 Mar 2027. Steps (advisor updates, journals) are in Goals.',
    };
    const bumped = all.map((c) => ({ ...c, priority: (c.priority ?? all.length) + 1 }));
    await save('commitments', [thesis, ...bumped], true);
    const tasks = (await db.tasks.toArray()).filter((t) => !t.deleted && t.status !== 'done' && !t.project_id && /\bthesis\b/i.test(t.title));
    if (tasks.length) await save('tasks', tasks.map((t) => ({ ...t, project_id: THESIS_PROJECT_ID })), true);
  }
  await setMeta('migrated:thesis-project-v1', true);
}

/** "Name: step (details)" → "Name: step", with the details moved to the notes. */
export function splitTitle(title: string): { title: string; detail: string | null } {
  const m = /^(.*\S)\s+\(([^()]+)\)\s*$/.exec(title);
  return m ? { title: m[1], detail: m[2] } : { title, detail: null };
}

/**
 * Dec 2026: short names. Tasks the planner added for you (paralegal job, NFL and
 * sports internships) had their details in parentheses in the name; those move to
 * the notes. Only names you haven't changed.
 */
export async function migrateShortTaskTitles(): Promise<void> {
  if (await getMeta<boolean>('migrated:short-titles-v1', false)) return;
  const originals = new Set([...PARALEGAL_OUTREACH_TASKS, ...NFL_TASKS, ...SPORTS_INTERN_TASKS].map((t) => t.title).concat(NFL_INTERN_TITLE_V2));
  const tasks = (await db.tasks.toArray()).filter((t) => !t.deleted && originals.has(t.title) && splitTitle(t.title).detail);
  if (tasks.length) {
    await save('tasks', tasks.map((t) => {
      const { title, detail } = splitTitle(t.title);
      return { ...t, title, notes: [detail, t.notes].filter(Boolean).join('\n') };
    }), true);
  }
  await setMeta('migrated:short-titles-v1', true);
}
