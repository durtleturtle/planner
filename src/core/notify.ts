// The text of the 10 pm "tomorrow's plan" notification. Shared by the hourly
// cloud job (which sends it) and the test drive (which shows it).

import { addDays, fmtDuration, fmtTime, weekday } from './dates';
import { withDefaults } from './defaults';
import { outlineWeek } from './outline';
import type { Snapshot } from './recurrence';
import type { CalEvent, ISODate, PlanSummary } from './types';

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

/** Today's work blocks that are over (or under way, once your check-in time has come) and not ticked. */
export function checkInBlocks(snap: Snapshot, date: ISODate, minute: number): CalEvent[] {
  const s = withDefaults(snap.settings?.data);
  return snap.events
    .filter((e) => !e.deleted && e.source === 'planner' && e.calendar === 'work' && e.date === date && !e.done && e.start_min != null)
    // Over, or under way once check-in time has come (blocks still to come tonight aren't asked about).
    .filter((e) => (e.end_min ?? 0) <= minute || (minute >= s.checkIn.at && e.start_min! <= minute))
    .sort((a, b) => a.start_min! - b.start_min!);
}

/** The evening check-in notification, or null when there's nothing to go through. */
export function checkInMessage(snap: Snapshot, date: ISODate, minute: number): { title: string; body: string } | null {
  const blocks = checkInBlocks(snap, date, minute);
  const due = snap.tasks.filter((t) => !t.deleted && t.status !== 'done' && t.due_date === date);
  if (!blocks.length && !due.length) return null;
  const parts: string[] = [];
  if (blocks.length) parts.push(`${blocks.length} block${blocks.length === 1 ? '' : 's'} not ticked: ${blocks.map((b) => b.title).join(', ')}.`);
  if (due.length) parts.push(`Due today and open: ${due.map((t) => t.title).join(', ')}.`);
  parts.push('Done, partly or not? Tonight\'s plan uses your answers.');
  return { title: 'Evening check-in', body: parts.join(' ') };
}

/** The weekly look-ahead notification. */
export function weekAheadMessage(snap: Snapshot, now: { date: ISODate; minute: number }): { title: string; body: string } {
  const s = withDefaults(snap.settings?.data);
  const w = outlineWeek(snap, now);
  const busiest = [...w.days].sort((a, b) => b.workMin - a.workMin)[0];
  const heavy = w.days.filter((d) => d.workMin > s.weekdayCapMin).map((d) => weekday(d.date));
  const due = w.days.reduce((a, d) => a + d.due.length, 0);
  const parts = [
    `About ${fmtDuration(w.totalWorkMin)} of work${busiest?.workMin ? `, busiest ${weekday(busiest.date)} (${fmtDuration(busiest.workMin)})` : ''}, ${due} deadline${due === 1 ? '' : 's'}.`,
  ];
  if (heavy.length) parts.push(`Over your daily limit: ${heavy.join(', ')}.`);
  if (w.atRisk.length) parts.push(`May not fit: ${w.atRisk.map((a) => a.title).join(', ')}.`);
  parts.push('Open to see each day.');
  return { title: 'Your week ahead', body: parts.join(' ') };
}
