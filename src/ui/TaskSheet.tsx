import { useMemo, useState } from 'react';
import { fmtDay, fmtDuration, fmtTime, toHHMM } from '../core/dates';
import { withDefaults } from '../core/defaults';
import { estimateTotal, KIND_LABEL, learnedMultipliers, sizeOf, suggestDifficulty } from '../core/estimate';
import { newId } from '../core/ids';
import { isFlexible, nextRankAfter } from '../core/planner';
import type { Snapshot } from '../core/recurrence';
import type { ISODate, Size, Task, TaskType, Took } from '../core/types';
import { patch, remove, save } from '../lib/repo';
import { Check, ClockInput, Field, Icon, Seg, Sheet, TYPE_LABEL, useToast } from './common';

export function blankTask(p: Partial<Task> = {}): Task {
  return { id: newId(), title: '', type: 'assignment', due_date: null, status: 'todo', ...p };
}

export async function setDone(task: Task, done: boolean, took?: Took | null) {
  await patch('tasks', task.id, {
    status: done ? 'done' : 'todo',
    done_at: done ? new Date().toISOString() : null,
    took: done ? took ?? task.took ?? null : null,
  });
}

export function TaskSheet({ task, snap, onClose, isNew }: {
  task: Task; snap: Snapshot; onClose: () => void; isNew?: boolean;
}) {
  const toast = useToast();
  const [t, setT] = useState<Task>(task);
  const usual = withDefaults(snap.settings?.data).rememberDifficulty
    ? suggestDifficulty(snap.tasks, { id: t.id, course_id: t.course_id ?? null, type: t.type })
    : null;
  const set = (p: Partial<Task>) => setT((x) => ({ ...x, ...p }));
  const s = withDefaults(snap.settings?.data);
  const flexibleByDefault = isFlexible(
    { ...t, deadline: null },
    new Map(snap.areas.map((a) => [a.id, a])),
    new Map(snap.commitments.map((p) => [p.id, p])),
  );
  const courses = useMemo(() => new Map(snap.courses.map((c) => [c.id, c])), [snap.courses]);
  const learned = useMemo(() => learnedMultipliers(snap.tasks), [snap.tasks]);
  const est = estimateTotal(t, s, courses, learned);
  const courseCode = (id?: string | null) => (id && courses.get(id) ? `${courses.get(id)!.code}: ` : '');
  const blocks = snap.events
    .filter((e) => e.source === 'planner' && e.task_id === t.id)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.start_min ?? 0) - (b.start_min ?? 0));
  const doneMin = blocks.filter((b) => b.done).reduce((a, b) => a + (b.end_min! - b.start_min!), 0);

  async function saveIt() {
    if (!t.title.trim()) {
      toast('Give the task a name');
      return;
    }
    if (!t.difficulty) {
      toast('Rate how hard it is (1–5)');
      return;
    }
    const row: Task = { ...t, title: t.title.trim() };
    if (!row.area_id && row.course_id) {
      row.area_id = courses.get(row.course_id)?.area_id ?? snap.areas.find((a) => a.kind === 'school')?.id ?? null;
    }
    await save('tasks', row);
    toast(isNew ? 'Task added' : 'Saved');
    onClose();
  }

  const sizes: (Size | '')[] = ['', 'S', 'M', 'L', 'XL'];
  return (
    <Sheet title={isNew ? 'New task' : 'Task'} onClose={onClose} wide
      footer={
        <>
          {!isNew && (
            <button className="btn danger ghost" onClick={async () => {
              await remove('tasks', t.id);
              toast('Task deleted');
              onClose();
            }}><Icon name="trash" size={16} />Delete</button>
          )}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={saveIt}>{isNew ? 'Add task' : 'Save'}</button>
        </>
      }>
      <div className="row">
        <Check on={t.status === 'done'} onClick={() =>
          set({ status: t.status === 'done' ? 'todo' : 'done', done_at: t.status === 'done' ? null : new Date().toISOString() })} />
        <input type="text" value={t.title} autoFocus={isNew} placeholder="e.g. Essay 3: response to Mill"
          onChange={(e) => set({ title: e.target.value })} style={{ fontWeight: 600 }} />
      </div>

      {t.status === 'done' && (
        <div className="card soft col">
          <div className="small" style={{ fontWeight: 600 }}>How long did it take compared to the plan?</div>
          <Seg<Took | ''> value={t.took ?? ''} onChange={(v) => set({ took: v || null })}
            options={[{ value: 'less', label: 'Less' }, { value: 'expected', label: 'About right' }, { value: 'more', label: 'More' }]} />
        </div>
      )}

      <div className="fields">
        <Field label="Course">
          <select value={t.course_id ?? ''} onChange={(e) => set({ course_id: e.target.value || null })}>
            <option value="">None</option>
            {snap.courses.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
          </select>
        </Field>
        <Field label="Due date">
          <input type="date" value={t.due_date ?? ''} onChange={(e) => set({ due_date: (e.target.value || null) as ISODate | null })} />
        </Field>
      </div>

      <div className="col" style={{ gap: 4 }}>
            <span className="small muted" style={{ fontWeight: 600 }}>
              Difficulty{!t.difficulty && <span style={{ color: 'var(--red, #d33)' }}> · required</span>}
              {!t.difficulty && usual && (
                <button type="button" className="chip click on" style={{ marginLeft: 6 }} onClick={() => set({ difficulty: usual })}>
                  Use your usual: {usual}
                </button>
              )}
            </span>
            <Seg<string> value={String(t.difficulty ?? '')} onChange={(v) => set({ difficulty: Number(v) as Task['difficulty'] })}
              options={['1', '2', '3', '4', '5'].map((d) => ({ value: d, label: d }))} />
      </div>

      <details className="adv">
        <summary>More</summary>
      <div className="fields" style={{ marginTop: 8 }}>
        <Field label="Type" hint="Exams/quizzes: spaced reviews · long papers: split into stages">
          <select value={t.type} onChange={(e) => set({ type: e.target.value as TaskType })}>
            {(Object.keys(TYPE_LABEL) as TaskType[]).map((k) => <option key={k} value={k}>{TYPE_LABEL[k]}</option>)}
          </select>
        </Field>
        <Field label="Area">
          <select value={t.area_id ?? ''} onChange={(e) => set({ area_id: e.target.value || null })}>
            <option value="">{t.course_id ? 'From course' : 'None'}</option>
            {snap.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        <Field label="Due time (optional)" hint={`Blank = ${fmtTime(s.defaultDueMin, true)} that day`}>
          <ClockInput value={t.due_min ?? null} allowEmpty placeholder={`${toHHMM(s.defaultDueMin)} (blank)`}
            onChange={(m) => set({ due_min: m })} />
        </Field>
        <Field label="Don't start before" hint="Optional">
          <input type="date" value={t.start_date ?? ''} onChange={(e) => set({ start_date: e.target.value || null })} />
        </Field>
      </div>
      <div className="col" style={{ gap: 12, marginTop: 12 }}>
        <div className="row wrap" style={{ gap: 16 }}>
          <div className="col" style={{ gap: 4 }}>
            <span className="small muted" style={{ fontWeight: 600 }}>Size</span>
            <Seg<Size | ''> value={t.size ?? ''} onChange={(v) => set({ size: v || null })}
              options={sizes.map((z) => ({ value: z, label: z || 'Auto' }))} />
          </div>
          <div className="col" style={{ gap: 4 }}>
            <span className="small muted" style={{ fontWeight: 600 }}>Dread</span>
            <Seg<string> value={String(t.dread ?? 1)} onChange={(v) => set({ dread: Number(v) as Task['dread'] })}
              options={['1', '2', '3', '4', '5'].map((d) => ({ value: d, label: d }))} />
          </div>
        </div>
        <Field label="Project" hint="Its time counts toward the project's weekly minimum">
          <select value={t.project_id ?? ''} onChange={(e) => set({ project_id: e.target.value || null })}>
            <option value="">None</option>
            {snap.commitments.filter((p) => !p.deleted && (p.active || p.id === t.project_id)).map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          {t.project_id && (
            <label className="row tiny" style={{ marginTop: 4 }}>
              <Check on={!!t.main_push} onClick={() => set({ main_push: !t.main_push })} />
              <span>Main push <span className="faint">· pauses projects set to pause that week</span></span>
            </label>
          )}
        </Field>
        <Field label="Do after" hint="Won't be scheduled until this one is finished">
          <select value={t.after_id ?? ''} onChange={(e) => set({ after_id: e.target.value || null })}>
            <option value="">Nothing</option>
            {snap.tasks
              .filter((x) => !x.deleted && x.id !== t.id && (x.status !== 'done' || x.id === t.after_id) && x.after_id !== t.id)
              .sort((a, b) => (a.due_date ?? '9').localeCompare(b.due_date ?? '9'))
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {courseCode(x.course_id)}{x.title}{x.due_date ? ` (due ${fmtDay(x.due_date)})` : ''}
                </option>
              ))}
          </select>
        </Field>
        <div className="fields">
          <Field label="Pages (to read or write)">
            <input type="number" min={0} inputMode="numeric" value={t.pages ?? ''}
              onChange={(e) => set({ pages: e.target.value ? Number(e.target.value) : null })} />
          </Field>
          <Field label="Your estimate (minutes)" hint="Leave blank to let the planner predict">
            <input type="number" min={0} step={15} inputMode="numeric" value={t.est_min ?? ''}
              onChange={(e) => set({ est_min: e.target.value ? Number(e.target.value) : null })} />
          </Field>
          <Field label={`Progress: ${t.progress ?? 0}%`}>
            <input type="range" min={0} max={100} step={10} value={t.progress ?? 0}
              onChange={(e) => set({ progress: Number(e.target.value) || null })} />
          </Field>
        </div>
        <div className="small">
          <b>Planner's estimate: {fmtDuration(est.minutes)}</b>{' '}
          <span className="muted">({KIND_LABEL[est.kind]}, size {sizeOf(t, est.minutes)}): {est.breakdown}</span>
        </div>
        <label className="row small" style={{ fontWeight: 600 }}>
          <Check on={!!t.urgent} onClick={() => set({ urgent: !t.urgent })} />
          Urgent: schedule this before anything else
        </label>
        <div className="fields">
          <Field label="Share of the grade (%)">
            <input type="number" min={0} max={100} inputMode="numeric" value={t.weight ?? ''} placeholder="—"
              onChange={(e) => set({ weight: e.target.value ? Math.max(0, Math.min(100, Number(e.target.value))) : null })} />
          </Field>
        </div>
        <div className="col" style={{ gap: 4 }}>
          <span className="small muted" style={{ fontWeight: 600 }}>Deadline</span>
          <Seg<'' | 'hard' | 'flexible'> value={t.deadline ?? ''} onChange={(v) => set({ deadline: v || null })}
            options={[
              { value: '', label: `Auto · ${flexibleByDefault ? 'flexible' : 'hard'}` },
              { value: 'hard', label: 'Hard' },
              { value: 'flexible', label: 'Flexible' },
            ]} />
        </div>
        <label className="row small">
          <Check on={!!t.one_sitting} onClick={() => set({ one_sitting: !t.one_sitting })} />
          Do it in one sitting
        </label>
        <label className="row small">
          <Check on={t.next_rank != null} onClick={() => set({ next_rank: t.next_rank != null ? null : nextRankAfter(snap.tasks) })} />
          Do next
        </label>
      </div>

      <Field label="Notes" wide>
        <textarea value={t.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} placeholder="Instructions, links, rubric…" />
      </Field>
      </details>

      {blocks.length > 0 && (
        <div>
          <div className="section-title" style={{ marginTop: 0 }}>Work blocks · {fmtDuration(doneMin)} done</div>
          <div className="list">
            {blocks.map((b) => (
              <div key={b.id} className="item small">
                <Check on={!!b.done} round onClick={() => patch('events', b.id, { done: !b.done })} />
                <span className="grow">{fmtDay(b.date)} · {fmtTime(b.start_min!)}–{fmtTime(b.end_min!)}</span>
                <span className="muted">{b.actual_min != null ? `${fmtDuration(b.actual_min)} of ` : ''}{fmtDuration(b.end_min! - b.start_min!)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Sheet>
  );
}
