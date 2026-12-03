import { useState } from 'react';
import { daysBetween, fmtDay } from '../core/dates';
import { newId } from '../core/ids';
import type { Snapshot } from '../core/recurrence';
import { AREA_IDS } from '../core/defaults';
import type { Area, Goal, GoalHorizon, GoalStep, ISODate } from '../core/types';
import { patch, remove, save } from '../lib/repo';
import { Check, Field, Icon, Seg, Sheet, useMedia, useToast } from './common';

const HORIZON: Record<GoalHorizon, { title: string; hint: string }> = {
  short: { title: 'Short-term', hint: 'This quarter or sooner' },
  long: { title: 'Long-term', hint: 'This year and beyond' },
};

export type GoalCategory = 'academic' | 'personal' | 'career';
type GoalFilter = 'all' | GoalCategory;

/** Academic = a school area (Academics); Career = Career & Law; everything else is Personal. */
export function goalCategory(g: Goal, areas: Area[]): GoalCategory {
  const a = areas.find((x) => x.id === g.area_id);
  if (!a) return 'personal';
  if (a.kind === 'school') return 'academic';
  if (a.id === AREA_IDS.career || /career|law|job|internship/i.test(a.name)) return 'career';
  return 'personal';
}

const FILTER_KEY = 'wp.goalFilter';
const readFilter = (): GoalFilter => {
  try {
    const v = localStorage.getItem(FILTER_KEY);
    return v === 'academic' || v === 'personal' || v === 'career' ? v : 'all';
  } catch {
    return 'all';
  }
};

export const goalProgress = (g: Goal) => {
  const n = g.steps.length;
  const d = g.steps.filter((s) => s.done).length;
  return { done: d, total: n, pct: n ? Math.round((d / n) * 100) : g.done ? 100 : 0 };
};

/** The next unchecked step of each open short-term goal, for the Today screen. */
export function nextSteps(goals: Goal[], n = 3): { goal: Goal; step: GoalStep }[] {
  return goals
    .filter((g) => !g.done && g.horizon === 'short')
    .sort((a, b) => (a.target_date ?? '9').localeCompare(b.target_date ?? '9'))
    .flatMap((g) => {
      const step = g.steps.find((s) => !s.done);
      return step ? [{ goal: g, step }] : [];
    })
    .slice(0, n);
}

export async function toggleStep(g: Goal, stepId: string) {
  const steps = g.steps.map((s) => (s.id === stepId ? { ...s, done: !s.done } : s));
  const allDone = steps.length > 0 && steps.every((s) => s.done);
  await patch('goals', g.id, {
    steps,
    done: allDone,
    done_at: allDone && !g.done ? new Date().toISOString() : allDone ? g.done_at : null,
  });
}

export function GoalsView({ snap, today }: { snap: Snapshot; today: ISODate }) {
  const wide = useMedia('(min-width: 900px)');
  const goals = snap.goals ?? [];
  const [edit, setEdit] = useState<{ g: Goal; isNew: boolean } | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [filter, setFilterState] = useState<GoalFilter>(readFilter);
  const setFilter = (f: GoalFilter) => {
    setFilterState(f);
    try { localStorage.setItem(FILTER_KEY, f); } catch { /* remembered for this visit only */ }
  };
  const area = (id?: string | null) => snap.areas.find((a) => a.id === id);
  const shown = (g: Goal) => filter === 'all' || goalCategory(g, snap.areas) === filter;
  const CAT_LABEL: Record<GoalCategory, string> = { academic: 'academic', personal: 'personal', career: 'career' };

  // A new goal starts in the area that matches the filter you're looking at.
  const defaultArea = (): string | null => {
    if (filter === 'academic') return snap.areas.find((a) => a.kind === 'school')?.id ?? null;
    if (filter === 'career') return snap.areas.find((a) => goalCategory({ area_id: a.id } as Goal, snap.areas) === 'career')?.id ?? null;
    return null;
  };
  const newGoal = (horizon: GoalHorizon): Goal => ({
    id: newId(), title: '', horizon, steps: [], sort: Date.now(), area_id: defaultArea(), target_date: null, why: null,
  });

  const column = (h: GoalHorizon) => {
    const list = goals.filter((g) => g.horizon === h && !g.done && shown(g));
    return (
      <div className="col" style={{ gap: 10, minWidth: 0 }}>
        <div className="row">
          <div className="grow">
            <h2>{HORIZON[h].title}</h2>
            <div className="tiny faint">{HORIZON[h].hint}</div>
          </div>
          <button className="btn sm" onClick={() => setEdit({ g: newGoal(h), isNew: true })}><Icon name="plus" size={16} />Goal</button>
        </div>
        {list.length === 0 && (
          <div className="card soft small muted">
            No {HORIZON[h].title.toLowerCase()}{filter !== 'all' ? ` ${CAT_LABEL[filter]}` : ''} goals yet. Break each one into small steps you can check off.
          </div>
        )}
        {list.map((g) => <GoalCard key={g.id} g={g} today={today} areaName={area(g.area_id)?.name}
          onEdit={() => setEdit({ g, isNew: false })} />)}
      </div>
    );
  };

  const done = goals.filter((g) => g.done && shown(g)).sort((a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? ''));

  return (
    <div className="page-inner">
      <div className="page-head">
        <h1 className="grow">Goals</h1>
        <Seg<GoalFilter> value={filter} onChange={setFilter}
          options={[{ value: 'all', label: 'Everything' }, { value: 'academic', label: 'Academic' }, { value: 'personal', label: 'Personal' }, { value: 'career', label: 'Career' }]} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: wide ? '1fr 1fr' : '1fr', gap: 24, alignItems: 'start' }}>
        {column('short')}
        {column('long')}
      </div>
      <div className="section-title row" style={{ marginTop: 24 }}>
        <span className="grow">Achieved · {done.length}</span>
        <button className="btn sm ghost" onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide' : 'Show'}</button>
      </div>
      {showDone && (
        <div className="list card" style={{ padding: '2px 12px' }}>
          {done.map((g) => (
            <button key={g.id} className="item" onClick={() => setEdit({ g, isNew: false })}>
              <Icon name="check" size={16} />
              <span className="grow ellipsis">{g.title}</span>
              <span className="tiny faint">{g.done_at ? fmtDay(g.done_at.slice(0, 10)) : ''}</span>
            </button>
          ))}
          {!done.length && <div className="small muted" style={{ padding: 8 }}>Nothing yet.</div>}
        </div>
      )}
      {edit && <GoalSheet snap={snap} goal={edit.g} isNew={edit.isNew} onClose={() => setEdit(null)} />}
    </div>
  );
}

function GoalCard({ g, today, areaName, onEdit }: { g: Goal; today: ISODate; areaName?: string; onEdit: () => void }) {
  const [adding, setAdding] = useState('');
  const p = goalProgress(g);
  const left = g.target_date ? daysBetween(today, g.target_date) : null;
  const addStep = async () => {
    const text = adding.trim();
    if (!text) return;
    await patch('goals', g.id, { steps: [...g.steps, { id: newId(), text, done: false }], done: false });
    setAdding('');
  };
  return (
    <div className="card col goal" style={{ gap: 8 }}>
      <button className="row" style={{ border: 0, background: 'none', padding: 0, textAlign: 'left', alignItems: 'flex-start' }} onClick={onEdit}>
        <div className="grow" style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 650 }}>{g.title}</div>
          <div className="row wrap tiny muted" style={{ gap: 6, marginTop: 2 }}>
            {areaName && <span className="chip">{areaName}</span>}
            {g.target_date && (
              <span className={left != null && left < 0 ? 'due late' : left != null && left <= 7 ? 'due soon' : ''}>
                {left != null && left < 0 ? 'Was due' : 'By'} {fmtDay(g.target_date)}
              </span>
            )}
            {p.total > 0 && <span>{p.done}/{p.total} steps</span>}
          </div>
        </div>
        <Icon name="edit" size={16} />
      </button>
      {p.total > 0 && <div className="progress wide"><div style={{ width: `${p.pct}%` }} /></div>}
      <div className="col" style={{ gap: 2 }}>
        {g.steps.map((s) => (
          <label key={s.id} className={`row step${s.done ? ' done' : ''}`}>
            <Check on={s.done} onClick={() => toggleStep(g, s.id)} label={`Done: ${s.text}`} />
            <span className="grow small">{s.text}</span>
          </label>
        ))}
      </div>
      <div className="row">
        <input type="text" value={adding} placeholder="Add a small step…" onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addStep()} style={{ minHeight: 32, fontSize: 14, padding: '4px 8px' }} />
        {adding.trim() && <button className="btn sm" onClick={addStep}>Add</button>}
      </div>
    </div>
  );
}

function GoalSheet({ snap, goal, isNew, onClose }: { snap: Snapshot; goal: Goal; isNew: boolean; onClose: () => void }) {
  const toast = useToast();
  const [g, setG] = useState<Goal>(goal);
  const set = (p: Partial<Goal>) => setG((x) => ({ ...x, ...p }));
  const setStep = (id: string, p: Partial<GoalStep>) => set({ steps: g.steps.map((s) => (s.id === id ? { ...s, ...p } : s)) });
  const move = (i: number, dir: -1 | 1) => {
    const steps = [...g.steps];
    const j = i + dir;
    if (j < 0 || j >= steps.length) return;
    [steps[i], steps[j]] = [steps[j], steps[i]];
    set({ steps });
  };

  async function saveIt() {
    if (!g.title.trim()) return toast('Name the goal');
    const steps = g.steps.filter((s) => s.text.trim());
    const allDone = steps.length > 0 && steps.every((s) => s.done);
    await save('goals', { ...g, title: g.title.trim(), steps, done: g.done || allDone, done_at: (g.done || allDone) ? g.done_at ?? new Date().toISOString() : null });
    onClose();
  }

  return (
    <Sheet title={isNew ? 'New goal' : 'Goal'} onClose={onClose} footer={
      <>
        {!isNew && <button className="btn danger ghost" onClick={async () => { await remove('goals', g.id); onClose(); }}>
          <Icon name="trash" size={16} />Delete
        </button>}
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={saveIt}>Save</button>
      </>
    }>
      <input type="text" value={g.title} placeholder="e.g. Land a paralegal job for the summer" autoFocus={isNew}
        onChange={(e) => set({ title: e.target.value })} style={{ fontSize: 18, fontWeight: 600 }} />
      <div className="fields">
        <Field label="Timeframe">
          <Seg<GoalHorizon> value={g.horizon} onChange={(v) => set({ horizon: v })}
            options={[{ value: 'short', label: 'Short-term' }, { value: 'long', label: 'Long-term' }]} />
        </Field>
        <Field label="Area" hint="Academics → Academic · Career & Law → Career · the rest → Personal">
          <select value={g.area_id ?? ''} onChange={(e) => set({ area_id: e.target.value || null })}>
            <option value="">None</option>
            {snap.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        <Field label="Target date (optional)">
          <input type="date" value={g.target_date ?? ''} onChange={(e) => set({ target_date: e.target.value || null })} />
        </Field>
      </div>
      <Field label="Why it matters (optional)" wide>
        <textarea value={g.why ?? ''} onChange={(e) => set({ why: e.target.value })} style={{ minHeight: 50 }} />
      </Field>
      <div className="col" style={{ gap: 6 }}>
        <div className="row">
          <h3 className="grow">Steps</h3>
          <button className="btn sm" onClick={() => set({ steps: [...g.steps, { id: newId(), text: '', done: false }] })}>
            <Icon name="plus" size={16} />Step
          </button>
        </div>
        <div className="tiny faint">The smaller the better: each one should take a single sitting.</div>
        {g.steps.map((s, i) => (
          <div key={s.id} className="row">
            <Check on={s.done} onClick={() => setStep(s.id, { done: !s.done })} />
            <input type="text" value={s.text} autoFocus={!s.text} placeholder={`Step ${i + 1}`}
              onChange={(e) => setStep(s.id, { text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') set({ steps: [...g.steps.slice(0, i + 1), { id: newId(), text: '', done: false }, ...g.steps.slice(i + 1)] });
              }} />
            <button className="btn icon ghost" aria-label="Move up" onClick={() => move(i, -1)}><Icon name="up" size={16} /></button>
            <button className="btn icon ghost" aria-label="Move down" onClick={() => move(i, 1)}><Icon name="down" size={16} /></button>
            <button className="btn icon ghost" aria-label="Remove step" onClick={() => set({ steps: g.steps.filter((x) => x.id !== s.id) })}>
              <Icon name="trash" size={16} />
            </button>
          </div>
        ))}
      </div>
      {!isNew && (
        <label className="row small"><Check on={!!g.done} onClick={() => set({ done: !g.done, done_at: g.done ? null : new Date().toISOString() })} />Achieved</label>
      )}
    </Sheet>
  );
}
