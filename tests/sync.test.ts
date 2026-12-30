import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A tiny stand-in for the Supabase tables: enough of the query builder for sync.
type Row = Record<string, unknown> & { id: string; updated_at: string; deleted?: boolean };
const server = new Map<string, Map<string, Row>>();
let tick = Date.parse('2027-01-12T10:00:00Z');
const table = (n: string) => server.get(n) ?? server.set(n, new Map()).get(n)!;
function from(name: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let limit = 1e9;
  const q = {
    select: () => q,
    eq: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? false) === v), q),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
    gt: (c: string, v: string) => (filters.push((r) => String(r[c]) > v), q),
    order: () => q,
    limit: (n: number) => ((limit = n), q),
    upsert: async (rows: Row[]) => {
      for (const r of rows) table(name).set(r.id, { ...r, updated_at: new Date(++tick).toISOString() });
      return { error: null };
    },
    then: (res: (x: { data: Row[]; error: null }) => void) =>
      res({ data: [...table(name).values()].filter((r) => filters.every((f) => f(r))).sort((a, b) => a.updated_at.localeCompare(b.updated_at)).slice(0, limit), error: null }),
  };
  return q;
}
vi.mock('../src/lib/supabase', () => ({ sb: () => ({ from }), currentUserId: async () => 'me' }));

const { db } = await import('../src/lib/db');
const { syncNow } = await import('../src/lib/sync');

beforeEach(async () => {
  server.clear();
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
