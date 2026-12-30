import { useMemo, useRef, useState } from 'react';
import { addDays, daysBetween, fmtDay, fmtDuration, fmtTime, relDay, fmtDue } from '../core/dates';
import { withDefaults } from '../core/defaults';
import { classify, estimateTotal, learnedMultipliers, suggestDifficulty } from '../core/estimate';
import { newId } from '../core/ids';
import { parsedToTask, parseQuickAdd } from '../core/quickadd';
import type { Snapshot } from '../core/recurrence';
import type { ISODate, Task, Took } from '../core/types';
import { save } from '../lib/repo';
import { SETTINGS_ID } from '../lib/seed';
import { taskQueue, type QueueEntry, type QueueGroup } from '../core/queue';
import { useOutline } from './useOutline';
import { StartSheet } from './StartSheet';
import { runPlanner } from '../lib/autoplan';
import { syncNow } from '../lib/sync';
import { undoable } from '../lib/undo';
import { Field, Icon, Seg, Sheet, Tagged, TYPE_LABEL, useIdColors, useToast } from './common';
import { isTouch, SwipeRow, TopBar } from './shell';
import { useFilter, type Filter } from './CalendarView';
import { blankTask, setDone } from './TaskSheet';

interface Props {
  snap: Snapshot;
  now: { date: ISODate; minute: number };
  onOpenTask: (t: Task, isNew?: boolean) => void;
}

export function TasksView({ snap, now, onOpenTask }: Props) {
  const ids = useIdColors();
  const [filter, setFilter] = useState<Filter>('all');
  const [showDone, setShowDone] = useState(false);
  const [syllabus, setSyllabus] = useState(false);
  const [justDone, setJustDone] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const pass = useFilter(snap);
  const touch = useMemo(isTouch, []);
  const s = withDefaults(snap.settings?.data);
  const courses = useMemo(() => new Map(snap.courses.map((c) => [c.id, c])), [snap.courses]);
  const learned = useMemo(() => learnedMultipliers(snap.tasks), [snap.tasks]);

  const visible = snap.tasks.filter((t) => pass(filter, t));
  // A task you just ticked stays in place so you can say how long it took.
  const open = visible.filter((t) => t.status !== 'done' || t.id === justDone);
  const sort = s.taskSort;
  const setSort = (v: 'priority' | 'due') => save('settings', { id: SETTINGS_ID, data: { ...s, taskSort: v } });

  // Priority: the order the planner would get to them (today's plan, then the outline).
  const outline = useOutline(snap, now, sort === 'priority' && s.outlineWeeks ? addDays(now.date, s.outlineWeeks * 7) : null);
  const queue = useMemo(
    () => taskQueue(snap, now, sort === 'priority' ? outline : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sort, snap, outline, now.date, Math.floor(now.minute / 15)],
  );
  const lastQueue = useRef<QueueEntry[]>([]);
  let shownQueue = queue.filter((q) => pass(filter, q.task));
  if (justDone && !shownQueue.some((q) => q.task.id === justDone)) {
    const i = lastQueue.current.findIndex((q) => q.task.id === justDone);
    const t = snap.tasks.find((x) => x.id === justDone);
    if (i >= 0 && t) shownQueue = [...shownQueue.slice(0, i), { ...lastQueue.current[i], task: t }, ...shownQueue.slice(i)];
  }
  if (!justDone) lastQueue.current = shownQueue;
  const nextOf = new Map(shownQueue.map((q) => [q.task.id, q]));
  // Due before they'd get any time: usually added after today's plan was made.
  const todayOver = now.minute >= s.hardEnd - s.minBlockMin;
  const late = queue.filter((q) => q.late && q.task.due_date! >= now.date);
  const [confirmReplan, setConfirmReplan] = useState(false);
  async function replanToday() {
    setConfirmReplan(false);
    await undoable('Re-planned today', () => runPlanner(now.date));
    void syncNow();
  }

  const weekEnd = addDays(now.date, 6);
  const PRIORITY_TITLES: Record<QueueGroup, string> = {
    today: 'In today\'s plan', next: 'Up next', later: 'Later', undated: 'No due date',
  };
  // Past their due date: always first, whatever the order (they stay planned until done or deleted).
  const isLate = (t: Task) => t.status !== 'done' && !!t.due_date && t.due_date < now.date && !['exam', 'midterm', 'quiz'].includes(classify(t));
  // "Do next" tasks: first, in the order you marked them.
  const isNext = (t: Task) => t.status !== 'done' && t.next_rank != null;
  const nextTasks = open.filter(isNext).sort((a, b) => a.next_rank! - b.next_rank!);
  const lateTasks = open.filter((t) => isLate(t) && !isNext(t)).sort((a, b) => a.due_date!.localeCompare(b.due_date!));
  const groups: { title: string; tasks: Task[] }[] = sort === 'priority'
    ? [{ title: 'Do next', tasks: nextTasks }, { title: 'Late', tasks: lateTasks }, ...(['today', 'next', 'later', 'undated'] as QueueGroup[]).map((g) => ({
      title: PRIORITY_TITLES[g], tasks: shownQueue.filter((q) => q.group === g && !isLate(q.task) && !isNext(q.task)).map((q) => q.task),
    }))]
    : [
      { title: 'Do next', tasks: nextTasks },
      { title: 'Late', tasks: lateTasks },
      { title: 'Next 7 days', tasks: open.filter((t) => !isNext(t) && t.due_date && t.due_date >= now.date && t.due_date <= weekEnd) },
      { title: 'Later', tasks: open.filter((t) => !isNext(t) && t.due_date && t.due_date > weekEnd) },
      { title: 'No due date', tasks: open.filter((t) => !isNext(t) && !t.due_date) },
    ];
  if (sort === 'due') {
    for (const g of groups) {
      g.tasks.sort((a, b) => (a.due_date ?? '9').localeCompare(b.due_date ?? '9') || (a.due_min ?? s.defaultDueMin) - (b.due_min ?? s.defaultDueMin));
    }
  }
  const done = visible
    .filter((t) => t.status === 'done')
    .sort((a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? ''))
    .slice(0, 40);

  const row = (t: Task) => {
    const est = estimateTotal(t, s, courses, learned);
    const dd = t.due_date ? daysBetween(now.date, t.due_date) : null;
    const dueCls = dd == null ? '' : dd < 0 ? 'late' : dd <= 1 ? 'soon' : '';
    const idc = ids.colorOf({ course_id: t.course_id });
    const q = sort === 'priority' && t.status !== 'done' ? nextOf.get(t.id) : undefined;
    const slot = q?.next
      ? `${q.next.projected ? '≈ ' : ''}${relDay(q.next.date, now.date)} ${fmtTime(q.next.start_min, true)}`
      : sort === 'due' && t.do_date && t.status !== 'done' && t.do_date >= now.date ? relDay(t.do_date, now.date) : null;
    return (
      <SwipeRow key={t.id} className={`trow${t.status === 'done' ? ' done' : ''}${idc ? ` tint id-${idc}` : ''}`} done={t.status === 'done'} check={!touch}
        onOpen={() => onOpenTask(t)}
        onDone={async () => {
          const d = t.status !== 'done';
          await setDone(t, d);
          setJustDone(d ? t.id : null);
        }}>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="title ellipsis"><Tagged title={t.title} color={idc} />{t.urgent ? ' !' : ''}</div>
          <div className="sub">
            {t.due_date && <span className={`due ${dueCls}`}>{fmtDue(t.due_date, t.due_min, now.date, s.defaultDueMin)}</span>}
            {t.status !== 'done' && <span>{t.due_date ? ' · ' : ''}{fmtDuration(est.minutes)}</span>}
            {slot && <span className={q?.late ? 'due late' : ''}> · {slot}</span>}
          </div>
          {justDone === t.id && t.status === 'done' && (
            <div className="row wrap" style={{ marginTop: 6, gap: 4 }} onClick={(e) => e.stopPropagation()}>
              <span className="tiny faint">Took</span>
              {(['less', 'expected', 'more'] as Took[]).map((k) => (
                <button key={k} className={`chip click${t.took === k ? ' on' : ''}`} onClick={async () => {
                  await setDone(t, true, k);
                  setJustDone(null);
                }}>{k === 'expected' ? 'About right' : k === 'less' ? 'Less' : 'More'}</button>
              ))}
            </div>
          )}
        </div>
      </SwipeRow>
    );
  };

  const FILTER_LABEL: Record<Filter, string> = { all: 'Everything', school: 'School', personal: 'Personal' };
  return (
    <div className="page-inner">
      <TopBar title="Tasks" sub={filter === 'all' ? undefined : FILTER_LABEL[filter]} actions={[
        ...(['all', 'school', 'personal'] as Filter[]).filter((f) => f !== filter).map((f) => ({ label: `Show ${FILTER_LABEL[f].toLowerCase()}`, onClick: () => setFilter(f) })),
        { label: sort === 'priority' ? 'Order by due date' : 'Order by priority', onClick: () => void setSort(sort === 'priority' ? 'due' : 'priority'), divider: true },
        { label: showDone ? 'Hide done' : `Show done (${done.length})`, onClick: () => setShowDone(!showDone) },
        { label: 'Add from a syllabus', onClick: () => setSyllabus(true), divider: true },
        { label: 'Start a piece…', onClick: () => setStarting(true) },
        { label: 'New task (full form)', onClick: () => onOpenTask(blankTask(), true) },
      ]} />

      {late.length > 0 && !todayOver && (
        <button className="warn-line" onClick={() => setConfirmReplan(true)}>
          <Icon name="warn" size={15} />
          <span className="grow ellipsis">{late.length === 1 ? `${late[0].task.title} won't get time before it's due` : `${late.length} tasks won't get time before they're due`}</span>
          <Icon name="right" size={15} />
        </button>
      )}

      {groups.map((g) => g.tasks.length > 0 && (
        <section key={g.title} className={`sec${g.title === 'Late' ? ' late' : ''}`}>
          <h4>{g.title}</h4>
          {g.tasks.map(row)}
        </section>
      ))}
      {open.length === 0 && <div className="faint small" style={{ padding: '16px 0' }}>No open tasks.</div>}
      {showDone && done.length > 0 && (
        <section className="sec">
          <h4>Done</h4>
          {done.map(row)}
        </section>
      )}
      {confirmReplan && (
        <Sheet title="Re-plan the rest of today?" onClose={() => setConfirmReplan(false)} footer={
          <>
            <span className="spacer" />
            <button className="btn" onClick={() => setConfirmReplan(false)}>Cancel</button>
            <button className="btn primary" onClick={() => void replanToday()}>Re-plan</button>
          </>
        }>
          <div className="small">{late.map((q) => q.task.title).join(', ')} {late.length === 1 ? 'was' : 'were'} added after today's plan was made.</div>
        </Sheet>
      )}

      {starting && <StartSheet snap={snap} today={now.date} onClose={() => setStarting(false)} />}
      {syllabus && <SyllabusSheet snap={snap} today={now.date} onClose={() => setSyllabus(false)} />}
    </div>
  );
}

function SyllabusSheet({ snap, today, onClose }: { snap: Snapshot; today: ISODate; onClose: () => void }) {
  const toast = useToast();
  const [courseId, setCourseId] = useState(snap.courses[0]?.id ?? '');
  const [text, setText] = useState('');
  const [diff, setDiff] = useState<Task['difficulty']>(null);
  const rememberOn = withDefaults(snap.settings?.data).rememberDifficulty;
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const parsed = lines
    .map((l) => parseQuickAdd(l, { today, courses: snap.courses, areas: snap.areas, defaultCourseId: courseId || null }))
    .map((p) => ({
      ...p,
      // Typed d1–d5, then the difficulty picked above, then what you usually give this kind of task.
      difficulty: p.difficulty ?? diff ?? (rememberOn ? suggestDifficulty(snap.tasks, { id: '', course_id: p.course_id ?? null, type: p.type }) : null),
    }));
  const unrated = parsed.filter((p) => !p.difficulty).length;

  async function addAll() {
    if (unrated) {
      toast('Pick a difficulty for lines without d1–d5');
      return;
    }
    await save('tasks', parsed.map((p) => parsedToTask(p, newId())));
    toast(`Added ${parsed.length} tasks`);
    onClose();
  }

  return (
    <Sheet title="Add from a syllabus" onClose={onClose} wide
      footer={
        <>
          <span className="small muted grow">
            {[
              parsed.filter((p) => !p.due_date).length > 0 && `${parsed.filter((p) => !p.due_date).length} without a due date`,
              unrated > 0 && `${unrated} need a difficulty`,
            ].filter(Boolean).join(' · ')}
          </span>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!parsed.length} onClick={addAll}>Add {parsed.length || ''} tasks</button>
        </>
      }>
      <div className="fields">
        <Field label="Course">
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">No course</option>
            {snap.courses.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
          </select>
        </Field>
        <Field label="Difficulty" hint="For lines without d1–d5">
          <Seg<string> value={String(diff ?? '')} onChange={(v) => setDiff(Number(v) as Task['difficulty'])}
            options={['1', '2', '3', '4', '5'].map((d) => ({ value: d, label: d }))} />
        </Field>
      </div>
      <Field label="One task per line" hint="e.g. “1/12 Reading: Smith ch 1-2 40p d2” or “Essay 1 due 1/22 M d4 dr3” or “Midterm 2/9 9:30am d5”">
        <textarea rows={9} value={text} onChange={(e) => setText(e.target.value)}
          placeholder={'1/7 Reading ch 1 30p\n1/12 Problem set 1\nEssay 1 due 1/22 M\nMidterm 2/9 9:30am\nFinal paper due 3/12 XL 8p'} />
      </Field>
      {parsed.length > 0 && (
        <div className="list">
          {parsed.map((p, i) => (
            <div key={i} className="item small">
              <span className="grow ellipsis"><b>{p.title}</b> <span className="faint">{TYPE_LABEL[p.type]}</span></span>
              <span className={p.due_date ? '' : 'faint'}>{p.due_date ? fmtDay(p.due_date) : 'no date'}</span>
              {p.size && <span className="chip">{p.size}</span>}
              {p.difficulty ? <span className="chip">d{p.difficulty}</span> : <span className="chip faint">d?</span>}
              {p.dread && p.dread > 1 && <span className="chip">dr{p.dread}</span>}
              {p.pages && <span className="chip">{p.pages}p</span>}
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}
