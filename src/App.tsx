import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import type { Occurrence } from './core/recurrence';
import type { ISODate, Task } from './core/types';
import { autoPlan } from './lib/autoplan';
import { publishFeed } from './lib/feed';
import { UndoBar, UndoButtons, useUndoKeys } from './ui/UndoBar';
import { TestDriveBar } from './ui/TestDriveBar';
import { isTestDrive } from './lib/clock';
import { hasCloud } from './lib/config';
import { settingsOf, useNow, useSnapshot } from './lib/data';
import { setClock24 } from './core/dates';
import { onLocalChange } from './lib/repo';
import { migrateDefaults, seedIfEmpty } from './lib/seed';
import { currentUserId } from './lib/supabase';
import { applyWinterBreak } from './lib/vacation';
import { getSyncState, onSyncState, syncNow, type SyncState } from './lib/sync';
import { CalendarView } from './ui/CalendarView';
import { IdColorProvider, ToastHost } from './ui/common';
import { AddButton, Drawer, MenuProvider, useShortcuts } from './ui/shell';
import { QuickAddSheet } from './ui/QuickAdd';
import { EventSheet, type EventTarget } from './ui/EventSheet';
import { GoalsView } from './ui/GoalsView';
import { SetupView, type SetupSection } from './ui/SetupView';
import { TaskSheet } from './ui/TaskSheet';
import { TasksView } from './ui/TasksView';
import { TodayView } from './ui/TodayView';

// The Practice tab loads on first open, so it adds nothing to start-up.
const PracticeView = lazy(() => import('./practice/PracticeView'));

type Tab = 'today' | 'calendar' | 'tasks' | 'goals' | 'practice' | 'setup';
const TABS: { id: Tab; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'goals', label: 'Goals' },
  { id: 'practice', label: 'Practice' },
  { id: 'setup', label: 'Setup' },
];

function readHash(): { tab: Tab; section: SetupSection | null } {
  const [t, s] = location.hash.replace('#', '').split('/');
  const tab = (TABS.some((x) => x.id === t) ? t : 'today') as Tab;
  return { tab, section: (s as SetupSection) || null };
}

/** Start-up: seed defaults, sync, and build a plan if one is due. */
async function boot() {
  if (hasCloud() && (await currentUserId())) {
    await syncNow(); // pull first so we don't seed over your real data
  }
  const fresh = await seedIfEmpty();
  if (!fresh) await migrateDefaults();
  if (!fresh && !isTestDrive) await applyWinterBreak();
  const planned = await autoPlan();
  if (planned || hasCloud()) void syncNow();
}

export default function App() {
  const snap = useSnapshot();
  const s = settingsOf(snap);
  setClock24(s.clock24); // every time on screen follows Setup › Display
  const now = useNow(s.timezone);
  const [{ tab, section }, setRoute] = useState(readHash);
  const [evt, setEvt] = useState<EventTarget | null>(null);
  const [task, setTask] = useState<{ t: Task; isNew?: boolean } | null>(null);
  const [sync, setSync] = useState<SyncState>(getSyncState());
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState(false);
  useUndoKeys();

  useEffect(() => {
    void boot();
    const onHash = () => setRoute(readHash());
    window.addEventListener('hashchange', onHash);
    const offSync = onSyncState(setSync);
    // After each good sync, refresh the Mac menu bar's copy of your week (if it's on).
    const offFeed = onSyncState((st) => {
      if (st.kind === 'ok') void publishFeed();
    });
    // Upload changes a moment after you make them.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const offChange = onLocalChange(() => {
      clearTimeout(timer);
      timer = setTimeout(() => void syncNow(), 1500);
    });
    // Catch up whenever the app comes back to the foreground.
    const onVisible = async () => {
      if (document.visibilityState !== 'visible') return;
      await syncNow();
      if (await autoPlan()) void syncNow();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    const every = setInterval(() => void syncNow(), 5 * 60_000);
    return () => {
      window.removeEventListener('hashchange', onHash);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      offSync();
      offFeed();
      offChange();
      clearInterval(every);
    };
  }, []);

  const go = useCallback((t: Tab, sec?: SetupSection) => {
    location.hash = sec ? `${t}/${sec}` : t;
  }, []);
  const openMenu = useCallback(() => setMenu(true), []);
  const closeMenu = useCallback(() => setMenu(false), []);
  // Single keys (listed in the cheat sheet).
  useShortcuts({
    t: () => go('today'), c: () => go('calendar'), l: () => go('tasks'), g: () => go('goals'), p: () => go('practice'),
    ',': () => go('setup'), n: () => setAdding(true), m: () => setMenu((x) => !x),
  });

  if (!snap) return <div className="page-inner muted">Loading…</div>;

  const openOcc = (o: Occurrence) => setEvt({ kind: 'occurrence', occ: o });
  const openTask = (t: Task, isNew?: boolean) => setTask({ t, isNew });
  const newEvent = (date: ISODate, minute?: number) => setEvt({ kind: 'new', date, start_min: minute });

  const syncDot = sync.kind === 'ok' ? 'ok' : sync.kind === 'error' ? 'err' : sync.kind === 'syncing' ? 'busy' : '';
  const syncText = sync.kind === 'local' ? 'This device only' : sync.kind === 'ok' ? 'Synced' : sync.kind === 'syncing'
    ? 'Syncing…' : sync.kind === 'offline' ? 'Offline' : sync.kind === 'signed-out' ? 'Signed out' : 'Sync problem';

  return (
    <ToastHost extra={(takeRecent) => <UndoBar takeRecent={takeRecent} />}>
     <IdColorProvider courses={snap.courses} tasks={snap.tasks}>
     <MenuProvider value={openMenu}>
      <div className="app">
        <main className="main">
          {isTestDrive && <TestDriveBar now={now} />}
          <div className="page">
            {tab === 'today' && (
              <TodayView snap={snap} s={s} now={now} onOpenOcc={openOcc} onOpenTask={(t) => openTask(t)} onNewEvent={newEvent} />
            )}
            {tab === 'calendar' && (
              <CalendarView snap={snap} now={now} onOpenOcc={openOcc} onOpenTask={(t) => openTask(t)} onNewEvent={newEvent} />
            )}
            {tab === 'tasks' && <TasksView snap={snap} now={now} onOpenTask={openTask} />}
            {tab === 'goals' && <GoalsView snap={snap} today={now.date} />}
            {tab === 'practice' && (
              <Suspense fallback={<div className="page-inner muted">Loading…</div>}>
                <PracticeView s={s} today={now.date} />
              </Suspense>
            )}
            {tab === 'setup' && <SetupView snap={snap} initial={section} />}
          </div>
        </main>
        {tab !== 'setup' && tab !== 'practice' && <AddButton onClick={() => setAdding(true)} />}
        <Drawer open={menu} items={TABS} current={tab} onGo={(id) => go(id as Tab)} onClose={closeMenu}
          footer={
            <>
              <UndoButtons />
              <button className="drawer-sync" onClick={() => { closeMenu(); go('setup', 'account'); }}>
                <span className={`sync-dot ${syncDot}`} />{syncText}{isTestDrive ? ' · test drive' : ''}
              </button>
            </>
          } />
      </div>
      {adding && (
        <QuickAddSheet snap={snap} today={now.date} onClose={() => setAdding(false)}
          onOpenTask={openTask} onNewEvent={() => newEvent(now.date)} />
      )}
      {evt && (
        <EventSheet target={evt} snap={snap} onClose={() => setEvt(null)}
          onOpenTask={(id) => {
            const t = snap.tasks.find((x) => x.id === id);
            setEvt(null);
            if (t) openTask(t);
          }}
          onGoSetup={(sec) => { setEvt(null); go('setup', sec); }} />
      )}
      {task && <TaskSheet task={task.t} isNew={task.isNew} snap={snap} onClose={() => setTask(null)} />}
     </MenuProvider>
     </IdColorProvider>
    </ToastHost>
  );
}
