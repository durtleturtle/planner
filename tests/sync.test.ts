import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A tiny stand-in for the Supabase tables: enough of the query builder for sync.
type Row = Record<string, unknown> & { id: string; updated_at: string; deleted?: boolean };
const server = new Map<string, Map<string, Row>>();
let tick = Date.parse('2027-01-12T10:00:00Z');
// Columns the fake database doesn't have yet (the SQL hasn't been run).
const noColumn = new Set<string>();
const table = (n: string) => server.get(n) ?? server.set(n, new Map()).get(n)!;
function from(name: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let limit = 1e9;
  let patchWith: Record<string, unknown> | null = null;
  const q = {
    update: (fields: Record<string, unknown>) => ((patchWith = fields), q),
    select: () => q,
    eq: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? false) === v), q),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
    gt: (c: string, v: string) => (filters.push((r) => String(r[c]) > v), q),
    order: () => q,
    limit: (n: number) => ((limit = n), q),
    upsert: async (rows: Row[]) => {
      const bad = rows.flatMap((r) => Object.keys(r)).find((k) => noColumn.has(k));
      if (bad) return { error: { message: `Could not find the '${bad}' column of '${name}' in the schema cache` } };
      for (const r of rows) table(name).set(r.id, { ...r, updated_at: new Date(++tick).toISOString() });
      return { error: null };
    },
    then: (res: (x: { data: Row[]; error: null }) => void) => {
      const hits = [...table(name).values()].filter((r) => filters.every((f) => f(r)));
      if (patchWith) {
        for (const r of hits) table(name).set(r.id, { ...r, ...patchWith, updated_at: new Date(++tick).toISOString() });
        return res({ data: [], error: null });
      }
      return res({ data: hits.sort((a, b) => a.updated_at.localeCompare(b.updated_at)).slice(0, limit), error: null });
    },
  };
  return q;
}
vi.mock('../src/lib/supabase', () => ({ sb: () => ({ from }), currentUserId: async () => 'me' }));

const { db } = await import('../src/lib/db');
const { syncNow } = await import('../src/lib/sync');

beforeEach(async () => {
  server.clear();
  noColumn.clear();
  await Promise.all([db.tasks.clear(), db.meta.clear()]);
});

describe('sync', () => {
  it('a deletion from another device beats an older change waiting here', async () => {
    const t = { id: 'mlb', title: 'MLB internship', status: 'todo' };
    // This device changed it (the planner moving its date) and went to sleep before uploading…
    await db.tasks.put({ ...t, do_date: '2027-01-12', _dirty: 1, _local_at: tick - 60_000 } as never);
    // …then you deleted it on your phone.
    table('tasks').set('mlb', { ...t, deleted: true, updated_at: new Date(tick).toISOString() } as Row);
    await syncNow(['tasks']);
    expect(await db.tasks.get('mlb')).toBeUndefined();
    expect(table('tasks').get('mlb')!.deleted).toBe(true);
  });

  it('bringing a task back after it was deleted (undo) still works', async () => {
    const t = { id: 'x', title: 'Essay', status: 'todo' };
    table('tasks').set('x', { ...t, deleted: true, updated_at: new Date(tick).toISOString() } as Row);
    await db.tasks.put({ ...t, _dirty: 1, _local_at: tick + 60_000 } as never);
    await syncNow(['tasks']);
    expect(table('tasks').get('x')!.deleted).toBe(false);
    expect((await db.tasks.get('x'))?.title).toBe('Essay');
  });
});

describe('newest change wins', () => {
  const at = (ms: number) => new Date(ms).toISOString();
  it("the planner's update of a sleeping device doesn't undo a rename made on your phone", async () => {
    // iPad: re-planned (new planned date) on the old copy, then slept.
    await db.tasks.put({ id: 'p', title: 'Problem set', status: 'todo', do_date: '2027-01-13', _dirty: 1, _local_at: tick - 60_000, _only: ['do_date'] } as never);
    // Phone: renamed it afterwards.
    table('tasks').set('p', { id: 'p', title: 'Problem set 4', status: 'todo', do_date: '2027-01-12', updated_at: at(tick) } as Row);
    await syncNow(['tasks']);
    expect(table('tasks').get('p')).toMatchObject({ title: 'Problem set 4', do_date: '2027-01-13' });
    expect(await db.tasks.get('p')).toMatchObject({ title: 'Problem set 4', do_date: '2027-01-13', _dirty: 0 });
  });

  it('an older edit waiting here gives way to a newer one made elsewhere', async () => {
    await db.tasks.put({ id: 'e', title: 'Essay draft', status: 'todo', _dirty: 1, _local_at: tick - 60_000 } as never);
    table('tasks').set('e', { id: 'e', title: 'Essay final', status: 'todo', updated_at: at(tick) } as Row);
    await syncNow(['tasks']);
    expect(table('tasks').get('e')!.title).toBe('Essay final');
    expect((await db.tasks.get('e'))!.title).toBe('Essay final');
  });

  it('a newer edit here is sent', async () => {
    table('tasks').set('n', { id: 'n', title: 'Old', status: 'todo', updated_at: at(tick) } as Row);
    await db.tasks.put({ id: 'n', title: 'New', status: 'todo', _dirty: 1, _local_at: tick + 60_000 } as never);
    await syncNow(['tasks']);
    expect(table('tasks').get('n')!.title).toBe('New');
  });
});

describe('locking the phone right after a change', () => {
  it('sends your latest changes in requests that outlive the page', async () => {
    const { save } = await import('../src/lib/repo');
    const { flushOnHide } = await import('../src/lib/sync');
    const { saveConnection } = await import('../src/lib/config');
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
    saveConnection({ supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'anon' });
    store.set('wp.auth', JSON.stringify({ access_token: 'tok', user: { id: 'me' } }));
    const calls: [string, RequestInit][] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => (calls.push([url, init]), new Response(null)));
    await save('tasks', { id: 'new1', title: 'Read ch. 5', status: 'todo' } as never);
    expect(flushOnHide()).toBe(1);
    expect(calls[0][0]).toBe('https://x.supabase.co/rest/v1/tasks?on_conflict=id');
    expect(calls[0][1].keepalive).toBe(true);
    expect(JSON.parse(calls[0][1].body as string)[0]).toMatchObject({ id: 'new1', title: 'Read ch. 5', user_id: 'me', deleted: false });
    vi.unstubAllGlobals();
  });
});

describe('a new field before its SQL is run', () => {
  it('syncs everything else and keeps the value on this device', async () => {
    noColumn.add('weight');
    await db.tasks.put({ id: 'w', title: 'Essay', status: 'todo', weight: 30, _dirty: 1, _local_at: tick + 1000 } as never);
    await syncNow(['tasks']);
    expect(table('tasks').get('w')).toMatchObject({ title: 'Essay' });
    expect(table('tasks').get('w')!.weight).toBeUndefined();
    // Pulled back without the column: the value here stays.
    expect(await db.tasks.get('w')).toMatchObject({ weight: 30, _dirty: 0 });
  });
});
