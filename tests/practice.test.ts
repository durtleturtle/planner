import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/core/defaults';
import type { PracticeCardRow } from '../src/core/types';
import {
  capHit, closeEnough, deadPost, deadPre, questionsFor, randomContract, restructure, type Contract,
} from '../src/practice/contract';
import { FO_CARDS } from '../src/practice/decks/frontOffice';
import { PARA_CARDS, PARA_DRILLS } from '../src/practice/decks/paralegal';
import { buildQueue, choicesFor, countDue, grade, progressId, typedRight, type StudyCard } from '../src/practice/srs';

const cfg = DEFAULT_SETTINGS.practice;
const c = (id: string, extra: Partial<StudyCard> = {}): StudyCard => ({ id, deck: 'fo', topic: 'T', q: `Q ${id}`, a: `A ${id}`, ...extra });

describe('flashcard schedule', () => {
  it('starts as multiple choice, moves to written after two right in a row, and spaces reviews 1, 3, 7… days', () => {
    const card = c('x');
    let r = grade(undefined, card, true, '2027-01-04', cfg);
    expect(r).toMatchObject({ id: progressId('fo', 'x'), stage: 'mc', streak: 1, step: 0, due: '2027-01-05', reviews: 1 });
    r = grade(r, card, true, '2027-01-05', cfg);
    expect(r).toMatchObject({ stage: 'written', streak: 0, step: 1, due: '2027-01-08' });
    r = grade(r, card, true, '2027-01-08', cfg);
    expect(r.due).toBe('2027-01-15');
  });

  it('a miss starts the card over today and counts a lapse; it stays written once written', () => {
    const card = c('y');
    const written: PracticeCardRow = { id: progressId('fo', 'y'), deck: 'fo', card_id: 'y', stage: 'written', streak: 1, step: 2, due: '2027-01-10', lapses: 0, reviews: 4, last: '2027-01-03' };
    const r = grade(written, card, false, '2027-01-10', cfg);
    expect(r).toMatchObject({ stage: 'written', streak: 0, step: -1, due: '2027-01-10', lapses: 1, reviews: 5 });
  });

  it('the last gap repeats once the list runs out, and settings change the gaps', () => {
    const card = c('z');
    let r: PracticeCardRow | undefined;
    for (const day of ['2027-01-01', '2027-01-02', '2027-01-05', '2027-01-12', '2027-01-26', '2027-02-25']) r = grade(r, card, true, day, cfg);
    expect(r!.due).toBe('2027-03-27'); // 30 days after the last review
    const r2 = grade(undefined, card, true, '2027-01-01', { ...cfg, intervals: [2] });
    expect(r2.due).toBe('2027-01-03');
  });

  it('queues due cards first (oldest first), then new cards up to the limits', () => {
    const cards = ['a', 'b', 'c', 'd', 'e'].map((id) => c(id));
    const prog = new Map<string, PracticeCardRow>([
      [progressId('fo', 'c'), { id: progressId('fo', 'c'), deck: 'fo', card_id: 'c', stage: 'mc', streak: 1, step: 0, due: '2027-01-03', lapses: 0, reviews: 1, last: '2027-01-02' }],
      [progressId('fo', 'd'), { id: progressId('fo', 'd'), deck: 'fo', card_id: 'd', stage: 'mc', streak: 1, step: 0, due: '2027-01-02', lapses: 0, reviews: 1, last: '2027-01-01' }],
      [progressId('fo', 'e'), { id: progressId('fo', 'e'), deck: 'fo', card_id: 'e', stage: 'mc', streak: 1, step: 0, due: '2027-01-09', lapses: 0, reviews: 1, last: '2027-01-08' }],
    ]);
    const q = buildQueue(cards, prog, '2027-01-04', { ...cfg, newPerSession: 1 });
    expect(q.map((x) => x.id)).toEqual(['d', 'c', 'a']);
    expect(buildQueue(cards, prog, '2027-01-04', { ...cfg, sessionCards: 1 }).map((x) => x.id)).toEqual(['d']);
    expect(countDue(cards, prog, '2027-01-04')).toEqual({ due: 2, fresh: 2, written: 0, total: 5 });
  });

  it('a card you wrote (stored with no reviews yet) counts as new', () => {
    const mine = c('u-1', { custom: true });
    const row: PracticeCardRow = { id: progressId('fo', 'u-1'), deck: 'fo', card_id: 'u-1', stage: 'mc', streak: 0, step: -1, due: null, lapses: 0, reviews: 0, last: null, custom: true, front: 'Q', back: 'A' };
    expect(buildQueue([mine], new Map([[row.id, row]]), '2027-01-04', cfg).map((x) => x.id)).toEqual(['u-1']);
    // Grading keeps the card's own text on the row.
    expect(grade(row, mine, true, '2027-01-04', cfg)).toMatchObject({ custom: true, front: 'Q', back: 'A', reviews: 1 });
  });

  it('checks typed answers without fussing over case, spacing or end punctuation', () => {
    const card = c('t', { a: '(Code Civ. Proc., § 335.1.)', accept: ['Code Civ. Proc., § 335.1'] });
    expect(typedRight(card, '(code civ. proc., § 335.1.)')).toBe(true);
    expect(typedRight(card, 'Code Civ.Proc., § 335.1')).toBe(true);
    expect(typedRight(card, 'CCP 335.1')).toBe(false);
    expect(typedRight(c('n', { a: '$4M', accept: ['4'] }), '4')).toBe(true);
  });

  it('multiple choice always has the answer plus three different wrong ones, borrowing when needed', () => {
    const pool = ['a', 'b', 'c', 'd', 'e'].map((id) => c(id));
    const opts = choicesFor(pool[0], pool, 's');
    expect(opts).toHaveLength(4);
    expect(new Set(opts).size).toBe(4);
    expect(opts).toContain('A a');
    expect(choicesFor(pool[0], pool, 's')).toEqual(opts); // stable while you look at it
  });
});

describe('decks', () => {
  for (const [name, cards] of [['front office', FO_CARDS], ['paralegal', PARA_CARDS]] as const) {
    it(`${name}: unique ids, and every card has three wrong answers that differ from the answer`, () => {
      expect(new Set(cards.map((x) => x.id)).size).toBe(cards.length);
      for (const x of cards) {
        expect(x.wrong, x.id).toHaveLength(3);
        expect(new Set([x.a, ...x.wrong!]).size, x.id).toBe(4);
      }
    });
  }
  it('drafting drills have a prompt, a model answer and points to check', () => {
    expect(new Set(PARA_DRILLS.map((d) => d.id)).size).toBe(PARA_DRILLS.length);
    for (const d of PARA_DRILLS) {
      expect(d.prompt.length).toBeGreaterThan(40);
      expect(d.model.length).toBeGreaterThan(40);
      expect(d.checks.length).toBeGreaterThanOrEqual(4);
    }
  });
});

describe('contract drill math', () => {
  const k: Contract = {
    label: 'test', years: 5, signing: 20, base: [2, 8, 10, 12, 14], roster: [0, 0, 2, 0, 0], guaranteed: [true, true, false, false, false],
  };
  it('cap hit = base + roster bonus + proration (5-year max)', () => {
    expect(capHit(k, 0)).toBe(6);
    expect(capHit(k, 2)).toBe(16);
    const six: Contract = { ...k, years: 6, signing: 30, base: [1, 1, 1, 1, 1, 1], roster: [0, 0, 0, 0, 0, 0], guaranteed: Array(6).fill(false) };
    expect(capHit(six, 0)).toBe(7); // $30M ÷ 5
    expect(capHit(six, 5)).toBe(1); // no proration in year 6
  });
  it('pre-June 1 cut accelerates everything; post-June 1 splits it', () => {
    expect(deadPre(k, 1)).toBe(16 + 8); // 4 years of $4M proration + guaranteed year-2 base
    expect(deadPost(k, 1)).toEqual({ now: 4 + 8, next: 12 });
    expect(deadPre(k, 3)).toBe(8);
  });
  it('the $5M / 5-year example: cut after year 2 with a post-June 1 designation', () => {
    const ex: Contract = { label: 'ex', years: 5, signing: 5, base: [1, 1, 1, 1, 1], roster: [0, 0, 0, 0, 0], guaranteed: Array(5).fill(false) };
    expect(deadPost(ex, 2)).toEqual({ now: 1, next: 2 });
    expect(deadPre(ex, 2)).toBe(3);
  });
  it('a restructure spreads converted salary over the years left', () => {
    const r = restructure(k, 2); // $10M base in year 3 of 5: convert $8.8M over 3 years
    expect(closeEnough(r.add, 8.8 / 3)).toBe(true);
    expect(closeEnough(r.newHit, 1.2 + 2 + 4 + 8.8 / 3)).toBe(true);
    expect(closeEnough(r.saved, capHit(k, 2) - r.newHit)).toBe(true);
  });
  it('random contracts give answerable questions with worked solutions', () => {
    for (let i = 0; i < 50; i++) {
      const rc = randomContract(`seed${i}`);
      expect(rc.base).toHaveLength(rc.years);
      const qs = questionsFor(rc, `q${i}`);
      expect(qs.length).toBeGreaterThanOrEqual(1);
      for (const q of qs) {
        expect(Number.isFinite(q.answer)).toBe(true);
        expect(q.work.length).toBeGreaterThan(10);
        expect(q.year).toBeLessThan(rc.years);
      }
    }
  });
});

describe('practice projects', () => {
  it('adds Paralegal drills and Front office practice at 1 h/week, ranked after your projects, once', async () => {
    const { db } = await import('../src/lib/db');
    const { migratePracticeProjects, PARA_DRILLS_PROJECT_ID, FO_PRACTICE_PROJECT_ID } = await import('../src/lib/seed');
    for (const t of [db.commitments, db.meta]) await t.clear();
    await db.commitments.put({ id: 'p1', name: 'Thesis', hours_per_week: 3, days: [], preferred: 'any', active: true, priority: 1 });
    await db.commitments.put({ id: 'p2', name: 'LSAT', hours_per_week: 3.5, days: [], preferred: 'morning', active: true, priority: 4 });
    await migratePracticeProjects('2026-12-19');
    expect(await db.commitments.get(PARA_DRILLS_PROJECT_ID)).toMatchObject({ name: 'Paralegal drills', hours_per_week: 1, priority: 5, category: 'class', active: true, start_date: '2026-12-19' });
    expect(await db.commitments.get(FO_PRACTICE_PROJECT_ID)).toMatchObject({ name: 'Front office practice', hours_per_week: 1, priority: 6 });
    await db.commitments.delete(FO_PRACTICE_PROJECT_ID);
    await migratePracticeProjects('2026-12-20');
    expect(await db.commitments.get(FO_PRACTICE_PROJECT_ID)).toBeUndefined();
  });
});

describe('phone-friendly answers', () => {
  it('never asks for a negative number (phone number pads have no minus key)', () => {
    for (let i = 0; i < 300; i++) {
      const rc = randomContract(`neg${i}`);
      for (const q of questionsFor(rc, `n${i}`)) expect(q.answer, `${q.kind} ${i}`).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('contract drill by tapping', () => {
  it('offers four different non-negative amounts, one of them the answer', async () => {
    const { optionsFor } = await import('../src/practice/contract');
    for (let i = 0; i < 200; i++) {
      const rc = randomContract(`tap${i}`);
      for (const q of questionsFor(rc, `t${i}`)) {
        const opts = optionsFor(rc, q, `o${i}`);
        expect(opts).toHaveLength(4);
        expect(opts.filter((o) => closeEnough(o, q.answer))).toHaveLength(1);
        for (const o of opts) expect(o).toBeGreaterThanOrEqual(0);
        for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) expect(closeEnough(opts[a], opts[b])).toBe(false);
      }
    }
  });
});
