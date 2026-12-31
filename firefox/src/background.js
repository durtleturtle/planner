// Keeps a copy of today's planner blocks, decides when focus mode is on, blocks the sites on
// your list while it is, and adds pages to the planner as tasks.
'use strict';

let feed = null;
let settings = { ...DEFAULTS };
let state = { manualUntil: 0, breakUntil: 0, allow: {} };
let lastError = null;
let lastOn = false;

const BLOCKED = browser.runtime.getURL('blocked.html');

async function load() {
  const got = await browser.storage.local.get(['feed', 'state']);
  feed = got.feed || null;
  state = { ...state, ...(got.state || {}) };
  settings = await getSettings();
}
const saveState = () => browser.storage.local.set({ state });

async function refreshFeed() {
  if (!parseCode(settings.code)) {
    lastError = 'No connection code yet';
    return;
  }
  try {
    const data = await rpc(settings.code, 'menubar_read', { p_key: parseCode(settings.code).key });
    if (!data) throw new Error('The code was not recognised. Copy it again from the planner.');
    feed = data;
    lastError = null;
    await browser.storage.local.set({ feed });
  } catch (e) {
    lastError = String(e.message || e);
  }
  evaluate();
}

const allowed = (host) => Object.entries(state.allow || {}).some(([site, until]) => Date.now() < until && hostMatches(host, [site]));
const status = () => focusState(feed, settings, state);

function shouldBlock(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  return status().on && hostMatches(u.hostname, settings.sites) && !allowed(u.hostname);
}

const blockedUrl = (url) => `${BLOCKED}?u=${encodeURIComponent(url)}`;

browser.webRequest.onBeforeRequest.addListener(
  (d) => (shouldBlock(d.url) ? { redirectUrl: blockedUrl(d.url) } : {}),
  { urls: ['<all_urls>'], types: ['main_frame'] },
  ['blocking'],
);

// Sites like YouTube change pages without loading a new one: catch those too.
browser.tabs.onUpdated.addListener((tabId, info) => {
  if (info.url && shouldBlock(info.url)) browser.tabs.update(tabId, { url: blockedUrl(info.url) });
});

async function sweepTabs() {
  for (const t of await browser.tabs.query({})) {
    if (t.url && shouldBlock(t.url)) browser.tabs.update(t.id, { url: blockedUrl(t.url) });
  }
}

function evaluate() {
  const st = status();
  browser.browserAction.setBadgeText({ text: st.on ? 'on' : st.onBreak ? 'brk' : '' });
  browser.browserAction.setBadgeBackgroundColor({ color: st.on ? '#3b82f6' : '#8a8a87' });
  browser.browserAction.setTitle({ title: st.on ? `Focus: ${st.reason}` : 'Planner' });
  if (st.on && !lastOn) sweepTabs();
  lastOn = st.on;
  // Tidy finished allowances.
  for (const [k, v] of Object.entries(state.allow || {})) if (Date.now() >= v) delete state.allow[k];
}

async function addTask({ title, notes, due, est }) {
  const id = await rpc(settings.code, 'planner_add_task', {
    p_key: parseCode(settings.code).key,
    p_title: title,
    p_notes: notes || null,
    p_due: due || null,
    p_est_min: est ? Number(est) : null,
  });
  return id;
}

browser.runtime.onMessage.addListener(async (msg) => {
  switch (msg.type) {
    case 'status':
      return { st: status(), settings, connected: !!feed && !lastError, error: lastError, feedUrl: feed && feed.url, updated: feed && feed.updated };
    case 'refresh':
      await refreshFeed();
      return true;
    case 'focusNow':
      state.manualUntil = Date.now() + msg.minutes * 60000;
      state.breakUntil = 0;
      await saveState();
      evaluate();
      return true;
    case 'endFocus':
      state.manualUntil = 0;
      await saveState();
      evaluate();
      return true;
    case 'break':
      state.breakUntil = Date.now() + settings.breakMinutes * 60000;
      await saveState();
      evaluate();
      return true;
    case 'allow': {
      const site = settings.sites.find((s) => hostMatches(msg.host, [s])) || msg.host;
      state.allow = { ...(state.allow || {}), [site]: Date.now() + settings.overrideMinutes * 60000 };
      await saveState();
      return true;
    }
    case 'addTask':
      return addTask(msg.task);
    default:
      return null;
  }
});

browser.storage.onChanged.addListener(async (ch) => {
  if (ch.settings) {
    settings = await getSettings();
    if ((ch.settings.oldValue || {}).code !== (ch.settings.newValue || {}).code) await refreshFeed();
    evaluate();
  }
});

// Right-click a page or link: add it to the planner.
browser.contextMenus.create({ id: 'add-page', title: 'Add page to planner', contexts: ['page'] });
browser.contextMenus.create({ id: 'add-link', title: 'Add link to planner', contexts: ['link'] });
browser.contextMenus.onClicked.addListener(async (info, tab) => {
  const link = info.menuItemId === 'add-link';
  const title = link ? (info.linkText || info.linkUrl) : tab.title;
  const url = link ? info.linkUrl : tab.url;
  try {
    await addTask({ title: title.slice(0, 200), notes: url });
    browser.notifications.create({ type: 'basic', iconUrl: 'icon.svg', title: 'Added to planner', message: title.slice(0, 120) });
  } catch (e) {
    browser.notifications.create({ type: 'basic', iconUrl: 'icon.svg', title: "Couldn't add it", message: String(e.message || e) });
  }
});

load().then(() => {
  refreshFeed();
  setInterval(refreshFeed, 2 * 60000);
  setInterval(evaluate, 15000);
});
