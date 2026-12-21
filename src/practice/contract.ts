// Contract drill: cap hits, dead money and restructures, worked out the way the CBA counts them
// (simplified: no workout bonuses, incentives, option bonuses, void years or offsets).
// All money is in millions of dollars.

import { seeded, shuffle } from './srs';

export interface Contract {
  label: string;
  years: number;
  signing: number;
  base: number[];
  roster: number[];
  /** Base salary fully guaranteed for that year. */
  guaranteed: boolean[];
}

export const round2 = (x: number) => Math.round(x * 100) / 100;
export const money = (x: number) => `$${round2(x).toFixed(2).replace(/\.?0+$/, '')}M`;

export const prorationYears = (c: Contract) => Math.min(c.years, 5);
export const proration = (c: Contract) => (c.years ? c.signing / prorationYears(c) : 0);
export const prorationIn = (c: Contract, y: number) => (y < prorationYears(c) ? proration(c) : 0);
export const capHit = (c: Contract, y: number) => c.base[y] + (c.roster[y] ?? 0) + prorationIn(c, y);

/** Bonus money not yet counted, from year y on. */
export function remainingProration(c: Contract, y: number): number {
  let s = 0;
  for (let k = y; k < c.years; k++) s += prorationIn(c, k);
  return s;
}

/** Guaranteed base salary still owed from year y on. */
export function guaranteedFrom(c: Contract, y: number): number {
  let s = 0;
  for (let k = y; k < c.years; k++) if (c.guaranteed[k]) s += c.base[k];
  return s;
}

/** Cut before June 2 of year y: everything left counts this year. */
export const deadPre = (c: Contract, y: number) => remainingProration(c, y) + guaranteedFrom(c, y);

/** Cut after June 1 (or with a post-June 1 designation): this year's share now, the rest next year. */
export function deadPost(c: Contract, y: number): { now: number; next: number } {
  return {
    now: prorationIn(c, y) + (c.guaranteed[y] ? c.base[y] : 0),
    next: remainingProration(c, y + 1) + guaranteedFrom(c, y + 1),
  };
}

/** Turn all but `keep` of year y's base salary into a signing bonus spread over the years left (5 max). */
export function restructure(c: Contract, y: number, keep = 1.2) {
  const converted = Math.max(0, c.base[y] - keep);
  const spread = Math.min(c.years - y, 5);
  const add = converted / spread;
  const newHit = keep + (c.roster[y] ?? 0) + prorationIn(c, y) + add;
  return { converted, spread, add, newHit, saved: capHit(c, y) - newHit };
}

export type QKind = 'hit' | 'deadPre' | 'savePre' | 'postNow' | 'postNext' | 'restructure';

export interface Question {
  kind: QKind;
  year: number; // 0-based
  text: string;
  answer: number;
  work: string; // how to get there
}

const yr = (y: number) => `year ${y + 1}`;

export function question(c: Contract, kind: QKind, y: number): Question {
  const p = prorationIn(c, y);
  const pr = `proration ${money(c.signing)} ÷ ${prorationYears(c)} = ${money(proration(c))} a year`;
  switch (kind) {
    case 'hit':
      return {
        kind, year: y, text: `What is his cap hit in ${yr(y)}?`, answer: round2(capHit(c, y)),
        work: `Base ${money(c.base[y])} + roster bonus ${money(c.roster[y] ?? 0)} + ${p ? pr : 'no proration left'} = ${money(capHit(c, y))}`,
      };
    case 'deadPre': {
      const rp = remainingProration(c, y);
      const g = guaranteedFrom(c, y);
      return {
        kind, year: y, text: `He's cut before June 2 of ${yr(y)}. How much dead money counts that year?`, answer: round2(rp + g),
        work: `All bonus proration not yet counted (${money(rp)}) accelerates${g ? ` + guaranteed salary still owed (${money(g)})` : ''} = ${money(rp + g)}`,
      };
    }
    case 'savePre': {
      const d = deadPre(c, y);
      return {
        kind, year: y, text: `He's cut before June 2 of ${yr(y)}. How much cap space does the team save that year?`,
        answer: round2(capHit(c, y) - d),
        work: `Cap hit ${money(capHit(c, y))} − dead money ${money(d)} = ${money(capHit(c, y) - d)}${capHit(c, y) - d < 0 ? ' (a negative number means cutting him costs space)' : ''}`,
      };
    }
    case 'postNow': {
      const d = deadPost(c, y);
      return {
        kind, year: y, text: `He's cut with a post-June 1 designation in ${yr(y)}. How much dead money counts in ${yr(y)}?`,
        answer: round2(d.now),
        work: `Only this year's proration (${money(p)})${c.guaranteed[y] ? ` + this year's guaranteed salary (${money(c.base[y])})` : ''} stays in ${yr(y)} = ${money(d.now)}`,
      };
    }
    case 'postNext': {
      const d = deadPost(c, y);
      return {
        kind, year: y, text: `Same post-June 1 cut in ${yr(y)}. How much dead money moves to ${yr(y + 1)}?`, answer: round2(d.next),
        work: `Proration for the years after ${yr(y)} (${money(remainingProration(c, y + 1))})${guaranteedFrom(c, y + 1) ? ` + later guaranteed salary (${money(guaranteedFrom(c, y + 1))})` : ''} = ${money(d.next)}`,
      };
    }
    case 'restructure': {
      const r = restructure(c, y);
      return {
        kind, year: y,
        text: `The team restructures in ${yr(y)}: all but $1.2M of his base becomes a signing bonus. What is his new ${yr(y)} cap hit?`,
        answer: round2(r.newHit),
        work: `Converted ${money(r.converted)} ÷ ${r.spread} years left = ${money(r.add)} a year. New hit = $1.2M + roster ${money(c.roster[y] ?? 0)} + old proration ${money(p)} + ${money(r.add)} = ${money(r.newHit)} (saves ${money(r.saved)} now, adds ${money(r.add)} to each later year)`,
      };
    }
  }
}

/** Questions that make sense for this contract, in a mixed order. */
export function questionsFor(c: Contract, seed: string, n = 4): Question[] {
  const rnd = seeded(seed);
  const pick = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const out: Question[] = [];
  const last = c.years - 1;
  out.push(question(c, 'hit', pick(0, last)));
  if (c.years >= 2) {
    const y = pick(1, Math.max(1, last - 1));
    // Savings can be negative when dead money is bigger than the cap hit; phone number pads have no minus key,
    // so ask for the dead money instead in that case.
    const saves = capHit(c, y) - deadPre(c, y) >= 0;
    out.push(question(c, saves && rnd() < 0.5 ? 'savePre' : 'deadPre', y));
    if (y < last) {
      out.push(question(c, 'postNow', y));
      out.push(question(c, 'postNext', y));
    }
  }
  const ry = [...Array(c.years).keys()].filter((k) => k < last && c.base[k] > 3);
  if (ry.length) out.push(question(c, 'restructure', ry[Math.floor(rnd() * ry.length)]));
  return out.slice(0, Math.max(n, 1) + 1);
}

/** A made-up but realistic contract. */
export function randomContract(seed: string): Contract {
  const rnd = seeded(seed);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const years = pick([3, 4, 4, 5, 5, 6]);
  const perYear = pick([1, 1.5, 2, 3, 4, 5, 6, 8]);
  const signing = round2(perYear * Math.min(years, 5));
  let b = pick([1.5, 3, 5, 8, 12, 15]);
  const base: number[] = [];
  const roster: number[] = [];
  const guaranteed: boolean[] = [];
  for (let k = 0; k < years; k++) {
    base.push(round2(b));
    b += pick([0.5, 1, 1.5, 2, 3]);
    roster.push(k > 0 && rnd() < 0.35 ? pick([1, 2, 3, 5]) : 0);
    guaranteed.push(k === 0 || (k === 1 && rnd() < 0.5));
  }
  const pos = pick(['WR', 'CB', 'edge rusher', 'left tackle', 'safety', 'linebacker', 'guard', 'tight end']);
  return { label: `${years}-year deal for a ${pos}`, years, signing, base, roster, guaranteed };
}

/** Numbers within a cent of each other count as the same answer. */
export const closeEnough = (a: number, b: number) => Math.abs(a - b) <= 0.011;

/** Four numbers to tap: the answer plus three that come from common mistakes on the same contract. */
export function optionsFor(c: Contract, q: Question, seed: string): number[] {
  const y = q.year;
  const p = prorationIn(c, y);
  const cands = [
    capHit(c, y), deadPre(c, y), deadPost(c, y).now, deadPost(c, y).next, c.base[y], p, remainingProration(c, y),
    q.answer + p, q.answer - p, q.answer + c.base[y], c.signing, capHit(c, y) - deadPre(c, y),
    ...c.base.map((_, k) => capHit(c, k)),
  ].map(round2);
  const rnd = seeded(seed + q.kind + y);
  const wrong: number[] = [];
  for (const v of shuffle(cands, rnd)) {
    if (wrong.length >= 3) break;
    if (v >= 0 && !closeEnough(v, q.answer) && !wrong.some((w) => closeEnough(w, v))) wrong.push(v);
  }
  // Pad with near misses if the contract is too simple to give three.
  for (let k = 1; wrong.length < 3; k++) {
    const v = round2(q.answer + k * Math.max(0.5, round2(q.answer * 0.25)));
    if (!wrong.some((w) => closeEnough(w, v))) wrong.push(v);
  }
  return shuffle([q.answer, ...wrong], rnd);
}
