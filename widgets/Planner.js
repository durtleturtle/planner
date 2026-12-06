// Planner widgets for Scriptable (free on the App Store) — iPhone and iPad.
//
// One script, two widgets. Long-press a Scriptable widget › Edit Widget:
//   Script: Planner     Parameter: day    → today's timeline (the default)
//   Script: Planner     Parameter: tasks  → upcoming tasks, in the order the planner will get to them
// Small, medium and large sizes all work (and extra large on iPad). On the Lock Screen,
// the rectangular and inline widgets show what's on now or next.
//
// First time: open Scriptable and run this script once. It asks for your connection
// code (in the planner: Setup › Menu bar & widgets › Copy code). Run it again any time
// to change the code or preview the widgets.
//
// It reads the same small copy of your week as the Mac menu bar, which the planner
// uploads after each sync and every hour. Widgets refresh when iOS allows (about every
// 15 minutes); the last copy is kept for when you're offline. Nothing here changes your
// planner: tapping a widget opens the app (see OPEN_WITH below).

// What tapping a widget does:
//   'settings' (default) — whatever the widget's own settings say. To open the planner app: a
//                          Shortcut "Open Planner" (Open URLs → webapp://durtleturtle.github.io/planner/),
//                          then Edit Widget › When Interacting: Open URL,
//                          URL: shortcuts://run-shortcut?name=Open%20Planner
//   'app'                — the script sets the webapp:// link itself
//   'safari'             — the website in Safari
const OPEN_WITH = 'settings';

const KEYCHAIN = 'planner.connection';
const CACHE_FILE = 'planner-feed.json';

// ───────────────────────── Pure helpers (no Scriptable APIs) ─────────────────────────

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function b64decode(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  let out = '';
  let buf = 0;
  let bits = 0;
  for (const ch of s) {
    buf = (buf << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buf >> bits) & 0xff);
    }
  }
  return out;
}

/** "plnr1:…" → { u: Supabase address, a: public key, k: your secret key } or null. */
function parseCode(code) {
  const m = /^plnr1:([A-Za-z0-9_-]+)$/.exec(String(code || '').trim());
  if (!m) return null;
  try {
    const o = JSON.parse(b64decode(m[1]));
    return o && typeof o.u === 'string' && typeof o.a === 'string' && typeof o.k === 'string' ? o : null;
  } catch (e) {
    return null;
  }
}

const pad2 = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const minuteOf = (d) => d.getHours() * 60 + d.getMinutes();
function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + n));
}
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dateOf(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** 24-hour clock unless the app is set to 12-hour (Setup › Planner rules › Display). */
let H24 = true;
/** 570 → "09:30" (24-hour), or "9:30" / "9:30am" with the am/pm. */
function fmtTime(min, withAmPm) {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  if (H24) return `${pad2(h)}:${pad2(m)}`;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? ':' + pad2(m) : ''}${withAmPm ? (h < 12 ? 'am' : 'pm') : ''}`;
}
function fmtRange(s, e) {
  const sameHalf = s < 720 === e < 720;
  return `${fmtTime(s, !sameHalf)}–${fmtTime(e, true)}`;
}
/** 25 → "25m", 130 → "2h 10m". */
function fmtDur(min) {
  const m = Math.max(1, Math.round(min));
  if (m < 60) return `${m}m`;
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`;
}
/** "Today", "Tomorrow", "Fri", or "Dec 9" more than a week out. */
function relDay(iso, today) {
  if (iso === today) return 'Today';
  if (iso === addDays(today, 1)) return 'Tomorrow';
  if (iso === addDays(today, -1)) return 'Yesterday';
  const d = dateOf(iso);
  if (iso > today && iso <= addDays(today, 6)) return WEEKDAYS[d.getDay()];
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}
function shorten(s, n) {
  return s.length > n ? s.slice(0, n - 1).trim() + '…' : s;
}

/**
 * Today, as the widgets see it. Events are over once their time passes; work blocks
 * you've checked off drop off (unchecked ones just pass, like the menu bar).
 */
function dayModel(feed, now) {
  const today = isoDate(now);
  const min = minuteOf(now);
  const items = (feed.items || [])
    .filter((i) => !i.done)
    .map((i) => ({ ...i }))
    .sort((a, b) => a.d.localeCompare(b.d) || a.s - b.s || a.e - b.e);
  const todays = items.filter((i) => i.d === today);
  const current = todays.filter((i) => i.s <= min && min < i.e).sort((a, b) => b.s - a.s)[0] || null;
  const upcoming = todays.filter((i) => i.s > min);
  const remaining = todays.filter((i) => i.e > min);
  const nextDay = items.find((i) => i.d > today);
  const tomorrow = nextDay ? items.filter((i) => i.d === nextDay.d) : [];
  const doneText = (feed.show && String(feed.show.doneText || '').trim()) || 'Done for the day';
  H24 = !(feed.show && feed.show.h24 === false);
  return {
    today,
    min,
    todays,
    current,
    next: upcoming[0] || null,
    remaining,
    done: remaining.length === 0,
    doneText,
    tomorrow,
    tomorrowDate: nextDay ? nextDay.d : null,
  };
}

/** One line for a task: "ECON 100A · due Fri · ≈ Tomorrow 2pm". */
function taskMeta(t, today) {
  const parts = [];
  if (t.code) parts.push(t.code);
  if (t.due) {
    // Today and tomorrow get the date too, so there's no doubt which day.
    const r = relDay(t.due, today);
    const d = dateOf(t.due);
    const dated = r === 'Today' || r === 'Tomorrow' ? `${r.toLowerCase()} (${MONTHS[d.getMonth()]} ${d.getDate()})` : r;
    parts.push(`due ${dated}${t.dueMin != null ? ' ' + fmtTime(t.dueMin, true) : ''}`);
  }
  if (t.n) parts.push(`${t.n.p ? '≈ ' : ''}${relDay(t.n.d, today)} ${fmtTime(t.n.s, true)}`);
  else if (t.start && t.start > today) parts.push(`starts ${relDay(t.start, today)}`);
  return parts.join(' · ');
}

/**
 * Lay out timed items in columns so overlapping ones sit side by side.
 * Returns [{ item, col, cols }].
 */
function columns(items) {
  const out = [];
  let group = [];
  let groupEnd = -1;
  const flush = () => {
    const ends = [];
    const placed = group.map((it) => {
      let c = ends.findIndex((e) => e <= it.s);
      if (c < 0) {
        c = ends.length;
        ends.push(it.e);
      } else ends[c] = it.e;
      return { item: it, col: c };
    });
    for (const p of placed) out.push({ ...p, cols: ends.length });
    group = [];
  };
  for (const it of [...items].sort((a, b) => a.s - b.s || b.e - a.e)) {
    if (group.length && it.s >= groupEnd) flush();
    group.push(it);
    groupEnd = Math.max(groupEnd, it.e);
  }
  if (group.length) flush();
  return out;
}

/** Which hours a timeline of `hours` hours should show: from just before now, inside the day's items. */
function timelineWindow(todays, min, hours) {
  const first = todays.length ? Math.floor(Math.min(...todays.map((i) => i.s)) / 60) : 8;
  const last = todays.length ? Math.ceil(Math.max(...todays.map((i) => i.e)) / 60) : 22;
  let start = Math.max(first, Math.floor(min / 60) - 1);
  start = Math.min(start, Math.max(first, last - hours));
  start = Math.max(0, Math.min(start, 24 - hours));
  return { start, end: start + hours };
}

/** The link a widget opens: the installed web app, or Safari. */
function openLink(url, view) {
  if (!url || OPEN_WITH === 'settings') return null;
  if (OPEN_WITH === 'safari') return url + '#' + view;
  // webapp:// opens the installed Home Screen app (it ignores the #view part).
  return 'webapp://' + url.replace(/^https?:\/\//, '');
}

// ───────────────────────── Scriptable: data ─────────────────────────

const fm = typeof FileManager !== 'undefined' ? FileManager.local() : null;
const cachePath = () => fm.joinPath(fm.documentsDirectory(), CACHE_FILE);

async function loadFeed(conn) {
  let url = conn.u;
  while (url.endsWith('/')) url = url.slice(0, -1);
  const req = new Request(url + '/rest/v1/rpc/menubar_read');
  req.method = 'POST';
  req.timeoutInterval = 15;
  req.headers = { 'Content-Type': 'application/json', apikey: conn.a };
  if (!conn.a.startsWith('sb_')) req.headers.Authorization = 'Bearer ' + conn.a;
  req.body = JSON.stringify({ p_key: conn.k });
  try {
    const text = await req.loadString();
    const status = req.response && req.response.statusCode;
    if (status && status !== 200) throw new Error('error ' + status);
    if (!text || text.trim() === 'null') return { feed: null, problem: 'Not connected: make a new code in Setup › Menu bar & widgets' };
    const feed = JSON.parse(text);
    fm.writeString(cachePath(), JSON.stringify({ at: Date.now(), feed }));
    return { feed, problem: null };
  } catch (e) {
    if (fm.fileExists(cachePath())) {
      const c = JSON.parse(fm.readString(cachePath()));
      return { feed: c.feed, problem: 'Offline', stale: c.at };
    }
    return { feed: null, problem: "Couldn't load your day (offline?)" };
  }
}

// ───────────────────────── Scriptable: drawing ─────────────────────────

const C = {
  bg: () => Color.dynamic(new Color('#ffffff'), new Color('#1c1c1e')),
  text: () => Color.dynamic(new Color('#1d1d1f'), new Color('#f5f5f7')),
  muted: () => Color.dynamic(new Color('#6e6e73'), new Color('#98989d')),
  faint: () => Color.dynamic(new Color('#aeaeb2'), new Color('#636366')),
  red: () => new Color('#ff3b30'),
  late: () => Color.dynamic(new Color('#c4271e'), new Color('#ff6961')),
};
const isDark = () => (typeof Device !== 'undefined' && Device.isUsingDarkAppearance ? Device.isUsingDarkAppearance() : false);

function text(stack, s, size, weight, color, lines) {
  const t = stack.addText(s);
  t.font = weight === 'bold' ? Font.boldSystemFont(size) : weight === 'semibold' ? Font.semiboldSystemFont(size)
    : weight === 'medium' ? Font.mediumSystemFont(size) : Font.systemFont(size);
  t.textColor = color || C.text();
  t.lineLimit = lines || 1;
  return t;
}

/** A colored bar, like Calendar's. */
function bar(stack, hex, h) {
  const b = stack.addStack();
  b.size = new Size(4, h);
  b.cornerRadius = 2;
  b.backgroundColor = new Color(hex || '#8a8a87');
  return b;
}

function header(w, model, family) {
  const row = w.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  const d = dateOf(model.today);
  text(row, WEEKDAYS[d.getDay()].toUpperCase(), family === 'small' ? 11 : 12, 'bold', C.red());
  row.addSpacer(5);
  text(row, `${MONTHS[d.getMonth()]} ${d.getDate()}`, family === 'small' ? 11 : 12, 'semibold', C.text());
  row.addSpacer();
  return row;
}

/** An agenda row: bar · title / time (· location). */
function agendaRow(w, it, model, opts) {
  const row = w.addStack();
  row.layoutHorizontally();
  row.spacing = 7;
  const isNow = model.current && it === model.current;
  bar(row, it.c, opts.compact ? 26 : 30);
  const col = row.addStack();
  col.layoutVertically();
  text(col, it.t, opts.compact ? 12 : 13, 'semibold', C.text(), 1);
  const when = isNow ? `Now · ${fmtDur(it.e - model.min)} left` : fmtRange(it.s, it.e);
  const sub = when + (it.loc && !opts.compact ? ` · ${it.loc}` : '');
  text(col, sub, opts.compact ? 10.5 : 11, isNow ? 'semibold' : 'regular', isNow ? C.red() : C.muted(), 1);
  row.addSpacer();
  return row;
}

function doneBlock(w, model, small) {
  const row = w.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  const img = row.addImage(SFSymbol.named('checkmark.circle.fill').image);
  img.imageSize = new Size(small ? 14 : 16, small ? 14 : 16);
  img.tintColor = new Color('#34c759');
  row.addSpacer(5);
  text(row, model.doneText, small ? 13 : 14, 'semibold', C.text(), 2);
  row.addSpacer();
  if (model.tomorrow.length) {
    w.addSpacer(small ? 6 : 8);
    text(w, relDay(model.tomorrowDate, model.today).toUpperCase(), 10, 'semibold', C.muted());
    w.addSpacer(3);
    for (const it of model.tomorrow.slice(0, small ? 1 : 2)) {
      agendaRow(w, it, { ...model, current: null }, { compact: true });
      w.addSpacer(4);
    }
  }
}

/** The large/extra-large timeline: hour lines, colored blocks, a red "now" line. */
function timelineImage(model, width, height) {
  const dark = isDark();
  const hours = Math.max(4, Math.min(12, Math.round(height / 34)));
  const win = timelineWindow(model.todays, model.min, hours);
  const dc = new DrawContext();
  dc.size = new Size(width, height);
  dc.opaque = false;
  dc.respectScreenScale = true;
  const gutter = 34;
  const top = 6;
  const hh = (height - top - 4) / hours;
  const y = (m) => top + ((m - win.start * 60) / 60) * hh;
  const line = new Color(dark ? '#3a3a3c' : '#e5e5ea');
  const label = new Color(dark ? '#8e8e93' : '#8e8e93');
  dc.setFont(Font.mediumSystemFont(9));
  for (let h = win.start; h <= win.end; h++) {
    const yy = y(h * 60);
    dc.setFillColor(line);
    dc.fillRect(new Rect(gutter, yy, width - gutter, 0.7));
    dc.setTextColor(label);
    dc.drawTextInRect(fmtTime(h * 60, true), new Rect(0, yy - 6, gutter - 5, 12));
  }
  const visible = model.todays.filter((i) => i.e > win.start * 60 && i.s < win.end * 60);
  for (const { item: it, col, cols } of columns(visible)) {
    const x0 = gutter + 3 + ((width - gutter - 3) / cols) * col;
    const w = (width - gutter - 3) / cols - 2;
    const y0 = Math.max(y(it.s), top);
    const y1 = Math.min(y(it.e), height - 2);
    const h = Math.max(10, y1 - y0 - 1.5);
    const past = it.e <= model.min;
    const fill = new Color(it.c || '#8a8a87', past ? 0.12 : dark ? 0.32 : 0.2);
    // A solid base first, so hour lines don't show through the tinted block.
    for (const color of [new Color(dark ? '#1c1c1e' : '#ffffff'), fill]) {
      const p = new Path();
      p.addRoundedRect(new Rect(x0, y0, w, h), 4, 4);
      dc.addPath(p);
      dc.setFillColor(color);
      dc.fillPath();
    }
    dc.setFillColor(new Color(it.c || '#8a8a87', past ? 0.4 : 1));
    dc.fillRect(new Rect(x0, y0, 3, h));
    if (h >= 11) {
      dc.setTextColor(new Color(dark ? '#f5f5f7' : '#1d1d1f', past ? 0.45 : 1));
      dc.setFont(Font.semiboldSystemFont(h >= 24 ? 10.5 : 9.5));
      // One line unless the title needs two and the block has room for them.
      const needs = Math.ceil((it.t.length * 5.6) / Math.max(20, w - 8));
      const titleLines = h >= 36 && needs > 1 ? 2 : 1;
      dc.drawTextInRect(it.t, new Rect(x0 + 6, y0 + 1.5, w - 8, Math.min(h - 2, titleLines * 13)));
      if (h >= 24 + (titleLines - 1) * 12) {
        dc.setFont(Font.systemFont(9));
        dc.setTextColor(new Color(dark ? '#c7c7cc' : '#636366', past ? 0.45 : 1));
        dc.drawTextInRect(fmtRange(it.s, it.e) + (it.loc ? ` · ${it.loc}` : ''), new Rect(x0 + 6, y0 + 1.5 + titleLines * 12.5, w - 8, 12));
      }
    }
  }
  if (model.min >= win.start * 60 && model.min <= win.end * 60) {
    const yy = y(model.min);
    dc.setFillColor(new Color('#ff3b30'));
    dc.fillRect(new Rect(gutter - 2, yy - 0.75, width - gutter + 2, 1.5));
    dc.fillEllipse(new Rect(gutter - 5, yy - 3.5, 7, 7));
  }
  return dc.getImage();
}

// Rough widget sizes in points (the image is scaled to fit whatever the device uses).
const SIZES = {
  large: { w: 338, h: 354 },
  extraLarge: { w: 715, h: 330 },
};

function dayWidget(feed, family, problem, now) {
  const w = new ListWidget();
  w.backgroundColor = C.bg();
  const model = dayModel(feed, now);
  const small = family === 'small';
  w.setPadding(small ? 12 : 14, small ? 12 : 14, small ? 12 : 12, small ? 12 : 14);
  header(w, model, family);
  w.addSpacer(small ? 6 : 8);

  if (family === 'large' || family === 'extraLarge') {
    if (model.done) {
      doneBlock(w, model, false);
      w.addSpacer();
    } else {
      const status = model.current
        ? `Now: ${model.current.t} · ${fmtDur(model.current.e - model.min)} left`
        : model.next ? `Next: ${model.next.t} in ${fmtDur(model.next.s - model.min)}` : '';
      if (status) text(w, status, 12, 'semibold', model.current ? C.red() : C.muted(), 1);
      w.addSpacer(6);
      const sz = SIZES[family];
      const img = w.addImage(timelineImage(model, sz.w - 28, sz.h - 62));
      img.resizable = true;
      img.applyFittingContentMode();
    }
  } else {
    if (model.done) doneBlock(w, model, small);
    else {
      const max = small ? 2 : 3;
      const rows = model.remaining.slice(0, max);
      for (const it of rows) {
        agendaRow(w, it, model, { compact: small });
        w.addSpacer(small ? 5 : 6);
      }
      const more = model.remaining.length - rows.length;
      if (more > 0) text(w, `+${more} more today`, 10, 'medium', C.faint());
    }
    w.addSpacer();
  }
  if (problem) text(w, problem, 9, 'regular', C.faint());
  // Refresh at the next start or end (so "Now" moves on), or in 15 minutes.
  const edges = model.todays.flatMap((i) => [i.s, i.e]).filter((m) => m > model.min);
  const nextEdge = edges.length ? Math.min(...edges) : null;
  const wait = nextEdge != null ? Math.min(15, Math.max(1, nextEdge - model.min)) : 15;
  w.refreshAfterDate = new Date(now.getTime() + wait * 60000);
  const link = openLink(feed.url, 'today');
  if (link) w.url = link;
  return w;
}

function tasksWidget(feed, family, problem, now) {
  const w = new ListWidget();
  w.backgroundColor = C.bg();
  const today = isoDate(now);
  const small = family === 'small';
  w.setPadding(small ? 12 : 14, small ? 12 : 14, 12, small ? 12 : 14);
  const tasks = feed.tasks || [];
  const head = w.addStack();
  head.layoutHorizontally();
  head.centerAlignContent();
  text(head, 'UP NEXT', 11, 'bold', C.red());
  head.addSpacer();
  if (tasks.length) text(head, String(tasks.length >= 15 ? '15+' : tasks.length), 11, 'semibold', C.muted());
  w.addSpacer(small ? 5 : 8);
  if (!tasks.length) {
    text(w, 'No open tasks', 13, 'semibold', C.text());
    w.addSpacer();
  } else {
    const max = small ? 3 : family === 'medium' ? 3 : family === 'extraLarge' ? 8 : 9;
    for (const t of tasks.slice(0, max)) {
      const row = w.addStack();
      row.layoutHorizontally();
      row.spacing = 7;
      const dot = row.addImage(SFSymbol.named('circle').image);
      dot.imageSize = new Size(small ? 11 : 13, small ? 11 : 13);
      dot.tintColor = new Color(t.c || '#4b8ff6');
      const col = row.addStack();
      col.layoutVertically();
      text(col, (t.urgent ? '❗' : '') + t.t, small ? 11.5 : 13, 'semibold', C.text(), 1);
      const meta = t.late ? `${taskMeta(t, today)} · after it's due` : taskMeta(t, today);
      if (meta && !(small && !t.late && !t.n)) text(col, small ? shorten(meta, 26) : meta, small ? 9.5 : 10.5, t.late ? 'semibold' : 'regular', t.late ? C.late() : C.muted(), 1);
      row.addSpacer();
      w.addSpacer(small ? 4 : family === 'medium' ? 5 : 7);
    }
    w.addSpacer();
  }
  if (problem) text(w, problem, 9, 'regular', C.faint());
  w.refreshAfterDate = new Date(now.getTime() + 15 * 60000);
  const link = openLink(feed.url, 'tasks');
  if (link) w.url = link;
  return w;
}

/** Lock Screen: what's on now or next. */
function accessoryWidget(feed, family, now) {
  const w = new ListWidget();
  const m = dayModel(feed, now);
  const line = m.current
    ? `${m.current.t} · ${fmtDur(m.current.e - m.min)} left`
    : m.next ? `${m.next.t} ${fmtTime(m.next.s, true)}` : m.doneText;
  if (family === 'accessoryInline') {
    text(w, line, 12, 'regular');
  } else {
    if (m.current || m.next) {
      const it = m.current || m.next;
      text(w, m.current ? 'NOW' : `NEXT · in ${fmtDur(it.s - m.min)}`, 10, 'bold');
      text(w, it.t, 13, 'semibold', undefined, 1);
      text(w, fmtRange(it.s, it.e) + (it.loc ? ` · ${it.loc}` : ''), 11, 'regular', undefined, 1);
    } else text(w, m.doneText, 13, 'semibold', undefined, 2);
  }
  const edges = m.todays.flatMap((i) => [i.s, i.e]).filter((x) => x > m.min);
  w.refreshAfterDate = new Date(now.getTime() + Math.min(15, edges.length ? Math.max(1, Math.min(...edges) - m.min) : 15) * 60000);
  const link = openLink(feed.url, 'today');
  if (link) w.url = link;
  return w;
}

function messageWidget(msg) {
  const w = new ListWidget();
  w.backgroundColor = C.bg();
  text(w, 'Planner', 13, 'bold', C.text());
  w.addSpacer(4);
  text(w, msg, 12, 'regular', C.muted(), 4);
  return w;
}

function makeWidget(feed, which, family, problem, now) {
  if (!feed) return messageWidget(problem || 'Open Scriptable and run Planner to connect.');
  if (family && family.startsWith('accessory')) return accessoryWidget(feed, family, now);
  return which === 'tasks' ? tasksWidget(feed, family, problem, now) : dayWidget(feed, family, problem, now);
}

// ───────────────────────── Run ─────────────────────────

async function askForCode() {
  const a = new Alert();
  a.title = 'Connect to your planner';
  a.message = 'Paste your connection code (Setup › Menu bar & widgets › Copy code).';
  const clip = Pasteboard.paste();
  a.addTextField('plnr1:…', parseCode(clip) ? clip.trim() : '');
  a.addAction('Connect');
  a.addCancelAction('Cancel');
  if ((await a.presentAlert()) === -1) return null;
  const code = a.textFieldValue(0).trim();
  if (!parseCode(code)) {
    const bad = new Alert();
    bad.title = "That isn't a connection code";
    bad.message = 'It starts with plnr1: — copy it from Setup › Menu bar & widgets.';
    bad.addAction('OK');
    await bad.presentAlert();
    return null;
  }
  Keychain.set(KEYCHAIN, code);
  return parseCode(code);
}

async function main() {
  const which = String((typeof args !== 'undefined' && args.widgetParameter) || 'day').trim().toLowerCase().startsWith('task') ? 'tasks' : 'day';
  let conn = Keychain.contains(KEYCHAIN) ? parseCode(Keychain.get(KEYCHAIN)) : null;

  if (config.runsInWidget) {
    if (!conn) {
      Script.setWidget(messageWidget('Open Scriptable and run Planner once to connect.'));
      return Script.complete();
    }
    const { feed, problem } = await loadFeed(conn);
    Script.setWidget(makeWidget(feed, which, config.widgetFamily, problem, new Date()));
    return Script.complete();
  }

  // Run in the app: connect, or preview.
  if (!conn) conn = await askForCode();
  if (!conn) return Script.complete();
  const menu = new Alert();
  menu.title = 'Planner widgets';
  menu.message = 'Add a Scriptable widget to your Home Screen, choose this script, and set the parameter to "day" or "tasks".';
  const options = ['Preview Day (medium)', 'Preview Day (large)', 'Preview Tasks (medium)', 'Preview Tasks (large)', 'Change connection code'];
  for (const o of options) menu.addAction(o);
  menu.addCancelAction('Done');
  const pick = await menu.presentAlert();
  if (pick === 4) {
    await askForCode();
    return Script.complete();
  }
  if (pick < 0) return Script.complete();
  const { feed, problem } = await loadFeed(conn);
  const family = pick % 2 === 0 ? 'medium' : 'large';
  const w = makeWidget(feed, pick < 2 ? 'day' : 'tasks', family, problem, new Date());
  await (family === 'medium' ? w.presentMedium() : w.presentLarge());
  Script.complete();
}

// (Scriptable has its own `module`, so tests on a computer set a flag instead.)
if (globalThis.__PLANNER_TEST__) {
  globalThis.__PLANNER_TEST__.exports = { openLink, parseCode, b64decode, dayModel, taskMeta, columns, timelineWindow, fmtTime, fmtRange, fmtDur, relDay, makeWidget, main };
} else {
  await main();
}
