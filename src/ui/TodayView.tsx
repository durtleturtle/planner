import { useMemo, useState } from 'react';
import { addDays, fmtDay, fmtDuration, fmtTime, relDay } from '../core/dates';
import { expand, noClassDays, type Occurrence, type Snapshot } from '../core/recurrence';
import type { ISODate, Settings, Task } from '../core/types';
import { runPlanner } from '../lib/autoplan';
import { patch } from '../lib/repo';
import { syncNow } from '../lib/sync';
import { calClass, Check, courseLabel, Icon, idClass, Seg, Sheet, Tagged, TYPE_EMOJI, TYPE_LABEL, useIdColors, useMedia, useToast } from './common';
import { setDone } from './TaskSheet';
import { nextSteps, toggleStep } from './GoalsView';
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
  const wide = useMedia('(min-width: 1021px)');
  const date = addDays(now.date, offset);
  const occ = useMemo(() => expand(snap, date, date), [snap, date]);
  const steps = nextSteps(snap.goals ?? []);
  const noClass = useMemo(() => noClassDays(snap, date, date).get(date), [snap, date]);
  const timed = occ.filter((o) => o.start_min != null);
  const allDay = occ.filter((o) => o.start_min == null);
  const plan = snap.plans.find((p) => p.date === date);
  const dueThatDay = snap.tasks.filter((t) => t.due_date === date);
  const overdue = snap.tasks.filter((t) => t.status !== 'done' && t.due_date && t.due_date < now.date);
  const workBlocks = timed.filter((o) => o.calendar === 'work');
  const workMin = workBlocks.reduce((a, o) => a + (o.end_min! - o.start_min!), 0);
  const doneMin = workBlocks.filter((o) => o.done).reduce((a, o) => a + (o.end_min! - o.start_min!), 0);
  const isToday = date === now.date;
  const isTomorrow = date === addDays(now.date, 1);

  const blockLabel = (o: Occurrence) => {
    if (o.notes) return o.notes;
    const t = o.task_id ? snap.tasks.find((x) => x.id === o.task_id) : undefined;
    if (!t) return 'Work block';
    const due = t.due_date ? ` · due ${relDay(t.due_date, now.date).toLowerCase()}` : '';
    return `${TYPE_LABEL[t.type]}${due}`;
  };

  async function toggleBlock(o: Occurrence) {
    if (o.eventId) await patch('events', o.eventId, { done: !o.done });
  }

  async function rebuild() {
    setConfirming(false);
    setBusy(true);
    try {
      await runPlanner(date);
      void syncNow();
      toast(`Plan for ${relDay(date, now.date).toLowerCase()} rebuilt`);
    } finally {
      setBusy(false);
    }
  }

  // Tasks you worked on (or that were due) today: what the 10 pm review uses.
  const reviewTasks = useMemo(() => {
    const ids = new Set(workBlocks.map((b) => b.task_id).filter(Boolean) as string[]);
    for (const t of dueThatDay) ids.add(t.id);
    return snap.tasks.filter((t) => ids.has(t.id));
  }, [workBlocks, dueThatDay, snap.tasks]);

  const agenda = (
    <div className="agenda">
      {allDay.map((o) => (
        <button key={o.key} className={`ag ${calClass(o.calendar)}`} onClick={() => onOpenOcc(o)}>
          <span className="bar" />
          <span className="time">All day</span>
          <span className="grow title"><Tagged title={o.title} /></span>
        </button>
      ))}
      {timed.length === 0 && allDay.length === 0 && (
        <div className="card soft muted">Nothing scheduled. {isTomorrow && !plan ? 'The plan is built at 10 pm.' : ''}</div>
      )}
      {timed.map((o, i) => {
        const prev = timed[i - 1];
        const gap = prev ? o.start_min! - prev.end_min! : 0;
        const past = isToday && o.end_min! <= now.minute;
        return (
          <div key={o.key}>
            {gap >= 30 && <div className="gap-note">{fmtDuration(gap)} free</div>}
            <div className={`ag ${calClass(o.calendar)}${o.done ? ' done' : ''}${past && !o.done ? ' past' : ''}${idClass(ids.colorOf(o))}`}
              role="button" tabIndex={0} onClick={() => onOpenOcc(o)} onKeyDown={(e) => e.key === 'Enter' && onOpenOcc(o)}>
              <span className="bar" />
              <span className="time">
                {fmtTime(o.start_min!, true)}
                <div className="tiny" style={{ fontWeight: 500 }}>{fmtDuration(o.end_min! - o.start_min!)}</div>
              </span>
              <span className="grow" style={{ minWidth: 0 }}>
                <div className="title clamp2"><Tagged title={o.title} tag={o.tag} label={o.label} color={ids.colorOf(o)} /></div>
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

  const side = (
    <div className="col" style={{ gap: 12 }}>
      <div className="summary-grid">
        <div className="stat"><div className="v">{fmtDuration(workMin)}</div><div className="k">planned work</div></div>
        <div className="stat"><div className="v">{fmtDuration(doneMin)}</div><div className="k">done</div></div>
      </div>
      {plan && plan.summary.atRisk.length > 0 && (
        <div className="callout danger">
          <Icon name="warn" size={18} />
          <div>
            <b>Deadline at risk</b>
            {plan.summary.atRisk.map((a) => (
              <div key={a.id} className="small">
                {a.title}: about {fmtDuration(a.shortMin)} short{a.dueDate ? ` before ${fmtDay(a.dueDate)}` : ''}.
              </div>
            ))}
            <div className="tiny" style={{ marginTop: 4 }}>Mark it urgent, lower the estimate, or free up time.</div>
          </div>
        </div>
      )}
      {overdue.length > 0 && isToday && (
        <div className="callout warn">
          <Icon name="clock" size={18} />
          <div>
            <b>Overdue</b>
            {overdue.map((t) => <div key={t.id} className="small">{t.title}</div>)}
          </div>
        </div>
      )}
      {plan?.summary.notes.map((n) => <div key={n} className="callout info small">{n}</div>)}

      <div className="card">
        <div className="row" style={{ marginBottom: 6 }}>
          <h3 className="grow">{isToday ? 'Check off today' : `Due ${relDay(date, now.date).toLowerCase()}`}</h3>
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
              <button className="grow" style={{ border: 0, background: 'none', padding: 0, textAlign: 'left' }} onClick={() => onOpenTask(t)}>
                <div style={{ fontWeight: 560 }} className={t.status === 'done' ? 'faint' : ''}>
                  {TYPE_EMOJI[t.type]} <Tagged title={t.title} color={ids.colorOf({ course_id: t.course_id })} />
                </div>
                <div className="tiny muted">
                  {[
                    courseLabel(snap.courses, t.course_id),
                    t.due_date
                      ? `due ${relDay(t.due_date, now.date).toLowerCase()}${t.due_min != null ? ` ${fmtTime(t.due_min, true)}` : ''}`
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
              </button>
            </div>
          ))}
        </div>
      </div>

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
          <h3 style={{ marginBottom: 6 }}>Where the time goes</h3>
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
          <button className="btn" disabled={busy} onClick={() => (plan ? setConfirming(true) : rebuild())}>
            <Icon name="sparkle" size={16} />
            {!plan ? 'Plan this day now' : isToday ? 'Re-plan rest of today' : 'Rebuild this plan'}
          </button>
        )}
        <button className="btn ghost" onClick={() => onNewEvent(date)}><Icon name="plus" size={16} />Event</button>
      </div>
      {plan && (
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
          <button className="btn icon ghost" aria-label="Previous day" onClick={() => setOffset(offset - 1)}><Icon name="left" /></button>
          <button className="btn icon ghost" aria-label="Next day" onClick={() => setOffset(offset + 1)}><Icon name="right" /></button>
        </div>
        <Seg value={mode} onChange={setMode} options={[{ value: 'list', label: 'List' }, { value: 'grid', label: 'Timeline' }]} />
      </div>
      <div className="two-col">
        <div>
          {mode === 'list' ? agenda : (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <TimeGrid days={[date]} items={timed} today={now.date} nowMinute={now.minute} showHeader={false}
                allDay={{ [date]: allDay.map((o) => ({ key: o.key, label: o.title, cls: calClass(o.calendar), onClick: () => onOpenOcc(o) })) }}
                onOpen={onOpenOcc} onToggle={toggleBlock} onEmpty={(d, m) => onNewEvent(d, m)}
                startHour={6} endHour={23} hourHeight={wide ? 52 : 46} />
            </div>
          )}
        </div>
        {side}
      </div>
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
              ? 'Blocks you\'ve checked off and anything earlier today stay as they are. Everything from about 15 minutes from now until the end of the day is planned again from your current tasks. Work from blocks that already passed without a check mark is fit into what\'s left of today, or moved to later days.'
              : 'This day\'s blocks are planned again from your current tasks. Anything you\'ve already checked off stays.'}
          </div>
          <div className="small muted">The plan never changes on its own once a day has started. This is only for when your day goes off track.</div>
        </Sheet>
      )}
    </div>
  );
}
