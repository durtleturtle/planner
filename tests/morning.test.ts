import { describe, expect, it } from 'vitest';
import { expand, type CourseMeeting, type Snapshot } from '../src/core/index';
import { DEFAULT_SETTINGS } from '../src/core/defaults';
import { morningTimes } from '../src/core/morning';
import { snapshot } from './fixtures';

const t = (h: number, m = 0) => h * 60 + m;
const on = (extra: Partial<Snapshot> = {}, morning: Partial<typeof DEFAULT_SETTINGS.morning> = {}) =>
  snapshot([], { settings: { id: 'settings', data: { ...DEFAULT_SETTINGS, morning: { ...DEFAULT_SETTINGS.morning, ...morning } } }, ...extra });
const at = (s: Snapshot, d: string, title: RegExp) =>
  expand(s, d, d).filter((o) => title.test(o.title)).map((o) => [o.start_min, o.end_min]);

// Made-up quarter: earliest class is ECON 181 at 09:30 on Tuesday/Thursday; MATH 10C is at 10:00 Mon/Wed/Fri.
describe('mornings timed from the earliest class', () => {
  it('chains workout, get ready, breakfast and the commute back from the earliest class', () => {
    const s = on();
    const m = morningTimes(s, { ...DEFAULT_SETTINGS }, '2027-01-12')!;
    expect(m.earliest).toEqual({ start: t(9, 30), day: 'Tue' });
    // In your seat 5 min early, 20-min commute: leave 09:05.
    expect(m.leave).toBe(t(9, 5));
    expect(m.slots.map((x) => [x.start, x.end])).toEqual([[t(7, 30), t(8, 30)], [t(8, 30), t(8, 45)], [t(8, 45), t(9, 5)]]);
  });

  it('keeps the same times every day, Monday to Saturday, with or without class', () => {
    const s = on();
    for (const d of ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-16']) {
      expect(at(s, d, /workout/i)).toEqual([[t(7, 30), t(8, 30)]]);
      expect(at(s, d, /^breakfast$/i)).toEqual([[t(8, 45), t(9, 5)]]);
    }
    // Upper on Monday, lower on Tuesday: a one-hour workout each.
    expect(expand(s, '2027-01-11', '2027-01-11').find((o) => /workout/i.test(o.title))?.title).toBe('Upper Workout + Intervals');
    expect(expand(s, '2027-01-12', '2027-01-12').find((o) => /workout/i.test(o.title))?.title).toBe('Lower Workout');
    // Sunday: no workout; Sunday breakfast keeps its own time.
    expect(at(s, '2027-01-17', /workout/i)).toEqual([]);
    expect(at(s, '2027-01-17', /^breakfast$/i)).toEqual([[t(8), t(8, 30)]]);
  });

  it('leaves for campus right after breakfast on every class day, or just before class if you choose', () => {
    // Monday's first class is 10:00, but you still leave at 09:05.
    expect(at(on(), '2027-01-11', /commute to campus/i)).toEqual([[t(9, 5), t(9, 25)]]);
    expect(at(on({}, { commuteSameTime: false }), '2027-01-11', /commute to campus/i)).toEqual([[t(9, 35), t(9, 55)]]);
    // No class on Saturday: no commute.
    expect(at(on(), '2027-01-16', /commute/i)).toEqual([]);
  });

  it('moves with the quarter and falls back to saved times without classes or when off', () => {
    const early: CourseMeeting = { id: 'early', course_id: 'math', kind: 'Section', days: ['Fri'], start_min: t(8), end_min: t(8, 50) };
    const s = on({ meetings: [...on().meetings, early] });
    expect(at(s, '2027-01-12', /workout/i)).toEqual([[t(6), t(7)]]);
    // Winter break uses the coming quarter's times.
    expect(at(s, '2026-12-22', /workout/i)).toEqual([[t(6), t(7)]]);
    // Off: the routine's own time.
    expect(at(on({}, { enabled: false }), '2027-01-12', /workout/i)).toEqual([[t(6), t(7)]]);
    expect(at(on({ meetings: [] }), '2027-01-12', /workout/i)).toEqual([[t(6), t(7)]]);
  });
});
