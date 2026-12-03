import {
  DEFAULT_AREAS, DEFAULT_BREAKS, DEFAULT_ROUTINES, DEFAULT_SETTINGS, DEFAULT_TERMS,
} from '../core/defaults';
import { db, getMeta, setMeta } from './db';
import { patch } from './repo';
import { save } from './repo';

export const SETTINGS_ID = 'settings';

/** First run: fill in your areas, quarter dates, routines and planner settings. */
export async function seedIfEmpty(): Promise<boolean> {
  const existing = await db.settings.get(SETTINGS_ID);
  if (existing) return false;
  await save('areas', DEFAULT_AREAS, true);
  await save('terms', DEFAULT_TERMS, true);
  await save('events', DEFAULT_BREAKS, true);
  await save('routines', DEFAULT_ROUTINES, true);
  await save('settings', { id: SETTINGS_ID, data: structuredClone(DEFAULT_SETTINGS) }, true);
  return true;
}

/**
 * One-time updates to routines that still have their original default times,
 * so new defaults reach an app that was set up before them. Anything you've
 * edited yourself is left alone.
 */
export async function migrateDefaults(): Promise<void> {
  await migrateMenubarMeals();
  if (await getMeta<boolean>('migrated:morning-v2', false)) return;
  const t = (h: number, m = 0) => h * 60 + m;
  const byId = new Map(DEFAULT_ROUTINES.map((r) => [r.id, r]));
  // Old default → new default for the morning routine (Dec 2026).
  const moves: [string, [number, number]][] = [
    ['Upper Workout + Swim', [t(6), t(7, 30)]],
    ['Lower Workout', [t(6), t(7, 30)]],
    ['Breakfast', [t(7, 30), t(8)]],
  ];
  for (const r of await db.routines.toArray()) {
    const def = byId.get(r.id);
    if (!def || r.deleted) continue;
    const old = moves.find(([name]) => name === def.name)?.[1];
    if (old && r.start_min === old[0] && r.end_min === old[1] && def.days.join() === r.days.join()) {
      await patch('routines', r.id, { start_min: def.start_min, end_min: def.end_min });
    }
  }
  const ready = DEFAULT_ROUTINES.find((r) => r.name === 'Get ready');
  if (ready && !(await db.routines.get(ready.id)) && (await db.settings.get(SETTINGS_ID))) await save('routines', ready);
  await setMeta('migrated:morning-v2', true);
}

/** Dec 2026: meals count in the Mac menu bar by default. Only changes the old default list, never one you picked. */
async function migrateMenubarMeals(): Promise<void> {
  if (await getMeta<boolean>('migrated:menubar-meals', false)) return;
  const row = await db.settings.get(SETTINGS_ID);
  const kinds = row?.data?.menubar?.kinds as string[] | undefined;
  const oldDefault = ['class', 'key', 'club', 'work', 'personal', 'workout', 'travel'];
  if (row && kinds && kinds.length === oldDefault.length && oldDefault.every((k) => kinds.includes(k))) {
    const data = row.data!;
    // Saved as the planner's own change, so it isn't an undo step.
    await save('settings', { ...row, data: { ...data, menubar: { ...data.menubar!, kinds: [...data.menubar!.kinds, 'meal'] } } }, true);
  }
  await setMeta('migrated:menubar-meals', true);
}
