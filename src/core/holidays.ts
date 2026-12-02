import type { ISODate } from './types';
import { addDays, fmtDate, weekday } from './dates';

export interface Holiday {
  date: ISODate;
  name: string;
  /** Campus is closed: no lectures are generated. */
  noClass: boolean;
}

function nthWeekday(year: number, month: number, dow: number, n: number): ISODate {
  // dow: 0 = Sunday ... 6 = Saturday; month 1-12; n = 1..5 or -1 for last
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1, 12));
    const offset = (dow - first.getUTCDay() + 7) % 7;
    first.setUTCDate(1 + offset + (n - 1) * 7);
    return fmtDate(first);
  }
  const last = new Date(Date.UTC(year, month, 0, 12));
  const offset = (last.getUTCDay() - dow + 7) % 7;
  last.setUTCDate(last.getUTCDate() - offset);
  return fmtDate(last);
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** US holidays for a year, flagged by whether a UC campus is normally closed. */
export function usHolidays(year: number): Holiday[] {
  const thanksgiving = nthWeekday(year, 11, 4, 4);
  const list: Holiday[] = [
    { date: ymd(year, 1, 1), name: "New Year's Day", noClass: true },
    { date: nthWeekday(year, 1, 1, 3), name: 'Martin Luther King Jr. Day', noClass: true },
    { date: ymd(year, 2, 14), name: "Valentine's Day", noClass: false },
    { date: nthWeekday(year, 2, 1, 3), name: "Presidents' Day", noClass: true },
    // UC observes this on a date that varies (often a nearby Friday), so the
    // campus closure is entered as a school break instead.
    { date: ymd(year, 3, 31), name: 'César Chávez Day', noClass: false },
    { date: nthWeekday(year, 5, 1, -1), name: 'Memorial Day', noClass: true },
    { date: ymd(year, 6, 19), name: 'Juneteenth', noClass: true },
    { date: ymd(year, 7, 4), name: 'Independence Day', noClass: true },
    { date: nthWeekday(year, 9, 1, 1), name: 'Labor Day', noClass: true },
    { date: ymd(year, 10, 31), name: 'Halloween', noClass: false },
    { date: ymd(year, 11, 11), name: 'Veterans Day', noClass: true },
    { date: thanksgiving, name: 'Thanksgiving Day', noClass: true },
    { date: addDays(thanksgiving, 1), name: 'Day after Thanksgiving', noClass: true },
    { date: ymd(year, 12, 24), name: 'Christmas Eve', noClass: true },
    { date: ymd(year, 12, 25), name: 'Christmas Day', noClass: true },
    { date: ymd(year, 12, 31), name: "New Year's Eve", noClass: true },
  ];
  // Federal holidays on a weekend are observed on the nearest weekday.
  const observed: Holiday[] = [];
  for (const h of list) {
    if (!h.noClass) continue;
    const w = weekday(h.date);
    if (['Independence Day', 'Veterans Day', 'Juneteenth', "New Year's Day", 'Christmas Day'].includes(h.name)) {
      if (w === 'Sat') observed.push({ date: addDays(h.date, -1), name: `${h.name} (observed)`, noClass: true });
      if (w === 'Sun') observed.push({ date: addDays(h.date, 1), name: `${h.name} (observed)`, noClass: true });
    }
  }
  return [...list, ...observed].sort((a, b) => a.date.localeCompare(b.date));
}

const cache = new Map<number, Holiday[]>();
export function holidaysBetween(from: ISODate, to: ISODate): Holiday[] {
  const out: Holiday[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    if (!cache.has(y)) cache.set(y, usHolidays(y));
    for (const h of cache.get(y)!) if (h.date >= from && h.date <= to) out.push(h);
  }
  return out;
}
