import { describe, expect, it } from 'vitest';
import { sessionNumbers, type CalEvent } from '../src/core/index';

const blk = (id: string, date: string, start: number, extra: Partial<CalEvent> = {}): CalEvent => ({
  id, title: 'Guardian: Research & write the draft', calendar: 'work', source: 'planner', task_id: 't1',
  date, start_min: start * 60, end_min: start * 60 + 60, ...extra,
});

describe('session numbers', () => {
  it("numbers a task's blocks in order, skips missed ones, and carries on into the outline", () => {
    const events = [
      blk('a', '2027-01-12', 14, { done: true }),
      blk('b', '2027-01-13', 9), // missed: not ticked, day is over
      blk('c', '2027-01-14', 15),
      blk('d', '2027-01-14', 10),
      { ...blk('x', '2027-01-14', 16), task_id: 't2', title: 'One-off' }, // only one block: no number
    ];
    const seq = sessionNumbers(events, { date: '2027-01-14', minute: 9 * 60 }, [
      { key: 'outline:o1', task_id: 't1', title: 'Guardian: Research & write the draft', date: '2027-01-15', start_min: 600, end_min: 660 },
    ]);
    expect(Object.fromEntries(seq)).toEqual({ a: 1, d: 2, c: 3, 'outline:o1': 4 });
  });

  it('numbers weekly project time within each week', () => {
    const p = (id: string, date: string) => ({ ...blk(id, date, 14), task_id: null, title: 'Thesis: Drafting', done: true });
    const seq = sessionNumbers([p('m', '2027-01-11'), p('w', '2027-01-13'), p('n', '2027-01-18')], { date: '2027-01-20', minute: 0 });
    // Week of Jan 10: two sessions; week of Jan 17: only one, so no number.
    expect(Object.fromEntries(seq)).toEqual({ m: 1, w: 2 });
  });
});

describe('when a block counts as moved', () => {
  it("today's unticked block keeps its number until tonight's plan (22:00)", () => {
    const events = [blk('a', '2027-01-14', 8), blk('b', '2027-01-15', 8)];
    // 09:00: the 08:00 block is over but still numbered (you can come back to it).
    expect(Object.fromEntries(sessionNumbers(events, { date: '2027-01-14', minute: 9 * 60 }))).toEqual({ a: 1, b: 2 });
    // 22:00: tonight's plan has run, so it's moved and loses its number.
    expect(Object.fromEntries(sessionNumbers(events, { date: '2027-01-14', minute: 22 * 60 }))).toEqual({});
  });
});

describe('daily habit blocks', () => {
  it('are recognised so a missed one says "missed", not "moved"', async () => {
    const { habitBlockIds } = await import('../src/core/sessions');
    const ev = (id: string, key: string) => ({ id, title: 'x', calendar: 'work', date: '2027-01-11', start_min: 480, end_min: 510, source: 'planner', source_key: key } as never);
    const ids = habitBlockIds(
      [ev('a', 'plan:2027-01-11:p:lsat:2027-01-10:1'), ev('b', 'plan:2027-01-11:p:thesis:2027-01-10:1'), ev('c', 'plan:2027-01-11:t1:1')],
      [{ id: 'lsat', name: 'LSAT', days: ['Mon'], hours_per_week: 3.5, preferred: 'morning', active: true } as never,
       { id: 'thesis', name: 'Thesis', days: [], hours_per_week: 4, preferred: 'afternoon', active: true } as never],
    );
    expect([...ids]).toEqual(['a']);
  });
});
