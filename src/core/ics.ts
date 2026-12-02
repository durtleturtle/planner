// Reads a calendar file (.ics), such as WebReg's "Export to Calendar", and
// turns it into courses, weekly class meetings, finals and other events.
// Runs entirely in the app: no AI, no server.

import type { Day, ISODate, MeetingKind, Term } from './types';
import { addDays, weekday } from './dates';

export interface IcsEvent {
  summary: string;
  location: string | null;
  description: string | null;
  date: ISODate; // local date of the first occurrence
  start_min: number | null; // null = all day
  end_min: number | null;
  endDate: ISODate | null; // for multi-day all-day events
  byDay: Day[] | null; // weekly recurrence days
  until: ISODate | null;
}

export interface ImportedMeeting {
  kind: MeetingKind;
  days: Day[];
  start_min: number;
  end_min: number;
  location: string | null;
}

export interface ImportedCourse {
  code: string;
  instructor: string | null;
  term: string | null;
  meetings: ImportedMeeting[];
}

export interface ImportedExam {
  code: string;
  title: string; // "Final exam"
  kind: 'final' | 'midterm';
  date: ISODate;
  start_min: number | null;
  end_min: number | null;
  location: string | null;
}

export interface ImportedEvent {
  title: string;
  date: ISODate;
  endDate: ISODate | null;
  start_min: number | null;
  end_min: number | null;
  location: string | null;
}

export interface IcsImport {
  courses: ImportedCourse[];
  exams: ImportedExam[];
  others: ImportedEvent[];
}

const ICS_DAYS: Record<string, Day> = { SU: 'Sun', MO: 'Mon', TU: 'Tue', WE: 'Wed', TH: 'Thu', FR: 'Fri', SA: 'Sat' };
const DAY_ORDER: Day[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Undo line folding and text escaping. */
function unfold(text: string): string[] {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}
const unescape = (v: string) => v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();

/** Local date and minute for an ICS date-time, in the given time zone. */
function parseStamp(value: string, params: string, tz: string): { date: ISODate; minute: number | null } {
  const d = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!d) throw new Error(`Unreadable date: ${value}`);
  const [, y, mo, da, h, mi, , z] = d;
  if (h == null || /VALUE=DATE(?!-)/i.test(params)) return { date: `${y}-${mo}-${da}`, minute: null };
  if (!z) return { date: `${y}-${mo}-${da}`, minute: Number(h) * 60 + Number(mi) };
  // UTC: convert to local time.
  const utc = new Date(Date.UTC(+y, +mo - 1, +da, +h, +mi));
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(utc);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minute: Number(get('hour')) * 60 + Number(get('minute')) };
}

export function parseIcs(text: string, tz = 'America/Los_Angeles'): IcsEvent[] {
  const out: IcsEvent[] = [];
  let cur: Record<string, { value: string; params: string }> | null = null;
  for (const line of unfold(text)) {
    if (/^BEGIN:VEVENT/i.test(line)) cur = {};
    else if (/^END:VEVENT/i.test(line) && cur) {
      const st = cur.DTSTART && parseStamp(cur.DTSTART.value, cur.DTSTART.params, tz);
      if (st) {
        const en = cur.DTEND ? parseStamp(cur.DTEND.value, cur.DTEND.params, tz) : null;
        const rule = cur.RRULE?.value ?? '';
        const byDay = /BYDAY=([A-Z,]+)/i.exec(rule)?.[1].split(',').map((x) => ICS_DAYS[x.slice(-2).toUpperCase()]).filter(Boolean) ?? null;
        const weekly = /FREQ=WEEKLY/i.test(rule);
        const untilRaw = /UNTIL=([0-9TZ]+)/i.exec(rule)?.[1];
        const allDay = st.minute == null;
        out.push({
          summary: unescape(cur.SUMMARY?.value ?? ''),
          location: cur.LOCATION ? unescape(cur.LOCATION.value) || null : null,
          description: cur.DESCRIPTION ? unescape(cur.DESCRIPTION.value) || null : null,
          date: st.date,
          start_min: st.minute,
          end_min: en?.minute ?? null,
          // All-day DTEND is the day after the last day.
          endDate: allDay && en && addDays(en.date, -1) > st.date ? addDays(en.date, -1) : null,
          byDay: weekly ? (byDay?.length ? byDay : [weekday(st.date)]) : null,
          until: untilRaw ? parseStamp(untilRaw, '', tz).date : null,
        });
      }
      cur = null;
    } else if (cur) {
      const m = /^([A-Z-]+)((?:;[^:]*)?):(.*)$/i.exec(line);
      if (m) cur[m[1].toUpperCase()] = { params: m[2], value: m[3] };
    }
  }
  return out;
}

/** "ECON 100A", "econ100a", "HITO 178" → normalized course code. */
export function findCourseCode(s: string): string | null {
  const m = /\b([A-Za-z]{2,5})\s?-?\s?(\d{1,3}[A-Za-z]{0,3})\b/.exec(s);
  if (!m) return null;
  const dept = m[1].toUpperCase();
  if (['ROOM', 'HALL', 'WEEK', 'UNIT', 'LEC', 'SEC'].includes(dept)) return null;
  return `${dept} ${m[2].toUpperCase()}`;
}

function kindOf(s: string): MeetingKind | 'final' | 'midterm' | null {
  const t = ` ${s.toUpperCase()} `;
  if (/\bFI\b|FINAL/.test(t)) return 'final';
  if (/\bMI\b|MIDTERM/.test(t)) return 'midterm';
  if (/\bLE\b|LECTURE/.test(t)) return 'Lecture';
  if (/\bDI\b|DISCUSSION/.test(t)) return 'Discussion';
  if (/\bSE\b|SEMINAR/.test(t)) return 'Seminar';
  if (/\bLA\b|\bLAB\b|LABORATORY/.test(t)) return 'Lab';
  if (/\bST\b|STUDIO/.test(t)) return 'Section';
  if (/\bOH\b|OFFICE HOURS/.test(t)) return 'Office Hours';
  return null;
}

/** Instructor name from a description like "Instructor: Mark Hanna". */
function instructorOf(e: IcsEvent): string | null {
  const m = /(?:instructor|professor|prof\.?)s?\s*[:-]\s*([^\n;]+)/i.exec(e.description ?? '');
  return m ? m[1].trim() : null;
}

const termFor = (terms: Term[], d: ISODate) =>
  terms.find((t) => !t.deleted && d >= addDays(t.classes_start, -7) && d <= (t.finals_end ?? t.classes_end))?.name ?? null;

/**
 * Sort calendar events into courses with weekly meetings, exams, and
 * everything else. Weekly classes can be written as one repeating event or as
 * one event per week; both work.
 */
export function organizeIcs(events: IcsEvent[], terms: Term[]): IcsImport {
  const courses = new Map<string, ImportedCourse>();
  const exams: ImportedExam[] = [];
  const others: ImportedEvent[] = [];
  const course = (code: string, d: ISODate) => {
    if (!courses.has(code)) courses.set(code, { code, instructor: null, term: termFor(terms, d), meetings: [] });
    return courses.get(code)!;
  };
  const addMeeting = (c: ImportedCourse, m: ImportedMeeting) => {
    // Same kind, time and place on another day: merge the days.
    const same = c.meetings.find((x) => x.kind === m.kind && x.start_min === m.start_min && x.end_min === m.end_min && x.location === m.location);
    if (same) same.days = DAY_ORDER.filter((d) => same.days.includes(d) || m.days.includes(d));
    else c.meetings.push(m);
  };

  // One-off events that repeat at the same time each week are really weekly classes.
  const singles = events.filter((e) => !e.byDay && e.start_min != null);
  const weeklyKey = (e: IcsEvent) => `${e.summary}|${weekday(e.date)}|${e.start_min}|${e.end_min}|${e.location ?? ''}`;
  const counts = new Map<string, number>();
  for (const e of singles) counts.set(weeklyKey(e), (counts.get(weeklyKey(e)) ?? 0) + 1);
  const seenWeekly = new Set<string>();

  for (const e of events) {
    const code = findCourseCode(e.summary) ?? findCourseCode(e.description ?? '');
    const kind = kindOf(`${e.summary} ${e.description ?? ''}`);
    const repeats = !!e.byDay || (e.start_min != null && (counts.get(weeklyKey(e)) ?? 0) >= 3);
    if (code && (kind === 'final' || kind === 'midterm') && !e.byDay) {
      course(code, e.date);
      exams.push({
        code, kind, title: kind === 'final' ? 'Final exam' : 'Midterm', date: e.date,
        start_min: e.start_min, end_min: e.end_min, location: e.location,
      });
      continue;
    }
    if (code && repeats && e.start_min != null && e.end_min != null) {
      if (!e.byDay) {
        const k = weeklyKey(e);
        if (seenWeekly.has(k)) continue;
        seenWeekly.add(k);
      }
      const c = course(code, e.date);
      c.instructor ??= instructorOf(e);
      addMeeting(c, {
        kind: (kind as MeetingKind) ?? 'Lecture',
        days: e.byDay ?? [weekday(e.date)],
        start_min: e.start_min,
        end_min: e.end_min,
        location: e.location,
      });
      continue;
    }
    others.push({ title: e.summary, date: e.date, endDate: e.endDate, start_min: e.start_min, end_min: e.end_min, location: e.location });
  }
  for (const c of courses.values()) {
    c.meetings.sort((a, b) => ['Lecture', 'Seminar', 'Discussion', 'Section', 'Lab', 'Office Hours'].indexOf(a.kind)
      - ['Lecture', 'Seminar', 'Discussion', 'Section', 'Lab', 'Office Hours'].indexOf(b.kind));
  }
  return { courses: [...courses.values()].sort((a, b) => a.code.localeCompare(b.code)), exams, others };
}
