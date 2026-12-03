import { db, setMeta, tableOf, type TableName } from './db';
import { captureBefore } from './undo';

type Listener = () => void;
const listeners = new Set<Listener>();

/** Called after any local change, so sync can upload it. */
export function onLocalChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notifyLocalChange(byPlanner: boolean) {
  changed(byPlanner);
}

function changed(byPlanner: boolean) {
  if (!byPlanner) void setMeta('lastUserChange', Date.now());
  listeners.forEach((fn) => fn());
}

/** Save rows (insert or update). `byPlanner` marks changes the planner made itself. */
export async function save<T extends { id: string }>(table: TableName, rows: T | T[], byPlanner = false): Promise<void> {
  const list = Array.isArray(rows) ? rows : [rows];
  if (!list.length) return;
  await captureBefore(table, list.map((r) => r.id), byPlanner);
  const now = Date.now();
  await tableOf(table).bulkPut(list.map((r) => ({ ...r, _dirty: 1, _local_at: now })));
  changed(byPlanner);
}

/** Update some fields of a row. */
export async function patch(table: TableName, id: string, fields: Record<string, unknown>, byPlanner = false): Promise<void> {
  const t = tableOf(table);
  const cur = await t.get(id);
  if (!cur) return;
  await captureBefore(table, [id], byPlanner);
  await t.put({ ...cur, ...fields, _dirty: 1, _local_at: Date.now() });
  changed(byPlanner);
}

/** Delete (kept as a tombstone until synced, so other devices hear about it). */
export async function remove(table: TableName, ids: string | string[], byPlanner = false): Promise<void> {
  const list = Array.isArray(ids) ? ids : [ids];
  if (!list.length) return;
  const t = tableOf(table);
  await captureBefore(table, list, byPlanner);
  const now = Date.now();
  await db.transaction('rw', t, async () => {
    for (const id of list) {
      const cur = await t.get(id);
      if (cur) await t.put({ ...cur, deleted: true, _dirty: 1, _local_at: now });
    }
  });
  changed(byPlanner);
}
