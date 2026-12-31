// The cloud job. Supabase starts it every 15 minutes (planner_kick, see schema.sql), with GitHub's
// hourly schedule as a backup; each run decides what's due:
//   - at/after your plan time (10 pm): review today and plan tomorrow, then notify
//   - at your morning time: send the morning summary
// It uses the same planning code as the app, so results are identical.
//
// Needs: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and for notifications
// VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (and optionally VAPID_SUBJECT).
// Run with FORCE=night, morning, checkin, week or brief to do a step right now.
// The news brief can use ANTHROPIC_API_KEY (optional) for written summaries.

import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';
import { addDays, fmtDuration, fmtTime, nowIn, setClock24, weekday } from '../src/core/dates';
import { briefMessage } from '../src/core/brief';
import { buildFeed } from '../src/core/feed';
import { checkInMessage, nightMessage, weekAheadMessage } from '../src/core/notify';
import { outlineWeek } from '../src/core/outline';
import { withDefaults } from '../src/core/defaults';
import { planDay } from '../src/core/planner';
import { expand, type Snapshot } from '../src/core/recurrence';
import type { Plan, PushSub } from '../src/core/types';
import { runBrief } from './brief';

// Only the project address counts, even if the secret was saved with /rest/v1/ on the end.
const url = process.env.SUPABASE_URL ? new URL(process.env.SUPABASE_URL.trim()).origin : undefined;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.log('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set yet: nothing to do.');
  process.exit(0);
}
const db = createClient(url, key, { auth: { persistSession: false } });
const FORCE = process.env.FORCE ?? '';

const TABLES = ['areas', 'terms', 'courses', 'meetings', 'events', 'tasks', 'routines', 'commitments', 'plans'] as const;

async function all(table: string, userId: string) {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select('*').eq('user_id', userId).eq('deleted', false).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out.map(({ user_id, updated_at, ...r }) => {
    void user_id;
    void updated_at;
    return r;
  });
}

async function loadUser(userId: string): Promise<Snapshot> {
  const [areas, terms, courses, meetings, events, tasks, routines, commitments, plans] = await Promise.all(
    TABLES.map((t) => all(t, userId)),
  );
  const { data: settings } = await db.from('settings').select('id,data').eq('user_id', userId).eq('deleted', false).limit(1);
  // Deleted "Review:" tasks, so they aren't made again.
  const { data: gone } = await db.from('tasks').select('id').eq('user_id', userId).eq('deleted', true).like('title', 'Review:%');
  return {
    areas, terms, courses, meetings, events, tasks, routines, commitments, plans,
    deletedTaskIds: (gone ?? []).map((r: { id: string }) => r.id),
    settings: (settings?.[0] as Snapshot['settings']) ?? null,
  } as unknown as Snapshot;
}

async function upsert(table: string, userId: string, rows: object[]) {
  for (let i = 0; i < rows.length; i += 200) {
    // Always say whether a row is deleted, so a re-created block isn't left marked deleted.
    const chunk = rows.slice(i, i + 200).map((r) => ({ ...r, deleted: (r as { deleted?: boolean }).deleted === true, user_id: userId }));
    const { error } = await db.from(table).upsert(chunk, { onConflict: 'id' });
    if (error) throw new Error(`${table}: ${error.message}`);
  }
}

async function notify(userId: string, payload: { title: string; body: string; url?: string; tag: string }) {
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) {
    console.log('No VAPID keys: skipping notification:', payload.title, '—', payload.body);
    return 0;
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:planner@example.com', pub, priv);
  const { data: subs } = await db.from('push_subscriptions').select('*').eq('user_id', userId).eq('deleted', false);
  let sent = 0;
  for (const s of (subs ?? []) as PushSub[]) {
    try {
      // A new tag each time, so a second notification of the same kind still alerts instead of quietly replacing the first.
      const body = JSON.stringify({ ...payload, tag: `${payload.tag}-${Date.now()}` });
      await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, body, { TTL: 6 * 3600, urgency: 'high' });
      sent++;
      console.log(`  → ${s.device ?? 'device'} (registered ${String((s as PushSub & { updated_at?: string }).updated_at ?? '?').slice(0, 16)})`);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from('push_subscriptions').update({ deleted: true }).eq('id', s.id);
      else console.log('Push failed:', code, (e as Error).message);
    }
  }
  return sent;
}

/** True the first time a key is claimed, so a notification goes out once however often the job runs. */
async function firstTime(userId: string, key: string): Promise<boolean> {
  const { data, error } = await db
    .from('notices')
    .upsert({ id: `${userId}:${key}`, user_id: userId }, { onConflict: 'id', ignoreDuplicates: true })
    .select('id');
  if (error) {
    // Table not made yet (older schema): fall back to the time window alone.
    console.log(`notices: ${error.message}`);
    return true;
  }
  return (data?.length ?? 0) > 0;
}

async function runNight(
  userId: string, snap: Snapshot, planDate: string, now: { date: string; minute: number }, notifyNight = true,
) {
  const s = withDefaults(snap.settings?.data);
  setClock24(s.clock24);
  const existing = snap.plans.find((p) => p.date === planDate);
  const result = planDay({ snap, planDate, now, generatedBy: 'cloud' });

  await upsert('events', userId, result.upserts);
  if (result.removeIds.length) {
    const { error } = await db.from('events').update({ deleted: true }).in('id', result.removeIds);
    if (error) throw new Error(error.message);
  }
  // New tasks (exam reviews) go up whole; for the rest only the planner's two fields change, so a
  // task you edited or deleted on a device while this ran keeps your change.
  const isNew = new Set(result.newTasks.map((t) => t.id));
  const changed = result.taskUpdates.filter((u) => {
    if (isNew.has(u.id)) return false;
    const t = snap.tasks.find((x) => x.id === u.id);
    return !!t && ((t.predicted_min ?? null) !== u.predicted_min || (t.do_date ?? null) !== u.do_date);
  });
  for (let i = 0; i < changed.length; i += 10) {
    const results = await Promise.all(changed.slice(i, i + 10).map((u) =>
      db.from('tasks').update({ predicted_min: u.predicted_min, do_date: u.do_date }).eq('id', u.id)));
    const failed = results.find((r) => r.error);
    if (failed?.error) throw new Error(`tasks: ${failed.error.message}`);
  }
  const upd = new Map(result.taskUpdates.map((u) => [u.id, u]));
  await upsert('tasks', userId, result.newTasks.map((t) => ({ ...t, predicted_min: upd.get(t.id)?.predicted_min ?? null, do_date: upd.get(t.id)?.do_date ?? null })));

  const plan: Plan = { ...result.plan, notified_night: existing?.notified_night ?? false, notified_morning: existing?.notified_morning ?? false };
  const sum = result.plan.summary;
  console.log(`Planned ${planDate}: ${fmtDuration(sum.totalWorkMin)} across ${sum.tasks.length} tasks, ${sum.atRisk.length} at risk.`);

  if (notifyNight && !plan.notified_night && s.nightNotify) {
    const msg = nightMessage(sum, snap, planDate);
    const sent = await notify(userId, { ...msg, url: './#today', tag: 'night-' + planDate });
    plan.notified_night = true;
    console.log(`Night notification sent to ${sent} device(s).`);
  }
  await upsert('plans', userId, [plan]);
}

async function runMorning(userId: string, snap: Snapshot, date: string) {
  const s = withDefaults(snap.settings?.data);
  setClock24(s.clock24);
  const plan = snap.plans.find((p) => p.date === date);
  if (!plan || plan.notified_morning || !s.morningNotify) return;
  const occ = expand(snap, date, date).filter((o) => o.start_min != null && o.calendar !== 'meal');
  const work = occ.filter((o) => o.calendar === 'work');
  const fixed = occ.filter((o) => o.calendar !== 'work' && o.calendar !== 'workout');
  const due = snap.tasks.filter((t) => t.status !== 'done' && t.due_date === date);
  const nextFixed = fixed[0];
  const body = [
    `${fmtDuration(work.reduce((a, o) => a + o.end_min! - o.start_min!, 0))} of work in ${work.length} block${work.length === 1 ? '' : 's'}.`,
    nextFixed ? `${nextFixed.title} at ${fmtTime(nextFixed.start_min!, true)}.` : 'No classes or events.',
    due.length ? `Due today: ${due.map((d) => d.title).join(', ')}.` : '',
  ].filter(Boolean).join(' ');
  const sent = await notify(userId, { title: 'Today', body, url: './#today', tag: 'morning-' + date });
  await upsert('plans', userId, [{ ...plan, notified_morning: true }]);
  console.log(`Morning summary sent to ${sent} device(s).`);
}

/** Keep the Mac menu bar's copy of the next 7 days fresh, even when no device has the app open. */
async function publishMenubar(userId: string, snap: Snapshot, today: string) {
  const s = withDefaults(snap.settings?.data);
  setClock24(s.clock24);
  if (!s.menubar.enabled || !s.menubar.key) return;
  const now = nowIn(s.timezone);
  const outline = outlineWeek(snap, now, addDays(now.date, 14));
  const feed = buildFeed(snap, today, { now, outline });
  const { error } = await db.from('menubar_feed').upsert({ user_id: userId, key: s.menubar.key, data: feed }, { onConflict: 'user_id' });
  if (error) console.log('Menu bar feed:', error.message);
  else console.log(`Menu bar feed: ${feed.items.length} items for the next 7 days.`);
}

async function main() {
  const { data: users, error } = await db.from('settings').select('user_id').eq('deleted', false);
  if (error) throw new Error(error.message);
  if (!users?.length) {
    console.log('No user data yet. Open the app and sign in first.');
    return;
  }
  for (const { user_id: userId } of users as { user_id: string }[]) {
    let snap = await loadUser(userId);
    const s = withDefaults(snap.settings?.data);
    // NOW lets you test as if it were another time, e.g. NOW=2027-01-10T22:05:00-08:00
    const now = nowIn(s.timezone, process.env.NOW ? new Date(process.env.NOW) : new Date());
    console.log(`Local time ${now.date} ${fmtTime(now.minute)} (${s.timezone})`);

    // Night: from plan time until 3 am, make sure the next day is planned.
    const nightTarget =
      FORCE === 'night' ? addDays(now.date, now.minute >= 12 * 60 ? 1 : 0)
        : now.minute >= s.planAt ? addDays(now.date, 1)
          : now.minute < 3 * 60 ? now.date : null;
    if (nightTarget) {
      const p = snap.plans.find((x) => x.date === nightTarget);
      if (FORCE === 'night' || !p || !p.notified_night) await runNight(userId, snap, nightTarget, now);
      else console.log(`${nightTarget} already planned and notified.`);
    }

    // Morning summary, any time in the 3 hours after your morning time.
    if (FORCE === 'morning' || (now.minute >= s.morningAt && now.minute < s.morningAt + 180)) {
      snap = await loadUser(userId);
      if (!snap.plans.find((p) => p.date === now.date)) await runNight(userId, snap, now.date, now, false);
      snap = await loadUser(userId);
      await runMorning(userId, snap, now.date);
    }

    // Evening check-in: within the hour after your check-in time (the job runs hourly).
    if (FORCE === 'checkin' || (s.checkIn.enabled && s.checkIn.notify && now.minute >= s.checkIn.at && now.minute < s.checkIn.at + 60 && (await firstTime(userId, 'checkin-' + now.date)))) {
      const msg = checkInMessage(await loadUser(userId), now.date, now.minute);
      if (msg) console.log(`Check-in sent to ${await notify(userId, { ...msg, url: './#checkin', tag: 'checkin-' + now.date })} device(s).`);
    }
    // Weekly look-ahead: your chosen day, within the hour after its time.
    if (FORCE === 'week' || (s.weekAhead.notify && weekday(now.date) === s.weekAhead.day && now.minute >= s.weekAhead.at && now.minute < s.weekAhead.at + 60 && (await firstTime(userId, 'week-' + now.date)))) {
      const msg = weekAheadMessage(await loadUser(userId), now);
      console.log(`Week ahead sent to ${await notify(userId, { ...msg, url: './#week', tag: 'week-' + now.date })} device(s).`);
    }

    // News brief: once a day, any run from its time until 3 am (GitHub's hourly runs can be hours late).
    // After midnight it still counts as the evening before.
    const briefDue = s.brief.enabled && s.brief.sources.length && (now.minute >= s.brief.at || (s.brief.at >= 12 * 60 && now.minute < 3 * 60));
    if (FORCE === 'brief' || briefDue) {
      const day = now.minute < 3 * 60 && s.brief.at >= 12 * 60 && FORCE !== 'brief' ? addDays(now.date, -1) : now.date;
      const brief = await runBrief(db, userId, s.brief, day, FORCE === 'brief');
      if (brief && s.brief.notify) {
        console.log(`Brief sent to ${await notify(userId, { ...briefMessage(brief), url: './#brief', tag: 'brief-' + day })} device(s).`);
      }
    }

    await publishMenubar(userId, await loadUser(userId), now.date);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
