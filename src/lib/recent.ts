// Your latest changes, kept in memory so they can still be sent when the app is
// hidden (you lock the phone right after adding something). iOS pauses a hidden
// web app within moments, too soon for a normal sync; a "keepalive" request is
// allowed to finish after the page is paused.

import { getConnection } from './config';
import type { TableName } from './db';

const PRACTICE: readonly TableName[] = ['practice_cards', 'practice_log'];
const KEEP_MS = 2 * 60_000;
const missingCols = new Map<TableName, string[]>();
/** Columns the database doesn't have yet (sync found them missing): left out of what's sent. */
export function setMissingCols(table: TableName, cols: string[]): void {
  missingCols.set(table, cols);
}
const recent = new Map<string, { table: TableName; row: Record<string, unknown>; at: number }>();

/** Note a change you made (the planner's own changes are worked out again anyway). */
export function remember(table: TableName, rows: { id: string }[], byPlanner: boolean): void {
  if (byPlanner && !PRACTICE.includes(table)) return;
  const at = Date.now();
  for (const r of rows) recent.set(`${table}:${r.id}`, { table, row: r as Record<string, unknown>, at });
}

/** After a good sync: everything up to `before` has been sent. */
export function sentUpTo(before: number): void {
  for (const [k, v] of recent) if (v.at <= before) recent.delete(k);
}

function session(): { token: string; uid: string } | null {
  try {
    const s = JSON.parse(localStorage.getItem('wp.auth') || 'null');
    return s?.access_token && s?.user?.id ? { token: s.access_token, uid: s.user.id } : null;
  } catch {
    return null;
  }
}

/** Send changes from the last two minutes right away, in requests that outlive the page. Returns how many rows. */
export function flushRecent(toServerRow: (r: Record<string, unknown>, uid: string) => Record<string, unknown>): number {
  const c = getConnection();
  const who = session();
  if (!c.supabaseUrl || !c.supabaseAnonKey || !who || typeof fetch !== 'function') return 0;
  const cutoff = Date.now() - KEEP_MS;
  const byTable = new Map<TableName, Record<string, unknown>[]>();
  for (const v of recent.values()) {
    if (v.at < cutoff) continue;
    const row = toServerRow(v.row, who.uid);
    for (const c of missingCols.get(v.table) ?? []) delete row[c];
    byTable.set(v.table, [...(byTable.get(v.table) ?? []), row]);
  }
  let n = 0;
  let budget = 60_000; // browsers cap keepalive bodies at 64 KB in all
  for (const [table, rows] of byTable) {
    const body = JSON.stringify(rows);
    if (body.length > budget) continue;
    budget -= body.length;
    n += rows.length;
    void fetch(`${c.supabaseUrl}/rest/v1/${table}?on_conflict=id`, {
      method: 'POST',
      keepalive: true,
      headers: {
        apikey: c.supabaseAnonKey,
        Authorization: `Bearer ${who.token}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body,
    }).catch(() => undefined);
  }
  return n;
}
