// Flashcards: multiple choice first, written once you know a card, spaced reviews.
// Pure functions only, so they're easy to test and cost nothing until the Practice tab opens.

import { addDays } from '../core/dates';
import type { ISODate, PracticeCardRow, PracticeConfig } from '../core/types';

export type DeckId = 'fo' | 'para';

export interface StudyCard {
  id: string; // stable within its deck
  deck: DeckId;
  topic: string;
  q: string;
  a: string;
  /** Three wrong answers for multiple choice. Missing → borrowed from other cards in the topic. */
  wrong?: string[];
  /** Other typed answers that count as right. */
  accept?: string[];
  /** Shown after you answer. */
  more?: string;
  custom?: boolean;
}

/** A short written drill: write it, then compare with the model answer and check each point. */
export interface Drill {
  id: string;
  deck: DeckId;
  topic: string;
  title: string;
  prompt: string;
  model: string;
  checks: string[];
  minutes: number;
}

export const progressId = (deck: string, cardId: string) => `pc:${deck}:${cardId}`;

/** A card you wrote yourself, from its stored row. */
export function customCard(r: PracticeCardRow): StudyCard | null {
  if (!r.custom || r.deleted || !r.front || !r.back) return null;
  return {
    id: r.card_id, deck: r.deck as DeckId, topic: r.topic || 'Your cards', q: r.front, a: r.back,
    wrong: r.wrong?.filter(Boolean).length ? r.wrong.filter(Boolean) : undefined, custom: true,
  };
}

/** Cards due for review (oldest first), then new cards, up to the session size. */
export function buildQueue(
  cards: StudyCard[], progress: Map<string, PracticeCardRow>, today: ISODate, cfg: PracticeConfig,
): StudyCard[] {
  const due: { c: StudyCard; r: PracticeCardRow }[] = [];
  const fresh: StudyCard[] = [];
  for (const c of cards) {
    const r = progress.get(progressId(c.deck, c.id));
    if (!r || r.reviews === 0) fresh.push(c);
    else if (r.due && r.due <= today) due.push({ c, r });
  }
  due.sort((x, y) => (x.r.due! < y.r.due! ? -1 : x.r.due! > y.r.due! ? 1 : y.r.lapses - x.r.lapses));
  const size = Math.max(1, cfg.sessionCards);
  return [...due.map((d) => d.c), ...fresh.slice(0, Math.max(0, cfg.newPerSession))].slice(0, size);
}

export function countDue(cards: StudyCard[], progress: Map<string, PracticeCardRow>, today: ISODate) {
  let due = 0;
  let fresh = 0;
  let written = 0;
  for (const c of cards) {
    const r = progress.get(progressId(c.deck, c.id));
    if (!r || r.reviews === 0) fresh++;
    else {
      if (r.due && r.due <= today) due++;
      if (r.stage === 'written') written++;
    }
  }
  return { due, fresh, written, total: cards.length };
}

/** The card's progress after one answer. */
export function grade(
  row: PracticeCardRow | undefined, card: StudyCard, correct: boolean, today: ISODate, cfg: PracticeConfig,
): PracticeCardRow {
  const base: PracticeCardRow = row ?? {
    id: progressId(card.deck, card.id), deck: card.deck, card_id: card.id, stage: 'mc', streak: 0, step: -1,
    due: null, lapses: 0, reviews: 0, last: null,
  };
  const intervals = cfg.intervals.length ? cfg.intervals : [1];
  const next = { ...base, reviews: base.reviews + 1, last: today };
  if (correct) {
    next.step = Math.min(base.step + 1, intervals.length - 1);
    next.due = addDays(today, Math.max(1, Math.round(intervals[next.step])));
    next.streak = base.streak + 1;
    if (base.stage === 'mc' && next.streak >= Math.max(1, cfg.mcToWritten)) {
      next.stage = 'written';
      next.streak = 0;
    }
  } else {
    next.step = -1;
    next.due = today;
    next.streak = 0;
    next.lapses = base.lapses + 1;
  }
  return next;
}

/** Lower-case, no punctuation, single spaces: for checking a typed answer. */
export const normalize = (s: string) =>
  s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9§$.%]+/g, ' ').replace(/\s*\.\s*/g, '.').replace(/\s+/g, ' ').trim()
    .replace(/\.$/, '');

export function typedRight(card: StudyCard, typed: string): boolean {
  const t = normalize(typed);
  if (!t) return false;
  return [card.a, ...(card.accept ?? [])].some((x) => normalize(x) === t);
}

/** Small seeded shuffle, so options stay put while you look at a card. */
export function seeded(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(xs: T[], rnd: () => number): T[] {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Four options: the answer plus three wrong ones. */
export function choicesFor(card: StudyCard, pool: StudyCard[], seed: string): string[] {
  const rnd = seeded(card.id + seed);
  let wrong = (card.wrong ?? []).filter((w) => w !== card.a);
  if (wrong.length < 3) {
    const same = pool.filter((c) => c.id !== card.id && c.a !== card.a && c.topic === card.topic).map((c) => c.a);
    const any = pool.filter((c) => c.id !== card.id && c.a !== card.a).map((c) => c.a);
    for (const w of shuffle([...same, ...shuffle(any, rnd)], rnd)) {
      if (wrong.length >= 3) break;
      if (!wrong.includes(w)) wrong.push(w);
    }
  }
  wrong = wrong.slice(0, 3);
  return shuffle([card.a, ...wrong], rnd);
}
