import { isTestDrive } from '../lib/clock';
import { useMemo, useState } from 'react';
import { weekendLimit } from '../core/defaults';
import { addDays, fmtDay, fmtDue, fmtDuration, fmtTime, relDay, weekday } from '../core/dates';
import { expand, noClassDays, type Occurrence, type Snapshot } from '../core/recurrence';
import type { ISODate, Settings, Task } from '../core/types';
import { runPlanner } from '../lib/autoplan';
import { undoable } from '../lib/undo';
import { patch, save } from '../lib/repo';
import { SETTINGS_ID } from '../lib/seed';
import { syncNow } from '../lib/sync';
import { refreshAll } from '../lib/refresh';
import { liveSummary } from '../core/freshen';
import { calClass, Check, courseLabel, Icon, idClass, Seg, Sheet, Tagged, TYPE_EMOJI, TYPE_LABEL, useIdColors, useMedia, useToast } from './common';
import { setDone } from './TaskSheet';
import { nextSteps, toggleStep } from './GoalsView';
import { outlineWeek } from '../core/outline';
import { planDay } from '../core/planner';
import { classify } from '../core/estimate';
import { habitBlockIds, sessionNumbers } from '../core/sessions';
import { TimeGrid } from './TimeGrid';

interface Props {
  snap: Snapshot;
  s: Settings;
  now: { date: ISODate; minute: number };
  onOpenOcc: (o: Occurrence) => void;
  onOpenTask: (t: Task) => void;
  onNewEvent: (date: ISODate, minute?: number) => void;
}

export function TodayView({ snap, s, now, onOpenOcc, onOpenTask, onNewEvent }: Props) {
  const toast = useToast();
  const ids = useIdColors();
  const [offset, setOffset] = useState(() => (now.minute >= s.planAt - 60 ? 1 : 0));
  const [mode, setMode] = useState<'list' | 'grid'>('list');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [offConfirm, setOffConfirm] = useState(false);
  const wide = useMedia('(min-width: 1021px)');
  const date = addDays(now.date, offset);
  const occ = useMemo(() => expand(snap, date, date), [snap, date]);
  const seq = useMemo(() => sessionNumbers(snap.events, now, [], s.weekStart, s.planAt), [snap.events, now.date, now.minute, s.weekStart, s.planAt]);
  const steps = nextSteps(snap.goals ?? []);
  const noClass = useMemo(() => noClassDays(snap, date, date).get(date), [snap, date]);
  const timed = occ.filter((o) => o.start_min != null);
  const allDay = occ.filter((o) => o.start_min == null);
  // Warnings about tasks you've deleted, finished or moved drop out right away.
  const livePlan = (d: ISODate) => {
    const p = snap.plans.find((x) => x.date === d && !x.deleted);
    return p && { ...p, summary: liveSummary(p.summary, snap) };
  };
  const plan = livePlan(date);
  // After tonight's plan (22:00), its warnings replace this morning's: they're newer.
  const tonightPlan = date === now.date && now.minute >= s.planAt ? livePlan(addDays(date, 1)) : undefined;
  const riskPlan = tonightPlan ?? plan;
  const habitIds = useMemo(() => habitBlockIds(snap.events, snap.commitments), [snap.events, snap.commitments]);
  const dueThatDay = snap.tasks.filter((t) => t.due_date === date);
  // (A past exam or quiz isn't overdue work: there's nothing left to do for it.)
  const overdue = snap.tasks.filter((t) => t.status !== 'done' && t.due_date && t.due_date < now.date && !['exam', 'midterm', 'quiz'].includes(classify(t)));
  // Everything due the next day, straight from your tasks (not the plan), so nothing hides if a plan goes wrong.
  const dueNext = snap.tasks
    .filter((t) => t.due_date === addDays(date, 1))
    .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || (a.due_min ?? s.defaultDueMin) - (b.due_min ?? s.defaultDueMin));
  const workBlocks = timed.filter((o) => o.calendar === 'work');
  const workMin = workBlocks.reduce((a, o) => a + (o.end_min! - o.start_min!), 0);
  const doneMin = workBlocks.filter((o) => o.done).reduce((a, o) => a + (o.end_min! - o.start_min!), 0);
  const isToday = date === now.date;
  const todayIsOver = isToday && now.minute >= s.hardEnd - s.minBlockMin;
  // Sunday: a rough outline of Monday–Saturday, assuming everything goes to plan.
  const isSunday = isToday && weekday(date) === 'Sun';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const week = useMemo(() => (isSunday ? outlineWeek(snap, now) : null), [snap, now.date, isSunday]);
  const isTomorrow = date === addDays(now.date, 1);

  // Weekend days that would need more than your weekend limit: a quick look
  // ahead from tomorrow (as tonight's plan would see it), so the question is current.
  const weekendAsk = useMemo(() => {
    const tomorrow = addDays(now.date, 1);
    try {
      return planDay({ snap, planDate: tomorrow, now, generatedBy: 'device' }).plan.summary.weekendAsk ?? [];
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, now.date]);
  async function decideWeekend(day: ISODate, yes: boolean) {
    const ok = new Set((s.weekendOk ?? []).filter((d) => d >= now.date));
    const no = new Set((s.weekendNo ?? []).filter((d) => d >= now.date));
    (yes ? ok : no).add(day);
    (yes ? no : ok).delete(day);
    const limit = weekendLimit(s, day);
    await undoable(yes ? `Allowed more than ${fmtDuration(limit)} on ${fmtDay(day)}` : limit ? `Kept ${fmtDay(day)} to ${fmtDuration(limit)}` : `Kept ${fmtDay(day)} free`, async () => {
      await save('settings', { id: SETTINGS_ID, data: { ...s, weekendOk: [...ok].sort(), weekendNo: [...no].sort() } });
      // Tomorrow's plan was made without your answer: rebuild it.
      const tomorrow = addDays(now.date, 1);
      if (snap.plans.some((p) => p.date === tomorrow && !p.deleted)) await runPlanner(tomorrow);
    });
    void syncNow();
  }

  const blockLabel = (o: Occurrence) => {
    if (o.notes) return o.notes;
    const t = o.task_id ? snap.tasks.find((x) => x.id === o.task_id) : undefined;
    if (!t) return 'Work block';
    const due = t.due_date ? ` · due ${fmtDue(t.due_date, t.due_min, now.date, s.defaultDueMin)}` : '';
    return `${TYPE_LABEL[t.type]}${due}`;
  };

  async function toggleBlock(o: Occurrence) {
    if (o.eventId) await patch('events', o.eventId, { done: !o.done });
  }

  async function rebuild() {
    setConfirming(false);
    setBusy(true);
    try {
      await undoable(`Re-planned ${relDay(date, now.date).toLowerCase()}`, () => runPlanner(date));
      void syncNow();
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    setBusy(true);
    try {
      const st = await refreshAll();
      if (st.kind === 'offline' || st.kind === 'error') toast("Refreshed here, but it couldn't sync", { alone: true });
    } finally {
      setBusy(false);
    }
  }

  const dayOff = (s.daysOff ?? []).includes(date);
  async function setDayOff(on: boolean) {
    setOffConfirm(false);
    setBusy(true);
    try {
      const list = new Set(s.daysOff ?? []);
      if (on) list.add(date);
      else list.delete(date);
      const day = relDay(date, now.date).toLowerCase();
      await undoable(on ? `Took ${day} off (work moved to the coming days)` : `Removed the day off ${day}`, async () => {
        await save('settings', { id: SETTINGS_ID, data: { ...s, daysOff: [...list].sort() } });
        await runPlanner(date);
      });
      void syncNow();
    } finally {
      setBusy(false);
    }
  }
  const pushDue = async (taskId: string, days: number) => {
    const t = snap.tasks.find((x) => x.id === taskId);
    if (!t?.due_date) return;
    await patch('tasks', taskId, { due_date: addDays(t.due_date, days) });
    toast(`${t.title} now due ${fmtDay(addDays(t.due_date, days))}`);
  };
  const taskOf = (id: string) => snap.tasks.find((x) => x.id === id.split('#')[0]);

  // Tasks you worked on (or that were due) today: what the 10 pm review uses.
  const reviewTasks = useMemo(() => {
    const ids = new Set(workBlocks.map((b) => b.task_id).filter(Boolean) as string[]);
    for (const t of dueThatDay) ids.add(t.id);
    return snap.tasks.filter((t) => ids.has(t.id));
  }, [workBlocks, dueThatDay, snap.tasks]);

  // What's happening now and what's next (list view, today only).
  const byStart = [...timed].sort((a, b) => a.start_min! - b.start_min! || a.end_min! - b.end_min!);
  const nowItems = isToday ? byStart.filter((o) => o.start_min! <= now.minute && o.end_min! > now.minute && !o.done) : [];
  const nextAt = isToday ? byStart.find((o) => o.start_min! > now.minute)?.start_min : undefined;
  const nextItems = nextAt == null ? [] : byStart.filter((o) => o.start_min === nextAt);
  const whatsNext = isToday && (
    <div className="card whats-next">
      <h3 style={{ marginBottom: 6 }}>What's next</h3>
      {nowItems.length === 0 && nextItems.length === 0 && <div className="small muted">Nothing else today.</div>}
      {[...nowItems.map((o) => ['now', o] as const), ...nextItems.map((o) => ['next', o] as const)].map(([when, o]) => (
        <div key={`${when}:${o.key}`} className={`ag ${calClass(o.calendar)}${idClass(ids.colorOf(o))}`}
          role="button" tabIndex={0} onClick={() => onOpenOcc(o)} onKeyDown={(e) => e.key === 'Enter' && onOpenOcc(o)}>
          <span className="bar" />
          <span className="time">
            {when === 'now' ? 'Now' : fmtTime(o.start_min!, true)}
            <div className="tiny" style={{ fontWeight: 500 }}>
              {when === 'now' ? `${fmtDuration(o.end_min! - now.minute)} left` : `in ${fmtDuration(o.start_min! - now.minute)}`}
            </div>
          </span>
          <span className="grow" style={{ minWidth: 0 }}>
            <div className="title clamp2"><Tagged title={o.title} tag={o.tag} label={o.label} color={ids.colorOf(o)} /></div>
            <div className="small ellipsis" style={{ opacity: 0.8 }}>
              {when === 'now' ? `Until ${fmtTime(o.end_min!, true)}` : nowItems.length ? 'Up next' : 'Nothing on right now'}
              {o.location && o.location !== o.tag ? ` · ${o.location}` : ''}
            </div>
          </span>
          {o.calendar === 'work' && <Check on={!!o.done} round onClick={() => toggleBlock(o)} label="Mark block done" />}
        </div>
      ))}
    </div>
  );

  const agenda = (
    <div className="agenda">
      {whatsNext}
      {allDay.map((o) => (
        <button key={o.key} className={`ag ${calClass(o.calendar)}`} onClick={() => onOpenOcc(o)}>
          <span className="bar" />
          <span className="time">All day</span>
          <span className="grow title"><Tagged title={o.title} /></span>
        </button>
      ))}
      {timed.length === 0 && allDay.length === 0 && (
        <div className="card soft muted">Nothing scheduled. {isTomorrow && !plan ? `The plan is built at ${fmtTime(s.planAt, true)}.` : ''}</div>
      )}
      {timed.map((o, i) => {
        const prev = timed[i - 1];
        const gap = prev ? o.start_min! - prev.end_min! : 0;
        const past = (isToday && o.end_min! <= now.minute) || date < now.date;
        // Moved only once the day is over or tonight's plan has run; until then you can still do it.
        const missed = !o.done && o.calendar === 'work' && o.source === 'planner' && (date < now.date || (isToday && now.minute >= s.planAt));
        return (
          <div key={o.key}>
            {gap >= 30 && <div className="gap-note">{fmtDuration(gap)} free</div>}
            <div className={`ag ${calClass(o.calendar)}${o.done ? ' done' : ''}${past && !o.done ? ' past' : ''}${missed ? ' missed' : ''}${idClass(ids.colorOf(o))}`}
              role="button" tabIndex={0} onClick={() => onOpenOcc(o)} onKeyDown={(e) => e.key === 'Enter' && onOpenOcc(o)}>
              <span className="bar" />
              <span className="time">
                {fmtTime(o.start_min!, true)}
                <div className="tiny" style={{ fontWeight: 500 }}>{fmtDuration(o.end_min! - o.start_min!)}</div>
              </span>
              <span className="grow" style={{ minWidth: 0 }}>
                <div className="title clamp2">
                  {!missed && o.eventId && seq.get(o.eventId) && <span className="seq" title="Session number for this task">{seq.get(o.eventId)}</span>}
                  {missed && (o.eventId && habitIds.has(o.eventId)
                    ? <span className="moved-tag" title="Not done. A daily habit isn't doubled up the next day: tomorrow keeps its usual session.">✕ missed</span>
                    : <span className="moved-tag" title="Not done: the plan gave this time a new slot">↻ moved</span>)}
                  <Tagged title={o.title} tag={o.tag} label={o.label} color={ids.colorOf(o)} />
                </div>
                {((o.location && o.location !== o.tag) || o.calendar === 'work') && (
                  <div className="small ellipsis" style={{ opacity: 0.8 }}>
                    {o.location && o.location !== o.tag ? o.location : blockLabel(o)}
                  </div>
                )}
              </span>
              {o.calendar === 'work' && <Check on={!!o.done} round onClick={() => toggleBlock(o)} label="Mark block done" />}
            </div>
          </div>
        );
      })}
    </div>
  );

  const alertCount = [
    riskPlan && riskPlan.summary.atRisk.length > 0,
    isToday && weekendAsk.length > 0,
    plan && (plan.summary.projects ?? []).some((p) => p.status === 'paused'),
    plan && (plan.summary.projects ?? []).some((p) => p.status === 'weekend' || p.status === 'dropped'),
    overdue.length > 0 && isToday,
    plan && (plan.summary.skipped ?? []).length > 0,
  ].filter(Boolean).length + (plan?.summary.notes.length ?? 0);
  const side = (
    <div className="col today-side" style={{ gap: 12 }}>
      <div className="summary-grid">
        <div className="stat"><div className="v">{fmtDuration(workMin)}</div><div className="k">planned work</div></div>
        <div className="stat"><div className="v">{fmtDuration(doneMin)}</div><div className="k">done</div></div>
      </div>
      {week && (
        <div className="card">
          <div className="row" style={{ marginBottom: 2 }}>
            <h3 className="grow">The week ahead</h3>
            <span className="small muted">{fmtDuration(week.totalWorkMin)} of work</span>
          </div>
          <div className="tiny muted" style={{ marginBottom: 6 }}>
            A rough outline, assuming everything goes to plan. It changes as you add work; the real plan is still made each night.
          </div>
          {week.days.map((d) => {
            const most = Math.max(...week.days.map((x) => x.workMin), 1);
            return (
              <div key={d.date} className="row" style={{ gap: 8, padding: '3px 0', alignItems: 'center' }}>
                <span className="small" style={{ width: 34, fontWeight: 600 }}>{weekday(d.date)}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="wk-bar" style={{ width: `${Math.max(2, (d.workMin / most) * 100)}%` }} />
                  {d.due.length > 0 && <div className="tiny muted ellipsis">Due: {d.due.map((x) => x.title).join(', ')}</div>}
                </div>
                <span className="tiny muted" style={{ width: 52, textAlign: 'right' }}>{fmtDuration(d.workMin)}</span>
              </div>
            );
          })}
          {week.atRisk.length > 0 && (
            <div className="small" style={{ marginTop: 6, color: 'var(--red-ink, #a1221f)' }}>
              <b>Heads-up:</b> {week.atRisk.map((a) => `${a.title} (~${fmtDuration(a.shortMin)} short)`).join(', ')} may not fit as things stand.
            </div>
          )}
          {week.projects.some((p) => p.status === 'weekend' || p.status === 'dropped') && (
            <div className="small" style={{ marginTop: 4 }}>
              <b>Tight week:</b> {week.projects.filter((p) => p.status === 'weekend' || p.status === 'dropped').map((p) => `${p.name} ${p.status === 'weekend' ? 'moves to the weekend' : 'skipped'}`).join(', ')}.
            </div>
          )}
          <a className="small" href="#calendar" style={{ display: 'inline-block', marginTop: 6 }}>See it on the calendar</a>
        </div>
      )}
      {dayOff && (
        <div className="callout info">
          <Icon name="skip" size={18} />
          <div className="grow">
            <b>Day off</b>
            <div className="small">No work is planned today. Classes and routines stay.</div>
          </div>
          <button className="btn sm" disabled={busy} onClick={() => setDayOff(false)}>Undo</button>
        </div>
      )}
      {/* Warnings and alerts scroll inside their own box, so they never push the page longer than the day. */}
      {alertCount > 1 && <div className="tiny muted" style={{ marginBottom: -6 }}>{alertCount} alerts · scroll the box to see them all</div>}
      <div className="alerts">
      {riskPlan && riskPlan.summary.atRisk.length > 0 && (
        <div className="callout danger">
          <Icon name="warn" size={18} />
          <div className="grow" style={{ minWidth: 0 }}>
            <b>Doesn't fit before its deadline</b>
            <div className="tiny" style={{ marginBottom: 6 }}>
              {tonightPlan
                ? "From tonight's plan for tomorrow. Even with evenings and weekends, these are short. Pick a fix for each, then rebuild tomorrow's plan."
                : 'Even with evenings and weekends, these are short. Pick a fix for each; the plan updates tonight.'}
            </div>
            {riskPlan.summary.atRisk.map((a) => {
              const t = taskOf(a.id);
              return (
                <div key={a.id} className="col" style={{ gap: 4, padding: '6px 0', borderTop: '1px solid rgba(0,0,0,.08)' }}>
                  <div className="small">
                    <b>{a.title}</b>: about {fmtDuration(a.shortMin)} short{a.dueDate ? ` before ${fmtDay(a.dueDate)}` : ''}
                  </div>
                  {t && (
                    <div className="row wrap" style={{ gap: 4 }}>
                      {t.due_date && <button className="btn sm" onClick={() => pushDue(t.id, 1)}>Due a day later</button>}
                      <button className="btn sm" onClick={() => onOpenTask(t)}>Lower the estimate</button>
                      <button className="btn sm" onClick={() => patch('tasks', t.id, { urgent: true })}>Make it urgent</button>
                      <button className="btn sm ghost" onClick={() => onOpenTask(t)}>Drop or edit…</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {isToday && weekendAsk.length > 0 && (
        <div className="callout warn">
          <Icon name="calendar" size={18} />
          <div className="grow">
            <b>OK to work more on the weekend?</b>
            <div className="small muted">Your limit is {fmtDuration(s.weekendSoftMin)} on Saturday{s.sundaySoftMin ? ` and ${fmtDuration(s.sundaySoftMin)} on Sunday` : ', Sunday free'}. Until you say yes, it stays at the limit.</div>
            {weekendAsk.map((a) => (
              <div key={a.date} className="row wrap small" style={{ gap: 6, marginTop: 6 }}>
                <span className="grow"><b>{fmtDay(a.date)}</b> would need about {fmtDuration(a.minutes)} of work.</span>
                <button className="btn sm" onClick={() => void decideWeekend(a.date, false)}>{weekendLimit(s, a.date) ? `Keep it to ${fmtDuration(weekendLimit(s, a.date))}` : 'Keep it free'}</button>
                <button className="btn sm primary" onClick={() => void decideWeekend(a.date, true)}>Yes, allow it</button>
              </div>
            ))}
          </div>
        </div>
      )}
      {plan && (plan.summary.projects ?? []).some((p) => p.status === 'paused') && (
        <div className="callout info small">
          Article week: {(plan.summary.projects ?? []).filter((p) => p.status === 'paused').map((p) => p.name).join(' and ')} {(plan.summary.projects ?? []).filter((p) => p.status === 'paused').length === 1 ? 'is' : 'are'} paused so the article gets your time.
        </div>
      )}
      {plan && (plan.summary.projects ?? []).some((p) => p.status === 'weekend' || p.status === 'dropped') && (
        <div className="callout warn">
          <Icon name="calendar" size={18} />
          <div>
            <b>Tight week</b>
            {(plan.summary.projects ?? []).filter((p) => p.status === 'weekend' || p.status === 'dropped').map((p) => (
              <div key={p.id} className="small">
                {p.name}: {p.status === 'weekend' ? 'moved to the weekend so class work keeps your weekdays' : 'weekly minimum skipped this week'}
              </div>
            ))}
          </div>
        </div>
      )}
      {overdue.length > 0 && isToday && (
        <div className="callout warn">
          <Icon name="clock" size={18} />
          <div className="grow">
            <b>Overdue</b>
            {overdue.map((t) => (
              <div key={t.id} className="row small" style={{ gap: 6 }}>
                <span className="grow ellipsis">{t.title}</span>
                <button className="btn sm ghost" onClick={() => patch('tasks', t.id, { status: 'done', done_at: new Date().toISOString() })}>Done</button>
                <button className="btn sm ghost" onClick={() => onOpenTask(t)}>New date…</button>
              </div>
            ))}
          </div>
        </div>
      )}
      {plan && (plan.summary.skipped ?? []).length > 0 && (
        <div className="callout info">
          <Icon name="repeat" size={18} />
          <div>
            <b>Keeps getting skipped</b>
            {(plan.summary.skipped ?? []).map((x) => (
              <div key={x.id} className="small">{x.title}: {x.habit ? `${x.times} daily sessions missed in the last 2 weeks` : `${x.times} planned blocks missed lately`}</div>
            ))}
          </div>
        </div>
      )}
        {plan?.summary.notes.map((n) => <div key={n} className="callout info small">{n}</div>)}
      </div>
      {plan && (plan.summary.projects ?? []).length > 0 && (
        <div className="card">
          <h3 style={{ marginBottom: 6 }}>Projects this week</h3>
          {(plan.summary.projects ?? []).map((p) => (
            <div key={p.id} className="col" style={{ gap: 3, padding: '4px 0' }}>
              <div className="row small">
                <span className="grow">{p.name}</span>
                <span className="muted">{p.status === 'paused' ? 'paused for an article' : `${fmtDuration(p.doneMin)} of ${fmtDuration(p.targetMin)}`}</span>
              </div>
              <div className="progress wide"><div style={{ width: `${Math.min(100, (p.doneMin / Math.max(1, p.targetMin)) * 100)}%` }} /></div>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <div className="row" style={{ marginBottom: 6 }}>
          <h3 className="grow">{isToday ? 'Check off today' : `On ${relDay(date, now.date).toLowerCase()}'s plan`}{!isToday && <span className="muted" style={{ fontWeight: 500 }}> · {fmtDay(date)}</span>}</h3>
        </div>
        {isToday && (
          <div className="small muted" style={{ marginBottom: 8 }}>
            Tick blocks and tasks as you finish them. At {fmtTime(s.planAt, true)} the planner reads this and builds tomorrow.
          </div>
        )}
        {reviewTasks.length === 0 && <div className="small muted">Nothing due.</div>}
        <div className="list">
          {reviewTasks.map((t) => (
            <div key={t.id} className="item" style={{ alignItems: 'flex-start' }}>
              <Check on={t.status === 'done'} onClick={() => setDone(t, t.status !== 'done')} />
              <div className="grow" role="button" tabIndex={0} style={{ cursor: 'pointer', minWidth: 0 }}
                onClick={() => onOpenTask(t)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpenTask(t)}>
                <div style={{ fontWeight: 560 }} className={t.status === 'done' ? 'faint' : ''}>
                  {TYPE_EMOJI[t.type]} <Tagged title={t.title} color={ids.colorOf({ course_id: t.course_id })} />
                </div>
                <div className="tiny muted">
                  {[
                    courseLabel(snap.courses, t.course_id),
                    t.due_date
                      ? `due ${fmtDue(t.due_date, t.due_min, now.date, s.defaultDueMin)}`
                      : null,
                  ].filter(Boolean).join(' · ')}
                </div>
                {t.status !== 'done' && isToday && (
                  <div className="row wrap" style={{ marginTop: 6, gap: 4 }}>
                    <span className="tiny muted">Progress</span>
                    {[25, 50, 75].map((p) => (
                      <button key={p} className={`chip click${t.progress === p ? ' on' : ''}`}
                        onClick={(e) => { e.stopPropagation(); void patch('tasks', t.id, { progress: t.progress === p ? null : p }); }}>
                        {p}%
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {isToday && (
        <div className="card">
          <h3 style={{ marginBottom: 6 }}>Due tomorrow <span className="muted" style={{ fontWeight: 500 }}>· {fmtDay(addDays(date, 1))}</span></h3>
          {dueNext.length === 0 && <div className="small muted">Nothing due tomorrow.</div>}
          <div className="list">
            {dueNext.map((t) => (
              <div key={t.id} className="item" style={{ alignItems: 'flex-start' }}>
                <Check on={t.status === 'done'} onClick={() => setDone(t, t.status !== 'done')} />
                <div className="grow" role="button" tabIndex={0} style={{ cursor: 'pointer', minWidth: 0 }}
                  onClick={() => onOpenTask(t)} onKeyDown={(e) => e.key === 'Enter' && onOpenTask(t)}>
                  <div style={{ fontWeight: 560 }} className={t.status === 'done' ? 'faint' : ''}>
                    {TYPE_EMOJI[t.type]} <Tagged title={t.title} color={ids.colorOf({ course_id: t.course_id })} />
                  </div>
                  <div className="tiny muted">
                    {[courseLabel(snap.courses, t.course_id), `due ${fmtTime(t.due_min ?? s.defaultDueMin, true)}`,
                      t.status !== 'done' && t.progress ? `${t.progress}% done` : null].filter(Boolean).join(' · ')}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {steps.length > 0 && (
        <div className="card">
          <div className="row" style={{ marginBottom: 6 }}>
            <h3 className="grow">Next goal steps</h3>
            <a className="small" href="#goals">All goals</a>
          </div>
          <div className="col" style={{ gap: 4 }}>
            {steps.map(({ goal, step }) => (
              <label key={step.id} className="row" style={{ gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
                <Check on={step.done} onClick={() => toggleStep(goal, step.id)} label={`Done: ${step.text}`} />
                <span className="grow" style={{ minWidth: 0 }}>
                  <div className="small" style={{ fontWeight: 560 }}>{step.text}</div>
                  <div className="tiny faint ellipsis">{goal.title}</div>
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      {plan && plan.summary.tasks.length > 0 && (
        <div className="card">
          <h3 style={{ marginBottom: 2 }}>Where the time goes</h3>
          <div className="tiny muted" style={{ marginBottom: 6 }}>
            This day's work time by task, and how much of each is still left after it (planned for later days).
          </div>
          <div className="list">
            {plan.summary.tasks.map((x) => (
              <div key={x.id} className="item small">
                <span className="grow ellipsis"><Tagged title={x.title} /></span>
                <span className="muted">{fmtDuration(x.minutes)}</span>
                {x.remainingAfter > 0 && <span className="faint tiny">{fmtDuration(x.remainingAfter)} left after</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="row wrap">
        {(isTomorrow || isToday) && (
          // After the hard stop there's nothing left of today to plan.
          <button className="btn" disabled={busy || todayIsOver} onClick={() => (plan ? setConfirming(true) : rebuild())}
            title={todayIsOver ? `Nothing is planned after ${fmtTime(s.hardEnd, true)}. Re-plan tomorrow instead.` : undefined}>
            <Icon name="sparkle" size={16} />
            {todayIsOver ? `Today's done (after ${fmtTime(s.hardEnd, true)})` : !plan ? 'Plan this day now' : isToday ? 'Re-plan rest of today' : 'Rebuild this plan'}
          </button>
        )}
        {!dayOff && date >= now.date && (
          <button className="btn ghost" disabled={busy} onClick={() => setOffConfirm(true)}>
            <Icon name="skip" size={16} />{isToday ? 'Take today off' : 'Take this day off'}
          </button>
        )}
        <button className="btn ghost" onClick={() => onNewEvent(date)}><Icon name="plus" size={16} />Event</button>
      </div>
      {plan && !isTestDrive && (
        <div className="tiny faint">
          Planned {new Date(plan.generated_at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
          {plan.generated_by === 'cloud' ? ' by the nightly run' : ' on this device'}.
        </div>
      )}
    </div>
  );

  return (
    <div className="page-inner">
      <div className="page-head">
        <div className="grow">
          <h1>{relDay(date, now.date)}</h1>
          <div className="muted">
            {fmtDay(date, { long: true })}
            {noClass && <span className="noclass" style={{ marginLeft: 8 }}>No classes · {noClass}</span>}
          </div>
        </div>
        <Seg value={String(offset)} onChange={(v) => setOffset(Number(v))}
          options={[{ value: '0', label: 'Today' }, { value: '1', label: 'Tomorrow' }]} />
        <div className="row" style={{ gap: 2 }}>
          <button className="btn icon ghost" aria-label="Refresh" disabled={busy} onClick={() => void refresh()}
            title="Refresh: sync, clear leftovers from anything you deleted, and work out the warnings again"><Icon name="sync" /></button>
          <button className="btn icon ghost" aria-label="Previous day" onClick={() => setOffset(offset - 1)}><Icon name="left" /></button>
          <button className="btn icon ghost" aria-label="Next day" onClick={() => setOffset(offset + 1)}><Icon name="right" /></button>
        </div>
        <Seg value={mode} onChange={setMode} options={[{ value: 'list', label: 'List' }, { value: 'grid', label: 'Timeline' }]} />
      </div>
      <div className="two-col">
        <div>
          {mode === 'list' ? agenda : (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <TimeGrid days={[date]} items={timed} today={now.date} nowMinute={now.minute} showHeader={false} seq={seq} missedAfter={s.planAt} habitIds={habitIds}
                allDay={{ [date]: allDay.map((o) => ({ key: o.key, label: o.title, cls: calClass(o.calendar), onClick: () => onOpenOcc(o) })) }}
                onOpen={onOpenOcc} onToggle={toggleBlock} onEmpty={(d, m) => onNewEvent(d, m)}
                startHour={6} endHour={23} hourHeight={wide ? 52 : 46} />
            </div>
          )}
        </div>
        {side}
      </div>
      {offConfirm && (
        <Sheet title={isToday ? 'Take today off?' : `Take ${relDay(date, now.date).toLowerCase()} off?`} onClose={() => setOffConfirm(false)} footer={
          <>
            <span className="spacer" />
            <button className="btn" onClick={() => setOffConfirm(false)}>Cancel</button>
            <button className="btn primary" onClick={() => setDayOff(true)}>Take the day off</button>
          </>
        }>
          <div className="small">
            No work is planned{isToday ? ' for the rest of today' : ' that day'}. Classes, meals and routines stay. The work moves to the
            coming days, and anything that no longer fits before its deadline shows up as a warning.
          </div>
          <div className="small muted">You can undo it from the same screen.</div>
        </Sheet>
      )}
      {confirming && (
        <Sheet title={isToday ? 'Re-plan the rest of today?' : `Rebuild the plan for ${relDay(date, now.date).toLowerCase()}?`}
          onClose={() => setConfirming(false)} footer={
            <>
              <span className="spacer" />
              <button className="btn" onClick={() => setConfirming(false)}>Keep current plan</button>
              <button className="btn primary" onClick={rebuild}>{isToday ? 'Re-plan' : 'Rebuild'}</button>
            </>
          }>
          <div className="small">
            {isToday
              ? 'Blocks you\'ve checked off stay on the day, but no longer hold their time: finished early, the next work from later days is pulled into the rest of today, on top of the blocks you ticked ahead of time (shown next to them), to keep the streak going. Work you did in its own time still counts toward your daily limit. Everything from about 15 minutes from now until the end of the day is planned again from your current tasks. Work from blocks that already passed without a check mark is fit into what\'s left of today, or moved to later days.'
              : 'This day\'s blocks are planned again from your current tasks. Anything you\'ve already checked off stays.'}
          </div>
          <div className="small muted">The plan never changes on its own once a day has started. This is only for when your day goes off track.</div>
        </Sheet>
      )}
    </div>
  );
}
