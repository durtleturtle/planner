// The Practice tab: Front office and Paralegal practice, each with spaced flashcards and drills.
// Loaded only when the tab is opened, so the rest of the app stays as fast as before.

import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtDay, startOfWeek } from '../core/dates';
import { newId } from '../core/ids';
import type { ISODate, PracticeCardRow, PracticeLogRow, Settings } from '../core/types';
import { db, getMeta } from '../lib/db';
import { remove, save } from '../lib/repo';
import { Check, Field, Icon, Seg, Sheet, useToast } from '../ui/common';
import { closeEnough, money, optionsFor, questionsFor, randomContract, type Contract, type Question } from './contract';
import { FO_CARDS, FO_TOPICS, TRANSACTION_PROMPTS } from './decks/frontOffice';
import { PARA_CARDS, PARA_DRILLS, PARA_TOPICS } from './decks/paralegal';
import {
  buildQueue, choicesFor, countDue, customCard, grade, progressId, shuffle, seeded, typedRight,
  type DeckId, type Drill, type StudyCard,
} from './srs';

const DECKS: Record<DeckId, { name: string; cards: StudyCard[]; topics: string[]; blurb: string }> = {
  fo: { name: 'Front office', cards: FO_CARDS, topics: FO_TOPICS, blurb: 'Salary cap, contracts, player rights, the draft and rosters.' },
  para: { name: 'Paralegal', cards: PARA_CARDS, topics: PARA_TOPICS, blurb: 'Citation, California procedure, discovery, evidence and drafting.' },
};

const DECK_KEY = 'wp.practiceDeck';
const ANSWER_KEY = 'wp.practiceAnswerBy';
/** How you answer on this device: tapping only (phone, on the go) or typing (iPad or Mac with a keyboard). */
export type AnswerBy = 'tap' | 'type';
const readAnswerBy = (): AnswerBy => {
  try {
    const v = localStorage.getItem(ANSWER_KEY);
    if (v === 'tap' || v === 'type') return v;
  } catch {
    /* private mode */
  }
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && window.innerWidth < 700 ? 'tap' : 'type';
};
const readDeck = (): DeckId => {
  try {
    return localStorage.getItem(DECK_KEY) === 'para' ? 'para' : 'fo';
  } catch {
    return 'fo';
  }
};

type Mode =
  | { kind: 'home' }
  | { kind: 'cards'; queue: StudyCard[]; resume?: SavedSession }
  | { kind: 'contract'; contract: Contract | null }
  | { kind: 'transaction' }
  | { kind: 'drill'; drill: Drill };

const saveRow = (row: PracticeCardRow) => save('practice_cards', row, true);
const saveLog = (deck: DeckId, today: ISODate, kind: PracticeLogRow['kind'], data: Record<string, unknown>) =>
  save('practice_log', { id: newId(), deck, date: today, kind, data } as PracticeLogRow, true);

export default function PracticeView({ s, today }: { s: Settings; today: ISODate }) {
  const [deck, setDeckState] = useState<DeckId>(readDeck);
  const [mode, setMode] = useState<Mode>({ kind: 'home' });
  const [answerBy, setAnswerByState] = useState<AnswerBy>(readAnswerBy);
  const setAnswerBy = (a: AnswerBy) => {
    setAnswerByState(a);
    try {
      localStorage.setItem(ANSWER_KEY, a);
    } catch {
      /* private mode */
    }
  };
  const rows = useLiveQuery(() => db.practice_cards.toArray(), []) ?? [];
  const logs = useLiveQuery(() => db.practice_log.toArray(), []) ?? [];
  const missing = useLiveQuery(() => getMeta<boolean>('missing:practice_cards', false), []) ?? false;
  const cfg = s.practice;

  const setDeck = (d: DeckId) => {
    setDeckState(d);
    try {
      localStorage.setItem(DECK_KEY, d);
    } catch {
      /* private mode */
    }
  };

  const progress = useMemo(() => new Map(rows.filter((r) => !r.deleted).map((r) => [r.id, r])), [rows]);
  const custom = useMemo(
    () => rows.filter((r) => r.deck === deck && !r.deleted).map(customCard).filter((c): c is StudyCard => !!c),
    [rows, deck],
  );
  const cards = useMemo(() => [...DECKS[deck].cards, ...custom], [deck, custom]);
  const deckLogs = useMemo(
    () => logs.filter((l) => l.deck === deck && !l.deleted).sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id)),
    [logs, deck],
  );

  const home = () => setMode({ kind: 'home' });

  return (
    <div className="page-inner">
      {mode.kind === 'home' && (
        <Home deck={deck} setDeck={setDeck} cards={cards} custom={custom} progress={progress} logs={deckLogs}
          today={today} cfg={cfg} missing={missing} start={setMode} answerBy={answerBy} setAnswerBy={setAnswerBy} />
      )}
      {mode.kind === 'cards' && (
        <CardSession key={mode.queue.map((c) => c.id).join()} deck={deck} queue={mode.queue} resume={mode.resume} pool={cards}
          progress={progress} today={today} cfg={cfg} answerBy={answerBy} onDone={home} />
      )}
      {mode.kind === 'contract' && <ContractDrill initial={mode.contract} today={today} answerBy={answerBy} onDone={home} />}
      {mode.kind === 'transaction' && <TransactionEntry today={today} onDone={home} />}
      {mode.kind === 'drill' && <DraftDrill drill={mode.drill} logs={deckLogs} today={today} answerBy={answerBy} onDone={home} />}
    </div>
  );
}

/* ---------------- Home ---------------- */
function Home({ deck, setDeck, cards, custom, progress, logs, today, cfg, missing, start, answerBy, setAnswerBy }: {
  deck: DeckId; setDeck: (d: DeckId) => void; cards: StudyCard[]; custom: StudyCard[];
  progress: Map<string, PracticeCardRow>; logs: PracticeLogRow[]; today: ISODate; cfg: Settings['practice'];
  missing: boolean; start: (m: Mode) => void; answerBy: AnswerBy; setAnswerBy: (a: AnswerBy) => void;
}) {
  const [topic, setTopic] = useState<string>('All');
  const [adding, setAdding] = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const toast = useToast();
  useEffect(() => setTopic('All'), [deck]);

  const topics = useMemo(() => {
    const ts = [...DECKS[deck].topics];
    for (const c of custom) if (!ts.includes(c.topic)) ts.push(c.topic);
    return ts;
  }, [deck, custom]);
  const inTopic = topic === 'All' ? cards : cards.filter((c) => c.topic === topic);
  const counts = countDue(inTopic, progress, today);
  const queue = buildQueue(inTopic, progress, today, cfg);
  const quick = buildQueue(inTopic, progress, today, { ...cfg, sessionCards: cfg.quickCards });
  const saved = readSession();
  const resumable = saved && saved.deck === deck && saved.date === today && saved.i < saved.ids.length ? saved : null;
  const resumeIt = () => {
    if (!resumable) return;
    const q = resumable.ids.map((id) => cards.find((c) => c.id === id)).filter((c): c is StudyCard => !!c);
    if (q.length) start({ kind: 'cards', queue: q, resume: resumable });
  };
  const nextDue = useMemo(() => {
    let best: string | null = null;
    for (const c of inTopic) {
      const r = progress.get(progressId(c.deck, c.id));
      if (r?.due && r.due > today && (!best || r.due < best)) best = r.due;
    }
    return best;
  }, [inTopic, progress, today]);
  const weekStart = startOfWeek(today, 'Sun');
  const thisWeek = logs.filter((l) => l.date >= weekStart).length;

  const extraRound = () => {
    const rnd = seeded(today + topic + Date.now());
    const seen = inTopic.filter((c) => (progress.get(progressId(c.deck, c.id))?.reviews ?? 0) > 0);
    const pick = shuffle(seen.length ? seen : inTopic, rnd).slice(0, Math.min(10, cfg.sessionCards));
    if (pick.length) start({ kind: 'cards', queue: pick });
  };

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="page-head">
        <h1 className="grow">Practice</h1>
        <button className="btn icon ghost" title="Practice settings" aria-label="Practice settings"
          onClick={() => { location.hash = 'setup/practice'; }}><Icon name="setup" /></button>
      </div>
      <Seg value={deck} onChange={setDeck} options={[{ value: 'fo', label: 'Front office' }, { value: 'para', label: 'Paralegal' }]} />
      <div className="small muted">{DECKS[deck].blurb} {thisWeek ? `${thisWeek} session${thisWeek === 1 ? '' : 's'} this week.` : 'No sessions yet this week.'}</div>
      {missing && (
        <div className="card soft small">
          <b>Practice is saved on this device only for now.</b> To sync it across your devices, run the Practice section of
          supabase/schema.sql in Supabase (SQL editor). Nothing is lost in the meantime.
        </div>
      )}

      {resumable && (
        <button className="pr-resume" onClick={resumeIt}>
          <Icon name="play" size={18} /><span className="grow">Resume your session: {resumable.ids.length - resumable.i} card{resumable.ids.length - resumable.i === 1 ? '' : 's'} left</span><Icon name="right" size={16} />
        </button>
      )}

      <div className="card col" style={{ gap: 10 }}>
        <h2>Flashcards</h2>
        <div className="row wrap" style={{ gap: 4 }}>
          {['All', ...topics].map((t) => (
            <button key={t} className={`chip click${topic === t ? ' on' : ''}`} onClick={() => setTopic(t)}>{t}</button>
          ))}
        </div>
        <div className="pr-start">
          <button className="btn primary" disabled={!quick.length} onClick={() => start({ kind: 'cards', queue: quick })}>
            {quick.length ? `Quick ${quick.length}` : 'Nothing due'}
          </button>
          <button className="btn" disabled={!queue.length || queue.length <= quick.length} onClick={() => start({ kind: 'cards', queue })}>
            Full session{queue.length > quick.length ? `: ${queue.length}` : ''}
          </button>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <span className="small muted" style={{ flex: '1 1 160px' }}>
            {counts.due} due · {counts.fresh} new · {counts.written}/{counts.total} past multiple choice{!queue.length && nextDue ? ` · next review ${fmtDay(nextDue)}` : ''}
          </span>
          <button className="btn sm ghost" onClick={extraRound}>Extra round</button>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <span className="small" style={{ flex: '1 1 150px' }}>On this device, answer by</span>
          <Seg value={answerBy} onChange={setAnswerBy} options={[{ value: 'tap', label: 'Tapping' }, { value: 'type', label: 'Typing' }]} />
        </div>
        <div className="tiny faint">
          New cards start as multiple choice. After {cfg.mcToWritten} right in a row, {answerBy === 'tap'
            ? 'you recall the answer in your head, reveal it, and mark whether you had it'
            : 'you type the answer'}. Reviews come back after {cfg.intervals.join(', ')} days.
        </div>
      </div>

      {deck === 'fo' ? (
        <div className="card col" style={{ gap: 10 }}>
          <h2>Drills</h2>
          <div className="pr-drill">
            <div className="grow"><b>Contract drill</b><div className="tiny muted">Work out cap hits, dead money and restructures, then check. About 15 min.</div></div>
            <div className="row" style={{ gap: 6 }}>
              <button className="btn sm" onClick={() => start({ kind: 'contract', contract: randomContract(String(Date.now())) })}>Random contract</button>
              <button className="btn sm ghost" onClick={() => start({ kind: 'contract', contract: null })}>Enter a real one</button>
            </div>
          </div>
          <div className="pr-drill">
            <div className="grow"><b>Transaction of the day</b><div className="tiny muted">Explain one real move before reading any analysis. About 5 min.{answerBy === 'tap' ? ' Best with a keyboard, or use dictation.' : ''}</div></div>
            <button className="btn sm" onClick={() => start({ kind: 'transaction' })}>Write one</button>
          </div>
        </div>
      ) : (
        <div className="card col" style={{ gap: 10 }}>
          <h2>Drafting drills</h2>
          <div className="tiny faint">Write it yourself, then compare with the model answer and tick each point you got.</div>
          {PARA_DRILLS.map((d) => {
            const last = logs.find((l) => l.kind === 'draft' && l.data.drill === d.id);
            return (
              <button key={d.id} className="pr-drill click" onClick={() => start({ kind: 'drill', drill: d })}>
                <div className="grow" style={{ textAlign: 'left' }}>
                  <b>{d.title}</b>
                  <div className="tiny muted">{d.topic} · {d.minutes} min{last ? ` · last ${fmtDay(last.date)}: ${last.data.got}/${last.data.of}` : ''}</div>
                </div>
                <Icon name="right" size={16} />
              </button>
            );
          })}
        </div>
      )}

      <div className="card col" style={{ gap: 8 }}>
        <div className="row">
          <h2 className="grow">Your cards</h2>
          <button className="btn sm" onClick={() => setAdding(true)}><Icon name="plus" size={16} />Add a card</button>
        </div>
        <div className="tiny faint">{custom.length ? `${custom.length} card${custom.length === 1 ? '' : 's'} you wrote, mixed in with the rest.` : 'Add your own terms, rules or numbers. They join the same review schedule.'}</div>
        {custom.length > 0 && (
          <>
            <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setShowCustom(!showCustom)}>
              {showCustom ? 'Hide' : 'Show'} your cards
            </button>
            {showCustom && custom.map((c) => (
              <div key={c.id} className="row small" style={{ gap: 8, borderTop: '1px solid var(--line)', paddingTop: 6 }}>
                <div className="grow"><b>{c.q}</b><div className="muted">{c.a}</div><div className="tiny faint">{c.topic}</div></div>
                <button className="btn icon ghost" aria-label="Delete card" onClick={async () => {
                  await remove('practice_cards', progressId(deck, c.id), true);
                  toast('Card deleted');
                }}><Icon name="trash" size={16} /></button>
              </div>
            ))}
          </>
        )}
      </div>

      {logs.length > 0 && (
        <div className="card col" style={{ gap: 6 }}>
          <h2>Recent</h2>
          {logs.slice(0, 8).map((l) => <LogLine key={l.id} l={l} />)}
        </div>
      )}
      {adding && <AddCard deck={deck} topics={topics} onClose={() => setAdding(false)} />}
    </div>
  );
}

function LogLine({ l }: { l: PracticeLogRow }) {
  const [open, setOpen] = useState(false);
  const d = l.data as Record<string, any>;
  const text = l.kind === 'cards' ? `Flashcards: ${d.right}/${d.total} right`
    : l.kind === 'contract' ? `Contract drill: ${d.right}/${d.total} (${d.label ?? 'contract'})`
      : l.kind === 'draft' ? `${PARA_DRILLS.find((x) => x.id === d.drill)?.title ?? 'Drill'}: ${d.got}/${d.of} points`
        : `Transaction: ${d.move || 'untitled'}`;
  const canOpen = l.kind === 'transaction' || (l.kind === 'draft' && d.text);
  return (
    <div className="small" style={{ borderTop: '1px solid var(--line)', paddingTop: 6 }}>
      <div className="row" style={{ gap: 8, cursor: canOpen ? 'pointer' : undefined }} onClick={() => canOpen && setOpen(!open)}>
        <span className="muted" style={{ width: 64 }}>{fmtDay(l.date)}</span>
        <span className="grow">{text}</span>
        {canOpen && <Icon name={open ? 'up' : 'down'} size={14} />}
      </div>
      {open && l.kind === 'transaction' && (
        <div className="col pr-model" style={{ gap: 4, marginTop: 6 }}>
          {TRANSACTION_PROMPTS.map((p, i) => <div key={p}><b>{p}</b><div>{d.answers?.[i] || '—'}</div></div>)}
          <div><b>What I missed</b><div>{d.missed || '—'}</div></div>
        </div>
      )}
      {open && l.kind === 'draft' && <div className="pr-model" style={{ marginTop: 6 }}>{d.text}</div>}
    </div>
  );
}

function AddCard({ deck, topics, onClose }: { deck: DeckId; topics: string[]; onClose: () => void }) {
  const toast = useToast();
  const [topic, setTopic] = useState('Your cards');
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [wrong, setWrong] = useState(['', '', '']);
  const ok = front.trim() && back.trim();
  const add = async () => {
    const cardId = `u-${newId()}`;
    await saveRow({
      id: progressId(deck, cardId), deck, card_id: cardId, stage: 'mc', streak: 0, step: -1, due: null, lapses: 0,
      reviews: 0, last: null, custom: true, topic: topic.trim() || 'Your cards', front: front.trim(), back: back.trim(),
      wrong: wrong.map((w) => w.trim()).filter(Boolean),
    });
    toast('Card added');
    onClose();
  };
  return (
    <Sheet title={`New ${DECKS[deck].name.toLowerCase()} card`} onClose={onClose}
      footer={<><span className="grow" /><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!ok} onClick={add}>Add</button></>}>
      <div className="col" style={{ gap: 12 }}>
        <Field label="Topic">
          <input type="text" list="pr-topics" value={topic} onChange={(e) => setTopic(e.target.value)} />
          <datalist id="pr-topics">{[...topics, 'Your cards'].map((t) => <option key={t} value={t} />)}</datalist>
        </Field>
        <Field label="Question"><textarea rows={2} value={front} onChange={(e) => setFront(e.target.value)} autoFocus /></Field>
        <Field label="Answer" hint="Short and exact: typed answers are checked against this."><input type="text" value={back} onChange={(e) => setBack(e.target.value)} /></Field>
        <Field label="Wrong answers for multiple choice (optional)" hint="Leave blank to borrow answers from other cards in the topic.">
          <div className="col" style={{ gap: 6 }}>
            {wrong.map((w, i) => (
              <input key={i} type="text" value={w} placeholder={`Wrong answer ${i + 1}`}
                onChange={(e) => setWrong(wrong.map((x, j) => (j === i ? e.target.value : x)))} />
            ))}
          </div>
        </Field>
      </div>
    </Sheet>
  );
}

/* ---------------- Flashcards ---------------- */
// A session fills the screen (no tab bar), with its buttons at the bottom within thumb reach. Progress is saved after
// every answer, and the session itself is kept so it can be resumed if the phone locks or the app closes.

const SESSION_KEY = 'wp.practiceSession';
export interface SavedSession {
  deck: DeckId; date: ISODate; ids: string[]; i: number; right: number; total: number; missed: string[]; retried: string[];
}
export function readSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as SavedSession) : null;
  } catch {
    return null;
  }
}
const writeSession = (x: SavedSession | null) => {
  try {
    if (x) localStorage.setItem(SESSION_KEY, JSON.stringify(x));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* private mode */
  }
};

function CardSession({ deck, queue: initial, resume, pool, progress, today, cfg, answerBy, onDone }: {
  deck: DeckId; queue: StudyCard[]; resume?: SavedSession; pool: StudyCard[]; progress: Map<string, PracticeCardRow>;
  today: ISODate; cfg: Settings['practice']; answerBy: AnswerBy; onDone: () => void;
}) {
  const byId = (id: string) => pool.find((c) => c.id === id);
  const [queue, setQueue] = useState<StudyCard[]>(() =>
    resume ? resume.ids.map(byId).filter((c): c is StudyCard => !!c) : initial);
  const [i, setI] = useState(resume?.i ?? 0);
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [shown, setShown] = useState(false);
  const [result, setResult] = useState<boolean | null>(null);
  const [score, setScore] = useState({ right: resume?.right ?? 0, total: resume?.total ?? 0 });
  const [missed, setMissed] = useState<StudyCard[]>(() => (resume?.missed ?? []).map(byId).filter((c): c is StudyCard => !!c));
  const retried = useRef(new Set<string>(resume?.retried ?? []));
  const local = useRef(new Map<string, PracticeCardRow>());
  const logged = useRef(false);
  const timer = useRef<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const done = i >= queue.length;
  const card = queue[i];
  const rowOf = (c: StudyCard) => local.current.get(progressId(c.deck, c.id)) ?? progress.get(progressId(c.deck, c.id));
  const stage = card ? rowOf(card)?.stage ?? 'mc' : 'mc';
  const recall = stage === 'written' && answerBy === 'tap';
  const options = useMemo(() => (card && stage === 'mc' ? choicesFor(card, pool, String(rowOf(card)?.reviews ?? 0)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [card?.id, stage]);

  // Keep the session so it survives the phone locking or the app being closed.
  useEffect(() => {
    // A card already answered counts as done, so Resume starts at the next one.
    const at = i + (result !== null ? 1 : 0);
    if (done || at >= queue.length) writeSession(null);
    else writeSession({
      deck, date: today, ids: queue.map((c) => c.id), i: at, right: score.right, total: score.total,
      missed: missed.map((c) => c.id), retried: [...retried.current],
    });
  }, [deck, today, queue, i, score, missed, done, result]);

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  const next = () => {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
    setI((x) => x + 1);
    setPicked(null);
    setTyped('');
    setShown(false);
    setResult(null);
  };

  const answer = async (correct: boolean, auto = false) => {
    if (!card || result !== null) return;
    setResult(correct);
    setShown(true);
    setScore((x) => ({ right: x.right + (correct ? 1 : 0), total: x.total + 1 }));
    const nextRow = grade(rowOf(card), card, correct, today, cfg);
    local.current.set(nextRow.id, nextRow);
    if (!correct) {
      setMissed((m) => (m.some((x) => x.id === card.id) ? m : [...m, card]));
      if (!retried.current.has(card.id)) {
        retried.current.add(card.id);
        setQueue((q) => {
          const at = Math.min(q.length, i + 5);
          return [...q.slice(0, at), card, ...q.slice(at)];
        });
      }
    }
    // A right multiple-choice answer with nothing extra to read moves on by itself.
    if (correct && auto && cfg.autoNext && !card.more) timer.current = window.setTimeout(next, 700);
    await saveRow(nextRow);
  };

  const quit = async () => {
    writeSession(null);
    if (!logged.current && score.total > 0) {
      logged.current = true;
      await saveLog(deck, today, 'cards', { right: score.right, total: score.total });
    }
    onDone();
  };
  const pause = () => onDone(); // keep the saved session for Resume

  useEffect(() => {
    if (done && score.total > 0 && !logged.current) {
      logged.current = true;
      void saveLog(deck, today, 'cards', { right: score.right, total: score.total });
    }
  }, [done, score, deck, today]);

  useEffect(() => {
    if (!done && stage === 'written' && answerBy === 'type' && !shown) inputRef.current?.focus();
  }, [i, stage, shown, done, answerBy]);

  const check = () => {
    setShown(true);
    if (typedRight(card, typed)) void answer(true);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (done || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return;
      if (result !== null && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); next(); return; }
      if (recall && !shown && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setShown(true); return; }
      if (stage === 'mc' && result === null && /^[1-4]$/.test(e.key)) {
        const o = options[Number(e.key) - 1];
        if (o) { setPicked(o); void answer(o === card.a, true); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (done) {
    return (
      <div className="pr-session">
        <div className="pr-body col" style={{ gap: 14 }}>
          <h1>Done</h1>
          <div className="card col" style={{ gap: 8 }}>
            <div style={{ fontSize: 32, fontWeight: 700 }}>{score.right} / {score.total}</div>
            <div className="small muted">{missed.length ? 'Cards you missed come back tomorrow. Read them once more now:' : 'Every card right. Each one comes back on its next review day.'}</div>
            {missed.map((c) => (
              <div key={c.id} className="small" style={{ borderTop: '1px solid var(--line)', paddingTop: 6 }}>
                <b>{c.q}</b><div>{c.a}</div>{c.more && <div className="tiny muted">{c.more}</div>}
              </div>
            ))}
          </div>
        </div>
        <div className="pr-actions"><button className="btn primary" onClick={quit}>Back to practice</button></div>
      </div>
    );
  }

  const autoRight = stage === 'written' && answerBy === 'type' && shown && typedRight(card, typed);
  const selfGrade = stage === 'written' && shown && result === null && !autoRight;
  return (
    <div className="pr-session">
      <div className="pr-top">
        <button className="btn icon ghost" onClick={quit} aria-label="End session"><Icon name="close" /></button>
        <div className="grow small muted">Card {i + 1} of {queue.length} · {score.right} right</div>
        <button className="btn sm ghost" onClick={pause}>Pause</button>
      </div>
      <div className="pr-bar"><div style={{ width: `${(i / queue.length) * 100}%` }} /></div>
      <div className="pr-body col" style={{ gap: 14 }}>
        <div className="row wrap" style={{ gap: 6 }}>
          <span className="chip">{card.topic}</span>
          <span className="chip">{stage === 'mc' ? 'Multiple choice' : recall ? 'Recall' : 'Written'}</span>
        </div>
        <div className="pr-q">{card.q}</div>

        {stage === 'mc' && (
          <div className="col" style={{ gap: 10 }}>
            {options.map((o, k) => {
              const cls = result === null ? '' : o === card.a ? ' right' : o === picked ? ' wrong' : ' dim';
              return (
                <button key={o} className={`pr-opt${cls}`} disabled={result !== null}
                  onClick={() => { setPicked(o); void answer(o === card.a, true); }}>
                  <span className="pr-key">{k + 1}</span><span className="grow">{o}</span>
                </button>
              );
            })}
          </div>
        )}

        {stage === 'written' && !recall && (
          <textarea ref={inputRef} rows={2} value={typed} placeholder="Type your answer" disabled={shown} enterKeyHint="done"
            autoCapitalize="off" autoCorrect="off" spellCheck={false}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!shown) check(); } }} />
        )}
        {recall && !shown && <div className="small muted">Say the answer to yourself, then check. Count it only if you had the exact term.</div>}
        {stage === 'written' && shown && (
          <div className="pr-model"><span className="tiny muted">Answer</span><div><b>{card.a}</b></div></div>
        )}

        {result !== null && (
          <div className="col" style={{ gap: 6 }}>
            <div className={`small ${result ? 'pr-good' : 'pr-bad'}`}><b>{result ? 'Right.' : stage === 'mc' ? `Not quite. Answer: ${card.a}` : 'Marked missed. It comes back soon.'}</b></div>
            {card.more && <div className="small muted">{card.more}</div>}
          </div>
        )}
      </div>

      <div className="pr-actions">
        {result !== null && <button className="btn primary" onClick={next}>Next</button>}
        {result === null && recall && !shown && <button className="btn primary" onClick={() => setShown(true)}>Show answer</button>}
        {result === null && stage === 'written' && !recall && !shown && <button className="btn primary" onClick={check}>Check</button>}
        {selfGrade && (
          <>
            <button className="btn pr-miss" onClick={() => void answer(false)}><Icon name="close" size={18} />Missed it</button>
            <button className="btn pr-hit" onClick={() => void answer(true)}><Icon name="check" size={18} />I had it</button>
          </>
        )}
        {result === null && stage === 'mc' && <div className="tiny faint" style={{ textAlign: 'center', width: '100%' }}>Tap an answer</div>}
      </div>
    </div>
  );
}

/* ---------------- Contract drill ---------------- */
function ContractDrill({ initial, today, answerBy, onDone }: { initial: Contract | null; today: ISODate; answerBy: AnswerBy; onDone: () => void }) {
  const [c, setC] = useState<Contract | null>(initial);
  const [seed, setSeed] = useState(() => String(Date.now()));
  const qs = useMemo(() => (c ? questionsFor(c, seed) : []), [c, seed]);
  const [vals, setVals] = useState<Record<number, string>>({});
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const toast = useToast();
  const allChecked = qs.length > 0 && qs.every((_, k) => checked[k]);
  const right = qs.filter((q, k) => checked[k] && closeEnough(Number(vals[k]), q.answer)).length;

  const fresh = (nc: Contract) => {
    setC(nc);
    setSeed(String(Date.now()));
    setVals({});
    setChecked({});
  };

  if (!c) return <RealContractForm onBack={onDone} onStart={fresh} />;
  const finish = async () => {
    if (allChecked) await saveLog('fo', today, 'contract', { right, total: qs.length, label: c.label });
    if (allChecked) toast(`Saved: ${right}/${qs.length}`);
    onDone();
  };

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="page-head">
        <button className="btn icon ghost" onClick={finish} aria-label="Back"><Icon name="left" /></button>
        <h1 className="grow">Contract drill</h1>
      </div>
      <div className="card col" style={{ gap: 8 }}>
        <div className="row"><b className="grow">{c.label}</b><span className="small muted">Signing bonus {money(c.signing)}, paid at signing</span></div>
        <div style={{ overflowX: 'auto' }}>
          <table className="pr-table">
            <thead><tr><th>Year</th><th>Base salary</th><th>Roster bonus</th><th>Base guaranteed?</th></tr></thead>
            <tbody>
              {c.base.map((b, y) => (
                <tr key={y}><td>{y + 1}</td><td>{money(b)}</td><td>{c.roster[y] ? money(c.roster[y]) : '—'}</td><td>{c.guaranteed[y] ? 'Yes' : 'No'}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="tiny faint">{answerBy === 'tap' ? 'Work it out first, then tap your answer (in millions).' : 'Answer in millions (e.g. 7.5).'} Simplified: no workout bonuses, incentives, option bonuses or void years.</div>
      </div>
      {qs.map((q, k) => <QuestionRow key={seed + k} q={q} value={vals[k] ?? ''} checked={!!checked[k]}
        options={answerBy === 'tap' ? optionsFor(c, q, seed) : null}
        onChange={(v) => setVals({ ...vals, [k]: v })} onCheck={() => setChecked({ ...checked, [k]: true })}
        onPick={(v) => { setVals((x) => ({ ...x, [k]: String(v) })); setChecked((x) => ({ ...x, [k]: true })); }} />)}
      <div className="row" style={{ gap: 8 }}>
        {allChecked && <span className="grow"><b>{right} / {qs.length}</b> right</span>}
        {!allChecked && <span className="grow" />}
        <button className="btn" onClick={() => { void (allChecked && saveLog('fo', today, 'contract', { right, total: qs.length, label: c.label })); fresh(randomContract(String(Date.now()))); }}>
          New contract
        </button>
        <button className="btn primary" onClick={finish}>{allChecked ? 'Save and finish' : 'Finish'}</button>
      </div>
    </div>
  );
}

function QuestionRow({ q, value, checked, options, onChange, onCheck, onPick }: {
  q: Question; value: string; checked: boolean; options: number[] | null;
  onChange: (v: string) => void; onCheck: () => void; onPick: (v: number) => void;
}) {
  const ok = checked && closeEnough(Number(value), q.answer);
  if (options) {
    return (
      <div className="card col" style={{ gap: 10 }}>
        <div>{q.text}</div>
        <div className="pr-grid">
          {options.map((o) => {
            const cls = !checked ? '' : closeEnough(o, q.answer) ? ' right' : closeEnough(o, Number(value)) ? ' wrong' : ' dim';
            return <button key={o} className={`pr-opt center${cls}`} disabled={checked} onClick={() => onPick(o)}>{money(o)}</button>;
          })}
        </div>
        {checked && <div className={`small ${ok ? 'pr-good' : 'pr-bad'}`}><b>{ok ? 'Right.' : `Answer: ${money(q.answer)}`}</b></div>}
        {checked && <div className="small muted">{q.work}</div>}
      </div>
    );
  }
  return (
    <div className="card col" style={{ gap: 8 }}>
      <div>{q.text}</div>
      <div className="row" style={{ gap: 8 }}>
        <span className="muted">$</span>
        <input type="number" inputMode="decimal" step="0.01" style={{ width: 120 }} value={value} disabled={checked}
          onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && value !== '') onCheck(); }} />
        <span className="muted">M</span>
        {!checked && <button className="btn sm" disabled={value === ''} onClick={onCheck}>Check</button>}
        {checked && <span className={ok ? 'pr-good' : 'pr-bad'}><b>{ok ? 'Right' : `Answer: ${money(q.answer)}`}</b></span>}
      </div>
      {checked && <div className="small muted">{q.work}</div>}
    </div>
  );
}

function RealContractForm({ onBack, onStart }: { onBack: () => void; onStart: (c: Contract) => void }) {
  const [label, setLabel] = useState('');
  const [years, setYears] = useState(4);
  const [signing, setSigning] = useState('');
  const [base, setBase] = useState<string[]>(Array(7).fill(''));
  const [roster, setRoster] = useState<string[]>(Array(7).fill(''));
  const [guar, setGuar] = useState<boolean[]>(Array(7).fill(false));
  const n = (s: string) => (s.trim() === '' ? 0 : Number(s));
  const ok = years >= 1 && base.slice(0, years).every((b) => b.trim() !== '' && !Number.isNaN(Number(b))) && !Number.isNaN(n(signing));
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="page-head">
        <button className="btn icon ghost" onClick={onBack} aria-label="Back"><Icon name="left" /></button>
        <h1 className="grow">Enter a real contract</h1>
      </div>
      <div className="small muted">Copy the numbers from the player's page on OverTheCap or Spotrac (in millions), but don't look at the cap hits or dead money columns. Then predict them.</div>
      <div className="card col" style={{ gap: 12 }}>
        <div className="fields">
          <Field label="Player / deal"><input type="text" value={label} placeholder="e.g. Browns WR extension" onChange={(e) => setLabel(e.target.value)} /></Field>
          <Field label="Years"><input type="number" min={1} max={7} value={years} onChange={(e) => setYears(Math.max(1, Math.min(7, Number(e.target.value) || 1)))} /></Field>
          <Field label="Signing bonus ($M)"><input type="number" step="0.01" value={signing} onChange={(e) => setSigning(e.target.value)} /></Field>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="pr-table">
            <thead><tr><th>Year</th><th>Base ($M)</th><th>Roster bonus ($M)</th><th>Base guaranteed</th></tr></thead>
            <tbody>
              {Array.from({ length: years }, (_, y) => (
                <tr key={y}>
                  <td>{y + 1}</td>
                  <td><input type="number" step="0.01" style={{ width: 90 }} value={base[y]} onChange={(e) => setBase(base.map((x, j) => (j === y ? e.target.value : x)))} /></td>
                  <td><input type="number" step="0.01" style={{ width: 90 }} value={roster[y]} onChange={(e) => setRoster(roster.map((x, j) => (j === y ? e.target.value : x)))} /></td>
                  <td><Check on={guar[y]} label="Guaranteed" onClick={() => setGuar(guar.map((x, j) => (j === y ? !x : x)))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={!ok} onClick={() => onStart({
          label: label.trim() || 'Your contract', years, signing: n(signing),
          base: base.slice(0, years).map(n), roster: roster.slice(0, years).map(n), guaranteed: guar.slice(0, years),
        })}>Start the questions</button>
      </div>
    </div>
  );
}

/* ---------------- Transaction of the day ---------------- */
function TransactionEntry({ today, onDone }: { today: ISODate; onDone: () => void }) {
  const [move, setMove] = useState('');
  const [answers, setAnswers] = useState(['', '', '']);
  const [missed, setMissed] = useState('');
  const [stage, setStage] = useState<'write' | 'compare'>('write');
  const toast = useToast();
  const filled = answers.every((a) => a.trim());
  const saveIt = async () => {
    await saveLog('fo', today, 'transaction', { move: move.trim(), answers, missed: missed.trim() });
    toast('Saved to your journal');
    onDone();
  };
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="page-head">
        <button className="btn icon ghost" onClick={onDone} aria-label="Back"><Icon name="left" /></button>
        <h1 className="grow">Transaction of the day</h1>
      </div>
      <div className="small muted">Pick one real move (a signing, cut, trade, restructure or tag). Answer from what you know before reading anyone's analysis.</div>
      <div className="card col" style={{ gap: 12 }}>
        <Field label="The move"><input type="text" value={move} placeholder="e.g. Browns restructure a WR's contract" onChange={(e) => setMove(e.target.value)} /></Field>
        {TRANSACTION_PROMPTS.map((p, k) => (
          <Field key={p} label={p}>
            <textarea rows={3} value={answers[k]} disabled={stage === 'compare'} onChange={(e) => setAnswers(answers.map((a, j) => (j === k ? e.target.value : a)))} />
          </Field>
        ))}
        {stage === 'write' ? (
          <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={!move.trim() || !filled} onClick={() => setStage('compare')}>Now read the analysis</button>
        ) : (
          <>
            <Field label="Now read a report on it (OverTheCap, Spotrac, team site). What did you miss or get wrong?">
              <textarea rows={3} value={missed} onChange={(e) => setMissed(e.target.value)} autoFocus />
            </Field>
            <button className="btn primary" style={{ alignSelf: 'flex-start' }} onClick={saveIt}>Save</button>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------------- Drafting drill ---------------- */
function DraftDrill({ drill, logs, today, answerBy, onDone }: { drill: Drill; logs: PracticeLogRow[]; today: ISODate; answerBy: AnswerBy; onDone: () => void }) {
  const [text, setText] = useState('');
  const [compare, setCompare] = useState(false);
  const [got, setGot] = useState<boolean[]>(drill.checks.map(() => false));
  const toast = useToast();
  const past = logs.filter((l) => l.kind === 'draft' && l.data.drill === drill.id);
  const saveIt = async () => {
    const n = got.filter(Boolean).length;
    await saveLog('para', today, 'draft', { drill: drill.id, got: n, of: drill.checks.length, text });
    toast(`Saved: ${n}/${drill.checks.length}`);
    onDone();
  };
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="page-head">
        <button className="btn icon ghost" onClick={onDone} aria-label="Back"><Icon name="left" /></button>
        <h1 className="grow">{drill.title}</h1>
      </div>
      <div className="card col" style={{ gap: 10 }}>
        <div className="row" style={{ gap: 6 }}><span className="chip">{drill.topic}</span><span className="chip">About {drill.minutes} min</span>
          {past.length > 0 && <span className="tiny muted">Done {past.length}× · best {Math.max(...past.map((p) => Number(p.data.got) || 0))}/{drill.checks.length}</span>}</div>
        <div className="pr-model">{drill.prompt}</div>
        {answerBy === 'type' ? (
          <textarea rows={10} value={text} placeholder="Write it here" onChange={(e) => setText(e.target.value)} style={{ fontFamily: 'inherit' }} />
        ) : (
          <div className="small muted">On the go: plan your version in your head (what goes first, which rule, which code section), then compare. Write it out later on your iPad or Mac.</div>
        )}
        {!compare && <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={answerBy === 'type' && !text.trim()} onClick={() => setCompare(true)}>{answerBy === 'type' ? 'Compare with the model' : 'Show the model'}</button>}
      </div>
      {compare && (
        <>
          <div className="card col" style={{ gap: 8 }}>
            <h2>Model answer</h2>
            <div className="pr-model">{drill.model}</div>
          </div>
          <div className="card col" style={{ gap: 8 }}>
            <h2>Did yours have…</h2>
            {drill.checks.map((c, k) => (
              <label key={c} className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
                <Check on={got[k]} onClick={() => setGot(got.map((x, j) => (j === k ? !x : x)))} label={c} />
                <span className="small grow">{c}</span>
              </label>
            ))}
            <button className="btn primary" style={{ alignSelf: 'flex-start' }} onClick={saveIt}>Save: {got.filter(Boolean).length}/{drill.checks.length}</button>
          </div>
        </>
      )}
      <div className="tiny faint">Practice material, not legal advice. Check the current code and rules before using any of it at work.</div>
    </div>
  );
}
