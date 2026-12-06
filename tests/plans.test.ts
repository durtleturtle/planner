import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  GUARDIAN_TEMPLATE, PROSPECT_TEMPLATE, SUBSTACK_TEMPLATE, addDays, instantiate, planDay, portfolioGoal,
  type Commitment, type Snapshot,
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

  it('Substack: a ~2,000-word piece over about 3 weeks', () => {
    const tasks = instantiate(project('s', 'Substack', { category: 'personal' }), SUBSTACK_TEMPLATE, '2027-01-04');
    expect(tasks).toHaveLength(4);
    expect(tasks[tasks.length - 1].due_date).toBe('2027-01-25');
    expect(tasks.reduce((a, t) => a + (t.est_min ?? 0), 0)).toBe(630);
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
        .upserts.filter((u) => u.calendar === 'work').map((u) => u.title));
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

  it('adds templates, sets Substack up for the quarter, and creates the paralegal goal and project', async () => {
    await db.commitments.bulkPut([
      project('g', 'Guardian'),
      project('p', 'Prospect Journal'),
      project('s', 'Substack', { category: 'personal', hours_per_week: 2 }),
    ] as never);
    await migratePlans();
    const g = await db.commitments.get('g');
    expect(g?.template?.length).toBe(GUARDIAN_TEMPLATE.length);
    const s = await db.commitments.get('s');
    expect(s).toMatchObject({ hours_per_week: 2.5, pause_for_articles: true, start_date: '2027-01-04' });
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
    await db.tasks.put({ id: 't-other', title: 'Substack post', type: 'task', due_date: null, status: 'todo', area_id: AREA_IDS.writing });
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

  it('adds the seven plans in priority order, in the right areas, once', async () => {
    const { migrateLawSchoolPlan } = await import('../src/lib/seed');
    const { AREA_IDS } = await import('../src/core/defaults');
    const { lawPlanId, LAW_SCHOOL_PLAN } = await import('../src/core/templates');
    await migrateLawSchoolPlan();
    const goals = (await db.goals.toArray()).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    expect(goals.map((g) => g.id)).toEqual(LAW_SCHOOL_PLAN.map((p) => lawPlanId(p.key)));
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
    expect(g?.steps.map((s) => s.text)).toEqual(['Read Hays', 'Turn in the current stage (due Fri 12 Mar)', 'Pick an undergraduate journal for a condensed version of the thesis']);
  });
});

describe('Substack off for now', () => {
  it('turns the Substack project off once, leaving other projects alone', async () => {
    const { migrateSubstackOff } = await import('../src/lib/seed');
    for (const t of [db.commitments, db.meta]) await t.clear();
    await db.commitments.bulkPut([project('s', 'Substack', { category: 'personal', hours_per_week: 2.5 }), project('g', 'Guardian')] as never);
    await migrateSubstackOff();
    expect((await db.commitments.get('s'))?.active).toBe(false);
    expect((await db.commitments.get('g'))?.active).toBe(true);
    // Once: turn it back on yourself and it stays on.
    await db.commitments.update('s', { active: true } as never);
    await migrateSubstackOff();
    expect((await db.commitments.get('s'))?.active).toBe(true);
  });
});
