import { describe, expect, it } from 'vitest';
import { buildFeed, outlineWeek, planDay, type Snapshot } from '../src/core/index';
import { snapshot, task } from './fixtures';
// @ts-expect-error plain JS helper
import { loadScript, makeMock } from './scriptable-mock.js';

const t = (h: number, m = 0) => h * 60 + m;

/** Sample classes (made up, not anyone's real schedule), a few tasks, and today's plan. */
export function sampleFeed(date = '2027-01-12', minute = t(13, 30)) {
  const tasks = [
    task({ id: 'ps1', title: 'Problem set 1', course_id: 'econ', due_date: '2027-01-14', due_min: t(23, 59), difficulty: 4, est_min: 180 }),
    task({ id: 'resp', title: 'Response paper 1', course_id: 'hieu', due_date: '2027-01-18', difficulty: 3, pages: 3 }),
    task({ id: 'quiz', title: 'Quiz 1', type: 'quiz', course_id: 'mgt', due_date: '2027-01-15', difficulty: 2 }),
    task({ id: 'read', title: 'Read ch. 2', type: 'reading', pages: 30, course_id: 'math', due_date: '2027-01-13', due_min: t(14), difficulty: 2 }),
    task({ id: 'email', title: 'Email thesis advisor', type: 'task', difficulty: 1, est_min: 15, urgent: true }),
  ];
  let snap: Snapshot = snapshot(tasks);
  const r = planDay({ snap, planDate: date, now: { date: '2027-01-11', minute: t(22) }, generatedBy: 'device' });
  snap = { ...snap, events: [...snap.events, ...r.upserts], plans: [r.plan] };
  const now = { date, minute };
  return buildFeed(snap, date, { now, outline: outlineWeek(snap, now, '2027-01-26'), url: 'https://example.github.io/planner/' });
}

const at = (iso: string, minute: number) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, Math.floor(minute / 60), minute % 60);
};

describe('Scriptable widget script', () => {
  it('reads connection codes the same way the app writes them', async () => {
    const { connectionCode, newMenubarKey } = await import('../src/core/feed');
    const lib = await loadScript(makeMock());
    const key = newMenubarKey();
    expect(lib.parseCode(connectionCode('https://x.supabase.co', 'sb_publishable_abc', key))).toEqual({ u: 'https://x.supabase.co', a: 'sb_publishable_abc', k: key });
    expect(lib.parseCode('nope')).toBeNull();
  });

  it('builds every widget and size without errors, light and dark', async () => {
    const feed = sampleFeed();
    for (const dark of [false, true]) {
      const mock = makeMock({ dark, now: at('2027-01-12', t(13, 30)) });
      const lib = await loadScript(mock);
      for (const which of ['day', 'tasks']) {
        for (const fam of ['small', 'medium', 'large', 'extraLarge', 'accessoryRectangular', 'accessoryInline']) {
          const w = lib.makeWidget(feed, which, fam, null, at('2027-01-12', t(13, 30)));
          const html = mock.render(w, fam);
          expect(html.length).toBeGreaterThan(100);
        }
      }
    }
  });

  it('knows what is on now and next, and when the day is done', async () => {
    const feed = sampleFeed();
    const lib = await loadScript(makeMock());
    const mid = lib.dayModel(feed, at('2027-01-12', t(13, 30)));
    expect(mid.done).toBe(false);
    expect(mid.current || mid.next).toBeTruthy();
    const late = lib.dayModel(feed, at('2027-01-12', t(23, 30)));
    expect(late.done).toBe(true);
    expect(late.doneText).toBe('Done for the day');
    expect(late.tomorrow.length).toBeGreaterThan(0);
  });

  it('shows the tasks in the feed order with readable details', async () => {
    const feed = sampleFeed();
    const lib = await loadScript(makeMock());
    expect(feed.tasks.length).toBeGreaterThan(3);
    const meta = lib.taskMeta(feed.tasks.find((x: { t: string }) => x.t === 'Problem set 1'), '2027-01-12');
    expect(meta).toMatch(/^ECON 181 · due Thu/);
  });

  it('lays overlapping blocks side by side', async () => {
    const lib = await loadScript(makeMock());
    const cols = lib.columns([{ s: 600, e: 660 }, { s: 630, e: 700 }, { s: 720, e: 780 }]);
    expect(cols.map((c: { col: number; cols: number }) => `${c.col}/${c.cols}`)).toEqual(['0/2', '1/2', '0/1']);
  });

  it('uses the last copy when offline, and says so', async () => {
    const feed = sampleFeed();
    let online = true;
    const mock = makeMock({
      now: at('2027-01-12', t(13, 30)),
      keychain: { 'planner.connection': (await import('../src/core/feed')).connectionCode('https://x.supabase.co', 'anon', 'k'.repeat(48)) },
      fetch: async () => { if (!online) throw new Error('offline'); return { status: 200, body: JSON.stringify(feed) }; },
    });
    const lib = await loadScript(mock);
    await lib.main(); // online: shows the day and keeps a copy
    expect(mock.render(mock.globals.__widget, 'medium')).not.toContain('Offline');
    online = false;
    mock.globals.args.widgetParameter = 'tasks';
    await lib.main();
    const html = mock.render(mock.globals.__widget, 'medium');
    expect(html).toContain('Offline');
    expect(html).toContain('Problem set 1');
  });
});

describe('opening the planner from a widget', () => {
  it('opens the installed Home Screen app, not Safari', async () => {
    const lib = await loadScript(makeMock());
    expect(lib.openLink('https://example.github.io/planner/', 'tasks')).toBe('webapp://example.github.io/planner/');
    const feed = sampleFeed();
    const mock = makeMock({ now: at('2027-01-12', t(13, 30)) });
    const l2 = await loadScript(mock);
    expect(l2.makeWidget(feed, 'tasks', 'medium', null, at('2027-01-12', t(13, 30))).url).toBe('webapp://example.github.io/planner/');
  });
});
