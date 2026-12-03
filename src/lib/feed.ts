// Keeps the Mac menu bar's copy of your week up to date. Runs after each sync,
// and only uploads when something it shows actually changed.

import { nowIn } from '../core/dates';
import { withDefaults } from '../core/defaults';
import { addDays } from '../core/dates';
import { buildFeed, feedFingerprint } from '../core/feed';
import { outlineWeek } from '../core/outline';
import { loadSnapshot } from './data';
import { getMeta, setMeta } from './db';
import { currentUserId, sb } from './supabase';

export type FeedResult = 'off' | 'same' | 'sent' | 'error';

/** The address of this app, for the menu bar's "Open Planner". */
export const appUrl = () => location.origin + location.pathname;

let running: Promise<FeedResult> | null = null;

export function publishFeed(force = false): Promise<FeedResult> {
  if (running) return running;
  running = doPublish(force).finally(() => {
    running = null;
  });
  return running;
}

async function doPublish(force: boolean): Promise<FeedResult> {
  const client = sb();
  if (!client) return 'off';
  const snap = await loadSnapshot();
  const s = withDefaults(snap.settings?.data);
  if (!s.menubar.enabled || !s.menubar.key) return 'off';
  const uid = await currentUserId();
  if (!uid) return 'off';
  const now = nowIn(s.timezone);
  // Two weeks of outline is plenty to order the Tasks widget's top 15.
  const outline = outlineWeek(snap, now, addDays(now.date, 14));
  const feed = buildFeed(snap, now.date, { url: s.menubar.appUrl ?? appUrl(), now, outline });
  const print = feedFingerprint(feed) + s.menubar.key;
  if (!force && (await getMeta<string>('menubar:print', '')) === print) return 'same';
  const { error } = await client
    .from('menubar_feed')
    .upsert({ user_id: uid, key: s.menubar.key, data: feed }, { onConflict: 'user_id' });
  if (error) {
    console.warn('Menu bar feed:', error.message);
    return 'error';
  }
  await setMeta('menubar:print', print);
  await setMeta('menubar:sentAt', Date.now());
  return 'sent';
}
