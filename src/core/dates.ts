import type { Day, ISODate } from './types';
import { DAYS } from './types';

// Local-date helpers. All arithmetic is done on UTC-noon Date objects built from
// "YYYY-MM-DD" strings, so daylight-saving changes never shift a date.

export function parseDate(d: ISODate): Date {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day, 12));
}

export function fmtDate(dt: Date): ISODate {
  return dt.toISOString().slice(0, 10);
}

export function addDays(d: ISODate, n: number): ISODate {
  const dt = parseDate(d);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fmtDate(dt);
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / 86400000);
}

export function weekday(d: ISODate): Day {
  // getUTCDay: 0 = Sunday
  const js = parseDate(d).getUTCDay();
  return DAYS[(js + 6) % 7];
}

export function isWeekend(d: ISODate): boolean {
  const w = weekday(d);
  return w === 'Sat' || w === 'Sun';
}

export function dateRange(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Monday of the week containing d. */
/** First day of d's week. Weeks start on Sunday unless you choose Monday in Setup. */
export function startOfWeek(d: ISODate, weekStart: 'Sun' | 'Mon' = 'Sun'): ISODate {
  return addDays(d, -orderedDays(weekStart).indexOf(weekday(d)));
}

/** The seven days in display order. */
export function orderedDays(weekStart: 'Sun' | 'Mon' = 'Sun'): Day[] {
  return weekStart === 'Sun' ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] : DAYS;
}

export function startOfMonth(d: ISODate): ISODate {
  return d.slice(0, 8) + '01';
}

export function endOfMonth(d: ISODate): ISODate {
  const dt = parseDate(startOfMonth(d));
  dt.setUTCMonth(dt.getUTCMonth() + 1);
  dt.setUTCDate(0);
  return fmtDate(dt);
}

/** Current local date and minute in a time zone (default Los Angeles). */
export function nowIn(timeZone = 'America/Los_Angeles', at: Date = new Date()): { date: ISODate; minute: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minute: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

/** 570 -> "9:30 am" */
/** 24-hour clock (14:30) or 12-hour (2:30 pm). Set from Setup › Planner rules › Display. */
let clock24 = true;
export function setClock24(on: boolean): void {
  clock24 = on;
}
export const isClock24 = () => clock24;

export function fmtTime(min: number, short = false): string {
  const h24 = Math.floor(min / 60) % 24;
  const m = min % 60;
  if (clock24) return `${String(h24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  const ap = h24 < 12 ? 'am' : 'pm';
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  if (short) return m === 0 ? `${h}${ap}` : `${h}:${String(m).padStart(2, '0')}${ap}`;
  return `${h}:${String(m).padStart(2, '0')} ${ap}`;
}

/** "09:30" or "9:30" or "9:30pm" -> 570. Returns null if unparseable. */
export function parseTime(s: string): number | null {
  const t = s.trim().toLowerCase().replace(/\s+/g, '');
  const m = t.match(/^(\d{1,2})(?::(\d{2}))?(am|pm|a|p)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  const ap = m[3];
  if (ap) {
    if (h === 12) h = 0;
    if (ap.startsWith('p')) h += 12;
  }
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** "HH:MM" for <input type=time>. */
export function toHHMM(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

export function fmtDuration(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_DAYS: Record<Day, string> = {
  Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday',
};

export function monthName(d: ISODate, long = false): string {
  const i = Number(d.slice(5, 7)) - 1;
  return long
    ? new Date(Date.UTC(2000, i, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })
    : MONTHS[i];
}

/** "Mon, Jan 4" */
export function fmtDay(d: ISODate, opts: { long?: boolean; year?: boolean } = {}): string {
  const w = weekday(d);
  const base = `${opts.long ? LONG_DAYS[w] : w}, ${monthName(d)} ${Number(d.slice(8, 10))}`;
  return opts.year ? `${base}, ${d.slice(0, 4)}` : base;
}

/** Relative label: Today / Tomorrow / Yesterday / weekday / date. */
/** For due dates: "Tomorrow (Mon, Jan 11)", "Today (Sun, Jan 10)"; other days as relDay. */
export function dueDay(d: ISODate, today: ISODate): string {
  const r = relDay(d, today);
  return r === 'Today' || r === 'Tomorrow' || r === 'Yesterday' ? `${r} (${fmtDay(d)})` : r;
}

/** A task's due date and time, e.g. "Tomorrow (Mon, Jan 11) 23:59". */
export function fmtDue(date: ISODate, dueMin: number | null | undefined, today: ISODate, defaultMin = 23 * 60 + 59): string {
  return `${dueDay(date, today)} ${fmtTime(dueMin ?? defaultMin, true)}`;
}

export function relDay(d: ISODate, today: ISODate): string {
  const n = daysBetween(today, d);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  if (n > 1 && n < 7) return LONG_DAYS[weekday(d)];
  return fmtDay(d);
}
