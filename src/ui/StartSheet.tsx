import { useMemo, useState } from 'react';
import { addDays, fmtDay, weekday } from '../core/dates';
import type { Snapshot } from '../core/recurrence';
import { defaultEnd, instantiate } from '../core/templates';
import type { Commitment, ISODate } from '../core/types';
import { save } from '../lib/repo';
import { undoable } from '../lib/undo';
import { Field, Sheet, useToast } from './common';

/** The Monday on or after a date (Guardian topics come out on Mondays). */
const nextMonday = (d: ISODate) => {
  let x = d;
  while (weekday(x) !== 'Mon') x = addDays(x, 1);
  return x;
};

/** Start a piece from a project's template: every step becomes a dated task. */
export function StartSheet({ snap, today, projectId, onClose }: {
  snap: Snapshot; today: ISODate; projectId?: string; onClose: () => void;
}) {
  const toast = useToast();
  const options = snap.commitments.filter((c) => !c.deleted && (c.template?.length ?? 0) > 0);
  const [pid, setPid] = useState(projectId ?? options[0]?.id ?? '');
  const project = options.find((c) => c.id === pid) as Commitment | undefined;
  const isGuardian = !!project && /guardian/i.test(project.name);
  const [topic, setTopic] = useState('');
  const [start, setStart] = useState<ISODate>(() => (isGuardian ? nextMonday(today) : today));
  const steps = project?.template ?? [];
  const [end, setEnd] = useState<ISODate>(() => defaultEnd(steps, start));
  const repeats = steps.some((s) => s.repeat_weekly_until_end);

  const pick = (id: string) => {
    setPid(id);
    const p = options.find((c) => c.id === id);
    const st = p && /guardian/i.test(p.name) ? nextMonday(today) : today;
    setStart(st);
    setEnd(defaultEnd(p?.template ?? [], st));
  };
  const changeStart = (d: ISODate) => {
    setStart(d);
    setEnd(defaultEnd(steps, d));
  };

  const preview = useMemo(
    () => (project ? instantiate(project, steps, start, { topic, end, idFn: () => Math.random().toString(36).slice(2) }) : []),
    [project, steps, start, topic, end],
  );

  async function create() {
    if (!project) return;
    const tasks = instantiate(project, steps, start, { topic, end });
    await undoable(`Started ${project.name}${topic.trim() ? `: ${topic.trim()}` : ''}`, () => save('tasks', tasks));
    toast(`${tasks.length} tasks added. Tonight's plan will fit them in.`);
    onClose();
  }

  if (!options.length) {
    return (
      <Sheet title="Start from a template" onClose={onClose}>
        <div className="small muted">No project has a template yet. Add steps to one in Setup › Projects.</div>
      </Sheet>
    );
  }

  return (
    <Sheet title="Start from a template" onClose={onClose} footer={
      <>
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!project} onClick={() => void create()}>Add {preview.length} tasks</button>
      </>
    }>
      <div className="fields">
        <Field label="Project">
          <select value={pid} onChange={(e) => pick(e.target.value)}>
            {options.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Topic (optional)" hint="Added to each task's name">
          <input type="text" value={topic} placeholder="e.g. Rent increases near campus" onChange={(e) => setTopic(e.target.value)} autoFocus />
        </Field>
        <Field label="Starts" hint={isGuardian ? 'The Monday the topic comes out' : undefined}>
          <input type="date" value={start} onChange={(e) => e.target.value && changeStart(e.target.value)} />
        </Field>
        <Field label={repeats ? 'Published / done by' : 'Done by'} hint={repeats ? 'Weekly steps repeat until then' : undefined}>
          <input type="date" value={end} onChange={(e) => e.target.value && setEnd(e.target.value)} />
        </Field>
      </div>
      <div className="col" style={{ gap: 2 }}>
        <span className="small muted" style={{ fontWeight: 600 }}>These tasks will be added</span>
        {preview.map((t) => (
          <div key={t.id} className="row small" style={{ gap: 8 }}>
            <span className="grow">{t.title.replace(`${project?.name}: `, '')}{t.main_push ? <span className="faint"> · main push</span> : null}{t.urgent ? <span className="faint"> · right away</span> : null}</span>
            <span className="muted" style={{ whiteSpace: 'nowrap' }}>{Math.round(((t.est_min ?? 0) / 60) * 100) / 100}h · due {fmtDay(t.due_date!)}</span>
          </div>
        ))}
      </div>
      <div className="tiny faint">
        Each step waits for the one before. Main-push steps pause projects set to pause in article weeks. Change the steps
        in Setup › Projects › {project?.name ?? 'the project'}; you can also edit or delete any task after.
      </div>
    </Sheet>
  );
}
