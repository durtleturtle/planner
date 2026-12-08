import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Pretend we're the browser at ?testdrive=1 (before any app module loads).
vi.hoisted(() => {
  const store = new Map<string, string>();
  const g = globalThis as Record<string, unknown>;
  g.location = { search: '?testdrive=1', origin: 'http://localhost', pathname: '/planner/' };
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  // Dexie looks for window.indexedDB, so the 'window' is the global itself, with events.
  const events = new EventTarget();
  g.addEventListener ??= events.addEventListener.bind(events);
  g.removeEventListener ??= events.removeEventListener.bind(events);
  g.dispatchEvent ??= events.dispatchEvent.bind(events);
  g.window = globalThis;
});

import { nightMessage } from '../src/core/notify';
import type { Plan } from '../src/core/types';
import { appNow, isTestDrive } from '../src/lib/clock';
import { hasCloud } from '../src/lib/config';
import { loadSnapshot } from '../src/lib/data';
import { db } from '../src/lib/db';
import { doTodaysBlocks, loadScenario, nextMorning, resetCurrent, resetTestDrive, tonight } from '../src/lib/testdrive';

const planFor = async (date: string): Promise<Plan> => {
  const p = (await db.plans.toArray()).find((x) => x.date === date && !x.deleted);
  if (!p) throw new Error(`no plan for ${date}`);
  return p;
};
const blocks = async (date: string) =>
  (await db.events.toArray()).filter((e) => !e.deleted && e.source === 'planner' && e.calendar === 'work' && e.date === date);

describe('test drive', () => {
  beforeEach(async () => {
    await resetTestDrive('sample');
  });

  it('is its own planner: separate database, no cloud, its own clock', () => {
    expect(isTestDrive).toBe(true);
    expect(db.name).toBe('winter-planner-testdrive');
    expect(hasCloud()).toBe(false);
    expect(appNow()).toEqual({ date: '2027-01-10', minute: 21 * 60 });
  });

  it('a normal week: Monday gets work, nothing is at risk, no block after 10 pm', async () => {
    await loadScenario('normal');
    const plan = await planFor('2027-01-11');
    expect(plan.summary.totalWorkMin).toBeGreaterThan(0);
    expect(plan.summary.atRisk).toEqual([]);
    const mon = await blocks('2027-01-11');
    expect(mon.length).toBeGreaterThan(0);
    for (const b of mon) expect(b.end_min).toBeLessThanOrEqual(22 * 60);
  });

  it('crunch: "Doesn\'t fit" and project minimums moved or dropped', async () => {
    await loadScenario('crunch');
    const s = (await planFor('2027-01-11')).summary;
    expect(s.atRisk.length).toBeGreaterThan(0);
    expect(s.projects?.some((p) => p.status === 'weekend' || p.status === 'dropped')).toBe(true);
    const msg = nightMessage(s, await loadSnapshot(), '2027-01-11');
    expect(msg.body).toMatch(/Doesn.t fit/);
  });

  it('weekend over 3 hours: Friday night asks before using Saturday', async () => {
    await loadScenario('weekend');
    const s = (await planFor('2027-01-16')).summary;
    expect(s.weekendAsk?.length).toBeGreaterThan(0);
    // The LSAT habit's 30 minutes don't count against the limit.
    const sat = (await blocks('2027-01-16')).filter((b) => !/LSAT/.test(b.title)).reduce((a, b) => a + (b.end_min ?? 0) - (b.start_min ?? 0), 0);
    expect(sat).toBeLessThanOrEqual(180);
    const msg = nightMessage(s, await loadSnapshot(), '2027-01-16');
    expect(msg.body).toMatch(/weekend/i);
  });

  it('weekend work starts at 9 and fills the morning; lunch after; OK\'d extra goes after lunch', async () => {
    await loadScenario('weekend');
    const day = async () => {
      const evs = (await db.events.toArray()).filter((e) => !e.deleted && e.source === 'planner' && e.date === '2027-01-16')
        .sort((a, b) => a.start_min! - b.start_min!);
      return { work: evs.filter((e) => e.calendar === 'work'), lunch: evs.find((e) => e.title === 'Lunch')! };
    };
    // Kept to the 3-hour limit: all of it in the morning, from 9.
    let { work, lunch } = await day();
    const mins = (xs: typeof work) => xs.reduce((a, b) => a + b.end_min! - b.start_min!, 0);
    expect(work[0].start_min).toBe(9 * 60);
    expect(mins(work.filter((w) => !/LSAT/.test(w.title)))).toBe(180);
    expect(Math.max(...work.map((w) => w.end_min!))).toBeLessThanOrEqual(lunch.start_min!);
    expect(lunch.start_min).toBeLessThanOrEqual(13 * 60); // 3 h plus the 30-min LSAT habit from 9
    // OK more: the extra goes after lunch, the morning stays the same.
    const set = (await db.settings.toArray())[0];
    await db.settings.put({ ...set, data: { ...set.data, weekendOk: ['2027-01-16', '2027-01-17'] } });
    const { runPlanner } = await import('../src/lib/autoplan');
    await runPlanner('2027-01-16');
    ({ work, lunch } = await day());
    const before = work.filter((w) => w.end_min! <= lunch.start_min!);
    const after = work.filter((w) => w.start_min! >= lunch.end_min!);
    // About 3 hours before lunch (a little more fits in the breaks' slack), the rest after.
    expect(mins(before)).toBeGreaterThanOrEqual(180);
    expect(mins(before)).toBeLessThanOrEqual(230);
    expect(mins(after)).toBeGreaterThan(0);
  });

  it('overdue and skipped: missed blocks are flagged and re-planned', async () => {
    await loadScenario('overdue');
    const s = (await planFor('2027-01-13')).summary;
    expect(s.overdue.map((o) => o.title).join()).toMatch(/Discussion post/);
    expect(s.skipped?.map((o) => o.title).join()).toMatch(/Read ch\. 3/);
  });

  it('scenarios never stack, and Reset goes back to the start of the scenario', async () => {
    await loadScenario('overdue');
    const n = (await db.tasks.toArray()).filter((t) => !t.deleted).length;
    await loadScenario('overdue');
    expect((await db.tasks.toArray()).filter((t) => !t.deleted).length).toBe(n);
    await nextMorning();
    await doTodaysBlocks();
    expect(await resetCurrent()).toBe('Overdue and skipped');
    expect(appNow()).toEqual({ date: '2027-01-13', minute: 8 * 60 });
    expect((await db.events.toArray()).filter((e) => e.done && e.source === 'planner').length).toBe(0);
  });

  it('midterm and quiz events get review sessions', async () => {
    await loadScenario('exams');
    let mins = 0;
    for (let i = 0; i < 9; i++) {
      await nextMorning();
      mins += (await blocks(appNow().date)).filter((b) => /Review:/.test(b.title)).reduce((a, b) => a + (b.end_min ?? 0) - (b.start_min ?? 0), 0);
      await doTodaysBlocks();
    }
    const reviews = (await db.tasks.toArray()).filter((t) => t.title.startsWith('Review:'));
    expect(reviews.map((t) => t.type).sort()).toEqual(['exam', 'quiz']);
    expect(mins).toBeGreaterThanOrEqual(240 + 120);
  });

  it("Guardian week: ticking only the blocks (not the tasks) still gets the draft done before Friday", async () => {
    await loadScenario('article');
    const draft = (await db.tasks.toArray()).find((t) => /Research & write the draft/.test(t.title))!;
    let draftMin = 0;
    for (let i = 0; i < 4; i++) {
      await nextMorning();
      const today = await blocks(appNow().date);
      draftMin += today.filter((b) => b.task_id === draft.id).reduce((a, b) => a + (b.end_min ?? 0) - (b.start_min ?? 0), 0);
      // Tick the blocks only, like the circles on the calendar.
      for (const b of today) await db.events.update(b.id, { done: true });
      await tonight();
    }
    // Mon-Thu covered the draft; the 15-minute requests step didn't come back every day.
    expect(draftMin).toBeGreaterThanOrEqual(180);
    const requests = (await db.events.toArray()).filter((e) => !e.deleted && e.source === 'planner' && /Send interview/.test(e.title));
    expect(requests.length).toBe(1);
    expect((await planFor('2027-01-15')).summary.atRisk).toEqual([]);
  });

  it('Guardian week: the side project and paralegal practice pause', async () => {
    await loadScenario('article');
    const s = (await planFor('2027-01-11')).summary;
    const paused = (s.projects ?? []).filter((p) => p.status === 'paused').map((p) => p.name);
    expect(paused.join()).toMatch(/Side project/);
    expect((await blocks('2027-01-11')).some((b) => /Guardian/.test(b.title))).toBe(true);
  });

  it('re-planning today keeps every ticked block (a new block never takes its place)', async () => {
    const { runPlanner } = await import('../src/lib/autoplan');
    const { setTestClock } = await import('../src/lib/clock');
    await loadScenario('normal');
    await tonight();
    await nextMorning();
    const d = appNow().date;
    const work = async () => (await db.events.toArray()).filter((e) => !e.deleted && e.source === 'planner' && e.calendar === 'work' && e.date === d);
    await doTodaysBlocks();
    const ticked = (await work()).filter((e) => e.done).map((e) => e.id).sort();
    setTestClock({ date: d, minute: 13 * 60 });
    await runPlanner(d);
    const after = await work();
    expect(after.filter((e) => e.done).map((e) => e.id).sort()).toEqual(ticked);
    // Ticked blocks don't hold their time: new work can go in the slots they took.
    const fresh = after.filter((e) => !e.done);
    const doneSpans = after.filter((e) => e.done && e.start_min! >= 13 * 60);
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.every((e) => e.start_min! >= 13 * 60 + 15)).toBe(true);
    expect(fresh.some((f) => doneSpans.some((d) => f.start_min! < d.end_min! && d.start_min! < f.end_min!))).toBe(true);
  });

  it('day by day: tick off, tonight at 10 plans tomorrow, next morning shows it', async () => {
    await loadScenario('normal');
    // Monday morning, follow the plan, then 10 pm.
    await nextMorning();
    expect(appNow().date).toBe('2027-01-11');
    expect((await doTodaysBlocks()).blocks).toBeGreaterThan(0);
    const msg = await tonight();
    expect(appNow()).toEqual({ date: '2027-01-11', minute: 22 * 60 });
    expect(msg.title.length).toBeGreaterThan(0);
    await planFor('2027-01-12');
    await nextMorning();
    expect(appNow()).toEqual({ date: '2027-01-12', minute: 8 * 60 });
  });
});
