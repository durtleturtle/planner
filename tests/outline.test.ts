import { describe, expect, it } from 'vitest';
import { outlineWeek, saturdayOf, type Commitment, type Course, type CourseMeeting, type Snapshot } from '../src/core/index';
import { snapshot, task } from './fixtures';

const t = (h: number, m = 0) => h * 60 + m;
const courses: Course[] = [
  { id: 'e100', code: 'ECON 120', term: 'Winter 2027', workload: 'Heavy' },
  { id: 'hito', code: 'HIST 150', term: 'Winter 2027', workload: 'Average' },
];
const meetings: CourseMeeting[] = [
  { id: '1', course_id: 'e100', kind: 'Lecture', days: ['Tue', 'Thu'], start_min: t(8), end_min: t(9, 20) },
  { id: '2', course_id: 'hito', kind: 'Seminar', days: ['Mon'], start_min: t(13), end_min: t(15, 50) },
];
const projects: Commitment[] = [
  { id: 'thesis', name: 'Thesis', category: 'class', focus: 'drafting', hours_per_week: 4, days: [], preferred: 'afternoon', active: true, end_date: '2027-03-12' },
];
const snap = (tasks = [] as ReturnType<typeof task>[], extra: Partial<Snapshot> = {}) =>
  snapshot(tasks, { courses, meetings, commitments: projects, ...extra });
const sundayNight = { date: '2027-01-10', minute: t(21) };
const minutesFor = (o: ReturnType<typeof outlineWeek>, taskId: string) =>
  o.days.flatMap((d) => d.blocks).filter((b) => b.task_id === taskId).reduce((a, b) => a + b.end_min! - b.start_min!, 0);

describe('week outline', () => {
  it('on Sunday evening, outlines Monday through Saturday', () => {
    const o = outlineWeek(snap(), sundayNight);
    expect(o.days.map((d) => d.date)).toEqual(['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-16']);
    expect(o.days.every((d) => !d.real)).toBe(true);
    const thesis = o.days.flatMap((d) => d.blocks).filter((b) => b.title.startsWith('Thesis'));
    expect(thesis.reduce((a, b) => a + b.end_min! - b.start_min!, 0)).toBeGreaterThanOrEqual(240);
    expect(thesis.every((b) => b.projected)).toBe(true);
  });

  it('runs through next Saturday when asked on a Saturday', () => {
    expect(saturdayOf('2027-01-13')).toBe('2027-01-16');
    const o = outlineWeek(snap(), { date: '2027-01-16', minute: t(20) });
    expect(o.from).toBe('2027-01-17');
    expect(o.to).toBe('2027-01-23');
  });

  it('assumes things get done: a task is planned once, not every day', () => {
    const ps = task({ id: 'ps', title: 'Problem set 1', course_id: 'e100', due_date: '2027-01-15', est_min: 120, difficulty: 3 });
    const o = outlineWeek(snap([ps]), sundayNight);
    const m = minutesFor(o, 'ps');
    // Your own 120-min estimate × 1.25 usual overrun = 150, planned once.
    expect(m).toBeGreaterThanOrEqual(140);
    expect(m).toBeLessThanOrEqual(180);
  });

  it('changes as soon as you add a task (e.g. a Guardian article on Monday)', () => {
    const before = outlineWeek(snap(), { date: '2027-01-11', minute: t(15) });
    const article = task({ id: 'g', title: 'Guardian: transit piece', area_id: undefined, due_date: '2027-01-15', est_min: 240, difficulty: 3 });
    const after = outlineWeek(snap([article]), { date: '2027-01-11', minute: t(15) });
    expect(minutesFor(before, 'g')).toBe(0);
    expect(minutesFor(after, 'g')).toBeGreaterThan(0);
    expect(after.totalWorkMin).toBeGreaterThan(before.totalWorkMin);
  });

  it('warns ahead of time when the week looks over-full', () => {
    const lots = [1, 2, 3, 4, 5, 6].map((i) =>
      task({ id: 'x' + i, title: 'Paper ' + i, course_id: 'hito', due_date: '2027-01-13', est_min: 300, difficulty: 4 }));
    const o = outlineWeek(snap(lots), sundayNight);
    expect(o.atRisk.length).toBeGreaterThan(0);
  });

  it("never saves anything", () => {
    const s = snap([task({ id: 'ps', title: 'PS', course_id: 'e100', due_date: '2027-01-15', est_min: 120, difficulty: 3 })]);
    const copy = JSON.stringify(s);
    outlineWeek(s, sundayNight);
    expect(JSON.stringify(s)).toBe(copy);
  });
});
