import { useMemo, useState } from 'react';
import { addDays, daysBetween, fmtDay, fmtDuration, fmtTime, relDay } from '../core/dates';
import { withDefaults } from '../core/defaults';
import { estimateTotal, learnedMultipliers, suggestDifficulty } from '../core/estimate';
import { newId } from '../core/ids';
import { parsedToTask, parseQuickAdd } from '../core/quickadd';
import type { Snapshot } from '../core/recurrence';
import type { ISODate, Task, Took } from '../core/types';
import { save } from '../lib/repo';
import { Check, courseLabel, Field, Icon, Seg, Sheet, Tagged, TYPE_EMOJI, TYPE_LABEL, useIdColors, useToast } from './common';
import { useFilter, type Filter } from './CalendarView';
import { setDone } from './TaskSheet';

interface Props {
  snap: Snapshot;
  now: { date: ISODate; minute: number };
  onOpenTask: (t: Task, isNew?: boolean) => void;
}

export function TasksView({ snap, now, onOpenTask }: Props) {
  const toast = useToast();
  const ids = useIdColors();
  const [text, setText] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [showDone, setShowDone] = useState(false);
  const [syllabus, setSyllabus] = useState(false);
  const [justDone, setJustDone] = useState<string | null>(null);
  const pass = useFilter(snap);
  const s = withDefaults(snap.settings?.data);
  const courses = useMemo(() => new Map(snap.courses.map((c) => [c.id, c])), [snap.courses]);
  const learned = useMemo(() => learnedMultipliers(snap.tasks), [snap.tasks]);

  const raw = text.trim() ? parseQuickAdd(text, { today: now.date, courses: snap.courses, areas: snap.areas }) : null;
  // No d1–d5 typed: use the difficulty you usually give this kind of task, if there's history.
  const usual = raw && !raw.difficulty && s.rememberDifficulty
    ? suggestDifficulty(snap.tasks, { id: '', course_id: raw.course_id ?? null, type: raw.type })
    : null;
  const parsed = raw && usual ? { ...raw, difficulty: usual, chips: [...raw.chips, `difficulty ${usual} (usual)`] } : raw;

  async function quickAdd() {
    if (!parsed) return;
    if (!parsed.difficulty) {
      // Difficulty is required: finish the task in the form.
      onOpenTask(parsedToTask(parsed, newId()), true);
      setText('');
      toast('Rate how hard it is, then add it');
      return;
    }
    await save('tasks', parsedToTask(parsed, newId()));
    setText('');
    toast(`Added: ${parsed.title}${parsed.due_date ? ` · due ${relDay(parsed.due_date, now.date).toLowerCase()}` : ''}`);
  }

  const visible = snap.tasks.filter((t) => pass(filter, t));
  // A task you just ticked stays in place so you can say how long it took.
  const open = visible.filter((t) => t.status !== 'done' || t.id === justDone);
  const weekEnd = addDays(now.date, 6);
  const groups: { title: string; tasks: Task[] }[] = [
    { title: 'Overdue', tasks: open.filter((t) => t.due_date && t.due_date < now.date) },
    { title: 'Next 7 days', tasks: open.filter((t) => t.due_date && t.due_date >= now.date && t.due_date <= weekEnd) },
    { title: 'Later', tasks: open.filter((t) => t.due_date && t.due_date > weekEnd) },
    { title: 'No due date', tasks: open.filter((t) => !t.due_date) },
  ];
  for (const g of groups) {
    g.tasks.sort((a, b) => (a.due_date ?? '9').localeCompare(b.due_date ?? '9') || (a.due_min ?? 0) - (b.due_min ?? 0));
  }
  const done = visible
    .filter((t) => t.status === 'done')
    .sort((a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? ''))
    .slice(0, 40);

  const row = (t: Task) => {
    const est = estimateTotal(t, s, courses, learned);
    const dd = t.due_date ? daysBetween(now.date, t.due_date) : null;
    const dueCls = dd == null ? '' : dd < 0 ? 'late' : dd <= 1 ? 'soon' : '';
    const course = courseLabel(snap.courses, t.course_id);
    const idc = ids.colorOf({ course_id: t.course_id });
    return (
      <div key={t.id} className={`trow${t.status === 'done' ? ' done' : ''}`}>
        <Check on={t.status === 'done'} onClick={async () => {
          const d = t.status !== 'done';
          await setDone(t, d);
          setJustDone(d ? t.id : null);
        }} />
        <button className="grow" style={{ border: 0, background: 'none', padding: 0, textAlign: 'left', minWidth: 0 }}
          onClick={() => onOpenTask(t)}>
          <div className="title">{TYPE_EMOJI[t.type]} <Tagged title={t.title} color={idc} />{t.urgent ? ' ❗' : ''}</div>
          <div className="meta small">
            {course && <span className={`chip${idc ? ` id id-${idc}` : ''}`}>{idc && <span className="cdot" />}{course}</span>}
            {t.due_date && (
              <span className={`due ${dueCls}`}>
                {relDay(t.due_date, now.date)}{t.due_min != null ? ` ${fmtTime(t.due_min, true)}` : ''}
              </span>
            )}
            {t.status !== 'done' && <span className="faint">· {fmtDuration(est.minutes)}{est.source === 'yours' ? '' : ' est.'}</span>}
            {t.size && <span className="faint">· {t.size}</span>}
            {!!t.progress && t.status !== 'done' && (
              <span className="row" style={{ gap: 4 }}><span className="progress"><div style={{ width: `${t.progress}%` }} /></span><span className="faint tiny">{t.progress}%</span></span>
            )}
            {t.do_date && t.status !== 'done' && t.do_date >= now.date && (
              <span className="chip c-work pill" style={{ fontSize: 11 }}>Planned {relDay(t.do_date, now.date).toLowerCase()}</span>
            )}
          </div>
          {justDone === t.id && t.status === 'done' && (
            <div className="row wrap" style={{ marginTop: 6, gap: 4 }} onClick={(e) => e.stopPropagation()}>
              <span className="tiny muted">How long did it take?</span>
              {(['less', 'expected', 'more'] as Took[]).map((k) => (
                <button key={k} className={`chip click${t.took === k ? ' on' : ''}`} onClick={async () => {
                  await setDone(t, true, k);
                  setJustDone(null);
                  toast('Thanks, estimates will adjust');
                }}>{k === 'expected' ? 'About right' : k === 'less' ? 'Less' : 'More'}</button>
              ))}
            </div>
          )}
        </button>
      </div>
    );
  };

  return (
    <div className="page-inner" style={{ maxWidth: 860 }}>
      <div className="page-head">
        <h1 className="grow">Tasks</h1>
        <Seg value={filter} onChange={setFilter}
          options={[{ value: 'all', label: 'Everything' }, { value: 'school', label: 'School' }, { value: 'personal', label: 'Personal' }]} />
        <button className="btn sm" onClick={() => setSyllabus(true)}><Icon name="list" size={16} />From syllabus</button>
      </div>

      <div className="qa">
        <span className="plus"><Icon name="plus" /></span>
        <input type="text" value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && quickAdd()}
          placeholder="ECON 181 essay 3 due fri L d4" aria-label="Quick add a task" enterKeyHint="done" />
      </div>
      {parsed ? (
        <div className="row wrap" style={{ marginTop: 8 }}>
          <span className="small" style={{ fontWeight: 600 }}>{TYPE_EMOJI[parsed.type]} {parsed.title}</span>
          {parsed.chips.map((c) => <span key={c} className="chip">{c.startsWith('due ') ? `due ${fmtDay(c.slice(4))}` : c}</span>)}
          <span className="spacer" />
          <button className="btn sm ghost" onClick={() => {
            onOpenTask(parsedToTask(parsed, newId()), true);
            setText('');
          }}>More details</button>
          <button className="btn sm primary" onClick={quickAdd}>{parsed.difficulty ? 'Add' : 'Rate & add'}</button>
        </div>
      ) : (
        <div className="tiny faint" style={{ marginTop: 6 }}>
          Type a course, what it is, when it's due, and difficulty <span className="kbd">d1</span>–<span className="kbd">d5</span>.
          Optional: dread <span className="kbd">dr1</span>–<span className="kbd">dr5</span>, size <span className="kbd">S M L XL</span>, pages{' '}
          <span className="kbd">40p</span>, your estimate <span className="kbd">2h</span>, <span className="kbd">!</span> for urgent,{' '}
          <span className="kbd">#writing</span>.
        </div>
      )}

      {groups.map((g) => g.tasks.length > 0 && (
        <div key={g.title}>
          <div className="section-title">{g.title} · {g.tasks.length}</div>
          {g.tasks.map(row)}
        </div>
      ))}
      {open.length === 0 && (
        <div className="card soft" style={{ marginTop: 18 }}>
          <b>No open tasks.</b>
          <div className="small muted">Add this quarter's deadlines above, or paste a whole syllabus with “From syllabus”.</div>
        </div>
      )}

      <div className="section-title row">
        <span className="grow">Done</span>
        <button className="btn sm ghost" onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide' : `Show (${done.length})`}</button>
      </div>
      {showDone && done.map(row)}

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
              <span style={{ width: 22 }}>{TYPE_EMOJI[p.type]}</span>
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
