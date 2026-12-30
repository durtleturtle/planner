import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  GUARDIAN_TEMPLATE, PROSPECT_TEMPLATE, addDays, instantiate, planDay, portfolioGoal,
  type Commitment, type Goal, type Snapshot,
} from '../src/core/index';
import { db } from '../src/lib/db';
import { migratePlans, PARALEGAL_PROJECT_ID, PORTFOLIO_GOAL_ID } from '../src/lib/seed';
import { snapshot } from './fixtures';

const project = (id: string, name: string, extra: Partial<Commitment> = {}): Commitment => ({
  id, name, category: 'class', focus: 'drafting', hours_per_week: 0, days: [], preferred: 'any', active: true, ...extra,
});

describe('templates', () => {
  it('Guardian: requests right away, draft by Friday (main push), short edits in week 2', () => {
    const tasks = instantiate(project('g', 'Guardian'), GUARDIAN_TEMPLATE, '2027-01-11', { topic: 'Rent near campus' });
    expect(tasks.map((t) => [t.title, t.due_date])).toEqual([
      ['Guardian: Send interview & comment requests · Rent near campus', '2027-01-11'],
      ['Guardian: Research & write the draft · Rent near campus', '2027-01-15'],
      ['Guardian: Edits, round 1 · Rent near campus', '2027-01-19'],
      ['Guardian: Edits, round 2 · Rent near campus', '2027-01-21'],
      ['Guardian: Final read-through · Rent near campus', '2027-01-23'],
    ]);
    expect(tasks[0].urgent).toBe(true);
    // Each step is due by the end of its day, not its start.
    expect(new Set(tasks.map((t) => t.due_min))).toEqual(new Set([23 * 60 + 59]));
    expect(tasks.filter((t) => t.main_push).map((t) => t.id)).toEqual([tasks[1].id]);
    // Each step waits for the one before.
    for (let i = 1; i < tasks.length; i++) expect(tasks[i].after_id).toBe(tasks[i - 1].id);
    expect(tasks.reduce((a, t) => a + (t.est_min ?? 0), 0)).toBe(315);
  });

  it('Prospect: about 12 hours the first week, then weekly edits until it is published', () => {
    const tasks = instantiate(project('p', 'Prospect Journal'), PROSPECT_TEMPLATE, '2027-01-11', { end: '2027-02-12' });
    const heavy = tasks.filter((t) => t.main_push);
    expect(heavy.reduce((a, t) => a + (t.est_min ?? 0), 0)).toBe(720);
    expect(heavy.every((t) => t.due_date! <= '2027-01-18')).toBe(true);
    const edits = tasks.filter((t) => t.title.includes('Weekly edits'));
    expect(edits.map((t) => t.due_date)).toEqual(['2027-01-25', '2027-02-01', '2027-02-08']);
    expect(edits.every((t) => !t.after_id && !t.main_push)).toBe(true);
  });
});

describe('paralegal practice sessions', () => {
  const para = project('para', 'Paralegal practice', { category: 'personal', focus: 'mixed', hours_per_week: 2.5, goal_id: 'goal' });
  const snapWith = (stepsDone: number): Snapshot => {
    const goal = portfolioGoal('goal', null);
    goal.steps = goal.steps.map((s, i) => ({ ...s, done: i < stepsDone }));
    return snapshot([], { commitments: [para], goals: [goal] });
  };
  const titles = (s: Snapshot) => {
    const out: string[] = [];
    for (let d = '2027-01-11'; d <= '2027-01-15'; d = addDays(d, 1)) {
      out.push(...planDay({ snap: s, planDate: d, now: { date: addDays(d, -1), minute: 1320 }, generatedBy: 'device' })
        .upserts.filter((u) => u.calendar === 'work').map((u) => `${u.title}: ${(u.notes ?? '').split('\n')[0]}`));
    }
    return out;
  };
  it('are named after the next unchecked portfolio step', () => {
    expect(titles(snapWith(0))[0]).toBe('Paralegal practice: IRAC brief of a California torts case');
    expect(titles(snapWith(1))[0]).toBe('Paralegal practice: Citation drill: 20 citations in California Style Manual and Bluebook form');
  });
});

describe('one-time setup of the plan', () => {
  beforeEach(async () => {
    await Promise.all([db.commitments.clear(), db.goals.clear(), db.terms.clear(), db.areas.clear(), db.meta.clear()]);
  });

  it('adds templates and creates the paralegal goal and project', async () => {
    await db.commitments.bulkPut([project('g', 'Guardian'), project('p', 'Prospect Journal')] as never);
    await migratePlans();
    const g = await db.commitments.get('g');
    expect(g?.template?.length).toBe(GUARDIAN_TEMPLATE.length);
    const para = await db.commitments.get(PARALEGAL_PROJECT_ID);
    expect(para).toMatchObject({ hours_per_week: 2.5, pause_for_articles: true, goal_id: PORTFOLIO_GOAL_ID, start_date: '2027-01-04' });
    const goal = await db.goals.get(PORTFOLIO_GOAL_ID);
    expect(goal?.steps.length).toBe(12);
  });

  it("never overwrites a template you've edited, and only runs once", async () => {
    const mine = [{ title: 'My own step', day: 1, hours: 1, difficulty: 2 as const }];
    await db.commitments.bulkPut([project('g', 'Guardian', { template: mine })] as never);
    await migratePlans();
    expect((await db.commitments.get('g'))?.template).toEqual(mine);
    await db.commitments.update('g', { template: null } as never);
    await migratePlans();
    expect((await db.commitments.get('g'))?.template).toBeNull();
  });
});

describe('thesis is school work', () => {
  it('moves a personal Thesis project, goal and tasks to School / Academics, once', async () => {
    const { seedIfEmpty, migrateDefaults } = await import('../src/lib/seed');
    const { AREA_IDS } = await import('../src/core/defaults');
    for (const t of [db.commitments, db.goals, db.tasks, db.meta]) await t.clear();
    await seedIfEmpty();
    await db.commitments.put(project('p-thesis', 'Thesis', { category: 'personal', area_id: AREA_IDS.writing }));
    await db.goals.put({ id: 'g-thesis', title: 'Finish the honors thesis', horizon: 'long', area_id: AREA_IDS.writing, steps: [] });
    await db.tasks.put({ id: 't-thesis', title: 'Thesis: chapter 2 notes', type: 'task', due_date: null, status: 'todo', area_id: AREA_IDS.writing });
    await db.tasks.put({ id: 't-other', title: 'Side writing', type: 'task', due_date: null, status: 'todo', area_id: AREA_IDS.writing });
    await db.meta.delete('migrated:thesis-school-v1');
    await migrateDefaults();
    const p = await db.commitments.get('p-thesis');
    expect([p?.category, p?.area_id]).toEqual(['class', AREA_IDS.academics]);
    expect((await db.goals.get('g-thesis'))?.area_id).toBe(AREA_IDS.academics);
    expect((await db.tasks.get('t-thesis'))?.area_id).toBe(AREA_IDS.academics);
    expect((await db.tasks.get('t-other'))?.area_id).toBe(AREA_IDS.writing);
    // Once: change it back yourself and it stays.
    await db.commitments.update('p-thesis', { category: 'personal' });
    await migrateDefaults();
    expect((await db.commitments.get('p-thesis'))?.category).toBe('personal');
  });
});

describe('law school plan', () => {
  beforeEach(async () => {
    const { DEFAULT_AREAS } = await import('../src/core/defaults');
    for (const t of [db.goals, db.areas, db.meta]) await t.clear();
    await db.areas.bulkPut(DEFAULT_AREAS);
  });

  it('adds the plans in priority order, in the right areas, once', async () => {
    const { migrateLawSchoolPlan } = await import('../src/lib/seed');
    const { AREA_IDS } = await import('../src/core/defaults');
    const { lawPlanId, LAW_SCHOOL_PLAN } = await import('../src/core/templates');
    await migrateLawSchoolPlan();
    const goals = (await db.goals.toArray()).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    expect(goals.map((g) => g.id)).toEqual(LAW_SCHOOL_PLAN.map((p) => lawPlanId(p.key)));
    expect(goals.length).toBe(7);
    expect((await db.goals.get(lawPlanId('gpa')))?.area_id).toBe(AREA_IDS.academics);
    expect((await db.goals.get(lawPlanId('research-assistant')))?.area_id).toBe(AREA_IDS.career);
    expect((await db.goals.get(lawPlanId('thesis')))?.target_date).toBe('2027-03-12');
    // Once: delete one yourself and it stays deleted.
    await db.goals.delete(lawPlanId('gpa'));
    await migrateLawSchoolPlan();
    expect(await db.goals.get(lawPlanId('gpa'))).toBeUndefined();
  });

  it('adds the thesis steps to an existing thesis goal instead of making a second one', async () => {
    const { migrateLawSchoolPlan } = await import('../src/lib/seed');
    const { lawPlanId } = await import('../src/core/templates');
    await db.goals.put({ id: 'g-thesis', title: 'Finish the honors thesis', horizon: 'long', why: 'Mine', steps: [{ id: 'a', text: 'Read Hays', done: true }] });
    await migrateLawSchoolPlan();
    expect(await db.goals.get(lawPlanId('thesis'))).toBeUndefined();
    const g = await db.goals.get('g-thesis');
    expect(g?.why).toBe('Mine');
    expect(g?.steps.map((s) => s.text).slice(0, 2)).toEqual(['Read Hays', 'Turn in the current stage (due Fri 12 Mar)']);
    expect(g?.steps).toHaveLength(4);
  });
});

describe('law school plan, second version', () => {
  const v1 = (key: string, extra: Partial<Goal> = {}): Goal => ({ id: `plan-law-${key}`, title: key, horizon: 'long', steps: [], sort: 9, ...extra });
  beforeEach(async () => {
    const { DEFAULT_AREAS } = await import('../src/core/defaults');
    for (const t of [db.goals, db.areas, db.meta, db.commitments, db.tasks]) await t.clear();
    await db.areas.bulkPut(DEFAULT_AREAS);
  });

  it('removes Substack and its tasks, folds journal pieces into the thesis, adds econ honors, re-orders', async () => {
    const { migrateLawPlanV2 } = await import('../src/lib/seed');
    const { LAW_PLAN_V1 } = await import('../src/core/templates');
    await db.commitments.bulkPut([project('s', 'Substack', { category: 'personal' }), project('g', 'Guardian')] as never);
    await db.tasks.bulkPut([
      { id: 't1', title: 'Substack: Research', type: 'writing', due_date: null, status: 'todo', project_id: 's' },
      { id: 't2', title: 'Guardian: Draft', type: 'writing', due_date: null, status: 'todo', project_id: 'g' },
    ] as never);
    await db.goals.bulkPut([
      v1('gpa', { why: LAW_PLAN_V1.gpaWhy }),
      v1('thesis', { title: LAW_PLAN_V1.thesisTitle, steps: [{ id: 'a', text: 'Turn in the current stage (due Fri 12 Mar)', done: true }, { id: 'b', text: LAW_PLAN_V1.thesisJournalStep, done: false }] }),
      v1('research-assistant', { why: 'My own words', steps: [{ id: 'r1', text: 'one', done: true }, { id: 'r2', text: 'two', done: false }, { id: 'r3', text: 'three', done: false }] }),
      v1('research-writing'),
      v1('paralegal-job'),
    ]);
    await migrateLawPlanV2();
    const live = async (t: 'commitments' | 'tasks' | 'goals', id: string) => { const r = await (db[t] as never as { get(id: string): Promise<{ deleted?: boolean } | undefined> }).get(id); return r && !r.deleted ? r : undefined; };
    expect(await live('commitments', 's')).toBeUndefined();
    expect(await live('tasks', 't1')).toBeUndefined();
    expect(await live('commitments', 'g')).toBeDefined();
    expect(await live('tasks', 't2')).toBeDefined();
    expect(await live('goals', 'plan-law-research-writing')).toBeUndefined();
    const thesis = await db.goals.get('plan-law-thesis');
    expect(thesis?.title).toBe('Finish the history honors thesis well');
    expect(thesis?.steps.map((s) => [s.id, s.done])).toEqual([['a', true], ['b', false]]);
    expect(thesis?.steps[1].text).toMatch(/submit it to 2–3 undergraduate history journals/);
    const ra = await db.goals.get('plan-law-research-assistant');
    expect(ra?.why).toBe('My own words');
    expect(ra?.steps.map((s) => s.text)).toEqual(['one', 'two', 'Aim for an econ professor who could later advise the Econ 191 senior essay', 'three']);
    expect((await db.goals.get('plan-law-gpa'))?.why).toMatch(/3\.5 upper-division/);
    const econ = await db.goals.get('plan-law-econ-honors');
    expect(econ?.steps.length).toBe(5);
    const order = (await db.goals.toArray()).filter((g) => !g.deleted).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)).map((g) => g.id);
    expect(order).toEqual(['plan-law-gpa', 'plan-law-thesis', 'plan-law-paralegal-job', 'plan-law-research-assistant', 'plan-law-econ-honors']);
  });
});

describe('paralegal job plan', () => {
  it('fills in the steps, adds the January outreach tasks in order, once', async () => {
    const { migrateParalegalJobPlan } = await import('../src/lib/seed');
    const { DEFAULT_AREAS, AREA_IDS } = await import('../src/core/defaults');
    const { LAW_PLAN_V1, PARALEGAL_JOB_STEPS, PARALEGAL_OUTREACH_TASKS } = await import('../src/core/templates');
    for (const t of [db.goals, db.areas, db.meta, db.tasks]) await t.clear();
    await db.areas.bulkPut(DEFAULT_AREAS);
    await db.goals.put({ id: 'plan-law-paralegal-job', title: 'Land a part-time paralegal job', horizon: 'short', why: LAW_PLAN_V1.paralegalWhy, steps: [{ id: 'm', text: 'My step', done: true }] });
    await migrateParalegalJobPlan();
    const g = await db.goals.get('plan-law-paralegal-job');
    expect(g?.steps.map((s) => s.text)).toEqual(['My step', ...PARALEGAL_JOB_STEPS]);
    expect(g?.why).toMatch(/never posted/);
    const tasks = await db.tasks.toArray();
    expect(tasks.map((t) => t.id).sort()).toEqual(PARALEGAL_OUTREACH_TASKS.map((t) => t.id).sort());
    const send = await db.tasks.get('task-para-send');
    expect(send).toMatchObject({ after_id: 'task-para-letters', start_date: '2027-01-04', due_min: 23 * 60 + 59, area_id: AREA_IDS.career });
    // Once: delete a task yourself and it stays deleted.
    await db.tasks.delete('task-para-sdpa');
    await migrateParalegalJobPlan();
    expect(await db.tasks.get('task-para-sdpa')).toBeUndefined();
  });
});

describe('Guardian meeting time from winter quarter', () => {
  it('ends the old routine before 4 Jan and adds one at 15:00-15:30 from then, once', async () => {
    const { migrateDefaults, GUARDIAN_WINTER_FROM } = await import('../src/lib/seed');
    await db.routines.clear();
    await db.meta.delete('migrated:guardian-winter27');
    await db.routines.put({ id: 'r-g', name: 'Guardian: News Meeting', days: ['Mon'], start_min: 600, end_min: 630, calendar: 'club', active: true });
    await migrateDefaults();
    const all = (await db.routines.toArray()).filter((r) => /Guardian/.test(r.name));
    expect(all).toHaveLength(2);
    expect(all.find((r) => r.id === 'r-g')).toMatchObject({ start_min: 600, active_until: '2027-01-03' });
    expect(all.find((r) => r.id !== 'r-g')).toMatchObject({ start_min: 900, end_min: 930, active_from: GUARDIAN_WINTER_FROM, days: ['Mon'] });
    await migrateDefaults();
    expect((await db.routines.toArray()).filter((r) => /Guardian/.test(r.name))).toHaveLength(2);
  });
});

describe('LSAT and Paralegal practice rank with class work; Spanish waits, paused', () => {
  it('moves both to Like class work and adds a paused Personal Spanish habit, once', async () => {
    const { migrateDefaults, SPANISH_PROJECT_ID, LSAT_PROJECT_ID } = await import('../src/lib/seed');
    await db.commitments.clear();
    await db.meta.delete('migrated:career-priority-v1');
    await db.commitments.bulkPut([
      project(LSAT_PROJECT_ID, 'LSAT', { category: 'personal' }),
      project(PARALEGAL_PROJECT_ID, 'Paralegal practice', { category: 'personal' }),
    ]);
    await migrateDefaults();
    expect((await db.commitments.get(LSAT_PROJECT_ID))?.category).toBe('class');
    expect((await db.commitments.get(PARALEGAL_PROJECT_ID))?.category).toBe('class');
    expect(await db.commitments.get(SPANISH_PROJECT_ID)).toMatchObject({ category: 'personal', active: false, max_per_day_min: 30 });
    // Yours to change afterwards.
    await db.commitments.update(LSAT_PROJECT_ID, { category: 'personal' });
    await migrateDefaults();
    expect((await db.commitments.get(LSAT_PROJECT_ID))?.category).toBe('personal');
  });
});

describe('priority order', () => {
  it('ranks projects in your order and links the job-search tasks to Paralegal practice, once', async () => {
    const { migrateDefaults } = await import('../src/lib/seed');
    await db.commitments.clear();
    await db.tasks.clear();
    await db.meta.delete('migrated:priority-order-v1');
    await db.commitments.bulkPut([
      project('g', 'Guardian'), project('p', 'Prospect Journal'), project('club', 'Chess club'),
      project('l', 'LSAT'), project(PARALEGAL_PROJECT_ID, 'Paralegal practice'), project('t', 'Thesis'),
    ]);
    await db.tasks.put({ id: 'task-para-send', title: 'Paralegal job: send', type: 'task', due_date: '2027-01-08', status: 'todo' });
    await migrateDefaults();
    const rank = async (id: string) => (await db.commitments.get(id))?.priority;
    expect([await rank('t'), await rank(PARALEGAL_PROJECT_ID), await rank('l'), await rank('g'), await rank('p')]).toEqual([1, 2, 3, 4, 5]);
    expect(await rank('club')).toBeGreaterThan(5);
    expect((await db.tasks.get('task-para-send'))?.project_id).toBe(PARALEGAL_PROJECT_ID);
    // Your own reordering stays.
    await db.commitments.update('g', { priority: 1 });
    await migrateDefaults();
    expect(await rank('g')).toBe(1);
  });
});

describe('law school plan, third version', () => {
  it('re-orders by priority, turns the LSAT plan into daily practice, adds the advisor step, counts 110BH', async () => {
    const { migrateLawPlanV3 } = await import('../src/lib/seed');
    const { LAW_PLAN_V2, LAW_STEPS, LAW_SCHOOL_PLAN, lawPlanId } = await import('../src/core/templates');
    for (const t of [db.goals, db.meta]) await t.clear();
    const g = (key: string, extra: Partial<Goal> = {}): Goal => ({ id: lawPlanId(key), title: key, horizon: 'long', steps: [], sort: 9, ...extra });
    await db.goals.bulkPut([
      g('gpa'), g('paralegal-job'), g('research-assistant'), g('campus-writing', { why: LAW_PLAN_V2.campusWhy }),
      g('thesis', { steps: [{ id: 'a', text: 'Turn in the current stage (due Fri 12 Mar)', done: false }, { id: 'b', text: LAW_STEPS.thesisSubmit, done: false }] }),
      g('lsat-diagnostic', { title: LAW_PLAN_V2.lsatTitle, why: LAW_PLAN_V2.lsatWhy, steps: [{ id: 'l1', text: LAW_PLAN_V2.lsatTestStep, done: false }, { id: 'l2', text: LAW_PLAN_V2.lsatScoreStep, done: false }] }),
      g('econ-honors', { why: 'My words', steps: [{ id: 'e1', text: LAW_PLAN_V2.econSections, done: false }] }),
    ]);
    await migrateLawPlanV3();
    const all = (await db.goals.toArray()).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    expect(all.map((x) => x.id)).toEqual(LAW_SCHOOL_PLAN.map((p) => lawPlanId(p.key)));
    const lsat = await db.goals.get(lawPlanId('lsat-diagnostic'));
    expect(lsat?.title).toBe('Practice the LSAT 30 minutes every morning');
    expect(lsat?.steps.map((s) => [s.text, s.done])).toEqual([[LAW_STEPS.lsatDiagnostic, true], [LAW_STEPS.lsatCheck, false]]);
    expect((await db.goals.get(lawPlanId('thesis')))?.steps.map((s) => s.text)).toEqual(['Turn in the current stage (due Fri 12 Mar)', LAW_STEPS.thesisAdvisor, LAW_STEPS.thesisSubmit]);
    const econ = await db.goals.get(lawPlanId('econ-honors'));
    expect(econ?.why).toBe('My words');
    expect(econ?.steps[0].text).toBe(LAW_STEPS.econSections);
    expect((await db.goals.get(lawPlanId('campus-writing')))?.why).toMatch(/peer-level/);
  });
});

describe('NFL career plan', () => {
  it('adds both goals after your others, the union-firm step, and only tasks not yet past, once', async () => {
    const { migrateNflCareerPlan, PARALEGAL_PROJECT_ID: PARA } = await import('../src/lib/seed');
    const { DEFAULT_AREAS, AREA_IDS } = await import('../src/core/defaults');
    const { NFL_PATH_ID, NFL_CBA_ID, NFL_TASKS } = await import('../src/core/templates');
    for (const t of [db.goals, db.areas, db.meta, db.tasks, db.commitments]) await t.clear();
    await db.areas.bulkPut(DEFAULT_AREAS);
    await db.commitments.put(project(PARA, 'Paralegal practice'));
    await db.goals.put({ id: 'plan-law-paralegal-job', title: 'Land a part-time paralegal job', horizon: 'short', sort: 5, steps: [
      { id: 'a', text: 'Write the outreach email and cover letter', done: true },
      { id: 'b', text: 'List 30–40 small firms (personal injury, family law, criminal defense, estate planning) around UTC, La Jolla, Sorrento Valley and downtown', done: false },
      { id: 'c', text: 'Send the main batch, 4–8 Jan', done: false },
    ] });
    await migrateNflCareerPlan('2026-12-23');
    const path = await db.goals.get(NFL_PATH_ID);
    const cba = await db.goals.get(NFL_CBA_ID);
    expect(path).toMatchObject({ horizon: 'long', area_id: AREA_IDS.career, sort: 6 });
    expect(cba).toMatchObject({ horizon: 'short', sort: 7 });
    expect(cba?.steps.length).toBe(6);
    const para = await db.goals.get('plan-law-paralegal-job');
    expect(para?.steps.map((s) => s.id)).toEqual(['a', 'b', 'plan-law-paralegal-job:labor', 'c']);
    // 22 Dec has passed, so the NFL internship task is skipped.
    const ids = (await db.tasks.toArray()).map((t) => t.id).sort();
    expect(ids).toEqual(NFL_TASKS.filter((t) => t.due >= '2026-12-23').map((t) => t.id).sort());
    expect(await db.tasks.get('task-para-labor')).toMatchObject({ project_id: PARA, due_min: 23 * 60 + 59, due_date: '2027-01-03' });
    // Once.
    await db.goals.delete(NFL_CBA_ID);
    await migrateNflCareerPlan('2026-12-18');
    expect(await db.goals.get(NFL_CBA_ID)).toBeUndefined();
    expect(await db.tasks.get('task-nfl-intern-2027')).toBeUndefined();
  });

  it('adds the internship task before its deadline', async () => {
    const { migrateNflCareerPlan } = await import('../src/lib/seed');
    for (const t of [db.goals, db.meta, db.tasks]) await t.clear();
    await migrateNflCareerPlan('2026-12-18');
    expect(await db.tasks.get('task-nfl-intern-2027')).toMatchObject({ due_date: '2026-12-22', est_min: 90 });
  });
});

describe('more sports internships', () => {
  it('adds tasks not yet past, renames the untouched NFL task, adds drills to the CBA goal, once', async () => {
    const { migrateNflCareerPlan, migrateSportsInternships } = await import('../src/lib/seed');
    const { NFL_CBA_DRILLS, NFL_INTERN_TITLE_V2, SPORTS_INTERN_TASKS } = await import('../src/core/templates');
    for (const t of [db.goals, db.meta, db.tasks]) await t.clear();
    await migrateNflCareerPlan('2026-12-18');
    await migrateSportsInternships('2026-12-20');
    expect((await db.tasks.get('task-nfl-intern-2027'))?.title).toBe(NFL_INTERN_TITLE_V2);
    // 19 Dec has passed, so the MLB check is skipped.
    expect(await db.tasks.get('task-mlb-intern-2027')).toBeUndefined();
    for (const t of SPORTS_INTERN_TASKS.filter((x) => x.due >= '2026-12-20')) {
      expect(await db.tasks.get(t.id)).toMatchObject({ due_date: t.due, due_min: 23 * 60 + 59 });
    }
    const cba = await db.goals.get('plan-nfl-cba');
    expect(cba?.steps.slice(-NFL_CBA_DRILLS.length).map((s) => s.text)).toEqual(NFL_CBA_DRILLS);
    // Once.
    await db.tasks.delete('task-padres-intern-2027');
    await migrateSportsInternships('2026-12-18');
    expect(await db.tasks.get('task-padres-intern-2027')).toBeUndefined();
  });

  it("keeps a NFL task title you've changed", async () => {
    const { migrateNflCareerPlan, migrateSportsInternships } = await import('../src/lib/seed');
    for (const t of [db.goals, db.meta, db.tasks]) await t.clear();
    await migrateNflCareerPlan('2026-12-18');
    await db.tasks.update('task-nfl-intern-2027', { title: 'My title' });
    await migrateSportsInternships('2026-12-18');
    expect((await db.tasks.get('task-nfl-intern-2027'))?.title).toBe('My title');
    expect(await db.tasks.get('task-mlb-intern-2027')).toBeDefined();
  });
});

describe('one-hour workouts', () => {
  it('shortens morning workouts to an hour and renames the old upper workout, once', async () => {
    const { migrateMorningWorkouts } = await import('../src/lib/seed');
    for (const t of [db.routines, db.meta]) await t.clear();
    const r = (id: string, name: string, extra = {}) => ({ id, name, days: ['Mon'], start_min: 330, end_min: 420, calendar: 'workout', active: true, ...extra });
    await db.routines.bulkPut([r('u', 'Upper Workout + Swim'), r('l', 'Lower Workout'), r('eve', 'Evening run', { start_min: 1080, end_min: 1170 })] as never);
    await migrateMorningWorkouts();
    expect(await db.routines.get('u')).toMatchObject({ name: 'Upper Workout + Intervals', start_min: 330, end_min: 390 });
    expect(await db.routines.get('l')).toMatchObject({ name: 'Lower Workout', end_min: 390 });
    expect((await db.routines.get('eve'))?.end_min).toBe(1170);
    await db.routines.update('u', { end_min: 420 } as never);
    await migrateMorningWorkouts();
    expect((await db.routines.get('u'))?.end_min).toBe(420);
  });
});

describe('thesis project', () => {
  it('adds the thesis at the top of your projects, once', async () => {
    const { db } = await import('../src/lib/db');
    const { migrateThesisProject, THESIS_PROJECT_ID } = await import('../src/lib/seed');
    for (const t of [db.commitments, db.meta, db.tasks]) await t.clear();
    await db.commitments.put({ id: 'p1', name: 'LSAT', hours_per_week: 3.5, days: [], preferred: 'morning', active: true, priority: 1 });
    await db.tasks.put({ id: 't1', title: 'Thesis: outline chapter 2', status: 'todo' } as never);
    await migrateThesisProject();
    expect(await db.commitments.get(THESIS_PROJECT_ID)).toMatchObject({ hours_per_week: 4, priority: 1, category: 'class', end_date: '2027-03-12' });
    expect((await db.commitments.get('p1'))!.priority).toBe(2);
    expect((await db.tasks.get('t1'))!.project_id).toBe(THESIS_PROJECT_ID);
    await db.commitments.delete(THESIS_PROJECT_ID);
    await migrateThesisProject();
    expect(await db.commitments.get(THESIS_PROJECT_ID)).toBeUndefined();
  });
});

describe('short task names', () => {
  it('moves the details in parentheses to the notes', async () => {
    const { splitTitle } = await import('../src/lib/seed');
    expect(splitTitle('Paralegal job: finish two work samples (IRAC brief, research memo)')).toEqual({ title: 'Paralegal job: finish two work samples', detail: 'IRAC brief, research memo' });
    expect(splitTitle('Read ch. 3')).toEqual({ title: 'Read ch. 3', detail: null });
  });
  it('only renames tasks still called what the planner named them', async () => {
    const { db } = await import('../src/lib/db');
    const { migrateShortTaskTitles } = await import('../src/lib/seed');
    for (const t of [db.meta, db.tasks]) await t.clear();
    await db.tasks.put({ id: 'task-para-samples', title: 'Paralegal job: finish two work samples (IRAC brief, research memo)', status: 'todo', notes: 'mine' } as never);
    await db.tasks.put({ id: 'task-para-follow', title: 'Follow up (my wording)', status: 'todo' } as never);
    await migrateShortTaskTitles();
    expect(await db.tasks.get('task-para-samples')).toMatchObject({ title: 'Paralegal job: finish two work samples', notes: 'IRAC brief, research memo\nmine' });
    expect((await db.tasks.get('task-para-follow'))!.title).toBe('Follow up (my wording)');
  });
});
