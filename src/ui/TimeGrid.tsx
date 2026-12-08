import { useEffect, useRef } from 'react';
import { fmtTime, weekday } from '../core/dates';
import type { Occurrence } from '../core/recurrence';
import type { ISODate } from '../core/types';
import { calClass, Check, idClass, Tagged, useIdColors } from './common';

export interface AllDayItem {
  key: string;
  label: string;
  color?: import('../core/types').ColorName | null;
  cls: string;
  onClick?: () => void;
}

interface Props {
  days: ISODate[];
  items: Occurrence[]; // timed items for these days
  allDay?: Record<ISODate, AllDayItem[]>;
  today: ISODate;
  nowMinute: number;
  startHour?: number;
  endHour?: number;
  hourHeight?: number;
  showHeader?: boolean;
  /** Days with no classes, and why (e.g. "Martin Luther King Jr. Day"). */
  noClass?: Map<ISODate, string>;
  onOpen: (o: Occurrence) => void;
  onToggle?: (o: Occurrence) => void;
  onEmpty?: (date: ISODate, minute: number) => void;
  /** Session numbers for work blocks (event id, or the outline key), when a task has several. */
  seq?: Map<string, number>;
  /** Today's unticked blocks show as moved only from this time (the nightly plan, 22:00): until then you can still do them. */
  missedAfter?: number;
  /** Daily-habit blocks: missed ones aren't moved, so they say "missed". */
  habitIds?: Set<string>;
}

/** Lay out overlapping events side by side. */
function lanes(items: Occurrence[]) {
  const sorted = [...items].sort((a, b) => a.start_min! - b.start_min! || b.end_min! - a.end_min!);
  const out = new Map<string, { lane: number; of: number }>();
  let cluster: Occurrence[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const laneEnds: number[] = [];
    const assigned: [Occurrence, number][] = [];
    for (const o of cluster) {
      let l = laneEnds.findIndex((e) => e <= o.start_min!);
      if (l === -1) {
        l = laneEnds.length;
        laneEnds.push(0);
      }
      laneEnds[l] = o.end_min!;
      assigned.push([o, l]);
    }
    for (const [o, l] of assigned) out.set(o.key, { lane: l, of: laneEnds.length });
    cluster = [];
    clusterEnd = -1;
  };
  for (const o of sorted) {
    if (cluster.length && o.start_min! >= clusterEnd) flush();
    cluster.push(o);
    clusterEnd = Math.max(clusterEnd, o.end_min!);
  }
  if (cluster.length) flush();
  return out;
}

export function TimeGrid({
  days, items, allDay, today, nowMinute, startHour: wantStart = 6, endHour = 23, hourHeight = 48, showHeader = true,
  noClass, onOpen, onToggle, onEmpty, seq, missedAfter = 22 * 60, habitIds,
}: Props) {
  // Start early enough to show the earliest block (a 5:30 workout), so nothing is drawn above the grid.
  const earliest = Math.min(...items.filter((o) => o.start_min != null).map((o) => o.start_min!), wantStart * 60);
  const startHour = Math.max(0, Math.min(wantStart, Math.floor(earliest / 60)));
  const ids = useIdColors();
  const scroller = useRef<HTMLDivElement>(null);
  const top = (m: number) => ((m - startHour * 60) / 60) * hourHeight;
  const height = (endHour - startHour) * hourHeight;
  const cols = `repeat(${days.length}, minmax(0, 1fr))`;

  useEffect(() => {
    // Scroll so the morning (or now) is in view.
    const el = scroller.current?.closest('.page') as HTMLElement | null;
    if (!el) return;
  }, []);

  const hasAllDay = allDay && days.some((d) => allDay[d]?.length);

  return (
    <div ref={scroller}>
      {showHeader && (
        <div className="tg-head">
          <div className="tg-hours" />
          <div className="tg-head-cols" style={{ gridTemplateColumns: cols }}>
            {days.map((d) => (
              <div key={d} className={`tg-head-col${d === today ? ' today' : ''}`}>
                <div className="wd">{weekday(d)}</div>
                <div className="dn">{Number(d.slice(8))}</div>
                {noClass?.has(d) && <div><span className="noclass" title={noClass.get(d)}>No classes</span></div>}
              </div>
            ))}
          </div>
        </div>
      )}
      {hasAllDay && (
        <div className="tg-head" style={{ position: 'static' }}>
          <div className="tg-hours"><div className="tiny faint" style={{ textAlign: 'right', paddingRight: 8, paddingTop: 2 }}>all-day</div></div>
          <div className="tg-head-cols" style={{ gridTemplateColumns: cols }}>
            {days.map((d) => (
              <div key={d} className="tg-allday">
                {(allDay![d] ?? []).map((a) => (
                  <button key={a.key} className={`pill ${a.cls}`} style={{ border: 0, cursor: a.onClick ? 'pointer' : 'default' }}
                    onClick={a.onClick}>
                    <span className="ellipsis"><Tagged title={a.label} color={a.color} /></span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="tg" style={{ height }}>
        <div className="tg-hours">
          {Array.from({ length: endHour - startHour }, (_, i) => (
            <div key={i} className="tg-hour" style={{ top: i * hourHeight }}>
              {i === 0 ? '' : fmtTime((startHour + i) * 60, true)}
            </div>
          ))}
        </div>
        <div className="tg-cols" style={{ gridTemplateColumns: cols }}>
          {days.map((d) => {
            const dayItems = items.filter((o) => o.date === d && o.start_min != null && o.end_min != null);
            const layout = lanes(dayItems);
            return (
              <div key={d} className={`tg-col${d === today && days.length > 1 ? ' today' : ''}${noClass?.has(d) ? ' noclass-day' : ''}`}
                onClick={(e) => {
                  if (!onEmpty || e.target !== e.currentTarget) return;
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  const min = startHour * 60 + Math.floor(((e.clientY - rect.top) / hourHeight) * 4) * 15;
                  onEmpty(d, min);
                }}>
                {Array.from({ length: endHour - startHour }, (_, i) => (
                  <div key={i}>
                    <div className="tg-line" style={{ top: i * hourHeight }} />
                    <div className="tg-line half" style={{ top: i * hourHeight + hourHeight / 2 }} />
                  </div>
                ))}
                {d === today && nowMinute >= startHour * 60 && nowMinute <= endHour * 60 && (
                  <div className="tg-now" style={{ top: top(nowMinute) }} />
                )}
                {dayItems.map((o) => {
                  const l = layout.get(o.key) ?? { lane: 0, of: 1 };
                  const h = Math.max(18, top(o.end_min!) - top(o.start_min!) - 2);
                  const w = 100 / l.of;
                  const isWork = o.calendar === 'work';
                  const idc = ids.colorOf(o);
                  // A planned block that wasn't ticked, once its day is over (or tonight's plan has
                  // run): grayed, with a red "moved", since the planner gave that time a new slot.
                  const missed = o.source === 'planner' && isWork && !o.done && !o.projected &&
                    (d < today || (d === today && (nowMinute ?? 0) >= missedAfter));
                  const habit = missed && !!o.eventId && !!habitIds?.has(o.eventId);
                  // Tall blocks let the title wrap (tag on one line, name on the next) and keep a line for the time.
                  const lines = Math.max(1, Math.floor((h - 6) / 15) - (h > 32 ? 1 : 0));
                  return (
                    <div key={o.key} role="button" tabIndex={0}
                      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen(o)}
                      className={`ev ${calClass(o.calendar)}${o.source === 'planner' && isWork ? ' planner' : ''}${o.done ? ' done' : ''}${o.projected ? ' projected' : ''}${missed ? ' missed' : ''}${idClass(idc)}`}
                      style={{
                        top: top(o.start_min!) + 1,
                        height: h,
                        left: `calc(${l.lane * w}% + 2px)`,
                        width: `calc(${w}% - 5px)`,
                        right: 'auto',
                      }}
                      onClick={() => onOpen(o)}
                      title={`${o.title} · ${fmtTime(o.start_min!)}–${fmtTime(o.end_min!)}${habit ? ' · not done (a daily habit is not doubled up the next day)' : missed ? ' · not done, moved to a new time' : ''}`}>
                      <div className={`t ${lines > 1 ? 'wrap' : 'ellipsis'}`}
                        style={{ paddingRight: isWork && onToggle ? 22 : 0, ['--lines' as string]: lines }}>
                        {!missed && seq?.get(o.projected ? o.key : o.eventId ?? '') && (
                          <span className="seq" title="Session number for this task">{seq.get(o.projected ? o.key : o.eventId ?? '')}</span>
                        )}
                        {missed && <span className="moved-tag">{habit ? (lines > 1 || h > 40 ? '✕ missed' : '✕') : lines > 1 || h > 40 ? '↻ moved' : '↻'}</span>}
                        <Tagged title={o.title} tag={o.tag} label={o.label} color={idc} />
                      </div>
                      {h > 32 && (
                        <div className="ellipsis" style={{ opacity: 0.8 }}>
                          {fmtTime(o.start_min!, true)}–{fmtTime(o.end_min!, true)}
                          {o.location && o.tag !== o.location ? ` · ${o.location}` : ''}
                        </div>
                      )}
                      {isWork && onToggle && !o.projected && h >= 26 && (
                        <span className="chk"><Check on={!!o.done} onClick={() => onToggle(o)} round /></span>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
