// Shared by the background page, popup, settings and blocked page.
'use strict';

const DEFAULTS = {
  code: '', // the connection code from Planner › Setup › Menu bar & widgets
  sites: ['youtube.com', 'reddit.com', 'instagram.com', 'x.com', 'twitter.com', 'tiktok.com', 'facebook.com'],
  kinds: ['work', 'class'], // which calendar blocks turn focus mode on
  wholeDay: false, // also block between blocks, from the first to the last one of the day
  overrideWait: 20, // seconds to wait before "I need it for this block" works
  overrideMinutes: 10, // how long that lets the site in
  breakMinutes: 5,
  breakWait: 10, // seconds to wait before a break starts
  focusLengths: [25, 50], // the popup's "Focus now" buttons, in minutes
};

const KIND_LABELS = {
  work: 'Planner work blocks', class: 'Classes', club: 'Clubs and meetings', personal: 'Personal',
  key: 'Key dates', workout: 'Workouts', meal: 'Meals', travel: 'Travel',
};

async function getSettings() {
  const { settings } = await browser.storage.local.get('settings');
  return { ...DEFAULTS, ...(settings || {}) };
}
async function saveSettings(patch) {
  const cur = await getSettings();
  await browser.storage.local.set({ settings: { ...cur, ...patch } });
}

function parseCode(code) {
  const m = /^plnr1:([A-Za-z0-9_-]+)$/.exec((code || '').trim());
  if (!m) return null;
  let b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  try {
    const o = JSON.parse(atob(b64));
    if (!o.u || !o.a || !o.k) return null;
    return { url: new URL(o.u).origin, anon: o.a, key: o.k };
  } catch {
    return null;
  }
}

async function rpc(code, fn, args) {
  const c = parseCode(code);
  if (!c) throw new Error('No connection code yet (Planner settings).');
  const r = await fetch(`${c.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: c.anon, Authorization: `Bearer ${c.anon}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await r.text();
  if (!r.ok) {
    let msg = text;
    try { msg = JSON.parse(text).message || text; } catch { /* plain text */ }
    if (/Could not find the function/i.test(msg)) msg = 'The database needs the add-on SQL first (Planner README › Firefox add-on).';
    throw new Error(msg);
  }
  return text ? JSON.parse(text) : null;
}

/** Today's date and the minute of the day in the planner's time zone. */
function nowIn(tz) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date()).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

function fmtMin(m, h24 = true) {
  const h = Math.floor(m / 60) % 24;
  const mm = String(m % 60).padStart(2, '0');
  if (h24) return `${String(h).padStart(2, '0')}:${mm}`;
  return `${h % 12 || 12}:${mm} ${h < 12 ? 'am' : 'pm'}`;
}

function hostMatches(host, sites) {
  const h = (host || '').toLowerCase().replace(/^www\./, '');
  return sites.some((s) => {
    const x = s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
    return x && (h === x || h.endsWith('.' + x));
  });
}

/**
 * Is focus mode on right now, and why. Pure: takes the feed, settings and a clock, so the
 * popup, blocked page and background all agree.
 */
function focusState(feed, s, state, at = Date.now()) {
  const tz = feed && feed.tz;
  const now = nowIn(tz);
  const h24 = feed && feed.show ? feed.show.h24 !== false : true;
  const today = ((feed && feed.items) || []).filter((it) => it.d === now.date);
  const focusItems = today.filter((it) => s.kinds.includes(it.k) && !it.done);
  const current = focusItems.find((it) => it.s <= now.minute && now.minute < it.e) || null;
  const next = focusItems.find((it) => it.s > now.minute) || null;
  let on = false;
  let reason = null;
  let until = null; // minute of the day
  if (state.manualUntil && at < state.manualUntil) {
    const d = new Date(state.manualUntil);
    on = true;
    reason = 'Focus session';
    until = d.getHours() * 60 + d.getMinutes();
  } else if (current) {
    on = true;
    reason = current.t;
    until = current.e;
  } else if (s.wholeDay && focusItems.length) {
    const first = Math.min(...focusItems.map((i) => i.s));
    const last = Math.max(...focusItems.map((i) => i.e));
    // Meals, workouts and travel are real breaks even in whole-day mode.
    const resting = today.some((it) => ['meal', 'workout', 'travel'].includes(it.k) && it.s <= now.minute && now.minute < it.e);
    if (now.minute >= first && now.minute < last && !resting) {
      on = true;
      reason = next ? `Workday: next up ${next.t} at ${fmtMin(next.s, h24)}` : 'Workday';
      until = next ? next.s : last;
    }
  }
  const onBreak = on && state.breakUntil && at < state.breakUntil && !(state.manualUntil && at < state.manualUntil);
  return { on: on && !onBreak, planned: on, onBreak: !!onBreak, reason, until, current, next, h24, now };
}
