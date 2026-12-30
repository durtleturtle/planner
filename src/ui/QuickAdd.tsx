// The + button's sheet: one line to add a task. "Details" opens the full form;
// "Event" adds a calendar event instead.

import { useState } from 'react';
import { fmtDay, fmtDue } from '../core/dates';
import { withDefaults } from '../core/defaults';
import { suggestDifficulty } from '../core/estimate';
import { newId } from '../core/ids';
import { parsedToTask, parseQuickAdd } from '../core/quickadd';
import type { Snapshot } from '../core/recurrence';
import type { ISODate, Task } from '../core/types';
import { save } from '../lib/repo';
import { Sheet, useToast } from './common';
import { blankTask } from './TaskSheet';

export function QuickAddSheet({ snap, today, onClose, onOpenTask, onNewEvent }: {
  snap: Snapshot; today: ISODate; onClose: () => void;
  onOpenTask: (t: Task, isNew?: boolean) => void; onNewEvent: () => void;
}) {
  const toast = useToast();
  const [text, setText] = useState('');
  const s = withDefaults(snap.settings?.data);
  const raw = text.trim() ? parseQuickAdd(text, { today, courses: snap.courses, areas: snap.areas }) : null;
  const usual = raw && !raw.difficulty && s.rememberDifficulty
    ? suggestDifficulty(snap.tasks, { id: '', course_id: raw.course_id ?? null, type: raw.type })
    : null;
  const parsed = raw && usual ? { ...raw, difficulty: usual, chips: [...raw.chips, `difficulty ${usual}`] } : raw;

  async function add() {
    if (!parsed) return;
    if (!parsed.difficulty) {
      onClose();
      onOpenTask(parsedToTask(parsed, newId()), true);
      toast('Rate how hard it is, then add it');
      return;
    }
    await save('tasks', parsedToTask(parsed, newId()));
    toast(`Added: ${parsed.title}${parsed.due_date ? ` · due ${fmtDue(parsed.due_date, parsed.due_min, today, s.defaultDueMin)}` : ''}`);
    setText('');
  }

  return (
    <Sheet title="New" onClose={onClose}>
      <input type="text" className="qa-input" autoFocus value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && void add()} placeholder="ECON 100A problem set 3 due fri d3"
        aria-label="Quick add a task" enterKeyHint="done" />
      {parsed && (
        <div className="row wrap" style={{ gap: 6 }}>
          {parsed.chips.map((c) => <span key={c} className="chip">{c.startsWith('due ') ? `due ${fmtDay(c.slice(4))}` : c}</span>)}
        </div>
      )}
      <div className="row">
        <button className="btn ghost sm" onClick={() => { onClose(); onOpenTask(parsed ? parsedToTask(parsed, newId()) : blankTask(), true); }}>Details</button>
        <button className="btn ghost sm" onClick={() => { onClose(); onNewEvent(); }}>Event</button>
        <span className="spacer" />
        <button className="btn primary sm" disabled={!parsed} onClick={() => void add()}>{parsed && !parsed.difficulty ? 'Rate & add' : 'Add'}</button>
      </div>
    </Sheet>
  );
}
