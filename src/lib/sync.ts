import { db, getMeta, OPTIONAL_TABLES, setMeta, tableOf, TABLES, type TableName } from './db';
import { flushRecent, sentUpTo, setMissingCols } from './recent';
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
  const { _dirty, _local_at, _only, ...rest } = row;
  void _dirty;
  void _local_at;
  void _only;
  return rest;
};

type ServerRow = Record<string, unknown> & { id: string; updated_at: string; deleted?: boolean; user_id?: string };
type Dirty = { id: string; _local_at?: number; deleted?: boolean };

/** Rows sent: clean (or, for a delivered deletion, gone), unless they changed again meanwhile. */
async function markSent(t: ReturnType<typeof tableOf>, rows: Dirty[]): Promise<void> {
  await db.transaction('rw', t, async () => {
    for (const r of rows) {
      const cur = await t.get(r.id);
      if (cur && cur._local_at === r._local_at) {
        if (cur.deleted) await t.delete(r.id); // tombstone delivered
        else await t.update(r.id, { _dirty: 0, _only: undefined });
      }
    }
  });
}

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
  const startedAt = Date.now();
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
    sentUpTo(startedAt);
    set({ kind: 'ok', at: Date.now() });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/fetch|network|Failed to fetch|Load failed/i.test(message)) set({ kind: 'offline', at: Date.now() });
    else set({ kind: 'error', message, at: Date.now() });
  }
  return state;
}

/**
 * Columns this table was missing. Once an hour each is checked again: once you've run the SQL,
 * rows holding a value for it are queued to upload.
 */
async function refreshMissing(client: NonNullable<ReturnType<typeof sb>>, name: TableName, t: ReturnType<typeof tableOf>): Promise<string[]> {
  const list = await getMeta<string[]>(`missingCols:${name}`, []);
  if (!list.length || Date.now() - (await getMeta<number>(`missingColsAt:${name}`, 0)) < 3600_000) return list;
  await setMeta(`missingColsAt:${name}`, Date.now());
  const still: string[] = [];
  for (const col of list) {
    const { error } = await client.from(name).select(col).limit(1);
    if (error) { still.push(col); continue; }
    const now = Date.now();
    await db.transaction('rw', t, async () => {
      await t.toCollection().modify((r: Record<string, unknown>) => {
        if (r[col] != null && !r.deleted) Object.assign(r, { _dirty: 1, _local_at: now, _only: undefined });
      });
    });
  }
  await setMeta(`missingCols:${name}`, still);
  return still;
}

/** "Could not find the 'weight' column of 'tasks' in the schema cache" → weight */
export function missingColumn(message: string): string | null {
  return /could not find the '([a-z_]+)' column/i.exec(message)?.[1] ?? null;
}

export const isMissingTable = (e: unknown) =>
  /does not exist|could not find the table|schema cache/i.test(e instanceof Error ? e.message : String(e));

async function syncTable(client: NonNullable<ReturnType<typeof sb>>, uid: string, name: TableName): Promise<void> {
  const t = tableOf(name);
  // Push. The newest change wins, wherever it was made: a change waiting here is sent only if
  // it's newer than the server's copy (often the server's is newer because this device was
  // asleep with something unsent). The planner's own small updates (planned date, estimate)
  // are sent as just those fields, so they never undo something you changed elsewhere.
  let dirty = await t.where('_dirty').equals(1).toArray();
  const serverRows = new Map<string, ServerRow>();
  for (let i = 0; i < dirty.length; i += 100) {
    const ids = dirty.slice(i, i + 100).map((r) => r.id);
    const { data, error } = await client.from(name).select('*').in('id', ids);
    if (error) throw new Error(`${name}: ${error.message}`);
    for (const row of (data ?? []) as ServerRow[]) serverRows.set(row.id, row);
  }
  const takeServer: { local: (typeof dirty)[number]; server: ServerRow }[] = [];
  const partial: (typeof dirty)[number][] = [];
  const full: (typeof dirty)[number][] = [];
  for (const r of dirty) {
    const srv = serverRows.get(r.id);
    if (!srv) full.push(r);
    else if (r._only?.length && !r.deleted) (srv.deleted ? takeServer.push({ local: r, server: srv }) : partial.push(r));
    else if (Date.parse(srv.updated_at) > (r._local_at ?? 0)) takeServer.push({ local: r, server: srv });
    else full.push(r);
  }
  if (takeServer.length) {
    await db.transaction('rw', t, async () => {
      for (const { local, server } of takeServer) {
        const cur = await t.get(local.id);
        if (!cur || cur._local_at !== local._local_at) continue; // changed again meanwhile: next sync
        const { user_id, ...rest } = server;
        void user_id;
        if (server.deleted) await t.delete(local.id);
        else await t.put({ ...cur, ...rest, _dirty: 0, _only: undefined } as never);
      }
    });
  }
  // Planner-only updates: just their fields, a few at a time.
  for (let i = 0; i < partial.length; i += 10) {
    const chunk = partial.slice(i, i + 10);
    const missingNow = new Set(await getMeta<string[]>(`missingCols:${name}`, []));
    const results = await Promise.all(chunk.map((r) => {
      const fields = Object.fromEntries((r._only as string[]).filter((k) => !missingNow.has(k)).map((k: string) => [k, (r as Record<string, unknown>)[k] ?? null]));
      if (!Object.keys(fields).length) return Promise.resolve({ error: null });
      return client.from(name).update(fields).eq('id', r.id);
    }));
    const failed = results.find((x) => x.error);
    if (failed?.error) throw new Error(`${name}: ${failed.error.message}`);
    await markSent(t, chunk);
  }
  // A column the database doesn't have yet (new feature, SQL not run): sent without it, and the
  // value stays on this device until you run the SQL (Setup shows a note).
  const missing = new Set(await refreshMissing(client, name, t));
  setMissingCols(name, [...missing]);
  const omit = (row: Record<string, unknown>) => {
    if (!missing.size) return row;
    const out = { ...row };
    for (const c of missing) delete out[c];
    return out;
  };
  for (let i = 0; i < full.length; i += 200) {
    const chunk = full.slice(i, i + 200);
    for (let attempt = 0; ; attempt++) {
      const { error } = await client
        .from(name)
        .upsert(chunk.map((r) => omit(toServerRow(r, uid))), { onConflict: 'id' });
      const col = error ? missingColumn(error.message) : null;
      if (col && attempt < 10 && !missing.has(col)) {
        missing.add(col);
        await setMeta(`missingCols:${name}`, [...missing]);
        await setMeta(`missingColsAt:${name}`, Date.now());
        setMissingCols(name, [...missing]);
        continue;
      }
      if (error) throw new Error(`${name}: ${error.message}`);
      break;
    }
    await markSent(t, chunk);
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
        // Anything the server doesn't store yet (a column whose SQL you haven't run) stays as it is here.
        else await t.put({ ...(local ?? {}), ...server, _dirty: 0, _only: undefined });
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

/**
 * The app is being hidden (phone locked, app switched): send your last changes now, in
 * requests that finish even after iOS pauses the page. The next sync tidies up as usual.
 */
export function flushOnHide(): number {
  return flushRecent(toServerRow);
}
