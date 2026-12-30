// Keeps a saved plan's warnings honest. A plan is written once a night, so its
// warnings can name a task you've since deleted, finished or moved (or a review
// for an exam you've deleted). `liveSummary`
// drops those the moment you look; Refresh (lib/refresh.ts) works them out again.

import { orphanReviewIds } from './examprep';
import type { Snapshot } from './recurrence';
import type { PlanSummary } from './types';

/** A saved plan's summary without anything about tasks or projects that are gone or done. */
export function liveSummary(sum: PlanSummary, snap: Pick<Snapshot, 'tasks' | 'commitments' | 'events'>): PlanSummary {
  const orphans = new Set(orphanReviewIds(snap));
  const open = new Map(snap.tasks.filter((t) => !t.deleted && t.status !== 'done' && !orphans.has(t.id)).map((t) => [t.id, t]));
  const projects = new Set(snap.commitments.filter((c) => !c.deleted && c.active).map((c) => c.id));
  const base = (id: string) => id.split('#')[0]; // paper stages are "task#0", "task#1"…
  return {
    ...sum,
    // A new due date also makes the old "short before …" wrong: Refresh says whether it fits now.
    atRisk: sum.atRisk.filter((a) => {
      const t = open.get(base(a.id));
      return !!t && (t.due_date ?? null) === (a.dueDate ?? null);
    }),
    overdue: sum.overdue.filter((a) => open.has(base(a.id))),
    slipped: (sum.slipped ?? []).filter((a) => open.has(base(a.id))),
    skipped: (sum.skipped ?? []).filter((x) => (x.habit ? projects.has(x.id) : open.has(x.id))),
    projects: (sum.projects ?? []).filter((p) => projects.has(p.id)),
  };
}
