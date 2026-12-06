import { addDays } from '../core/dates';
import { appNow } from './clock';
import { withDefaults } from '../core/defaults';
import { planDay, type PlanResult } from '../core/planner';
import type { ISODate } from '../core/types';
import { getMeta } from './db';
import { loadSnapshot } from './data';
import { patch, remove, save } from './repo';

/** Build the plan for a day on this device and save it. */
export async function runPlanner(planDate: ISODate): Promise<PlanResult> {
  const snap = await loadSnapshot();
  const s = withDefaults(snap.settings?.data);
  const now = appNow(s.timezone);
  const result = planDay({ snap, planDate, now, generatedBy: 'device' });
  if (result.newTasks.length) {
    const upd = new Map(result.taskUpdates.map((u) => [u.id, u]));
    await save('tasks', result.newTasks.map((t) => ({ ...t, predicted_min: upd.get(t.id)?.predicted_min ?? null, do_date: upd.get(t.id)?.do_date ?? null })), true);
  }
  await save('events', result.upserts, true);
  await remove('events', result.removeIds, true);
  for (const u of result.taskUpdates) {
    if (result.newTasks.some((t) => t.id === u.id)) continue;
    const cur = snap.tasks.find((t) => t.id === u.id);
    if (cur && (cur.predicted_min !== u.predicted_min || (cur.do_date ?? null) !== u.do_date)) {
      await patch('tasks', u.id, { predicted_min: u.predicted_min, do_date: u.do_date }, true);
    }
  }
  const prev = snap.plans.find((p) => p.date === planDate);
  await save(
    'plans',
    { ...result.plan, notified_night: prev?.notified_night ?? false, notified_morning: prev?.notified_morning ?? false },
    true,
  );
  return result;
}

/**
 * Decide whether to (re)build a plan when the app opens:
 *  - no plan yet for today -> plan the rest of today
 *  - after 9 pm, no plan for tomorrow, or you changed things since it was made -> plan tomorrow
 * A day's plan never changes once that day has started.
 */
export async function autoPlan(): Promise<ISODate | null> {
  const snap = await loadSnapshot();
  const s = withDefaults(snap.settings?.data);
  const now = appNow(s.timezone);
  const tomorrow = addDays(now.date, 1);
  const planFor = (d: ISODate) => snap.plans.find((p) => p.date === d);

  if (now.minute >= s.planAt - 60) {
    const p = planFor(tomorrow);
    const lastChange = await getMeta<number>('lastUserChange', 0);
    if (!p || Date.parse(p.generated_at) <= lastChange) {
      await runPlanner(tomorrow);
      return tomorrow;
    }
    return null;
  }
  if (!planFor(now.date) && now.minute < s.hardEnd - 30) {
    await runPlanner(now.date);
    return now.date;
  }
  return null;
}
