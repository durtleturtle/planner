import React, { useEffect, useMemo, useState } from 'react';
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
import { calClass, Icon, idClass, Sheet, Tagged, TYPE_LABEL, useIdColors, useMedia, useToast } from './common';
import { BriefView } from './BriefView';
import { isTouch, PullSheet, SwipeRow, TopBar, useShortcuts, useSwipe } from './shell';
import { setDone } from './TaskSheet';
import { nextSteps, toggleStep } from './GoalsView';
import { outlineWeek } from '../core/outline';
import { planDay } from '../core/planner';
import { classify } from '../core/estimate';
import { habitBlockIds, sessionNumbers } from '../core/sessions';
import { TimeGrid } from './TimeGrid';
import { CheckInSheet, TimerButton, WeekAheadSheet } from './CheckIn';
import { checkInBlocks } from '../core/notify';
import { stopTimer, useTimer } from '../lib/timer';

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
  const [pull, setPull] = useState(false);
  const [showAlerts, setShowAlerts] = useState(false);
  const [showCheckIn, setShowCheckIn] = useState(false);
  const [showWeek, setShowWeek] = useState(false);
  const [showBrief, setShowBrief] = useState(false);
  const timer = useTimer();
  // Notifications open these straight away (#checkin, #week, #brief).
  useEffect(() => {
    const open = () => {
      const h = location.hash.replace('#', '');
      if (h !== 'checkin' && h !== 'week' && h !== 'brief') return;
      if (h === 'checkin') setShowCheckIn(true);
      else if (h === 'brief') setShowBrief(true);
      else setShowWeek(true);
      history.replaceState(null, '', '#today');
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);
  const touch = useMemo(isTouch, []);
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
  const isToday = date === now.date;
  const todayIsOver = isToday && now.minute >= s.hardEnd - s.minBlockMin;
  // Sunday: a rough outline of Monday–Saturday, assuming everything goes to plan.
  const isSunday = isToday && weekday(date) === 'Sun';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const week = useMemo(() => (isSunday ? outlineWeek(snap, now) : null), [snap, now.date, isSunday]);
  const isTomorrow = date === addDays(now.date, 1);
  const swipe = useSwipe(() => setOffset((o) => o + 1), () => setOffset((o) => o - 1));
  useShortcuts({
    ArrowLeft: () => setOffset((o) => o - 1), ArrowRight: () => setOffset((o) => o + 1),
    '0': () => setOffset(0), r: () => void refresh(), v: () => setMode((m) => (m === 'list' ? 'grid' : 'list')),
    ' ': () => setPull((x) => !x),
  });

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
  // In the pull-up sheet, today shows what's still ahead (and work you haven't ticked yet).
  const shownTimed = isToday ? timed.filter((o) => o.end_min! > now.minute || (o.calendar === 'work' && !o.done)) : timed;
  const workRow = (o: Occurrence, children: React.ReactNode, cls = '') => {
    const cn = `ag ${calClass(o.calendar)}${idClass(ids.colorOf(o))}${cls}`;
    return o.calendar === 'work' && o.eventId
      ? <SwipeRow key={o.key} className={cn} done={!!o.done} onDone={() => void toggleBlock(o)} check={!touch} onOpen={() => onOpenOcc(o)}>{children}</SwipeRow>
      : <div key={o.key} className={cn} role="button" tabIndex={0} onClick={() => onOpenOcc(o)} onKeyDown={(e) => e.key === 'Enter' && onOpenOcc(o)}>{children}</div>;
  };
  const whatsNext = (
    <div className="wn">
      {nowItems.length === 0 && nextItems.length === 0 && <div className="wn-empty">Nothing else today.</div>}
      {[...nowItems.map((o) => ['now', o] as const), ...nextItems.map((o) => ['next', o] as const)].map(([when, o]) =>
        workRow(o, (
          <>
            <span className="wn-when">{when === 'now' ? 'Now' : 'Next'}</span>
            <span className="grow" style={{ minWidth: 0 }}>
              <div className="title ellipsis"><Tagged title={o.title} tag={o.tag} label={o.label} color={ids.colorOf(o)} /></div>
              {o.location && o.location !== o.tag && <div className="sub ellipsis">{o.location}</div>}
              {o.calendar === 'work' && o.notes && !/^Due /.test(o.notes) && <div className="sub ellipsis">{o.notes.split('\n')[0]}</div>}
            </span>
            <span className="wn-time">{when === 'now' ? `${fmtDuration(o.end_min! - now.minute)} left` : fmtTime(o.start_min!, true)}</span>
            {when === 'now' && o.calendar === 'work' && o.eventId && !o.done && <TimerButton eventId={o.eventId} taskId={o.task_id} title={o.title} />}
          </>
        ), `${o.done ? ' done' : ''} wn-row`))}
      {timer && !nowItems.some((o) => o.eventId === timer.eventId) && (
        <div className="wn-timer">
          <span className="grow ellipsis small">Timing {timer.title}</span>
          <TimerButton eventId={timer.eventId} taskId={timer.taskId} title={timer.title} />
        </div>
      )}
    </div>
  );

  const agenda = (
    <div className="agenda">
      {allDay.map((o) => (
        <button key={o.key} className={`ag ${calClass(o.calendar)}`} onClick={() => onOpenOcc(o)}>
          <span className="time">All day</span>
          <span className="grow title"><Tagged title={o.title} /></span>
        </button>
      ))}
      {timed.length === 0 && allDay.length === 0 && (
        <div className="faint small" style={{ padding: '8px 0' }}>Nothing scheduled.</div>
      )}
      {shownTimed.map((o, i) => {
        const prev = shownTimed[i - 1];
        const gap = prev ? o.start_min! - prev.end_min! : 0;
        const past = (isToday && o.end_min! <= now.minute) || date < now.date;
        // Moved only once the day is over or tonight's plan has run; until then you can still do it.
        const missed = !o.done && o.calendar === 'work' && o.source === 'planner' && (date < now.date || (isToday && now.minute >= s.planAt));
        return (
          <div key={o.key}>
            {gap >= 30 && <div className="gap-note">{fmtDuration(gap)} free</div>}
            {workRow(o, (
              <>
                <span className="time">{fmtTime(o.start_min!, true)}</span>
                <span className="grow" style={{ minWidth: 0 }}>
                  <div className="title ellipsis">
                    {!missed && o.eventId && seq.get(o.eventId) && <span className="seq">{seq.get(o.eventId)}</span>}
                    {missed && (o.eventId && habitIds.has(o.eventId)
                      ? <span className="moved-tag">✕ missed</span>
                      : <span className="moved-tag">↻ moved</span>)}
                    <Tagged title={o.title} tag={o.tag} label={o.label} color={ids.colorOf(o)} />
                  </div>
                  <div className="sub ellipsis">
                    {fmtDuration(o.end_min! - o.start_min!)}
                    {o.location && o.location !== o.tag ? ` · ${o.location}` : o.calendar === 'work' ? ` · ${blockLabel(o)}` : ''}
                  </div>
                </span>
              </>
            ), `${o.done ? ' done' : ''}${past && !o.done ? ' past' : ''}${missed ? ' missed' : ''}`)}
          </div>
        );
      })}
    </div>
  );

  const weekendBlock = isToday && weekendAsk.length > 0 ? (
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
      ) : null;
  const checkInCount = isToday && s.checkIn.enabled && now.minute >= s.checkIn.at ? checkInBlocks(snap, now.date, now.minute).length : 0;

  const alertCount = [
    riskPlan && riskPlan.summary.atRisk.length > 0,
    isToday && weekendAsk.length > 0,
    plan && (plan.summary.projects ?? []).some((p) => p.status === 'paused'),
    plan && (plan.summary.projects ?? []).some((p) => p.status === 'weekend' || p.status === 'dropped'),
    overdue.length > 0 && isToday,
    plan && (plan.summary.skipped ?? []).length > 0,
    riskPlan && (riskPlan.summary.slipped ?? []).length > 0,
  ].filter(Boolean).length + (plan?.summary.notes.length ?? 0);

  const alerts = (
    <div className="col" style={{ gap: 10 }}>
      {riskPlan && riskPlan.summary.atRisk.length > 0 && (
        <div className="callout danger">
          <Icon name="warn" size={18} />
          <div className="grow" style={{ minWidth: 0 }}>
            <b>Doesn't fit before its deadline</b>
            {riskPlan.summary.atRisk.map((a) => {
              const t = taskOf(a.id);
              return (
                <div key={a.id} className="alert-row">
                  <div className="row small" style={{ gap: 6 }}>
                    <b className="grow ellipsis">{t?.title ?? a.title}</b>
                    <span className="faint nowrap">{fmtDuration(a.shortMin)} short{a.dueDate ? ` · ${fmtDay(a.dueDate)}` : ''}</span>
                  </div>
                  {t && (
                    <div className="row wrap" style={{ gap: 4 }}>
                      {t.due_date && <button className="btn sm" onClick={() => pushDue(t.id, 1)}>Due +1 day</button>}
                      <button className="btn sm" onClick={() => patch('tasks', t.id, { urgent: true })}>Urgent</button>
                      <button className="btn sm ghost" onClick={() => onOpenTask(t)}>Edit…</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {weekendBlock}
      {plan && (plan.summary.projects ?? []).some((p) => p.status === 'paused') && (
        <div className="callout info small">
          Article week: {(plan.summary.projects ?? []).filter((p) => p.status === 'paused').map((p) => p.name).join(' and ')} {(plan.summary.projects ?? []).filter((p) => p.status === 'paused').length === 1 ? 'is' : 'are'} paused so the article gets your time.
        </div>
      )}
      {plan && (plan.summary.projects ?? []).some((p) => p.status === 'weekend' || p.status === 'dropped') && (
        <div className="callout warn">
          <Icon name="calendar" size={18} />
          <div className="grow" style={{ minWidth: 0 }}>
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
              <div key={t.id} className="alert-row">
                <div className="row small" style={{ gap: 6 }}>
                  <b className="grow ellipsis">{t.title}</b>
                  {t.due_date && <span className="faint nowrap">was due {fmtDay(t.due_date)}</span>}
                </div>
                <div className="row wrap" style={{ gap: 4 }}>
                  <button className="btn sm" onClick={() => patch('tasks', t.id, { status: 'done', done_at: new Date().toISOString() })}>Done</button>
                  <button className="btn sm ghost" onClick={() => onOpenTask(t)}>New date…</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {plan && (plan.summary.skipped ?? []).length > 0 && (
        <div className="callout info">
          <Icon name="repeat" size={18} />
          <div className="grow" style={{ minWidth: 0 }}>
            <b>Keeps getting skipped</b>
            {(plan.summary.skipped ?? []).map((x) => (
              <div key={x.id} className="row small alert-row" style={{ gap: 6 }}>
                <span className="grow ellipsis">{taskOf(x.id)?.title ?? x.title}</span>
                <span className="faint nowrap">{x.times} missed</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {riskPlan && (riskPlan.summary.slipped ?? []).length > 0 && (
        <div className="callout info">
          <Icon name="calendar" size={18} />
          <div className="grow" style={{ minWidth: 0 }}>
            <b>Flexible: finishing after its date</b>
            {(riskPlan.summary.slipped ?? []).map((x) => (
              <div key={x.id} className="alert-row">
                <div className="row small" style={{ gap: 6 }}>
                  <span className="grow ellipsis">{taskOf(x.id)?.title ?? x.title}</span>
                  <span className="faint nowrap">{fmtDay(x.dueDate)} → {fmtDay(x.until)}</span>
                </div>
                {taskOf(x.id) && (
                  <div className="row wrap" style={{ gap: 4 }}>
                    <button className="btn sm" onClick={() => patch('tasks', x.id, { deadline: 'hard' })}>Make it hard</button>
                    <button className="btn sm ghost" onClick={() => onOpenTask(taskOf(x.id)!)}>Edit…</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
        {plan?.summary.notes.map((n) => <div key={n} className="callout info small">{n}</div>)}
    </div>
  );

  const taskLine = (t: Task, meta: (string | null | false)[]) => (
    <SwipeRow key={t.id} className="trow" done={t.status === 'done'} onDone={() => void setDone(t, t.status !== 'done')} check={!touch} onOpen={() => onOpenTask(t)}>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className={`title ellipsis${t.status === 'done' ? ' faint' : ''}`}><Tagged title={t.title} color={ids.colorOf({ course_id: t.course_id })} /></div>
        <div className="sub">{meta.filter(Boolean).join(' · ')}</div>
      </div>
    </SwipeRow>
  );

  // Everything that isn't "what's next": inside the pull-up sheet.
  const extras = (
    <>
      {week && (
        <section className="sec">
          <h4>The week ahead <span className="faint">· {fmtDuration(week.totalWorkMin)}</span></h4>
          {week.days.map((d) => {
            const most = Math.max(...week.days.map((x) => x.workMin), 1);
            return (
              <div key={d.date} className="row" style={{ gap: 8, padding: '3px 0' }}>
                <span className="small" style={{ width: 34 }}>{weekday(d.date)}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="wk-bar" style={{ width: `${Math.max(2, (d.workMin / most) * 100)}%` }} />
                  {d.due.length > 0 && <div className="tiny faint ellipsis">Due: {d.due.map((x) => x.title).join(', ')}</div>}
                </div>
                <span className="tiny faint" style={{ width: 52, textAlign: 'right' }}>{fmtDuration(d.workMin)}</span>
              </div>
            );
          })}
        </section>
      )}
      {reviewTasks.length > 0 && (
        <section className="sec">
          <h4>{isToday ? 'Check off today' : `On ${relDay(date, now.date).toLowerCase()}'s plan`}</h4>
          {reviewTasks.map((t) => taskLine(t, [
            t.due_date ? `due ${fmtDue(t.due_date, t.due_min, now.date, s.defaultDueMin)}` : null,
            t.status !== 'done' && t.progress ? `${t.progress}% done` : null,
          ]))}
        </section>
      )}
      {isToday && dueNext.length > 0 && (
        <section className="sec">
          <h4>Due tomorrow</h4>
          {dueNext.map((t) => taskLine(t, [`due ${fmtTime(t.due_min ?? s.defaultDueMin, true)}`, t.status !== 'done' && t.progress ? `${t.progress}% done` : null]))}
        </section>
      )}
      {steps.length > 0 && (
        <section className="sec">
          <h4>Next goal steps</h4>
          {steps.map(({ goal, step }) => (
            <SwipeRow key={step.id} className="trow" done={step.done} onDone={() => void toggleStep(goal, step.id)} check={!touch}>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="title">{step.text}</div>
                <div className="sub ellipsis">{goal.title}</div>
              </div>
            </SwipeRow>
          ))}
        </section>
      )}
      {plan && (plan.summary.projects ?? []).length > 0 && (
        <section className="sec">
          <h4>Projects this week</h4>
          {(plan.summary.projects ?? []).map((p) => (
            <div key={p.id} className="row small" style={{ padding: '4px 0' }}>
              <span className="grow">{p.name}</span>
              <span className="faint">{p.status === 'paused' ? 'paused' : `${fmtDuration(p.doneMin)} of ${fmtDuration(p.targetMin)}`}</span>
            </div>
          ))}
        </section>
      )}
      {plan && plan.summary.tasks.length > 0 && (
        <section className="sec">
          <h4>Where the time goes</h4>
          {plan.summary.tasks.map((x) => (
            <div key={x.id} className="row small" style={{ padding: '4px 0' }}>
              <span className="grow ellipsis"><Tagged title={x.title} /></span>
              <span className="faint">{fmtDuration(x.minutes)}{x.remainingAfter > 0 ? ` · ${fmtDuration(x.remainingAfter)} left after` : ''}</span>
            </div>
          ))}
        </section>
      )}
    </>
  );

  const remaining = shownTimed.length;
  const sub = [
    !isToday && relDay(date, now.date),
    dayOff && 'Day off',
    noClass && `No classes · ${noClass}`,
  ].filter(Boolean).join(' · ');

  return (
    <div className="page-inner today" {...swipe}>
      <TopBar title={(
        <span className="day-nav">
          {offset > 0 && <button className="day-arrow" aria-label="Previous day" onClick={() => setOffset(offset - 1)}><Icon name="left" size={15} /></button>}
          <span className="ellipsis">{fmtDay(date, { long: true })}</span>
          <button className="day-arrow" aria-label="Next day" onClick={() => setOffset(offset + 1)}><Icon name="right" size={15} /></button>
        </span>
      )} sub={sub || undefined} actions={[
        { label: 'Refresh', onClick: () => void refresh(), disabled: busy },
        (isTomorrow || isToday) && !todayIsOver && {
          label: !plan ? 'Plan this day now' : isToday ? 'Re-plan rest of today' : 'Rebuild this plan',
          onClick: () => (plan ? setConfirming(true) : void rebuild()), disabled: busy,
        },
        { label: mode === 'list' ? 'Timeline view' : 'List view', onClick: () => setMode(mode === 'list' ? 'grid' : 'list') },
        { label: 'Previous day', onClick: () => setOffset(offset - 1), divider: true },
        { label: 'Next day', onClick: () => setOffset(offset + 1) },
        offset !== 0 && { label: 'Back to today', onClick: () => setOffset(0) },
        { label: 'Evening check-in', onClick: () => setShowCheckIn(true), divider: true },
        { label: 'Week ahead', onClick: () => setShowWeek(true) },
        s.brief.enabled && { label: 'News brief', onClick: () => setShowBrief(true) },
        timer && { label: 'Stop timer', onClick: () => void stopTimer() },
        { label: 'New event', onClick: () => onNewEvent(date), divider: true },
        date >= now.date && (dayOff
          ? { label: 'Remove the day off', onClick: () => void setDayOff(false), disabled: busy }
          : { label: isToday ? 'Take today off' : 'Take this day off', onClick: () => setOffConfirm(true), disabled: busy }),
      ]} />

      {mode === 'grid' ? (
        <div className="tl">
          <TimeGrid days={[date]} items={timed} today={now.date} nowMinute={now.minute} showHeader={false} seq={seq} missedAfter={s.planAt} habitIds={habitIds}
            allDay={{ [date]: allDay.map((o) => ({ key: o.key, label: o.title, cls: calClass(o.calendar), onClick: () => onOpenOcc(o) })) }}
            onOpen={onOpenOcc} onToggle={toggleBlock} onEmpty={(d, m) => onNewEvent(d, m)}
            startHour={6} endHour={23} hourHeight={wide ? 52 : 46} />
        </div>
      ) : isToday ? whatsNext : agenda}

      {checkInCount > 0 && (
        <button className="warn-line info" onClick={() => setShowCheckIn(true)}>
          <Icon name="check" size={15} />
          <span className="grow">{checkInCount === 1 ? '1 block to check in' : `${checkInCount} blocks to check in`}</span>
          <Icon name="right" size={15} />
        </button>
      )}
      {alertCount > 0 && (
        <button className="warn-line" onClick={() => setShowAlerts(true)}>
          <Icon name="warn" size={15} />
          <span className="grow">{alertCount === 1 ? '1 thing needs a look' : `${alertCount} things need a look`}</span>
          <Icon name="right" size={15} />
        </button>
      )}

      <PullSheet open={pull} onOpen={setPull}
        label={isToday && mode === 'list' ? `Rest of today${remaining ? ` · ${remaining}` : ''}` : 'More'}>
        {isToday && mode === 'list' && agenda}
        {extras}
      </PullSheet>

      {showAlerts && <Sheet title="Heads-up" onClose={() => setShowAlerts(false)}>{alerts}</Sheet>}
      {showCheckIn && <CheckInSheet snap={snap} date={now.date} minute={now.minute} onClose={() => setShowCheckIn(false)} onOpenTask={onOpenTask} />}
      {showBrief && <BriefView onClose={() => setShowBrief(false)} />}
      {showWeek && <WeekAheadSheet snap={snap} now={now} onClose={() => setShowWeek(false)} extra={weekendBlock} />}
      {offConfirm && (
        <Sheet title={isToday ? 'Take today off?' : `Take ${relDay(date, now.date).toLowerCase()} off?`} onClose={() => setOffConfirm(false)} footer={
          <>
            <span className="spacer" />
            <button className="btn" onClick={() => setOffConfirm(false)}>Cancel</button>
            <button className="btn primary" onClick={() => setDayOff(true)}>Take the day off</button>
          </>
        }>
          <div className="small">Work moves to the coming days. Classes, meals and routines stay.</div>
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
          <div className="small">{isToday ? 'Plans the rest of today again from your current tasks. Ticked blocks stay.' : 'Plans this day again from your current tasks. Ticked blocks stay.'}</div>
        </Sheet>
      )}
    </div>
  );
}
