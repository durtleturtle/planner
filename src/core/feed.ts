// The Mac menu bar feed: the next week of timed items, already expanded
// (classes, routines, commutes, planned work blocks, events), so the Mac helper
// only has to read one small file and count down. It never plans anything.

import { addDays } from './dates';
import { withDefaults } from './defaults';
import type { WeekOutline } from './outline';
import { taskQueue, type QueueGroup } from './queue';
import { expand, type Snapshot } from './recurrence';
import { courseColors } from './tags';
import type { CalendarKind, ColorName, ISODate } from './types';

/** Identifier colors, same as the app's course stripes. */
export const ID_HEX: Record<ColorName, string> = {
  red: '#e5484d', orange: '#f0882b', yellow: '#e2b400', green: '#35b067', teal: '#22aeb0',
  blue: '#3b82f6', purple: '#8b5cf6', pink: '#e5579a', gray: '#8a8a87', brown: '#a8714a',
};

/** Calendar colors, same as the app's blocks. */
export const CAL_HEX: Record<CalendarKind, string> = {
  key: '#f2625b', class: '#9d6be3', club: '#f6923d', holiday: '#45c071', work: '#4b8ff6',
  personal: '#2fb7a6', meal: '#f1c232', workout: '#ee69a8', travel: '#b4b4b0',
};

export interface FeedItem {
  d: ISODate; // date
  s: number; // start, minutes after midnight
  e: number; // end
  t: string; // title
  k: CalendarKind;
  c: string; // color (hex)
  loc?: string;
  done?: boolean;
}

/** A task for the Tasks widget, in priority order. */
export interface FeedTask {
  t: string; // title
  code?: string; // course code
  c: string; // color
  due?: ISODate;
  dueMin?: number;
  g: QueueGroup; // today / next / later / undated
  n?: { d: ISODate; s: number; p?: boolean }; // first block: date, start, projected (≈)
  start?: ISODate; // later tasks: the day to start
  late?: boolean;
  urgent?: boolean;
}

export interface MenubarFeed {
  v: 1;
  tz: string;
  generated: string;
  url: string | null;
  show: { kinds: CalendarKind[]; lookahead: number; maxChars: number; showLeft: boolean; doneText: string; h24: boolean };
  items: FeedItem[];
  /** Open tasks in the order the planner will get to them (first 15). */
  tasks: FeedTask[];
}

export const FEED_DAYS = 7;

export function buildFeed(
  snap: Snapshot,
  today: ISODate,
  opts: {
    days?: number;
    generated?: string;
    url?: string | null;
    /** For the task order: the current time and the outline (leave out for due-date order only). */
    now?: { date: ISODate; minute: number };
    outline?: WeekOutline | null;
  } = {},
): MenubarFeed {
  const s = withDefaults(snap.settings?.data);
  const colors = courseColors(snap.courses);
  const to = addDays(today, (opts.days ?? FEED_DAYS) - 1);
  const items: FeedItem[] = expand(snap, today, to)
    .filter((o) => o.start_min != null && o.end_min != null && !o.projected && o.end_min > o.start_min)
    .map((o) => {
      const course = o.course_id ? colors.get(o.course_id) : undefined;
      const it: FeedItem = {
        d: o.date,
        s: o.start_min!,
        e: o.end_min!,
        t: o.title,
        k: o.calendar,
        c: course ? ID_HEX[course] : CAL_HEX[o.calendar] ?? '#8a8a87',
      };
      if (o.location) it.loc = o.location;
      if (o.done) it.done = true;
      return it;
    })
    .sort((a, b) => a.d.localeCompare(b.d) || a.s - b.s || a.e - b.e);
  const tasks: FeedTask[] = taskQueue(snap, opts.now ?? { date: today, minute: 0 }, opts.outline ?? null)
    .slice(0, 15)
    .map((q) => {
      const t = q.task;
      const code = t.course_id ? snap.courses.find((c) => c.id === t.course_id)?.code : undefined;
      const course = t.course_id ? colors.get(t.course_id) : undefined;
      const ft: FeedTask = { t: t.title, c: course ? ID_HEX[course] : CAL_HEX.work, g: q.group };
      if (code) ft.code = code;
      if (t.due_date) ft.due = t.due_date;
      if (t.due_min != null) ft.dueMin = t.due_min;
      if (q.next) ft.n = q.next.projected ? { d: q.next.date, s: q.next.start_min, p: true } : { d: q.next.date, s: q.next.start_min };
      if (q.startBy) ft.start = q.startBy;
      if (q.late) ft.late = true;
      if (t.urgent) ft.urgent = true;
      return ft;
    });
  const m = s.menubar;
  return {
    v: 1,
    tz: s.timezone,
    generated: opts.generated ?? new Date().toISOString(),
    url: opts.url ?? m.appUrl ?? null,
    show: { kinds: m.kinds, lookahead: m.lookaheadMin, maxChars: m.maxChars, showLeft: m.showLeft, doneText: m.doneText, h24: s.clock24 },
    items,
    tasks,
  };
}

/** Same feed, ignoring when it was made: used to skip uploads that change nothing. */
export function feedFingerprint(f: MenubarFeed): string {
  return JSON.stringify({ ...f, generated: '' });
}

/** The code you paste into the Mac helper: where to read, and your secret key. */
export function connectionCode(supabaseUrl: string, anonKey: string, key: string): string {
  const json = JSON.stringify({ u: supabaseUrl, a: anonKey, k: key });
  const b64 = btoa(json); // only plain ASCII goes in: a URL and two keys
  return 'plnr1:' + b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function parseConnectionCode(code: string): { u: string; a: string; k: string } | null {
  const m = /^plnr1:([A-Za-z0-9_-]+)$/.exec(code.trim());
  if (!m) return null;
  const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
  try {
    const json = atob(b64);
    const o = JSON.parse(json);
    return o && typeof o.u === 'string' && typeof o.a === 'string' && typeof o.k === 'string' ? o : null;
  } catch {
    return null;
  }
}

/** A long random secret, safe to put in a code. */
export function newMenubarKey(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}
