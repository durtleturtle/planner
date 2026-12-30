import { useState } from 'react';
import { fmtDay, fmtTime, fmtDuration } from '../core/dates';
import { newId } from '../core/ids';
import { examKindFromTitle, examPrepId } from '../core/examprep';
import type { Occurrence, Snapshot } from '../core/recurrence';
import type { CalEvent, CalendarKind, ISODate, Task } from '../core/types';
import { TimerButton } from './CheckIn';
import { patch, remove, save } from '../lib/repo';
import { CAL_LABEL, calClass, Check, ClockInput, Field, Icon, Sheet, useToast } from './common';

export type EventTarget =
  | { kind: 'occurrence'; occ: Occurrence }
  | { kind: 'new'; date: ISODate; start_min?: number; calendar?: CalendarKind };

const EDITABLE_CALS: CalendarKind[] = ['key', 'personal', 'club', 'class', 'holiday', 'workout', 'meal', 'work'];

export function EventSheet({ target, snap, onClose, onOpenTask, onGoSetup }: {
  target: EventTarget;
  snap: Snapshot;
  onClose: () => void;
  onOpenTask: (id: string) => void;
  onGoSetup: (section: 'courses' | 'routines') => void;
}) {
  const toast = useToast();
  const occ = target.kind === 'occurrence' ? target.occ : null;
  const stored: CalEvent | undefined = occ?.eventId ? snap.events.find((e) => e.id === occ.eventId) : undefined;
  const isSeries = occ && (occ.source === 'class' || occ.source === 'routine');
  const isBuiltInHoliday = occ?.source === 'holiday';
  const [editing, setEditing] = useState(target.kind === 'new' || (!!occ && !isSeries && !isBuiltInHoliday));

  const base: Partial<CalEvent> =
    target.kind === 'new'
      ? {
          title: '',
          calendar: target.calendar ?? 'personal',
          date: target.date,
          start_min: target.start_min ?? 9 * 60,
          end_min: (target.start_min ?? 9 * 60) + 60,
        }
      : {
          title: occ!.title,
          calendar: occ!.calendar,
          date: occ!.date,
          start_min: occ!.start_min,
          end_min: occ!.end_min,
          end_date: stored?.end_date ?? null,
          location: occ!.location ?? '',
          notes: occ!.notes ?? '',
          course_id: occ!.course_id ?? null,
          area_id: occ!.area_id ?? null,
        };
  const [f, setF] = useState(base);
  // Review sessions before it: auto (from the name), exam, quiz or none. Stored as the "Review:" task.
  type Review = 'auto' | 'exam' | 'quiz' | 'none';
  const [newEventId] = useState(() => newId());
  const idForEvent = stored?.id ?? newEventId;
  const reviewTask = snap.tasks.find((t) => t.id === examPrepId(idForEvent));
  const deletedReview = !reviewTask && (snap.deletedTaskIds ?? []).includes(examPrepId(idForEvent));
  const [review, setReview] = useState<Review>(reviewTask ? (reviewTask.type === 'quiz' ? 'quiz' : 'exam') : deletedReview ? 'none' : 'auto');
  const autoKind = examKindFromTitle(f.title ?? '');
  const allDay = f.start_min == null;
  const set = (p: Partial<CalEvent>) => setF((x) => ({ ...x, ...p }));

  async function saveIt() {
    if (!f.title?.trim()) {
      toast('Give it a name first');
      return;
    }
    if (!allDay && (f.end_min ?? 0) <= (f.start_min ?? 0)) {
      toast('End time must be after the start');
      return;
    }
    const fields = {
      title: f.title.trim(),
      calendar: f.calendar!,
      date: f.date!,
      end_date: allDay && f.end_date && f.end_date > f.date! ? f.end_date : null,
      start_min: allDay ? null : f.start_min,
      end_min: allDay ? null : f.end_min,
      location: f.location || null,
      notes: f.notes || null,
      course_id: f.course_id || null,
      area_id: f.area_id || null,
    };
    if (target.kind === 'new') {
      await save('events', { id: idForEvent, source: 'manual', ...fields } as CalEvent);
      toast('Added');
    } else if (isSeries) {
      // Change just this occurrence.
      const key = occ!.key;
      await save('events', {
        id: idForEvent, source: 'override', source_key: key, cancelled: false, ...fields,
      } as CalEvent);
      toast('Changed for this day only');
    } else if (stored) {
      await patch('events', stored.id, fields);
      toast('Saved');
    }
    await saveReview(fields);
    onClose();
  }

  /** Exam or quiz picked: make (or update) its "Review:" task. None: remove it, and the name won't bring it back. */
  async function saveReview(fields: Pick<CalEvent, 'title' | 'date' | 'start_min' | 'course_id' | 'area_id'>) {
    const id = examPrepId(idForEvent);
    if (review === 'exam' || review === 'quiz') {
      const old = snap.tasks.find((t) => t.id === id);
      await save('tasks', {
        ...(old ?? { status: 'todo', notes: 'Made from the calendar event. Change the estimate for more or less review time.' }),
        id, deleted: false, title: `Review: ${fields.title}`, type: review, course_id: fields.course_id ?? null,
        area_id: fields.area_id ?? null, due_date: fields.date, due_min: fields.start_min ?? null,
      } as Task);
    } else if (review === 'none' && !deletedReview) {
      // A deleted placeholder is what tells the planner "no reviews for this one".
      if (!reviewTask) await save('tasks', { id, title: `Review: ${fields.title}`, type: 'exam', status: 'todo', due_date: fields.date } as Task);
      await remove('tasks', id);
    } else if (reviewTask) {
      // Auto: keep the review task in step with the event.
      await patch('tasks', id, { title: `Review: ${fields.title}`, due_date: fields.date, due_min: fields.start_min ?? null });
    }
  }

  async function skipThis() {
    await save('events', {
      id: stored?.id ?? newId(), source: 'override', source_key: occ!.key, cancelled: true,
      title: occ!.title, calendar: occ!.calendar, date: occ!.date,
    } as CalEvent);
    toast('Skipped for this day');
    onClose();
  }

  async function restore() {
    if (stored) await remove('events', stored.id);
    toast('Back to normal');
    onClose();
  }

  async function del() {
    if (stored) await remove('events', stored.id);
    // Its review sessions go with it.
    if (reviewTask && reviewTask.status !== 'done') await remove('tasks', reviewTask.id);
    toast('Deleted');
    onClose();
  }

  const task = occ?.task_id ? snap.tasks.find((t) => t.id === occ.task_id) : undefined;
  const course = occ?.course_id ? snap.courses.find((c) => c.id === occ.course_id) : undefined;

  if (!editing && occ) {
    return (
      <Sheet title={occ.title} onClose={onClose}
        footer={
          <>
            {isSeries && <button className="btn" onClick={() => setEditing(true)}><Icon name="edit" size={16} />Change this day</button>}
            {isSeries && !stored && <button className="btn" onClick={skipThis}><Icon name="skip" size={16} />Skip this day</button>}
            {isSeries && stored && <button className="btn" onClick={restore}>Undo change</button>}
            <span className="spacer" />
            {isSeries && (
              <button className="btn ghost" onClick={() => onGoSetup(occ.source === 'class' ? 'courses' : 'routines')}>
                Edit every week
              </button>
            )}
          </>
        }>
        <div className="row">
          <span className={`pill ${calClass(occ.calendar)}`}><span className="dot" />{CAL_LABEL[occ.calendar]}</span>
          {course && <span className="chip">{course.code}</span>}
        </div>
        <div>
          <div style={{ fontWeight: 600 }}>{fmtDay(occ.date, { long: true })}</div>
          <div className="muted">
            {occ.start_min == null ? 'All day' : `${fmtTime(occ.start_min)} – ${fmtTime(occ.end_min!)}`}
            {occ.location ? ` · ${occ.location}` : ''}
          </div>
        </div>
        {occ.notes && <div className="card soft small" style={{ whiteSpace: 'pre-wrap' }}>{occ.notes}</div>}
        {isBuiltInHoliday && <div className="muted small">Built-in holiday. Classes are skipped on campus holidays.</div>}
        {isSeries && (
          <div className="muted small">
            This repeats every week from your {occ.source === 'class' ? 'course schedule' : 'routines'}. Changes here
            affect only {fmtDay(occ.date)}.
          </div>
        )}
        {task && (
          <button className="btn" onClick={() => onOpenTask(task.id)}>Open task: {task.title}</button>
        )}
      </Sheet>
    );
  }

  const isPlanner = stored?.source === 'planner';
  return (
    <Sheet
      title={target.kind === 'new' ? 'New event' : isSeries ? `Change ${fmtDay(occ!.date)} only` : 'Edit event'}
      onClose={onClose}
      footer={
        <>
          {stored && !isSeries && (
            <button className="btn danger ghost" onClick={del}><Icon name="trash" size={16} />Delete</button>
          )}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={saveIt}>Save</button>
        </>
      }>
      {isPlanner && (
        <div className="row card soft">
          <Check on={!!stored?.done} onClick={async () => {
            await patch('events', stored!.id, { done: !stored!.done });
            onClose();
          }} round />
          <div className="grow small">
            Work block{task ? <> for <b>{task.title}</b></> : ''}
            {stored?.actual_min != null && <span className="muted"> · {fmtDuration(stored.actual_min)} worked</span>}
          </div>
          {stored && !stored.done && stored.calendar === 'work' && <TimerButton eventId={stored.id} taskId={stored.task_id} title={stored.title} />}
          {task && <button className="btn sm" onClick={() => onOpenTask(task.id)}>Task</button>}
        </div>
      )}
      {isPlanner && stored?.notes && <div className="card soft small" style={{ whiteSpace: 'pre-wrap' }}>{stored.notes}</div>}
      <div className="fields">
        <Field label="Name" wide>
          <input type="text" value={f.title ?? ''} autoFocus={target.kind === 'new'}
            onChange={(e) => set({ title: e.target.value })} placeholder="What's happening?" />
        </Field>
        <Field label="Calendar">
          <select value={f.calendar} onChange={(e) => set({ calendar: e.target.value as CalendarKind })}>
            {EDITABLE_CALS.map((c) => <option key={c} value={c}>{CAL_LABEL[c]}</option>)}
          </select>
        </Field>
        <Field label="Date">
          <input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} />
        </Field>
        <Field label="All day">
          <select value={allDay ? 'yes' : 'no'} onChange={(e) =>
            set(e.target.value === 'yes' ? { start_min: null, end_min: null } : { start_min: 9 * 60, end_min: 10 * 60 })}>
            <option value="no">No, at a time</option>
            <option value="yes">Yes</option>
          </select>
        </Field>
        {allDay ? (
          <Field label="Last day (optional)">
            <input type="date" value={f.end_date ?? ''} min={f.date} onChange={(e) => set({ end_date: e.target.value || null })} />
          </Field>
        ) : (
          <>
            <Field label="Starts">
              <ClockInput value={f.start_min ?? 540}
                onChange={(st) => {
                  if (st == null) return;
                  const dur = (f.end_min ?? 0) - (f.start_min ?? 0);
                  set({ start_min: st, end_min: st + (dur > 0 ? dur : 60) });
                }} />
            </Field>
            <Field label="Ends">
              <ClockInput value={f.end_min ?? 600}
                onChange={(en) => {
                  if (en != null) set({ end_min: en });
                }} />
            </Field>
          </>
        )}
        <Field label="Location">
          <input type="text" value={f.location ?? ''} onChange={(e) => set({ location: e.target.value })} />
        </Field>
        <Field label="Course">
          <select value={f.course_id ?? ''} onChange={(e) => set({ course_id: e.target.value || null })}>
            <option value="">None</option>
            {snap.courses.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
          </select>
        </Field>
        <Field label="Area">
          <select value={f.area_id ?? ''} onChange={(e) => set({ area_id: e.target.value || null })}>
            <option value="">None</option>
            {snap.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        <Field label="Review sessions before it"
          hint={review === 'auto' ? (autoKind ? `From the name: ${autoKind === 'quiz' ? 'quiz, 2 × 1 h' : 'exam, 4–5 h in 3 sessions'}` : 'From the name: none (name says exam, midterm, final, test or quiz to get them)') : review === 'exam' ? '4–5 h in 3 sessions, the last the day before' : review === 'quiz' ? '2 one-hour sessions, the last the day before' : 'No review planned'}>
          <select value={review} onChange={(e) => setReview(e.target.value as Review)}>
            <option value="auto">Auto (from the name)</option>
            <option value="exam">Exam, midterm or final</option>
            <option value="quiz">Quiz</option>
            <option value="none">None</option>
          </select>
        </Field>
        <Field label="Notes" wide>
          <textarea value={f.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
      </div>
      {f.calendar === 'key' && (
        <div className="muted small">Key dates show on every view and are never moved by the planner.</div>
      )}
    </Sheet>
  );
}
