// Undo and redo for everything you change in the app. Every save, edit or
// delete goes through repo.ts, which tells this file what each row looked like
// just before. Changes made within a moment of each other count as one step
// (saving a task that also moves its blocks is one undo). Re-plan and "take
// the day off" are wrapped so the whole re-plan undoes at once.
//
// The history lives in memory: it lasts until you close the app (up to 100
// steps). Undoing writes the old rows back, so they sync like any other edit.

import { tableOf, type TableName } from './db';
import { notifyLocalChange } from './repo';

type Row = Record<string, unknown> & { id: string };
interface RowState {
  table: TableName;
  id: string;
  /** The row before the change; undefined = it didn't exist. */
  before: Row | undefined;
}
interface Entry {
  label: string;
  /** Settings-only tweaks are undoable but don't pop up a notice. */
  quiet: boolean;
  rows: RowState[];
  keys: Set<string>;
}

export type UndoEvent =
  | { kind: 'did'; label: string; quiet: boolean }
  | { kind: 'undid'; label: string }
  | { kind: 'redid'; label: string }
  | { kind: 'empty' };

const LIMIT = 100;
const GROUP_MS = 800;
const undoStack: Entry[] = [];
const redoStack: Entry[] = [];
let open: Entry | null = null;
let openLabel: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let scopeDepth = 0;
let applying = 0;

const subs = new Set<(e: UndoEvent) => void>();
export function onUndo(fn: (e: UndoEvent) => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}
const emit = (e: UndoEvent) => subs.forEach((fn) => fn(e));

export const canUndo = () => undoStack.length > 0 || !!open?.rows.length;
export const canRedo = () => redoStack.length > 0 && !open?.rows.length;
export const nextUndoLabel = () => (open?.rows.length ? null : undoStack[undoStack.length - 1]?.label ?? null);
export const nextRedoLabel = () => redoStack[redoStack.length - 1]?.label ?? null;

const copy = (r: unknown): Row | undefined => (r ? (structuredClone(r) as Row) : undefined);

/** Called by repo.ts before it writes. */
export async function captureBefore(table: TableName, ids: string[], byPlanner: boolean): Promise<void> {
  if (applying) return;
  // The planner rebuilding plans in the background isn't something you did;
  // it's only undoable as part of a re-plan or day off you asked for.
  if (byPlanner && !scopeDepth) return;
  const rows = await tableOf(table).bulkGet(ids);
  if (!open) open = { label: '', quiet: false, rows: [], keys: new Set() };
  ids.forEach((id, i) => {
    const key = table + ':' + id;
    if (open!.keys.has(key)) return; // keep the state from before the first change
    open!.keys.add(key);
    open!.rows.push({ table, id, before: copy(rows[i]) });
  });
  if (!scopeDepth) {
    clearTimeout(timer);
    timer = setTimeout(() => void close(), GROUP_MS);
  }
}

/** Run something as one undo step with a name, e.g. a re-plan. */
export async function undoable<T>(label: string, fn: () => Promise<T>): Promise<T> {
  if (!scopeDepth) {
    await close();
    openLabel = label;
  }
  scopeDepth++;
  try {
    return await fn();
  } finally {
    scopeDepth--;
    if (!scopeDepth) await close();
  }
}

async function close(): Promise<void> {
  clearTimeout(timer);
  const e = open;
  const label = openLabel;
  open = null;
  openLabel = null;
  if (!e || !e.rows.length) return;
  e.label = label ?? (await describe(e));
  e.quiet = !label && e.rows.every((r) => r.table === 'settings');
  undoStack.push(e);
  if (undoStack.length > LIMIT) undoStack.shift();
  redoStack.length = 0;
  emit({ kind: 'did', label: e.label, quiet: e.quiet });
}

/** Undo the last step. Returns what was undone, or null if there's nothing. */
export async function undo(): Promise<string | null> {
  await close();
  const e = undoStack.pop();
  if (!e) return null;
  const now = await apply(e);
  redoStack.push({ ...e, rows: now });
  emit({ kind: 'undid', label: e.label });
  return e.label;
}

export async function redo(): Promise<string | null> {
  await close();
  const e = redoStack.pop();
  if (!e) return null;
  const now = await apply(e);
  undoStack.push({ ...e, rows: now });
  emit({ kind: 'redid', label: e.label });
  return e.label;
}

/** Put every row back the way it was; returns how they were, for redo. */
async function apply(e: Entry): Promise<RowState[]> {
  applying++;
  const current: RowState[] = [];
  try {
    for (const r of [...e.rows].reverse()) {
      const t = tableOf(r.table);
      const cur = (await t.get(r.id)) as Row | undefined;
      current.unshift({ table: r.table, id: r.id, before: copy(cur) });
      const at = Date.now();
      if (r.before) await t.put({ ...r.before, _dirty: 1, _local_at: at, _only: undefined } as never);
      else if (cur && !cur.deleted) await t.put({ ...cur, deleted: true, _dirty: 1, _local_at: at, _only: undefined } as never);
    }
  } finally {
    applying--;
  }
  notifyLocalChange(false);
  return current;
}

// ---------- Naming a step ("Deleted “Problem set 2”") ----------

const NOUN: Record<TableName, [string, string]> = {
  areas: ['area', 'areas'], terms: ['quarter', 'quarters'], courses: ['course', 'courses'],
  meetings: ['class time', 'class times'], events: ['event', 'events'], tasks: ['task', 'tasks'],
  routines: ['routine', 'routines'], commitments: ['project', 'projects'], plans: ['plan', 'plans'],
  settings: ['settings', 'settings'], goals: ['goal', 'goals'],
  practice_cards: ['card', 'cards'], practice_log: ['practice entry', 'practice entries'],
};
const nameOf = (r: Row | undefined) => String(r?.title ?? r?.name ?? r?.code ?? '').trim();
const quote = (s: string) => `“${s.length > 40 ? s.slice(0, 39).trim() + '…' : s}”`;

async function describe(e: Entry): Promise<string> {
  const main = e.rows.filter((r) => r.table !== 'plans');
  const first = main[0] ?? e.rows[0];
  const [one, many] = NOUN[first.table];
  const afterOf = async (r: RowState) => (await tableOf(r.table).get(r.id)) as Row | undefined;
  const opOf = async (r: RowState) => {
    const after = await afterOf(r);
    if (!r.before || r.before.deleted) return after && !after.deleted ? 'add' : 'none';
    return !after || after.deleted ? 'delete' : 'change';
  };
  const after = await afterOf(first);
  const op = await opOf(first);
  const sameTable = main.filter((r) => r.table === first.table);
  if (sameTable.length > 1 && (op === 'add' || op === 'delete')) {
    const ops = await Promise.all(sameTable.map(opOf));
    if (ops.every((o) => o === op)) return `${op === 'add' ? 'Added' : 'Deleted'} ${sameTable.length} ${many}`;
  }
  const b = first.before;
  const name = nameOf(after) || nameOf(b);
  const what = name ? quote(name) : `a ${one}`;
  if (first.table === 'settings') return 'Changed settings';
  if (op === 'add') return `Added ${what}`;
  if (op === 'delete') return `Deleted ${what}`;
  if (first.table === 'tasks' && b?.status !== 'done' && after?.status === 'done') return `Marked ${what} done`;
  if (first.table === 'tasks' && b?.status === 'done' && after?.status !== 'done') return `Reopened ${what}`;
  if (first.table === 'events' && !b?.done && after?.done) return `Checked off ${what}`;
  if (first.table === 'events' && b?.done && !after?.done) return `Unchecked ${what}`;
  if (first.table === 'goals') return `Changed goal ${what}`;
  return `Edited ${what}`;
}

/** For tests: forget all history. */
export function resetUndo(): void {
  clearTimeout(timer);
  undoStack.length = 0;
  redoStack.length = 0;
  open = null;
  openLabel = null;
  scopeDepth = 0;
  emit({ kind: 'empty' });
}
