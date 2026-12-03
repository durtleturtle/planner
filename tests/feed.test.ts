import { describe, expect, it } from 'vitest';
import {
  buildFeed, connectionCode, feedFingerprint, ID_HEX, CAL_HEX, newMenubarKey, parseConnectionCode, withDefaults,
  type CalEvent, type Course, type CourseMeeting,
} from '../src/core/index';
import { snapshot } from './fixtures';

const t = (h: number, m = 0) => h * 60 + m;
const courses: Course[] = [{ id: 'e100', code: 'ECON 120', term: 'Winter 2027', workload: 'Heavy', color: 'orange' }];
const meetings: CourseMeeting[] = [
  { id: 'm1', course_id: 'e100', kind: 'Lecture', days: ['Tue', 'Thu'], start_min: t(9, 30), end_min: t(10, 50), location: 'Room 2' },
];
const block: CalEvent = {
  id: 'w1', title: 'Problem set 1', calendar: 'work', date: '2027-01-12', start_min: t(14), end_min: t(15, 30),
  source: 'planner', done: true, course_id: null,
};
const allDay: CalEvent = { id: 'a1', title: 'Paper due', calendar: 'key', date: '2027-01-12', start_min: null, end_min: null, source: 'manual' };
const snap = () => snapshot([], { courses, meetings, events: [block, allDay] });

describe('menu bar feed', () => {
  it('lists the next 7 days of timed items in order, with course colors', () => {
    const f = buildFeed(snap(), '2027-01-11', { generated: 'x' });
    const dates = [...new Set(f.items.map((i) => i.d))];
    expect(dates[0]).toBe('2027-01-11');
    expect(dates.every((d) => d <= '2027-01-17')).toBe(true);
    const lecture = f.items.find((i) => i.k === 'class' && i.d === '2027-01-12')!;
    expect(lecture).toMatchObject({ s: t(9, 30), e: t(10, 50), c: ID_HEX.orange, loc: 'Room 2' });
    for (let i = 1; i < f.items.length; i++) {
      const a = f.items[i - 1], b = f.items[i];
      expect(a.d < b.d || (a.d === b.d && a.s <= b.s)).toBe(true);
    }
  });

  it('leaves out all-day items, keeps done blocks marked so the Mac can skip them', () => {
    const f = buildFeed(snap(), '2027-01-11');
    expect(f.items.some((i) => i.t === 'Paper due')).toBe(false);
    expect(f.items.find((i) => i.t.includes('Problem set 1'))).toMatchObject({ done: true, c: CAL_HEX.work });
  });

  it('carries your menu bar choices so changes in the app reach the Mac', () => {
    const s = withDefaults(null);
    const f = buildFeed(snapshot([], { settings: { id: 's', data: { ...s, menubar: { ...s.menubar, kinds: ['class'], maxChars: 12 } } } }), '2027-01-11');
    expect(f.show).toMatchObject({ kinds: ['class'], maxChars: 12, showLeft: true, doneText: 'Done for the day' });
    expect(f.tz).toBe('America/Los_Angeles');
  });

  it('only counts as changed when something it shows changes', () => {
    const a = buildFeed(snap(), '2027-01-11', { generated: '1' });
    const b = buildFeed(snap(), '2027-01-11', { generated: '2' });
    expect(feedFingerprint(a)).toBe(feedFingerprint(b));
    const c = buildFeed(snap(), '2027-01-12', { generated: '1' });
    expect(feedFingerprint(c)).not.toBe(feedFingerprint(a));
  });

  it('connection codes round-trip and reject junk', () => {
    const key = newMenubarKey();
    expect(key).toMatch(/^[0-9a-f]{48}$/);
    const code = connectionCode('https://abc.supabase.co', 'eyJhbGciOi.anon.key', key);
    expect(code.startsWith('plnr1:')).toBe(true);
    expect(code).not.toMatch(/[+/=]/);
    expect(parseConnectionCode(code)).toEqual({ u: 'https://abc.supabase.co', a: 'eyJhbGciOi.anon.key', k: key });
    expect(parseConnectionCode('hello')).toBeNull();
    expect(parseConnectionCode('plnr1:!!!')).toBeNull();
  });
});

describe('Supabase address', () => {
  it('keeps only the project address', async () => {
    const { cleanSupabaseUrl } = await import('../src/lib/config');
    expect(cleanSupabaseUrl('https://abcd.supabase.co/rest/v1/')).toBe('https://abcd.supabase.co');
    expect(cleanSupabaseUrl(' https://abcd.supabase.co ')).toBe('https://abcd.supabase.co');
    expect(cleanSupabaseUrl('')).toBe('');
  });
});

describe('tasks in the feed', () => {
  it('lists open tasks in priority order with their color and next time', async () => {
    const { outlineWeek } = await import('../src/core/index');
    const tasks = [
      { id: 'a', title: 'Problem set', type: 'assignment', status: 'todo', course_id: 'e100', due_date: '2027-01-14', difficulty: 3, est_min: 90 },
      { id: 'b', title: 'Someday', type: 'task', status: 'todo', due_date: null, difficulty: 1, est_min: 30 },
      { id: 'c', title: 'Done one', type: 'task', status: 'done', due_date: '2027-01-12', difficulty: 1 },
    ];
    const s0 = snapshot(tasks as never, { courses, meetings });
    const now = { date: '2027-01-11', minute: 600 };
    const f = buildFeed(s0, now.date, { now, outline: outlineWeek(s0, now, '2027-01-25') });
    expect(f.tasks.map((x) => x.t).sort()).toEqual(['Problem set', 'Someday']);
    const ps = f.tasks.find((x) => x.t === 'Problem set')!;
    expect(ps).toMatchObject({ code: 'ECON 120', c: ID_HEX.orange, due: '2027-01-14' });
    // In order of their first block.
    const key = (x: (typeof f.tasks)[number]) => (x.n ? x.n.d + String(x.n.s).padStart(4, '0') : '9');
    expect(key(f.tasks[0]) <= key(f.tasks[1])).toBe(true);
  });
});
