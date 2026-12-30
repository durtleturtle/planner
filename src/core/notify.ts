// The text of the 10 pm "tomorrow's plan" notification. Shared by the hourly
// cloud job (which sends it) and the test drive (which shows it).

import { addDays, fmtDuration, fmtTime, weekday } from './dates';
import { withDefaults } from './defaults';
import { outlineWeek } from './outline';
import type { Snapshot } from './recurrence';
import type { ISODate, PlanSummary } from './types';

export function nightMessage(sum: PlanSummary, snap: Snapshot, planDate: ISODate): { title: string; body: string } {
  const s = withDefaults(snap.settings?.data);
  const parts: string[] = [];
  parts.push(sum.totalWorkMin ? `${fmtDuration(sum.totalWorkMin)} of work across ${sum.tasks.length} task${sum.tasks.length === 1 ? '' : 's'}.` : 'No work blocks needed.');
  if (sum.firstItem) parts.push(`First: ${sum.firstItem.title} at ${fmtTime(sum.firstItem.start_min, true)}.`);
  if (sum.dueTomorrow.length) parts.push(`Due: ${sum.dueTomorrow.map((d) => d.title).join(', ')}.`);
  if (sum.overdue.length) parts.push(`Overdue: ${sum.overdue.map((o) => o.title).join(', ')}. Still planned until you tick or delete ${sum.overdue.length === 1 ? 'it' : 'them'}.`);
  if (sum.atRisk.length) parts.push(`⚠️ Doesn't fit: ${sum.atRisk.map((a) => a.title).join(', ')}. Open the app to choose a fix.`);
  if (sum.weekendAsk?.length) {
    const day = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    parts.push(`🗓️ OK to work more on the weekend? ${sum.weekendAsk.map((a) => `${day(a.date)} would need ~${fmtDuration(a.minutes)}`).join(', ')} (limit: Sat ${fmtDuration(s.weekendSoftMin)}, Sun ${s.sundaySoftMin ? fmtDuration(s.sundaySoftMin) : 'free'}). Open Today to answer.`);
  }
  const moved = (sum.projects ?? []).filter((p) => p.status === 'weekend' || p.status === 'dropped');
  if (moved.length) parts.push(`Tight week: ${moved.map((p) => `${p.name} ${p.status === 'weekend' ? 'moved to the weekend' : 'skipped'}`).join(', ')}.`);
  if (sum.skipped?.length) parts.push(`Keeps getting skipped: ${sum.skipped.map((x) => x.title).join(', ')}.`);
  // Sunday night: a rough outline of the week ahead.
  if (weekday(planDate) === 'Mon') {
    const w = outlineWeek(snap, { date: addDays(planDate, -1), minute: s.planAt });
    const busiest = [...w.days].sort((a, b) => b.workMin - a.workMin)[0];
    const due = w.days.reduce((a, d) => a + d.due.length, 0);
    parts.push(`Week ahead: about ${fmtDuration(w.totalWorkMin)} of work${busiest?.workMin ? `, busiest ${weekday(busiest.date)} (${fmtDuration(busiest.workMin)})` : ''}, ${due} deadline${due === 1 ? '' : 's'}.`);
    // Only what tonight's "Doesn't fit" didn't already name.
    const named = new Set(sum.atRisk.map((a) => a.title));
    const more = w.atRisk.filter((a) => !named.has(a.title));
    if (more.length) parts.push(`Heads-up: ${more.map((a) => a.title).join(', ')} may not fit as things stand.`);
  }
  return { title: "Tomorrow's plan is ready", body: parts.join(' ') };
}
