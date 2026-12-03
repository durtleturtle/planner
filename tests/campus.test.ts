import { describe, expect, it } from 'vitest';
import { addDays, expand, planDay, type Course, type CourseMeeting, type Snapshot } from '../src/core/index';
import { snapshot, task } from './fixtures';

// A sample quarter's schedule (made up).
const t = (h: number, m = 0) => h * 60 + m;
const courses: Course[] = [
  { id: 'e100', code: 'ECON 120', term: 'Winter 2027', workload: 'Heavy' },
  { id: 'e110', code: 'ECON 130', term: 'Winter 2027', workload: 'Heavy' },
  { id: 'e110h', code: 'ECON 130H', term: 'Winter 2027', workload: 'Heavy' },
  { id: 'hito', code: 'HIST 150', term: 'Winter 2027', workload: 'Average' },
  { id: 'mgt', code: 'MGMT 140', term: 'Winter 2027', workload: 'Light' },
];
const m = (id: string, course_id: string, kind: CourseMeeting['kind'], days: CourseMeeting['days'], st: number, en: number): CourseMeeting =>
  ({ id, course_id, kind, days, start_min: st, end_min: en, location: 'Room' });
const meetings: CourseMeeting[] = [
  m('1', 'e100', 'Lecture', ['Tue', 'Thu'], t(8), t(9, 20)),
  m('2', 'e100', 'Discussion', ['Tue'], t(17), t(17, 50)),
  m('3', 'mgt', 'Lecture', ['Tue', 'Thu'], t(9, 30), t(10, 50)),
  m('4', 'e110', 'Lecture', ['Tue', 'Thu'], t(12, 30), t(13, 50)),
  m('5', 'e110', 'Discussion', ['Tue'], t(18), t(18, 50)),
  m('6', 'e110h', 'Lecture', ['Fri'], t(14), t(14, 50)),
  m('7', 'hito', 'Seminar', ['Mon'], t(13), t(15, 50)),
];
const snap = (tasks = [] as ReturnType<typeof task>[], extra: Partial<Snapshot> = {}) =>
  snapshot(tasks, { courses, meetings, ...extra });
const run = (s: Snapshot, d: string) =>
  planDay({ snap: s, planDate: d, now: { date: addDays(d, -1), minute: 22 * 60 }, generatedBy: 'cloud', generatedAt: 'x' });

describe('class days', () => {
  it('adds the commute in, the commute home and time to decompress', () => {
    const tue = expand(snap(), '2027-01-12', '2027-01-12').filter((o) => o.source === 'travel');
    expect(tue.map((o) => [o.title, o.start_min, o.end_min])).toEqual([
      ['Commute to campus', t(7, 35), t(7, 55)], // in your seat 5 min before 8:00
      ['Commute home', t(18, 50), t(19, 10)], // right after the 6:00 discussion
      ['Decompress', t(19, 10), t(19, 40)],
    ]);
    // No class on Wednesday: no commute.
    expect(expand(snap(), '2027-01-13', '2027-01-13').filter((o) => o.source === 'travel')).toHaveLength(0);
    // MLK Day: the seminar is cancelled, so no commute either.
    expect(expand(snap(), '2027-01-18', '2027-01-18').filter((o) => o.source === 'travel')).toHaveLength(0);
  });

  it('keeps hard work out of short gaps between classes and leaves walking time', () => {
    const tasks = [
      task({ id: 'ps', title: 'Problem set 1', course_id: 'e100', due_date: '2027-01-13', est_min: 240, difficulty: 4 }),
      task({ id: 'rd', title: 'Reading ch. 2', type: 'reading', course_id: 'hito', due_date: '2027-01-13', pages: 20, difficulty: 1 }),
    ];
    const r = run(snap(tasks), '2027-01-12');
    const work = r.upserts.filter((u) => u.calendar === 'work');
    const hard = work.filter((u) => u.task_id === 'ps');
    expect(hard.length).toBeGreaterThan(0);
    for (const b of hard) {
      // 10:50–12:30 is a 100-minute gap: too short for hard work.
      expect(b.end_min! <= t(10, 50) || b.start_min! >= t(12, 30)).toBe(true);
    }
    for (const b of work) {
      // Not inside the 10 min after a class, or the 5 min before one.
      for (const [cs, ce] of [[t(8), t(9, 20)], [t(9, 30), t(10, 50)], [t(12, 30), t(13, 50)], [t(17), t(17, 50)], [t(18), t(18, 50)]]) {
        expect(b.start_min! >= ce + 10 || b.end_min! <= cs - 5 || b.end_min! <= cs && b.start_min! < cs - 5).toBe(true);
      }
      // Not during the commute home or decompress time.
      expect(b.end_min! <= t(18, 50) || b.start_min! >= t(19, 40)).toBe(true);
    }
  });

  it('puts a longer break after two hours of hard work in a row', () => {
    // A no-class Wednesday with lots of hard work.
    const tasks = [
      task({ id: 'a', title: 'Paper draft', course_id: 'hito', due_date: '2027-01-14', est_min: 300, difficulty: 5 }),
      task({ id: 'b', title: 'Problem set', course_id: 'e100', due_date: '2027-01-14', est_min: 200, difficulty: 4 }),
    ];
    const r = run(snap(tasks), '2027-01-13');
    const hard = r.upserts.filter((u) => u.calendar === 'work').sort((x, y) => x.start_min! - y.start_min!);
    expect(hard.length).toBeGreaterThan(1);
    let run_ = 0;
    let prevEnd = -1e9;
    for (const b of hard) {
      run_ = b.start_min! - prevEnd >= 15 ? b.end_min! - b.start_min! : run_ + b.end_min! - b.start_min!;
      expect(run_).toBeLessThanOrEqual(120);
      prevEnd = b.end_min!;
    }
  });

  it('still fits dinner on a packed Tuesday', () => {
    const r = run(snap([task({ id: 'ps', title: 'Problem set 1', course_id: 'e100', due_date: '2027-01-13', est_min: 240, difficulty: 4 })]), '2027-01-12');
    const dinner = r.upserts.find((u) => u.title === 'Dinner')!;
    expect(dinner).toBeTruthy();
    expect(dinner.start_min).toBeGreaterThanOrEqual(t(19, 40)); // after the commute home and decompressing
    expect(dinner.end_min! - dinner.start_min!).toBe(40);
  });

  it('can be turned off', () => {
    const off = snap([], { settings: { id: 'settings', data: { ...snapshot([]).settings!.data, campus: { ...snapshot([]).settings!.data.campus, enabled: false } } } });
    expect(expand(off, '2027-01-12', '2027-01-12').filter((o) => o.source === 'travel')).toHaveLength(0);
  });
});
