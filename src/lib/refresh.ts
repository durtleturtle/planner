import { addDays, startOfWeek } from '../core/dates';
import { withDefaults } from '../core/defaults';
import { orphanReviewIds } from '../core/examprep';
import { outlineWeek } from '../core/outline';
import { planDay } from '../core/planner';
import { appNow } from './clock';
import { autoPlan, runPlanner } from './autoplan';
import { loadSnapshot } from './data';
import { remove, save } from './repo';
import { syncNow, type SyncState } from './sync';
import { undoable } from './undo';

/**
 * The Refresh button: get the latest from your other devices, clear out what
 * deleted or finished tasks left behind, and work out every warning again.
 * Today's remaining blocks stay where they are (that's what Re-plan is for);
 * tomorrow's plan, if it's already made, is rebuilt.
 */
export async function refreshAll(): Promise<SyncState> {
  await syncNow();
  await undoable('Refreshed your plan and warnings', rebuildWarnings);
  return syncNow();
}

export async function rebuildWarnings(): Promise<void> {
  let snap = await loadSnapshot();
  const s = withDefaults(snap.settings?.data);
  const now = appNow(s.timezone);
  const tomorrow = addDays(now.date, 1);

  // Reviews for exams you've deleted go too.
  const orphans = orphanReviewIds(snap);
  if (orphans.length) {
    await remove('tasks', orphans, true);
    snap = await loadSnapshot();
  }
  // Blocks still to come for tasks that no longer exist or are done.
  const open = new Set(snap.tasks.filter((t) => t.status !== 'done').map((t) => t.id));
  const stale = snap.events.filter((e) =>
    e.source === 'planner' && e.task_id && !e.done && !open.has(e.task_id)
    && (e.date > now.date || (e.date === now.date && (e.end_min ?? 0) > now.minute)));
  if (stale.length) {
    await remove('events', stale.map((e) => e.id), true);
    snap = await loadSnapshot();
  }

  if (snap.plans.some((p) => p.date === tomorrow)) await runPlanner(tomorrow);
  else await autoPlan();

  // Today's warnings: what won't fit from tomorrow on, if today's remaining blocks get done (the same
  // question the nightly plan asks). Judging by the hours left today would call everything late short.
  snap = await loadSnapshot();
  const today = snap.plans.find((p) => p.date === now.date);
  if (!today) return;
  const next = snap.plans.find((p) => p.date === tomorrow);
  const ahead = next ? { atRisk: next.summary.atRisk, projects: next.summary.projects ?? [] } : outlineWeek(snap, now, tomorrow);
  const fresh = planDay({ snap, planDate: now.date, now, generatedBy: 'device' }).plan.summary;
  const sameWeek = startOfWeek(now.date, s.weekStart) === startOfWeek(tomorrow, s.weekStart);
  await save('plans', {
    ...today,
    summary: {
      ...today.summary,
      // Overdue tasks have their own box.
      atRisk: ahead.atRisk.filter((a) => !a.dueDate || a.dueDate >= now.date).map(({ id, title, dueDate, shortMin }) => ({ id, title, dueDate, shortMin })),
      projects: sameWeek && ahead.projects.length ? ahead.projects : today.summary.projects,
      overdue: fresh.overdue, skipped: fresh.skipped, dueTomorrow: fresh.dueTomorrow,
      tasks: today.summary.tasks.filter((t) => snap.tasks.some((x) => x.id === t.id) || snap.commitments.some((c) => t.id.startsWith(`p:${c.id}:`))),
    },
  }, true);
}
