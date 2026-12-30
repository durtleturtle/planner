import { db, getMeta, OPTIONAL_TABLES, setMeta, tableOf, TABLES, type TableName } from './db';
import { currentUserId, sb } from './supabase';

export type SyncState =
  | { kind: 'local' } // no cloud configured
  | { kind: 'signed-out' }
  | { kind: 'syncing' }
  | { kind: 'ok'; at: number }
  | { kind: 'offline'; at?: number }
  | { kind: 'error'; message: string; at?: number };

let state: SyncState = { kind: 'local' };
const subs = new Set<(s: SyncState) => void>();
export const getSyncState = () => state;
export function onSyncState(fn: (s: SyncState) => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}
function set(s: SyncState) {
  state = s;
  subs.forEach((fn) => fn(s));
}

const strip = (row: Record<string, unknown>) => {
  const { _dirty, _local_at, ...rest } = row;
  void _dirty;
  void _local_at;
  return rest;
};

/**
 * A local row as the server should store it. `deleted` is always sent: a row
 * that was deleted and then brought back (re-plan, undo) must say so, or the
 * server would keep its old "deleted" mark and the row would vanish again.
 */
export function toServerRow(r: Record<string, unknown>, uid: string): Record<string, unknown> {
  return { ...strip(r), deleted: r.deleted === true, user_id: uid, updated_at: undefined };
}

let running: Promise<SyncState> | null = null;

/** Upload local changes, then download everything changed elsewhere (or only the tables named: the Practice app). */
export function syncNow(only?: readonly TableName[]): Promise<SyncState> {
  if (running) return running;
  running = doSync(only).finally(() => {
    running = null;
  });
  return running;
}

async function doSync(only?: readonly TableName[]): Promise<SyncState> {
  const client = sb();
  if (!client) {
    set({ kind: 'local' });
    return state;
  }
  const uid = await currentUserId();
  if (!uid) {
    set({ kind: 'signed-out' });
    return state;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    set({ kind: 'offline', at: (state as { at?: number }).at });
    return state;
  }
  set({ kind: 'syncing' });
  try {
    for (const name of only ?? TABLES) {
      try {
        await syncTable(client, uid, name);
        if (OPTIONAL_TABLES.includes(name)) await setMeta(`missing:${name}`, false);
      } catch (e) {
        // A table whose SQL hasn't been run yet stays on this device instead of stopping the whole sync.
        if (OPTIONAL_TABLES.includes(name) && isMissingTable(e)) await setMeta(`missing:${name}`, true);
        else throw e;
      }
    }
    set({ kind: 'ok', at: Date.now() });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/fetch|network|Failed to fetch|Load failed/i.test(message)) set({ kind: 'offline', at: Date.now() });
    else set({ kind: 'error', message, at: Date.now() });
  }
  return state;
}

export const isMissingTable = (e: unknown) =>
  /does not exist|could not find the table|schema cache/i.test(e instanceof Error ? e.message : String(e));

async function syncTable(client: NonNullable<ReturnType<typeof sb>>, uid: string, name: TableName): Promise<void> {
  const t = tableOf(name);
  // Push
  let dirty = await t.where('_dirty').equals(1).toArray();
  // Deleted on another device after this one last changed it: the deletion wins. Otherwise an
  // older change here (often the planner's own, waiting while the app was asleep) would bring it back.
  const live = dirty.filter((r) => !r.deleted);
  const gone = new Set<string>();
  for (let i = 0; i < live.length; i += 100) {
    const chunk = live.slice(i, i + 100);
    const { data, error } = await client.from(name).select('id,updated_at').eq('deleted', true).in('id', chunk.map((r) => r.id));
    if (error) throw new Error(`${name}: ${error.message}`);
    for (const row of (data ?? []) as { id: string; updated_at: string }[]) {
      const local = chunk.find((r) => r.id === row.id);
      if (local && Date.parse(row.updated_at) > (local._local_at ?? 0)) gone.add(row.id);
    }
  }
  if (gone.size) {
    await db.transaction('rw', t, async () => {
      for (const r of dirty.filter((x) => gone.has(x.id))) {
        const cur = await t.get(r.id);
        if (cur && cur._local_at === r._local_at) await t.delete(r.id);
      }
    });
    dirty = dirty.filter((r) => !gone.has(r.id));
  }
  for (let i = 0; i < dirty.length; i += 200) {
    const chunk = dirty.slice(i, i + 200);
    const { error } = await client
      .from(name)
      .upsert(chunk.map((r) => toServerRow(r, uid)), { onConflict: 'id' });
    if (error) throw new Error(`${name}: ${error.message}`);
    await db.transaction('rw', t, async () => {
      for (const r of chunk) {
        const cur = await t.get(r.id);
        if (cur && cur._local_at === r._local_at) {
          if (cur.deleted) await t.delete(r.id); // tombstone delivered
          else await t.update(r.id, { _dirty: 0 });
        }
      }
    });
  }
  // Pull
  let cursor = await getMeta<string>(`pull:${name}`, '1970-01-01T00:00:00Z');
  for (;;) {
    const { data, error } = await client
      .from(name)
      .select('*')
      .gt('updated_at', cursor)
      .order('updated_at', { ascending: true })
      .limit(1000);
    if (error) throw new Error(`${name}: ${error.message}`);
    if (!data?.length) break;
    await db.transaction('rw', t, async () => {
      for (const row of data) {
        const { user_id, ...server } = row as Record<string, unknown> & { id: string; updated_at: string };
        void user_id;
        const local = await t.get(server.id);
        if (local?._dirty && (local._local_at ?? 0) > Date.parse(server.updated_at)) continue;
        if (server.deleted) await t.delete(server.id);
        else await t.put({ ...server, _dirty: 0 });
      }
    });
    cursor = (data[data.length - 1] as { updated_at: string }).updated_at;
    await setMeta(`pull:${name}`, cursor);
    if (data.length < 1000) break;
  }
}

/** Forget sync progress (used after signing in to a different account). */
export async function resetSyncCursors(): Promise<void> {
  for (const name of TABLES) await setMeta(`pull:${name}`, '1970-01-01T00:00:00Z');
}
