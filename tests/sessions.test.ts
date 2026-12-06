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
