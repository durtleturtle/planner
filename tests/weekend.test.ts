import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, planDay, type Snapshot } from '../src/core/index';
import { snapshot, task } from './fixtures';

const t = (h: number, m = 0) => h * 60 + m;
const run = (snap: Snapshot, d: string) =>
  planDay({ snap, planDate: d, now: { date: '2027-01-14', minute: t(22) }, generatedBy: 'device' });
const withSettings = (extra: Partial<typeof DEFAULT_SETTINGS>) => ({ id: 'settings', data: { ...DEFAULT_SETTINGS, ...extra } });
const work = (r: ReturnType<typeof run>) => r.upserts.filter((u) => u.calendar === 'work');
const minutes = (r: ReturnType<typeof run>) => work(r).reduce((a, u) => a + u.end_min! - u.start_min!, 0);
const evening = (r: ReturnType<typeof run>) => work(r).filter((u) => u.end_min! > DEFAULT_SETTINGS.softEnd);

// Due Monday morning, planned from Friday: more than Friday daytime can hold.
const load = (hours: number) => [1, 2, 3].map((i) =>
  task({ id: 'w' + i, title: 'Paper ' + i, course_id: 'econ', due_date: '2027-01-18', est_min: (hours * 60) / 3, difficulty: 3 }));

describe('weekend overflow: Saturday up to 3 hours, then evenings, then more weekend only with your OK', () => {
  it('a little overflow goes to Saturday (up to 3h) before any evening; Sunday stays free', () => {
    const s = snapshot(load(6));
    const fri = run(s, '2027-01-15'); // Friday
    expect(evening(fri)).toHaveLength(0);
    expect(fri.plan.summary.weekendAsk).toEqual([]);
    expect(minutes(run(s, '2027-01-16'))).toBeGreaterThan(0);
    expect(minutes(run(s, '2027-01-17'))).toBe(0);
  });

  it('more than Saturday holds goes to a weeknight evening before Sunday', () => {
    const s = snapshot(load(8));
    const fri = run(s, '2027-01-15');
    expect(evening(fri).length).toBeGreaterThan(0);
    expect(fri.plan.summary.weekendAsk).toEqual([]);
    expect(minutes(run(s, '2027-01-17'))).toBe(0);
  });

  it('Sunday has its own limit (a setting)', () => {
    const s = snapshot(load(8), { settings: withSettings({ sundaySoftMin: 180 }) });
    expect(evening(run(s, '2027-01-15'))).toHaveLength(0);
    expect(minutes(run(s, '2027-01-17'))).toBeGreaterThan(0);
  });

  it('a Monday exam gets its last review on Saturday, not Sunday', () => {
    const s = snapshot([task({ id: 'ex', title: 'ECON 120 Midterm', type: 'exam', course_id: 'econ', due_date: '2027-01-18', due_min: 10 * 60 })]);
    const sat = run(s, '2027-01-16');
    const sun = run(s, '2027-01-17');
    expect(work(sat).some((u) => u.task_id === 'ex')).toBe(true);
    expect(work(sun).some((u) => u.task_id === 'ex')).toBe(false);
  });

  it('asks before a weekend day goes past 3 hours, and keeps it at 3 until you say yes', () => {
    const s = snapshot(load(22));
    const fri = run(s, '2027-01-15');
    const asks = fri.plan.summary.weekendAsk!;
    expect(asks.length).toBeGreaterThan(0);
    expect(asks.every((a) => ['2027-01-16', '2027-01-17'].includes(a.date) && a.minutes > 180)).toBe(true);
    // Planning Saturday itself without an answer: no more than 3 hours.
    const sat = run(s, '2027-01-16');
    expect(minutes(sat)).toBeLessThanOrEqual(180);
  });

  it('once you OK the day, it can go past 3 hours and stops asking', () => {
    const s = snapshot(load(22), { settings: withSettings({ weekendOk: ['2027-01-16', '2027-01-17'] }) });
    const sat = run(s, '2027-01-16');
    expect(minutes(sat)).toBeGreaterThan(180);
    expect(sat.plan.summary.weekendAsk).toEqual([]);
  });

  it("if you say no, it stays at 3 hours, stops asking, and warns about what doesn't fit", () => {
    const s = snapshot(load(22), { settings: withSettings({ weekendNo: ['2027-01-16', '2027-01-17'] }) });
    const fri = run(s, '2027-01-15');
    expect(fri.plan.summary.weekendAsk).toEqual([]);
    expect(minutes(run(s, '2027-01-16'))).toBeLessThanOrEqual(180);
    expect(fri.plan.summary.atRisk.length).toBeGreaterThan(0);
  });

  it('the weekend limit is a setting', () => {
    const s = snapshot(load(22), { settings: withSettings({ weekendSoftMin: 120 }) });
    expect(minutes(run(s, '2027-01-16'))).toBeLessThanOrEqual(120);
  });

  it('never past 10 pm', () => {
    const r = run(snapshot(load(30)), '2027-01-15');
    for (const u of r.upserts) expect(u.end_min!).toBeLessThanOrEqual(t(22));
  });
});
