import { isTestDrive } from './clock';
import Dexie, { type Table } from 'dexie';
import type {
  Area, CalEvent, Commitment, Course, CourseMeeting, Goal, Plan, PracticeCardRow, PracticeLogRow, Routine, SettingsRow, Task, Term,
} from '../core/types';

/** Local-only bookkeeping on every row. Never sent to the server. */
export interface Local {
  _dirty?: 0 | 1; // changed here, not yet uploaded
  _local_at?: number; // when it last changed here (ms)
  _only?: string[]; // the unsent change is only these planner fields (planned date, estimate): sent alone
}

export type L<T> = T & Local;

export interface Meta {
  key: string;
  value: unknown;
}

export const TABLES = [
  'areas', 'terms', 'courses', 'meetings', 'events', 'tasks', 'routines', 'commitments', 'plans', 'settings', 'goals',
  'practice_cards', 'practice_log',
] as const;
/** Tables that sync only once their SQL has been run in Supabase; until then they stay on this device. */
export const OPTIONAL_TABLES: readonly TableName[] = ['practice_cards', 'practice_log'];
export type TableName = (typeof TABLES)[number];

export class PlannerDB extends Dexie {
  areas!: Table<L<Area>, string>;
  terms!: Table<L<Term>, string>;
  courses!: Table<L<Course>, string>;
  meetings!: Table<L<CourseMeeting>, string>;
  events!: Table<L<CalEvent>, string>;
  tasks!: Table<L<Task>, string>;
  routines!: Table<L<Routine>, string>;
  commitments!: Table<L<Commitment>, string>;
  plans!: Table<L<Plan>, string>;
  settings!: Table<L<SettingsRow>, string>;
  goals!: Table<L<Goal>, string>;
  practice_cards!: Table<L<PracticeCardRow>, string>;
  practice_log!: Table<L<PracticeLogRow>, string>;
  meta!: Table<Meta, string>;

  constructor(name = isTestDrive ? 'winter-planner-testdrive' : 'winter-planner') {
    super(name);
    this.version(1).stores({
      areas: 'id, _dirty',
      terms: 'id, _dirty',
      courses: 'id, term, _dirty',
      meetings: 'id, course_id, _dirty',
      events: 'id, date, plan_date, task_id, source_key, _dirty',
      tasks: 'id, due_date, status, _dirty',
      routines: 'id, _dirty',
      commitments: 'id, _dirty',
      plans: 'id, date, _dirty',
      settings: 'id, _dirty',
      meta: 'key',
    });
    // v2: short- and long-term goals.
    this.version(2).stores({ goals: 'id, horizon, _dirty' });
    // v3: the Practice tab (flashcard progress, drills and journal).
    this.version(3).stores({ practice_cards: 'id, deck, due, _dirty', practice_log: 'id, deck, date, _dirty' });
  }
}

export const db = new PlannerDB();
/** Your real planner's database (the test drive copies from it, read-only). */
export const openRealDb = () => new PlannerDB('winter-planner');

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const row = await db.meta.get(key);
  return (row?.value as T) ?? fallback;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

export function tableOf(name: TableName): Table<L<any>, string> {
  return (db as any)[name];
}
