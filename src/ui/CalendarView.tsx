import { habitBlockIds, sessionNumbers } from '../core/sessions';
import { useMemo, useState } from 'react';
import {
  addDays, dateRange, endOfMonth, fmtDay, fmtTime, monthName, orderedDays, startOfMonth, startOfWeek,
} from '../core/dates';
import { expand, noClassDays, type Occurrence, type Snapshot } from '../core/recurrence';
import { withDefaults } from '../core/defaults';
import { useOutline } from './useOutline';
import type { ISODate, Task } from '../core/types';
import { settingsOf } from '../lib/data';
import { patch } from '../lib/repo';
import { calClass, Icon, idClass, Seg, Tagged, useIdColors, useMedia } from './common';
import { TimeGrid, type AllDayItem } from './TimeGrid';

export type Filter = 'all' | 'school' | 'personal';

export function useFilter(snap: Snapshot) {
  return useMemo(() => {
    const areaKind = new Map(snap.areas.map((a) => [a.id, a.kind]));
    const taskById = new Map(snap.tasks.map((t) => [t.id, t]));
    const isSchool = (o: { calendar?: string; course_id?: string | null; area_id?: string | null; task_id?: string | null }) => {
      if (o.calendar === 'class' || o.course_id) return true;
      if (o.task_id) {
        const t = taskById.get(o.task_id);
        if (t?.course_id) return true;
        if (t?.area_id) return areaKind.get(t.area_id) === 'school';
      }
      return o.area_id ? areaKind.get(o.area_id) === 'school' : false;
    };
    return (f: Filter, o: Occurrence | Task) => {
      if (f === 'all') return true;
      const cal = (o as Occurrence).calendar;
      if (cal === 'key' || cal === 'holiday') return true;
      const school = 'type' in o ? !!o.course_id || (o.area_id ? areaKind.get(o.area_id) === 'school' : false) : isSchool(o);
      return f === 'school' ? school : !school;
    };
  }, [snap.areas, snap.tasks]);
}

interface Props {
  snap: Snapshot;
  now: { date: ISODate; minute: number };
  onOpenOcc: (o: Occurrence) => void;
  onOpenTask: (t: Task) => void;
  onNewEvent: (date: ISODate, minute?: number) => void;
}

export function CalendarView({ snap, now, onOpenOcc, onOpenTask, onNewEvent }: Props) {
  const phone = useMedia('(max-width: 760px)');
  const [view, setView] = useState<'week' | 'month'>('week');
  const [filter, setFilter] = useState<Filter>('all');
  const [anchor, setAnchor] = useState<ISODate>(now.date);
  const [selected, setSelected] = useState<ISODate>(now.date);
  const [showOutline, setShowOutline] = useState(true);
  const pass = useFilter(snap);
  const ws = settingsOf(snap).weekStart;
  const ids = useIdColors();

  const days = useMemo(() => {
    if (view === 'month') return [];
    if (phone) return dateRange(anchor, addDays(anchor, 2));
    const st = startOfWeek(anchor, ws);
    return dateRange(st, addDays(st, 6));
  }, [view, phone, anchor, ws]);

  const monthDays = useMemo(() => {
    const st = startOfWeek(startOfMonth(anchor), ws);
    const en = addDays(startOfWeek(endOfMonth(anchor), ws), 6);
    return dateRange(st, en);
  }, [anchor, ws]);

  const range = view === 'month' ? monthDays : days;
  const occ = useMemo(
    () => expand(snap, range[0], range[range.length - 1]).filter((o) => pass(filter, o)),
    [snap, range, filter, pass],
  );
  // The outline for days that don't have a real plan yet, as far ahead as set in
  // Planner rules › Display. Worked out a moment after changes so typing and
  // tapping never wait on it (a month takes a fraction of a second).
  const rangeEnd = range[range.length - 1];
  const weeks = withDefaults(snap.settings?.data).outlineWeeks;
  const limit = addDays(now.date, weeks * 7);
  // Always the full reach (shared with the Tasks page); this view shows its part.
  const outline = useOutline(snap, now, showOutline && weeks && rangeEnd > now.date ? limit : null);
  const habitIds = useMemo(() => habitBlockIds(snap.events, snap.commitments), [snap.events, snap.commitments]);
  // Session numbers: a task's blocks in order, carrying on into the outline.
  const seq = useMemo(() => sessionNumbers(snap.events, now, (outline?.days ?? []).filter((d) => !d.real).flatMap((d) => d.blocks)
    .filter((b) => b.start_min != null && b.calendar === 'work')
    .map((b) => ({ key: 'outline:' + b.id, task_id: b.task_id, title: b.title, date: b.date, start_min: b.start_min!, end_min: b.end_min ?? b.start_min! })),
    withDefaults(snap.settings?.data).weekStart, withDefaults(snap.settings?.data).planAt),
  [snap.events, now.date, now.minute, outline, snap.settings]);
  const projected: Occurrence[] = useMemo(() => {
    if (!outline) return [];
    return outline.days
      .filter((d) => !d.real && d.date >= range[0] && d.date <= rangeEnd)
      .flatMap((d) => d.blocks)
      .map((b): Occurrence => ({
        key: 'outline:' + b.id,
        title: b.title,
        calendar: b.calendar,
        date: b.date,
        start_min: b.start_min ?? null,
        end_min: b.end_min ?? null,
        course_id: b.course_id,
        area_id: b.area_id,
        task_id: b.task_id,
        source: 'planner',
        projected: true,
      }))
      .filter((o) => pass(filter, o));
  }, [outline, range, filter, pass]);
  const shown = useMemo(() => [...occ, ...projected], [occ, projected]);
  const openOcc = (o: Occurrence) => {
    if (!o.projected) return onOpenOcc(o);
    const t = o.task_id ? snap.tasks.find((x) => x.id === o.task_id) : undefined;
    if (t) onOpenTask(t);
  };
  const noClass = useMemo(() => noClassDays(snap, range[0], range[range.length - 1]), [snap, range]);
  const dueTasks = snap.tasks.filter((t) => t.due_date && t.due_date >= range[0] && t.due_date <= range[range.length - 1] && pass(filter, t));

  const allDay: Record<ISODate, AllDayItem[]> = {};
  for (const o of occ.filter((x) => x.start_min == null)) {
    (allDay[o.date] ??= []).push({ key: o.key, label: o.title, cls: calClass(o.calendar), onClick: () => onOpenOcc(o) });
  }
  for (const t of dueTasks) {
    (allDay[t.due_date!] ??= []).push({
      key: 'task:' + t.id,
      label: `${t.status === 'done' ? '✓ ' : 'Due: '}${t.title}`,
      color: ids.colorOf({ course_id: t.course_id }),
      cls: t.type === 'exam' ? 'c-key' : 'c-gray',
      onClick: () => onOpenTask(t),
    });
  }

  const step = view === 'month' ? 0 : phone ? 3 : 7;
  const move = (dir: number) => {
    if (view === 'month') {
      const d = new Date(Date.UTC(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)) - 1 + dir, 1, 12));
      setAnchor(d.toISOString().slice(0, 10));
    } else setAnchor(addDays(anchor, dir * step));
  };
  const title =
    view === 'month'
      ? `${monthName(anchor, true)} ${anchor.slice(0, 4)}`
      : `${monthName(range[0], true)} ${range[0].slice(0, 4)}`;

  return (
    <div className="page-inner" style={{ maxWidth: view === 'week' && !phone ? 1300 : undefined }}>
      <div className="page-head">
        <h1 className="grow">{title}</h1>
        <Seg value={filter} onChange={setFilter}
          options={[{ value: 'all', label: 'Everything' }, { value: 'school', label: 'School' }, { value: 'personal', label: 'Personal' }]} />
        <Seg value={view} onChange={setView} options={[{ value: 'week', label: phone ? '3 days' : 'Week' }, { value: 'month', label: 'Month' }]} />
        <div className="row" style={{ gap: 2 }}>
          <button className="btn icon ghost" onClick={() => move(-1)} aria-label="Back"><Icon name="left" /></button>
          <button className="btn sm" onClick={() => { setAnchor(now.date); setSelected(now.date); }}>Today</button>
          <button className="btn icon ghost" onClick={() => move(1)} aria-label="Forward"><Icon name="right" /></button>
        </div>
        <button className={`btn sm${showOutline ? '' : ' ghost'}`} onClick={() => setShowOutline(!showOutline)}
          title="Faded blocks: a rough outline of the week, assuming everything goes to plan">
          <Icon name="sparkle" size={16} />Outline {showOutline ? 'on' : 'off'}
        </button>
        <button className="btn primary sm" onClick={() => onNewEvent(selected)}><Icon name="plus" size={16} />Event</button>
      </div>
      {showOutline && projected.length > 0 && (
        <div className="tiny muted" style={{ margin: '-6px 0 8px' }}>
          Faded blocks are the outline: a rough guess, assuming everything goes to plan and counting only tasks you've entered so far. The real plan is still made each night for the next day.
          {outline && outline.atRisk.length > 0 && (
            <b style={{ color: 'var(--red-ink, #a1221f)' }}> Heads-up: {outline.atRisk.map((a) => a.title).join(', ')} may not fit.</b>
          )}
        </div>
      )}

      {view === 'week' ? (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <TimeGrid days={days} items={shown.filter((o) => o.start_min != null)} allDay={allDay} today={now.date}
            nowMinute={now.minute} onOpen={openOcc} onEmpty={onNewEvent} noClass={noClass} seq={seq}
            missedAfter={withDefaults(snap.settings?.data).planAt} habitIds={habitIds}
            onToggle={(o) => o.eventId && patch('events', o.eventId, { done: !o.done })}
            startHour={6} endHour={23} hourHeight={phone ? 44 : 46} />
        </div>
      ) : (
        <>
          <div className="month">
            {orderedDays(ws).map((d) => <div key={d} className="wd">{phone ? d.slice(0, 1) : d}</div>)}
            {monthDays.map((d) => {
              const items = [...(allDay[d] ?? []).map((a) => ({ key: a.key, label: <Tagged title={a.label} color={a.color} />, cls: a.cls, id: a.color })),
                ...shown.filter((o) => o.date === d && o.start_min != null && o.calendar !== 'meal')
                  .map((o) => ({
                    key: o.key,
                    label: <>{fmtTime(o.start_min!, true)} <Tagged title={o.title} tag={o.tag} label={o.label} color={ids.colorOf(o)} /></>,
                    cls: calClass(o.calendar) + (o.projected ? ' projected' : ''),
                    id: ids.colorOf(o),
                  }))];
              const out = d.slice(0, 7) !== anchor.slice(0, 7);
              return (
                <button key={d} className={`mcell${out ? ' out' : ''}${d === now.date ? ' today' : ''}${d === selected ? ' sel' : ''}`}
                  onClick={() => setSelected(d)} onDoubleClick={() => onNewEvent(d)}>
                  <span className="mnum">{Number(d.slice(8))}</span>
                  {noClass.has(d) && <span className="noclass" title={noClass.get(d)}>No classes</span>}
                  {items.slice(0, 4).map((it) => <span key={it.key} className={`mev ellipsis ${it.cls}${idClass(it.id)}`}>{it.label}</span>)}
                  {items.length > 4 && <span className="tiny faint mev" style={{ background: 'none' }}>+{items.length - 4} more</span>}
                  <span className="mdots">
                    {[...new Set(items.map((i) => i.cls))].slice(0, 4).map((c) => <span key={c} className={`dot ${c}`} />)}
                  </span>
                </button>
              );
            })}
          </div>
          <DayList date={selected} occ={shown.filter((o) => o.date === selected)} noClass={noClass.get(selected)}
            due={dueTasks.filter((t) => t.due_date === selected)} onOpenOcc={openOcc} onOpenTask={onOpenTask} />
        </>
      )}
    </div>
  );
}

function DayList({ date, occ, due, noClass, onOpenOcc, onOpenTask }: {
  date: ISODate; occ: Occurrence[]; due: Task[]; noClass?: string; onOpenOcc: (o: Occurrence) => void; onOpenTask: (t: Task) => void;
}) {
  const ids = useIdColors();
  return (
    <div style={{ marginTop: 16 }}>
      <h3 style={{ marginBottom: 8 }}>
        {fmtDay(date, { long: true })}
        {noClass && <span className="noclass" style={{ marginLeft: 8, verticalAlign: 'middle' }}>No classes · {noClass}</span>}
      </h3>
      <div className="agenda">
        {due.map((t) => (
          <button key={t.id} className={`ag ${t.type === 'exam' ? 'c-key' : 'c-gray'}${idClass(ids.colorOf({ course_id: t.course_id }))}`} onClick={() => onOpenTask(t)}>
            <span className="bar" /><span className="time">Due</span><span className="grow title"><Tagged title={t.title} /></span>
          </button>
        ))}
        {occ.map((o) => (
          <button key={o.key} className={`ag ${calClass(o.calendar)}${o.done ? ' done' : ''}${idClass(ids.colorOf(o))}`} style={o.projected ? { opacity: 0.6 } : undefined} onClick={() => onOpenOcc(o)}>
            <span className="bar" />
            <span className="time">{o.start_min == null ? 'All day' : fmtTime(o.start_min, true)}</span>
            <span className="grow title ellipsis"><Tagged title={o.title} tag={o.tag} label={o.label} color={ids.colorOf(o)} /></span>
          </button>
        ))}
        {!occ.length && !due.length && <div className="muted small">Nothing on this day.</div>}
      </div>
    </div>
  );
}
