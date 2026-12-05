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
import { doTodaysBlocks, loadScenario, nextMorning, resetTestDrive, tonight } from '../src/lib/testdrive';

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
    const sat = (await blocks('2027-01-16')).reduce((a, b) => a + (b.end_min ?? 0) - (b.start_min ?? 0), 0);
    expect(sat).toBeLessThanOrEqual(180);
    const msg = nightMessage(s, await loadSnapshot(), '2027-01-16');
    expect(msg.body).toMatch(/weekend/i);
  });

  it('overdue and skipped: missed blocks are flagged and re-planned', async () => {
    await loadScenario('overdue');
    const s = (await planFor('2027-01-13')).summary;
    expect(s.overdue.map((o) => o.title).join()).toMatch(/Discussion post/);
    expect(s.skipped?.map((o) => o.title).join()).toMatch(/Read ch\. 3/);
  });

  it('Guardian week: Substack and paralegal practice pause', async () => {
    await loadScenario('article');
    const s = (await planFor('2027-01-11')).summary;
    const paused = (s.projects ?? []).filter((p) => p.status === 'paused').map((p) => p.name);
    expect(paused.join()).toMatch(/Substack/);
    expect((await blocks('2027-01-11')).some((b) => /Guardian/.test(b.title))).toBe(true);
  });

  it('day by day: tick off, tonight at 10 plans tomorrow, next morning shows it', async () => {
    await loadScenario('normal');
    // Monday morning, follow the plan, then 10 pm.
    await nextMorning();
    expect(appNow().date).toBe('2027-01-11');
    expect(await doTodaysBlocks()).toBeGreaterThan(0);
    const msg = await tonight();
    expect(appNow()).toEqual({ date: '2027-01-11', minute: 22 * 60 });
    expect(msg.title.length).toBeGreaterThan(0);
    await planFor('2027-01-12');
    await nextMorning();
    expect(appNow()).toEqual({ date: '2027-01-12', minute: 8 * 60 });
  });
});
