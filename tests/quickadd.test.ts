import { describe, expect, it } from 'vitest';
import { DEFAULT_AREAS, parseQuickAdd } from '../src/core/index';
import { COURSES } from './fixtures';

const ctx = { today: '2027-01-06', courses: COURSES, areas: DEFAULT_AREAS }; // a Wednesday

describe('quick add', () => {
  it('reads course, due day and size', () => {
    const p = parseQuickAdd('ECON 181 essay 3 due fri L', ctx);
    expect(p.course_id).toBe('econ');
    expect(p.due_date).toBe('2027-01-08');
    expect(p.size).toBe('L');
    expect(p.title).toBe('Essay 3');
    expect(p.type).toBe('assignment');
  });

  it('reads pages, dates and readings', () => {
    const p = parseQuickAdd('hieu124 reading ch 4-5 40p due 1/12', ctx);
    expect(p.course_id).toBe('hieu');
    expect(p.pages).toBe(40);
    expect(p.due_date).toBe('2027-01-12');
    expect(p.type).toBe('reading');
  });

  it('reads times, estimates, urgency and tags', () => {
    const p = parseQuickAdd('MATH 10C homework 2 due tue 11:59pm', ctx);
    expect(p.due_date).toBe('2027-01-12');
    expect(p.due_min).toBe(23 * 60 + 59);
    const q = parseQuickAdd('Guardian article on housing due jan 20 #writing 4h', ctx);
    expect(q.est_min).toBe(240);
    expect(q.due_date).toBe('2027-01-20');
    expect(q.type).toBe('writing');
    expect(q.area_id).toBe(DEFAULT_AREAS.find((a) => a.name === 'Writing')!.id);
    const r = parseQuickAdd('buy groceries tomorrow !', ctx);
    expect(r.urgent).toBe(true);
    expect(r.type).toBe('errand');
    expect(r.due_date).toBe('2027-01-07');
  });

  it('treats a same-weekday name as next week, and "next" as the week after', () => {
    expect(parseQuickAdd('thing wed', ctx).due_date).toBe('2027-01-13');
    expect(parseQuickAdd('thing next fri', ctx).due_date).toBe('2027-01-15');
  });

  it('recognises exams and keeps "final draft" as writing', () => {
    expect(parseQuickAdd('MGT 166 final exam 3/16 3pm', ctx).type).toBe('exam');
    expect(parseQuickAdd('ECON 181 final draft due 3/10', ctx).type).toBe('assignment');
  });

  it('reads difficulty and dread', () => {
    const p = parseQuickAdd('ECON 181 paper draft due 1/20 XL d5 dr4', ctx);
    expect(p.difficulty).toBe(5);
    expect(p.dread).toBe(4);
    expect(p.size).toBe('XL');
    expect(p.title).toBe('Paper draft');
    const q = parseQuickAdd('HIEU 124 reading ch 2 d2', ctx);
    expect(q.difficulty).toBe(2);
    expect(q.dread).toBeNull();
    expect(q.title).toBe('Reading ch 2');
  });

  it('counts papers and problem sets as assignments even without a course', () => {
    const ctx = { today: '2027-01-11', courses: [], areas: [] };
    expect(parseQuickAdd('Final paper due 3/12 d5 XL', ctx).type).toBe('assignment');
    expect(parseQuickAdd('Problem set 3 due fri d3', ctx).type).toBe('assignment');
    expect(parseQuickAdd('Email advisor about thesis d1', ctx).type).toBe('task');
  });
});
