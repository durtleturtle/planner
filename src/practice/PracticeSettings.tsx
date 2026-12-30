// Practice settings: how cards are scheduled. Saved in your planner settings
// (they sync with everything else). The latest copy is pulled first, so a change
// here never undoes a change you just made in the planner.

import { useState } from 'react';
import { withDefaults } from '../core/defaults';
import type { Settings } from '../core/types';
import { db } from '../lib/db';
import { patch } from '../lib/repo';
import { syncNow } from '../lib/sync';
import { Field, Seg, useToast } from '../ui/common';
import { TopBar } from '../ui/shell';

export const SETTINGS_ID = 'settings';

export function PracticeSettings({ s, onBack, account }: { s: Settings; onBack: () => void; account: React.ReactNode }) {
  const toast = useToast();
  const p = s.practice;
  const [gaps, setGaps] = useState(p.intervals.join(', '));
  const setP = async (x: Partial<Settings['practice']>) => {
    await syncNow(['settings']);
    const row = await db.settings.get(SETTINGS_ID);
    // Never write a whole default settings row over the real one: wait until it has synced here.
    if (!row) return toast('Sign in and sync first');
    const cur = withDefaults(row.data);
    await patch('settings', SETTINGS_ID, { data: { ...cur, practice: { ...cur.practice, ...x } } });
  };
  const saveGaps = () => {
    const list = gaps.split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0).map(Math.round);
    if (list.length) void setP({ intervals: list });
    setGaps((list.length ? list : p.intervals).join(', '));
  };
  return (
    <div className="col" style={{ gap: 14 }}>
      <TopBar back={onBack} title="Settings" />
      <div className="card fields">
        <Field label="Review gaps (days)" wide>
          <input type="text" value={gaps} onChange={(e) => setGaps(e.target.value)} onBlur={saveGaps} />
        </Field>
        <Field label="Right in a row before written">
          <input type="number" min={1} max={10} value={p.mcToWritten} onChange={(e) => void setP({ mcToWritten: Math.max(1, Number(e.target.value) || 1) })} />
        </Field>
        <Field label="Cards per session">
          <input type="number" min={1} max={200} value={p.sessionCards} onChange={(e) => void setP({ sessionCards: Math.max(1, Number(e.target.value) || 1) })} />
        </Field>
        <Field label="New cards per session">
          <input type="number" min={0} max={100} value={p.newPerSession} onChange={(e) => void setP({ newPerSession: Math.max(0, Number(e.target.value) || 0) })} />
        </Field>
        <Field label="Cards in a Quick session">
          <input type="number" min={1} max={50} value={p.quickCards} onChange={(e) => void setP({ quickCards: Math.max(1, Number(e.target.value) || 1) })} />
        </Field>
        <Field label="After a right answer" wide>
          <Seg value={p.autoNext ? 'auto' : 'wait'} onChange={(v) => void setP({ autoNext: v === 'auto' })}
            options={[{ value: 'auto', label: 'Move on by itself' }, { value: 'wait', label: 'Wait for Next' }]} />
        </Field>
      </div>
      {account}
    </div>
  );
}
