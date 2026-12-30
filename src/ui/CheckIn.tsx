// Evening check-in (go through today's unticked blocks), the weekly look-ahead, and the block
// timer button. All hidden until asked for: the check-in and look-ahead open from ⋯ on Today
// or from their notifications; the timer sits on the "Now" row of What's next.

import { useMemo, useState } from 'react';
import { fmtDay, fmtDuration, fmtTime, weekday } from '../core/dates';
import { withDefaults } from '../core/defaults';
import { checkInBlocks } from '../core/notify';
import { outlineWeek } from '../core/outline';
import type { Snapshot } from '../core/recurrence';
import type { CalEvent, ISODate, Task } from '../core/types';
import { patch } from '../lib/repo';
import { elapsedMin, startTimer, stopTimer, useTimer } from '../lib/timer';
import { Icon, Sheet, useToast } from './common';
import { setDone } from './TaskSheet';

const r5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);

/** Blocks you've answered "not done" to this evening (kept for the day on this device). */
function useSkipped(date: ISODate) {
  const key = `wp.checkin.${date}`;
  const [ids, setIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) || '[]');
    } catch {
      return [];
    }
  });
  const add = (id: string) => {
    const next = [...ids, id];
    setIds(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* fine: it just shows again */
    }
  };
  return [new Set(ids), add] as const;
}

export function CheckInSheet({ snap, date, minute, onClose, onOpenTask }: {
  snap: Snapshot; date: ISODate; minute: number; onClose: () => void; onOpenTask: (t: Task) => void;
}) {
  const toast = useToast();
  const [skipped, skip] = useSkipped(date);
  const [partly, setPartly] = useState<string | null>(null);
  const blocks = checkInBlocks(snap, date, minute).filter((e) => !skipped.has(e.id));
  const due = snap.tasks.filter((t) => !t.deleted && t.status !== 'done' && t.due_date === date && !skipped.has(t.id));
  const len = (e: CalEvent) => (e.end_min ?? 0) - (e.start_min ?? 0);
  return (
    <Sheet title="Evening check-in" onClose={onClose}>
      <div className="col" style={{ gap: 10 }}>
        {blocks.length === 0 && due.length === 0 && <div className="muted small">All caught up. Tonight's plan has what it needs.</div>}
        {blocks.map((e) => (
          <div key={e.id} className="alert-row">
            <div className="row small" style={{ gap: 6 }}>
              <b className="grow ellipsis">{e.title}</b>
              <span className="faint nowrap">{fmtTime(e.start_min!, true)} · {fmtDuration(len(e))}</span>
            </div>
            {partly === e.id ? (
              <div className="row wrap" style={{ gap: 4 }}>
                <span className="small muted">About how much?</span>
                {[0.25, 0.5, 0.75].map((f) => (
                  <button key={f} className="btn sm" onClick={() => {
                    void patch('events', e.id, { done: true, actual_min: r5(len(e) * f) });
                    toast(`${fmtDuration(r5(len(e) * f))} counted; the rest is planned again`);
                    setPartly(null);
                  }}>{fmtDuration(r5(len(e) * f))}</button>
                ))}
              </div>
            ) : (
              <div className="row wrap" style={{ gap: 4 }}>
                <button className="btn sm" onClick={() => void patch('events', e.id, { done: true })}>Done</button>
                <button className="btn sm" onClick={() => setPartly(e.id)}>Partly</button>
                <button className="btn sm ghost" onClick={() => skip(e.id)}>Not done</button>
              </div>
            )}
          </div>
        ))}
        {due.length > 0 && <div className="section-title" style={{ margin: '6px 0 0' }}>Due today</div>}
        {due.map((t) => (
          <div key={t.id} className="alert-row">
            <div className="row small" style={{ gap: 6 }}>
              <b className="grow ellipsis">{t.title}</b>
              {t.due_min != null && <span className="faint nowrap">{fmtTime(t.due_min, true)}</span>}
            </div>
            <div className="row wrap" style={{ gap: 4 }}>
              <button className="btn sm" onClick={() => void setDone(t, true)}>Finished</button>
              <button className="btn sm ghost" onClick={() => onOpenTask(t)}>Not yet: edit…</button>
              <button className="btn sm ghost" onClick={() => skip(t.id)}>Skip</button>
            </div>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

export function WeekAheadSheet({ snap, now, onClose, extra }: {
  snap: Snapshot; now: { date: ISODate; minute: number }; onClose: () => void; extra?: React.ReactNode;
}) {
  const s = withDefaults(snap.settings?.data);
  const week = useMemo(() => outlineWeek(snap, now), [snap, now.date]);
  const most = Math.max(...week.days.map((d) => d.workMin), 1);
  return (
    <Sheet title={`Week ahead · ${fmtDuration(week.totalWorkMin)}`} onClose={onClose}>
      <div className="col" style={{ gap: 10 }}>
        <div>
          {week.days.map((d) => {
            const heavy = d.workMin > s.weekdayCapMin;
            return (
              <div key={d.date} className="alert-row">
                <div className="row" style={{ gap: 8 }}>
                  <span className="small" style={{ width: 34 }}>{weekday(d.date)}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className={`wk-bar${heavy ? ' heavy' : ''}`} style={{ width: `${Math.max(2, (d.workMin / most) * 100)}%` }} />
                  </div>
                  <span className={`small nowrap${heavy ? '' : ' faint'}`} style={{ width: 56, textAlign: 'right' }}>
                    {d.workMin ? fmtDuration(d.workMin) : '—'}
                  </span>
                </div>
                {d.due.length > 0 && <div className="tiny muted ellipsis" style={{ paddingLeft: 42 }}>Due: {d.due.map((x) => x.title).join(', ')}</div>}
              </div>
            );
          })}
        </div>
        {week.atRisk.length > 0 && (
          <div className="callout danger">
            <Icon name="warn" size={18} />
            <div className="grow" style={{ minWidth: 0 }}>
              <b>May not fit as things stand</b>
              {week.atRisk.map((a) => (
                <div key={a.id} className="row small alert-row" style={{ gap: 6 }}>
                  <span className="grow ellipsis">{a.title}</span>
                  <span className="faint nowrap">{fmtDuration(a.shortMin)} short{a.dueDate ? ` · ${fmtDay(a.dueDate)}` : ''}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {extra}
      </div>
    </Sheet>
  );
}

/** ▶ / ■ on a work block. Shows the minutes while it runs. */
export function TimerButton({ eventId, taskId, title }: { eventId: string; taskId?: string | null; title: string }) {
  const toast = useToast();
  const t = useTimer();
  const mine = t?.eventId === eventId;
  return (
    <button
      className={`timer-btn${mine ? ' on' : ''}`}
      aria-label={mine ? 'Stop timer' : 'Start timer'}
      onClick={async (e) => {
        e.stopPropagation();
        if (mine) {
          const m = await stopTimer();
          toast(`${fmtDuration(m)} logged`);
        } else await startTimer({ eventId, taskId, title });
      }}
      onTouchStart={(e) => e.stopPropagation()}
    >
      {mine ? <>■ {fmtDuration(elapsedMin(t!))}</> : '▶'}
    </button>
  );
}
