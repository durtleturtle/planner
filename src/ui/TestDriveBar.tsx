import { useEffect, useState } from 'react';
import { fmtDay, fmtTime } from '../core/dates';
import { realUrl } from '../lib/clock';
import { getMeta } from '../lib/db';
import {
  doTodaysBlocks, loadScenario, moveClock, nextMorning, resetCurrent, resetTestDrive, SCENARIOS, tonight, type Scenario,
} from '../lib/testdrive';
import { Icon, Sheet, useToast } from './common';

/** The strip across the top of the test drive: the practice clock and its controls. */
export function TestDriveBar({ now }: { now: { date: string; minute: number } }) {
  const shout = useToast();
  const toast = (m: string) => shout(m, { alone: true });
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const [msg, setMsg] = useState<{ title: string; body: string } | null>(null);
  const [base, setBase] = useState<string | null>(null);
  const [scenario, setScenario] = useState<string | null>(null);
  useEffect(() => {
    void getMeta<string | null>('testdrive:base', null).then(setBase);
    void getMeta<string | null>('testdrive:scenario', null).then(setScenario);
  }, [menu, busy]);
  const scTitle = SCENARIOS.find((x) => x.id === scenario)?.title;
  useEffect(() => {
    // First visit: nothing loaded yet, so open the scenario picker.
    void getMeta<string | null>('testdrive:base', null).then((b) => { if (!b) setMenu(true); });
  }, []);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(`Test drive: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="testdrive-bar">
        <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
          <span className="td-label">TEST DRIVE</span>
          <span className="small"><b>{fmtDay(now.date)}, {fmtTime(now.minute, true)}</b> <span className="faint">· {scTitle ?? 'practice copy, never synced'}</span></span>
          <span className="grow" />
          <button className="btn sm" disabled={busy} onClick={() => moveClock(60)} title="Move the practice clock forward an hour">+1 hour</button>
          <button className="btn sm" disabled={busy} title="Follow today's plan: tick every work block, and tick tasks done when today finishes them"
            onClick={() => run(async () => { const r = await doTodaysBlocks(); toast(`${r.blocks} blocks ticked off${r.tasks ? `, ${r.tasks} task${r.tasks > 1 ? 's' : ''} done` : ''}`); })}>Do today's blocks</button>
          <button className="btn sm primary" disabled={busy} title="Like the nightly cloud run: plan tomorrow and show the notification"
            onClick={() => run(async () => setMsg(await tonight()))}><Icon name="clock" size={16} />Tonight {fmtTime(22 * 60, true)}</button>
          <button className="btn sm" disabled={busy} onClick={() => run(nextMorning)}>Next morning</button>
          <button className="btn sm" disabled={busy || !base} title="Undo everything you've done here: back to the start of this scenario"
            onClick={() => run(async () => toast(`Reset to the start of ${await resetCurrent()}`))}>Reset</button>
          <button className="btn sm" disabled={busy} onClick={() => setMenu(true)}>Scenarios…</button>
          <button className="btn sm ghost" onClick={() => { location.href = realUrl(); }}>Leave</button>
        </div>
      </div>
      {msg && (
        <Sheet title="Tonight's notification" onClose={() => setMsg(null)} footer={<><span className="spacer" /><button className="btn primary" onClick={() => setMsg(null)}>See tomorrow</button></>}>
          <div className="card" style={{ background: 'var(--soft, #f4f4f2)' }}>
            <div className="small" style={{ fontWeight: 700 }}>{msg.title}</div>
            <div className="small" style={{ marginTop: 4 }}>{msg.body}</div>
          </div>
          <div className="tiny muted">This is exactly what your phone would get tonight. Tomorrow's plan is ready: press <b>Next morning</b> to see it on Today.</div>
        </Sheet>
      )}
      {menu && (
        <Sheet title="Test drive" onClose={() => setMenu(false)} wide>
          <div className="small muted">
            A practice copy of the planner with its own clock. Nothing here reaches your real planner, other devices, the cloud or
            your notifications. Pick what to start from, then a scenario. Re-plan, undo, the warnings and every button work as usual.
          </div>
          <div className="col" style={{ gap: 6 }}>
            <b className="small">1. Start from</b>
            <div className="row wrap" style={{ gap: 6 }}>
              <button className="btn sm" disabled={busy} onClick={() => run(async () => { await resetTestDrive('sample'); setBase('sample'); setScenario(null); toast('Sample student loaded (made-up classes)'); })}>
                A sample student {base === 'sample' ? '✓' : ''}
              </button>
              <button className="btn sm" disabled={busy} onClick={() => run(async () => { await resetTestDrive('mine'); setBase('mine'); setScenario(null); toast('Copied your classes, projects, routines and tasks'); })}>
                A copy of my planner {base === 'mine' ? '✓' : ''}
              </button>
            </div>
            <span className="tiny faint">
              The copy has your real classes, routines, projects and tasks, so you can see the formula on them. Changing it changes nothing
              real. Starting again wipes the practice copy only.
            </span>
          </div>
          <div className="col" style={{ gap: 6 }}>
            <b className="small">2. Pick a scenario <span className="faint" style={{ fontWeight: 400 }}>(each starts fresh from step 1, so they never stack; dates are the first weeks of winter quarter)</span></b>
            {SCENARIOS.map((sc) => (
              <button key={sc.id} className="item" disabled={busy || !base} style={{ textAlign: 'left' }}
                onClick={() => run(async () => { await loadScenario(sc.id as Scenario); setMenu(false); toast(`${sc.title}: loaded`); })}>
                <div className="grow">
                  <div style={{ fontWeight: 600 }}>{sc.title} {scenario === sc.id ? '✓' : ''}</div>
                  <div className="tiny muted">{sc.shows}</div>
                </div>
              </button>
            ))}
            {!base && <span className="tiny faint">Pick what to start from first.</span>}
          </div>
          <div className="card soft small">
            <b>How to drive it:</b> <b>Tonight</b> plans tomorrow and shows the notification · <b>Next morning</b> moves to {fmtTime(8 * 60, true)}
            with that plan on Today · tick blocks yourself or <b>Do today's blocks</b> (also ticks a task done when today finishes it; ticking
            only a block's circle doesn't finish the task) · skip some to see what happens · <b>+1 hour</b>
            moves the clock · <b>Re-plan</b> on Today works as usual (it plans from the practice clock's time) · <b>Reset</b> puts
            everything back to the start of the scenario.
          </div>
        </Sheet>
      )}
    </>
  );
}
