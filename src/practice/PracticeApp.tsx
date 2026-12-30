// The Practice app: its own Home Screen app (GitHub Pages, /practice/), apart from
// the planner. It shares your account and syncs only what it needs: practice
// cards, the practice log and your settings (for the practice ones).

import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { withDefaults } from '../core/defaults';
import { hasCloud } from '../lib/config';
import { useNow } from '../lib/data';
import { db, type TableName } from '../lib/db';
import { onLocalChange } from '../lib/repo';
import { sb } from '../lib/supabase';
import { flushOnHide, getSyncState, onSyncState, resetSyncCursors, syncNow, type SyncState } from '../lib/sync';
import { Field, ToastHost, useToast } from '../ui/common';
import PracticeView from './PracticeView';
import { PracticeSettings, SETTINGS_ID } from './PracticeSettings';

export const PRACTICE_TABLES: readonly TableName[] = ['settings', 'practice_cards', 'practice_log'];
const sync = () => syncNow(PRACTICE_TABLES);
const plannerUrl = () => new URL('..', location.href).href;

export default function PracticeApp() {
  const row = useLiveQuery(() => db.settings.get(SETTINGS_ID), []);
  const s = withDefaults(row?.data);
  const now = useNow(s.timezone);
  const [state, setState] = useState<SyncState>(getSyncState());
  const [page, setPage] = useState<'home' | 'settings'>('home');

  useEffect(() => {
    const off = onSyncState(setState);
    void sync();
    // Upload a moment after you answer; catch up when the app comes back to the front.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const offChange = onLocalChange(() => {
      clearTimeout(timer);
      timer = setTimeout(() => void sync(), 1500);
    });
    const onVisible = () => (document.visibilityState === 'hidden' ? flushOnHide() : void sync());
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    window.addEventListener('pagehide', flushOnHide);
    const every = setInterval(() => void sync(), 5 * 60_000);
    return () => {
      off();
      offChange();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      window.removeEventListener('pagehide', flushOnHide);
      clearInterval(every);
    };
  }, []);

  const account = <Account state={state} />;
  return (
    <ToastHost>
      <div className="app practice-app">
        <main className="main">
          <div className="page">
            {state.kind === 'signed-out' ? (
              <div className="page-inner"><SignIn /></div>
            ) : page === 'settings' ? (
              <div className="page-inner"><PracticeSettings s={s} onBack={() => setPage('home')} account={account} /></div>
            ) : (
              <PracticeView s={s} today={now.date} onSettings={() => setPage('settings')}
                extra={[{ label: 'Open the planner', onClick: () => { location.href = plannerUrl(); } }]} />
            )}
          </div>
        </main>
      </div>
    </ToastHost>
  );
}

function Account({ state }: { state: SyncState }) {
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    void sb()?.auth.getSession().then(({ data }) => setEmail(data.session?.user.email ?? null));
  }, [state.kind]);
  const status = state.kind === 'ok' ? `Synced ${new Date(state.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}`
    : state.kind === 'syncing' ? 'Syncing…' : state.kind === 'offline' ? 'Offline: saved here, syncs later'
      : state.kind === 'error' ? `Sync problem: ${state.message}` : state.kind === 'local' ? 'This device only' : 'Signed out';
  return (
    <div className="card row">
      <span className={`sync-dot ${state.kind === 'ok' ? 'ok' : state.kind === 'error' ? 'err' : state.kind === 'syncing' ? 'busy' : ''}`} />
      <span className="grow small">{status}{email ? ` · ${email}` : ''}</span>
      <button className="btn sm" onClick={() => void sync()}>Sync</button>
      {email && <button className="btn sm ghost" onClick={async () => { await sb()!.auth.signOut(); await sync(); }}>Sign out</button>}
    </div>
  );
}

/** Same account as the planner. */
function SignIn() {
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  if (!hasCloud()) return <div className="muted small" style={{ padding: 16 }}>No cloud connection in this build.</div>;
  async function go() {
    setBusy(true);
    try {
      const { error } = await sb()!.auth.signInWithPassword({ email, password: pw });
      if (error) throw error;
      await resetSyncCursors();
      await sync();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="col" style={{ gap: 14, paddingTop: 24 }}>
      <div className="topbar-title">Practice</div>
      <div className="card col">
        <div className="fields">
          <Field label="Email"><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Password"><input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void go()} /></Field>
        </div>
        <div><button className="btn primary" disabled={busy} onClick={() => void go()}>Sign in</button></div>
      </div>
    </div>
  );
}
