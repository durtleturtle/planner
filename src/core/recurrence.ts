import type {
  Area, CalEvent, CalendarKind, Commitment, Course, CourseMeeting, Goal, ISODate, Plan, Routine, SettingsRow, Task, Term,
} from './types';
import { addDays, dateRange, daysBetween, startOfWeek, weekday } from './dates';
import { holidaysBetween } from './holidays';
import { campusDay, travelBlocks } from './campus';
import { morningCache } from './morning';
import { withDefaults } from './defaults';

/** Everything the planner and the calendar need, as plain arrays. */
export interface Snapshot {
  areas: Area[];
  terms: Term[];
  courses: Course[];
  meetings: CourseMeeting[];
  events: CalEvent[];
  tasks: Task[];
  routines: Routine[];
  commitments: Commitment[];
  plans: Plan[];
  goals?: Goal[];
  settings?: SettingsRow | null;
  /** Ids of tasks you deleted (so a deleted "Review:" task isn't made again). */
  deletedTaskIds?: string[];
}

export type OccurrenceSource = 'class' | 'routine' | 'holiday' | 'manual' | 'planner' | 'travel';

/** One thing on the calendar on one day. */
export interface Occurrence {
  key: string; // stable per occurrence
  title: string;
  calendar: CalendarKind;
  date: ISODate;
  start_min: number | null; // null = all day
  end_min: number | null;
  location?: string | null;
  notes?: string | null;
  course_id?: string | null;
  area_id?: string | null;
  task_id?: string | null;
  source: OccurrenceSource;
  eventId?: string; // the stored row behind it, if any
  routineId?: string;
  meetingId?: string;
  done?: boolean;
  /** Days of a multi-day all-day event: 1-based index and total. */
  span?: { index: number; total: number };
  /** Highlighted tag shown before the title (class location or code). */
  tag?: string | null;
  /** Title to show after the tag. */
  label?: string;
  /** Part of the week outline: a guess, not a planned block. */
  projected?: boolean;
}

const alive = <T extends { deleted?: boolean }>(xs: T[]) => xs.filter((x) => !x.deleted);

export function noClassDates(snap: Snapshot, from: ISODate, to: ISODate): Set<ISODate> {
  const out = new Set<ISODate>();
  for (const h of holidaysBetween(from, to)) if (h.noClass) out.add(h.date);
  for (const e of alive(snap.events)) {
    if (e.calendar !== 'holiday' || e.cancelled || e.source === 'override') continue;
    const end = e.end_date ?? e.date;
    for (const d of dateRange(e.date < from ? from : e.date, end > to ? to : end)) out.add(d);
  }
  return out;
}

/**
 * Weekdays inside a quarter's class weeks when classes are off (holidays,
 * campus closures), with the reason. Used for the "No classes" marker.
 */
export function noClassDays(snap: Snapshot, from: ISODate, to: ISODate): Map<ISODate, string> {
  const out = new Map<ISODate, string>();
  const terms = alive(snap.terms);
  const inClasses = (d: ISODate) => terms.some((t) => d >= t.classes_start && d <= t.classes_end);
  const weekdayOk = (d: ISODate) => !['Sat', 'Sun'].includes(weekday(d));
  for (const h of holidaysBetween(from, to)) {
    if (h.noClass && inClasses(h.date) && weekdayOk(h.date)) out.set(h.date, h.name);
  }
  for (const e of alive(snap.events)) {
    if (e.calendar !== 'holiday' || e.cancelled || e.source === 'override') continue;
    const end = e.end_date ?? e.date;
    for (const d of dateRange(e.date < from ? from : e.date, end > to ? to : end)) {
      if (inClasses(d) && weekdayOk(d) && !out.has(d)) out.set(d, e.title);
    }
  }
  return out;
}

/**
 * Week of the quarter a date falls in: 1 starts the Monday of the first week
 * of classes; finals week is 11 (or whatever follows the last class week).
 * Null outside any quarter.
 */
export function termWeek(terms: Term[], d: ISODate): number | null {
  for (const t of terms) {
    if (t.deleted) continue;
    const end = t.finals_end ?? t.classes_end;
    const weekOne = startOfWeek(t.classes_start, 'Mon');
    if (d < weekOne || d > end) continue;
    return Math.floor(daysBetween(weekOne, d) / 7) + 1;
  }
  return null;
}

/** True when a routine or commitment limited to certain weeks runs on d. */
export function inChosenWeeks(weeks: number[] | null | undefined, terms: Term[], d: ISODate): boolean {
  if (!weeks || !weeks.length) return true;
  const w = termWeek(terms, d);
  return w != null && weeks.includes(w);
}

function overrideMap(events: CalEvent[]): Map<string, CalEvent> {
  const m = new Map<string, CalEvent>();
  for (const e of events) if (e.source === 'override' && e.source_key && !e.deleted) m.set(e.source_key, e);
  return m;
}

function inTermDays(term: Term, d: ISODate): boolean {
  if (d < term.classes_start || d > term.classes_end) return false;
  if (term.finals_start && term.finals_end && d >= term.finals_start && d <= term.finals_end) return false;
  return true;
}

/** Expand everything that happens between `from` and `to` (inclusive). */
export function expand(snap: Snapshot, from: ISODate, to: ISODate): Occurrence[] {
  const out: Occurrence[] = [];
  const events = alive(snap.events);
  const overrides = overrideMap(events);
  const noClass = noClassDates(snap, from, to);
  const days = dateRange(from, to);

  // 1. Stored events (manual + planner work blocks + placed meals)
  for (const e of events) {
    if (e.source === 'override' || e.cancelled) continue;
    const end = e.end_date ?? e.date;
    if (end < from || e.date > to) continue;
    const span = e.start_min == null && end > e.date ? dateRange(e.date, end) : [e.date];
    span.forEach((d, i) => {
      if (d < from || d > to) return;
      out.push({
        key: `event:${e.id}:${d}`,
        title: e.title,
        calendar: e.calendar,
        date: d,
        start_min: e.start_min ?? null,
        end_min: e.end_min ?? null,
        location: e.location,
        notes: e.notes,
        course_id: e.course_id,
        area_id: e.area_id,
        task_id: e.task_id,
        source: e.source === 'planner' ? 'planner' : 'manual',
        eventId: e.id,
        done: e.done,
        span: span.length > 1 ? { index: i + 1, total: span.length } : undefined,
      });
    });
  }

  // 2. Holidays (built-in list; school breaks come in as manual 'holiday' events)
  for (const h of holidaysBetween(from, to)) {
    out.push({
      key: `holiday:${h.date}:${h.name}`,
      title: h.name,
      calendar: 'holiday',
      date: h.date,
      start_min: null,
      end_min: null,
      source: 'holiday',
    });
  }

  // 3. Class meetings from Courses
  const terms = alive(snap.terms);
  const courses = new Map(alive(snap.courses).map((c) => [c.id, c]));
  for (const m of alive(snap.meetings)) {
    const course = courses.get(m.course_id);
    if (!course) continue;
    const term = terms.find((t) => t.name === course.term);
    if (!term) continue;
    for (const d of days) {
      if (!m.days.includes(weekday(d)) || !inTermDays(term, d) || noClass.has(d)) continue;
      const key = `class:${m.id}:${d}`;
      const ov = overrides.get(key);
      if (ov?.cancelled) continue;
      const loc = ov?.location ?? m.location;
      const byCode = (snap.settings?.data?.classTag ?? 'location') === 'code' || !loc;
      out.push({
        key,
        title: ov?.title ?? `${course.code} ${m.kind}`,
        tag: ov?.title ? undefined : byCode ? course.code : loc,
        label: ov?.title ? undefined : byCode ? m.kind : `${course.code} ${m.kind}`,
        calendar: 'class',
        date: d,
        start_min: ov?.start_min ?? m.start_min,
        end_min: ov?.end_min ?? m.end_min,
        location: ov?.location ?? m.location,
        notes: ov?.notes,
        course_id: course.id,
        area_id: course.area_id,
        source: 'class',
        meetingId: m.id,
        eventId: ov?.id,
      });
    }
  }

  // 3b. Class days: commute in, commute home, then time to decompress.
  const st = withDefaults(snap.settings?.data);
  const morning = morningCache(snap, st);
  if (st.campus.enabled) {
    const byDay = new Map<ISODate, [number, number][]>();
    for (const o of out) {
      if (o.source !== 'class' || o.start_min == null || o.end_min == null) continue;
      if (!byDay.has(o.date)) byDay.set(o.date, []);
      byDay.get(o.date)!.push([o.start_min, o.end_min]);
    }
    for (const [d, times] of byDay) {
      const cd = campusDay(times);
      if (!cd) continue;
      const leave = st.morning.commuteSameTime ? morning(d)?.leave : null;
      for (const b of travelBlocks(cd, st, leave)) {
        out.push({
          key: `travel:${b.kind}:${d}`,
          title: b.kind === 'in' ? 'Commute to campus' : b.kind === 'home' ? 'Commute home' : 'Decompress',
          calendar: b.kind === 'decompress' ? 'personal' : 'travel',
          date: d,
          start_min: b.start,
          end_min: b.end,
          source: 'travel',
        });
      }
    }
  }

  // 4. Fixed routines (club meetings, workouts, breakfast)
  for (const r of alive(snap.routines)) {
    if (!r.active || r.flexible) continue;
    for (const d of days) {
      if (!r.days.includes(weekday(d))) continue;
      if (r.active_from && d < r.active_from) continue;
      if (r.active_until && d > r.active_until) continue;
      if (r.skip_holidays && noClass.has(d)) continue;
      if (!inChosenWeeks(r.weeks, terms, d)) continue;
      const key = `routine:${r.id}:${d}`;
      const ov = overrides.get(key);
      if (ov?.cancelled) continue;
      // Morning routines: same time every day, from the quarter's earliest class.
      const [rs, re] = morning(d)?.times.get(r.id) ?? [r.start_min, r.end_min];
      out.push({
        key,
        title: ov?.title ?? r.name,
        calendar: r.calendar,
        date: d,
        start_min: ov?.start_min ?? rs,
        end_min: ov?.end_min ?? re,
        location: ov?.location ?? r.location,
        notes: ov?.notes,
        area_id: r.area_id,
        source: 'routine',
        routineId: r.id,
        eventId: ov?.id,
      });
    }
  }

  return out.sort(compareOcc);
}

export function compareOcc(a: Occurrence, b: Occurrence): number {
  if (a.date !== b.date) return a.date.localeCompare(b.date);
  const as = a.start_min ?? -1;
  const bs = b.start_min ?? -1;
  if (as !== bs) return as - bs;
  // Same start: what you ticked comes before what a re-plan added in its slot.
  if (!!a.done !== !!b.done) return a.done ? -1 : 1;
  return (a.end_min ?? 0) - (b.end_min ?? 0);
}

export function occurrencesOn(snap: Snapshot, d: ISODate): Occurrence[] {
  return expand(snap, d, d);
}

/** Every date in [from, to] with a holiday or break: used for display. */
export function nextDays(from: ISODate, n: number): ISODate[] {
  return dateRange(from, addDays(from, n - 1));
}
