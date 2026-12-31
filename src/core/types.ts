// Shared data model. Used by the app (stored in IndexedDB) and by the nightly
// cloud job (stored in Supabase). Dates are local "YYYY-MM-DD" strings and
// times are minutes after local midnight, so a 9:30 class is 570.

import type { BriefSettings } from './brief';

export type ISODate = string; // "2027-01-04"
export type Day = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';
export const DAYS: Day[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Columns every synced row has. */
export interface Row {
  id: string;
  updated_at?: string; // set by the server on every write
  deleted?: boolean; // soft delete so other devices learn about it
}

export type AreaKind = 'school' | 'personal';
export interface Area extends Row {
  name: string;
  kind: AreaKind;
  color: ColorName;
  sort?: number;
}

export type ColorName =
  | 'red' | 'orange' | 'yellow' | 'green' | 'teal' | 'blue' | 'purple' | 'pink' | 'gray' | 'brown';

export type Workload = 'Light' | 'Average' | 'Heavy';

export interface Term extends Row {
  name: string; // "Winter 2027"
  classes_start: ISODate;
  classes_end: ISODate;
  finals_start?: ISODate | null;
  finals_end?: ISODate | null;
}

export interface Course extends Row {
  code: string; // "ECON 181"
  title?: string | null;
  term: string; // matches Term.name
  workload?: Workload | null;
  instructor?: string | null;
  instructor_email?: string | null;
  office_hours?: string | null;
  site?: string | null;
  color?: ColorName | null;
  area_id?: string | null;
  notes?: string | null;
}

export type MeetingKind = 'Lecture' | 'Section' | 'Discussion' | 'Lab' | 'Seminar' | 'Office Hours';
export interface CourseMeeting extends Row {
  course_id: string;
  kind: MeetingKind;
  days: Day[];
  start_min: number;
  end_min: number;
  location?: string | null;
}

/** Which colored calendar an event belongs to. */
export type CalendarKind =
  | 'key' // Key Dates (red)
  | 'class' // Classes (purple)
  | 'club' // Social / Clubs (orange)
  | 'holiday' // Holidays & breaks (green)
  | 'work' // Work blocks made by the planner (blue)
  | 'personal' // Personal (teal)
  | 'meal' // Meals (yellow)
  | 'workout' // Workouts (pink)
  | 'travel'; // Commutes (gray)

export type EventSource = 'manual' | 'planner' | 'override';

export interface CalEvent extends Row {
  title: string;
  calendar: CalendarKind;
  date: ISODate;
  end_date?: ISODate | null; // all-day events spanning several days
  start_min?: number | null; // null = all day
  end_min?: number | null;
  location?: string | null;
  notes?: string | null;
  course_id?: string | null;
  area_id?: string | null;
  task_id?: string | null; // work blocks point at their task
  source: EventSource;
  /** For overrides: "routine:<id>:<date>" or "class:<meetingId>:<date>". For planner rows: "plan:<date>:...". */
  source_key?: string | null;
  cancelled?: boolean; // override that removes one occurrence
  done?: boolean;
  /** Set on planner rows: the date of the plan that made it. */
  plan_date?: ISODate | null;
  /** Minutes you actually worked on this block (timer or evening check-in); counts instead of its length. */
  actual_min?: number | null;
}

export type TaskType =
  | 'assignment' | 'exam' | 'quiz' | 'reading' | 'study' | 'writing' | 'task' | 'errand';
export type Size = 'S' | 'M' | 'L' | 'XL';
export type TaskStatus = 'todo' | 'doing' | 'done';
export type Took = 'less' | 'expected' | 'more';

export interface Task extends Row {
  title: string;
  type: TaskType;
  course_id?: string | null;
  area_id?: string | null;
  due_date: ISODate | null;
  due_min?: number | null; // time it's due, if it matters
  size?: Size | null;
  pages?: number | null;
  est_min?: number | null; // your own estimate (minutes)
  predicted_min?: number | null; // the planner's estimate
  progress?: number | null; // 0-100, set by you
  status: TaskStatus;
  done_at?: string | null;
  took?: Took | null;
  difficulty?: 1 | 2 | 3 | 4 | 5 | null;
  /** How much you'll want to put it off: 1 = not at all, 5 = a lot. */
  dread?: 1 | 2 | 3 | 4 | 5 | null;
  /** Another task that must be finished before this one starts. */
  after_id?: string | null;
  /** Project (thesis, Guardian, club…) this task belongs to. */
  project_id?: string | null;
  /** The main push of an article (e.g. drafting): projects set to pause skip their minimum that week. */
  main_push?: boolean | null;
  urgent?: boolean;
  start_date?: ISODate | null; // don't schedule before this date
  do_date?: ISODate | null; // next day the planner scheduled it
  notes?: string | null;
  /** Share of the course grade (%): heavy ones start earlier and win ties; light ones give way first in a crunch. */
  weight?: number | null;
  /** Hard: never slips. Flexible: in a full week it slips (up to a few days) instead of taking evenings or weekends. Empty: hard for class, project and work tasks, flexible for personal ones. */
  deadline?: 'hard' | 'flexible' | null;
  /** Done in one sitting: never split across blocks or days (a timed quiz, a take-home exam). */
  one_sitting?: boolean | null;
  /** "Do next": scheduled as soon as possible, before everything else, lowest number first. */
  next_rank?: number | null;
  /** Minutes timed on its blocks (block timer); used to rate how long it took when you finish it. */
  timed_min?: number | null;
}

export type RoutineCalendar = 'club' | 'personal' | 'meal' | 'workout' | 'key';
export interface Routine extends Row {
  name: string;
  days: Day[];
  start_min: number; // fixed start, or window start if flexible
  end_min: number; // fixed end, or window end if flexible
  flexible?: boolean; // placed by the planner inside the window
  duration_min?: number | null; // for flexible routines
  preferred_min?: number | null; // for flexible routines: ideal start
  calendar: RoutineCalendar;
  area_id?: string | null;
  location?: string | null;
  active_from?: ISODate | null;
  active_until?: ISODate | null;
  active: boolean;
  skip_holidays?: boolean;
  /** Only these weeks of the quarter (1–10, 11 = finals week). Empty = every week. */
  weeks?: number[] | null;
  /** Fixed routines block time like a class. Flexible ones are placed nightly. */
}

export type TimeOfDay = 'morning' | 'afternoon' | 'evening' | 'any';
/** What kind of project: class-level work stays on weekdays in a crunch; personal and club work moves to the weekend. */
export type ProjectCategory = 'class' | 'personal' | 'club';
/** What a project's sessions mostly are right now; sets how hard they count as. */
export type ProjectFocus = 'research' | 'drafting' | 'editing' | 'mixed' | 'practice';

/** A project (thesis, writing, club) or standing commitment with a weekly minimum. */
export interface Commitment extends Row {
  name: string;
  category?: ProjectCategory | null; // default 'personal'
  focus?: ProjectFocus | null; // default 'mixed'
  total_hours?: number | null; // hours of work left in all; sets the catch-up pace
  hours_per_week: number; // weekly minimum (0 = only its tasks get scheduled)
  max_per_day_min?: number | null;
  days: Day[];
  preferred: TimeOfDay;
  difficulty?: 1 | 2 | 3 | 4 | 5 | null;
  area_id?: string | null;
  start_date?: ISODate | null;
  end_date?: ISODate | null;
  /** Only these weeks of the quarter (1–10, 11 = finals week). Empty = every week. */
  weeks?: number[] | null;
  active: boolean;
  notes?: string | null;
  /** Skip this project's weekly minimum in weeks with an article's main push (Guardian/Prospect drafting). */
  pause_for_articles?: boolean | null;
  /** Steps that "Start…" turns into dated tasks (e.g. a Guardian article). */
  template?: TemplateStep[] | null;
  /** The goal whose next unchecked step names this project's practice blocks. */
  goal_id?: string | null;
  /** Your priority order (1 = most important; classes always come first). Unset = after the ranked ones. */
  priority?: number | null;
}

/** One step of a project template: a task due `day` days after the start. */
export interface TemplateStep {
  title: string;
  day: number; // due this many days after the start date (0 = the start day)
  hours: number; // estimate
  difficulty: 1 | 2 | 3 | 4 | 5;
  type?: TaskType;
  main_push?: boolean; // the heavy part: pauses projects set to pause that week
  urgent?: boolean; // do it right away (e.g. interview requests)
  repeat_weekly_until_end?: boolean; // e.g. weekly edits until the publish date
}

export interface PlanSummary {
  totalWorkMin: number;
  tasks: { id: string; title: string; minutes: number; remainingAfter: number; dueDate: ISODate | null }[];
  atRisk: { id: string; title: string; dueDate: ISODate | null; shortMin: number }[];
  overdue: { id: string; title: string; dueDate: ISODate | null }[];
  doneToday: { id: string; title: string }[];
  missedBlocks: { taskId: string | null; title: string; minutes: number }[];
  /** Tasks whose planned blocks you've skipped two or more times lately. */
  skipped?: { id: string; title: string; times: number; habit?: boolean }[];
  /** Projects this week: minimum, done, and whether a crunch moved or dropped it. */
  projects?: { id: string; name: string; targetMin: number; doneMin: number; status: 'normal' | 'weekend' | 'dropped' | 'paused' }[];
  /** Weekend days that would need more than your weekend limit: asks for your OK. */
  weekendAsk?: { date: ISODate; minutes: number }[];
  dueTomorrow: { id: string; title: string }[];
  /** Flexible deadlines that will finish after their date (a full week): when they'll be done. */
  slipped?: { id: string; title: string; dueDate: ISODate; until: ISODate }[];
  firstItem?: { title: string; start_min: number } | null;
  notes: string[];
}

export interface Plan extends Row {
  date: ISODate; // the day this plan is for
  generated_at: string;
  generated_by: 'cloud' | 'device';
  summary: PlanSummary;
  notified_night?: boolean;
  notified_morning?: boolean;
}

export interface GoalStep {
  id: string;
  text: string;
  done: boolean;
}
export type GoalHorizon = 'short' | 'long';
export interface Goal extends Row {
  title: string;
  horizon: GoalHorizon; // short-term (this quarter) or long-term
  area_id?: string | null;
  target_date?: ISODate | null;
  why?: string | null;
  steps: GoalStep[];
  done?: boolean;
  done_at?: string | null;
  sort?: number | null;
}

export interface SettingsRow extends Row {
  data: Settings;
}

export interface PushSub extends Row {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  device?: string | null;
}

/** Everything the planner can be tuned with. Edited on the Settings screen. */
/** How the Practice tab schedules flashcards. Edited in Setup › Practice. */
export interface PracticeConfig {
  intervals: number[]; // days until the next review after each correct answer, in order
  mcToWritten: number; // correct multiple-choice answers in a row before a card switches to written
  sessionCards: number; // most cards in one session
  newPerSession: number; // most new cards in one session
  quickCards: number; // cards in a Quick session (for a few spare minutes)
  autoNext: boolean; // move on by itself after a right multiple-choice answer
}

/** Your progress on one flashcard (or a card you wrote yourself). */
export interface PracticeCardRow extends Row {
  deck: string;
  card_id: string;
  stage: 'mc' | 'written';
  streak: number; // correct in a row at this stage
  step: number; // index into intervals; -1 = new or just missed
  due: ISODate | null;
  lapses: number;
  reviews: number;
  last: ISODate | null;
  custom?: boolean | null;
  topic?: string | null;
  front?: string | null;
  back?: string | null;
  wrong?: string[] | null;
}

/** One finished practice session, drill or journal entry. */
export interface PracticeLogRow extends Row {
  deck: string;
  date: ISODate;
  kind: 'cards' | 'contract' | 'transaction' | 'draft';
  data: Record<string, unknown>;
}

export interface Settings {
  timezone: string;
  practice: PracticeConfig;
  // Display
  weekStart: 'Sun' | 'Mon';
  classTag: 'location' | 'code'; // what shows as the highlighted tag on class blocks
  rememberDifficulty: boolean; // suggest difficulty from your past tasks
  outlineWeeks: number; // how far ahead the calendar's faded outline reaches (0 = off)
  taskSort: 'priority' | 'due'; // Tasks page order
  // Schedule
  dayStart: number; // earliest work block, minutes
  softEnd: number; // aim to be done by
  hardEnd: number; // never past
  lightMorningUntil: number; // before this only light tasks
  peakStart: number; // best focus window
  peakEnd: number;
  weekdayCapMin: number; // max work per weekday
  weekendMode: 'deadline-only' | 'half' | 'normal';
  /** Weekend work, per day, that overflow may use before evenings; more than this needs your OK. */
  weekendSoftMin: number;
  /** Sunday's own limit (your chore/reset day): Sunday work beyond it needs your OK, and Saturday fills first. */
  sundaySoftMin: number;
  /** Weekend work starts here and fills the morning first (hard work allowed); more weekend time goes after lunch. */
  weekendStartMin: number;
  /** Weekend days you've OK'd for more than weekendSoftMin, and ones you've said no to. */
  weekendOk: ISODate[];
  weekendNo: ISODate[];
  maxBlockMin: number;
  minBlockMin: number;
  breakMin: number;
  maxBigTasksPerDay: number;
  smallTaskMin: number; // tasks at or under this don't count toward the limit
  // Estimates (minutes, before scaling)
  est: {
    shortWriting: number;
    paragraph: number;
    paper: number;
    paperPerPage: number;
    pagesPerHour: number;
    readingDefault: number;
    problemSet: number;
    quizPrep: number;
    examPrep: Record<Workload, number>;
    examStartDays: Record<Workload, number>;
    midtermRatio: number;
    article: number;
    presentation: number;
    studySession: number;
    admin: number;
    errand: number;
    assignment: number;
  };
  // Scaling
  overrun: number; // 1.25 = things take 25% longer than you think
  workloadScale: Record<Workload, number>;
  sizeScale: Record<Size, number>;
  // Lead time: days before due to be finished
  leadDays: Record<Size, number>;
  // Scheduling formula (see FORMULA.md)
  formula: {
    difficultyPad: number; // extra time per difficulty point above 3 (0.08 = 8%)
    hardExtraLeadDays: number; // extra finish-early days when difficulty >= 4
    perTaskDayEasy: number; // most minutes per day on one task at difficulty 1
    perTaskDayHard: number; // ...and at difficulty 5
    runwayBase: number; // start-date runway multiplier at difficulty 3, dread 1
    runwayPerDifficulty: number;
    runwayPerDread: number;
    starterDreadAt: number; // dread at or above this gets a short first session
    starterMin: number;
    personalMinPerWeek: number; // protected weekday time for personal projects
    personalYieldDays: number; // give it up when a school task is due within this many days
    splitPapersOverMin: number; // papers bigger than this are split into stages
    paperStartMin: number; // "Messy start" block: open one source, write rough paragraphs as you read
    paperStartDaysBefore: number; // the messy start happens by this many days before the due date (or sooner)
    paperRoughShare: number; // share of a paper for the rough draft (write as you read)
    paperShapeShare: number; // share for shaping the argument; polish gets the rest
    priorityTieRoom: number; // deadlines this close in room (days left per day of work needed) count as a tie: priority decides
    weightHighAt: number; // a task worth at least this % of the grade counts as heavy
    weightLowAt: number; // ...and at most this % as light (gives way first in a crunch)
    weightRunway: number; // extra start-date runway for a heavy task (added to M)
    weightLeadDays: number; // extra finish-early days for a heavy task
    flexSlipDays: number; // how far a flexible deadline may slip in a full week
    slackPct: number; // share of each weekday kept unplanned (released when a deadline needs it)
    batchSmallMin: number; // tasks with this much or less left are batched back to back (0 = off)
    afterExamPct: number; // the day after an exam or big paper: work limit as % of normal (100 = off)
  };
  // Notifications
  nightNotify: boolean;
  // Getting to and around campus on days with class
  campus: {
    enabled: boolean;
    commuteMin: number; // door to classroom, each way
    arriveEarlyMin: number; // be in your seat this early
    walkMin: number; // after a class, before the next thing on campus
    decompressMin: number; // free time after getting home, before any work
    hardGapMin: number; // gaps between classes shorter than this get light work only
  };
  // Mornings: workout, getting ready and breakfast at the same time Monday–Saturday,
  // timed backward from the quarter's earliest class (only each routine's length counts).
  morning: {
    enabled: boolean;
    /** Routine ids in order, first to last; routines in one slot run on different days. Empty = workouts, Get ready, breakfast. */
    slots: string[][];
    /** Class days: commute in straight after breakfast, so you leave at the same time every day. */
    commuteSameTime: boolean;
  };
  // Days you've taken off: no work is planned on them.
  daysOff: ISODate[];
  /** One-time changes already made to your data (synced, so only one device makes them). */
  applied?: string[];
  // In a crunch, may hard work go before noon? (Off: you're warned instead.)
  crunchHardMorning: boolean;
  // Long breaks
  focus: {
    longBreakAfterMin: number; // hard work in a row before a longer break
    longBreakMin: number;
  };
  morningNotify: boolean;
  morningAt: number;
  /** Evening check-in: go through today's unticked blocks (notification at this time). */
  checkIn: { enabled: boolean; at: number; notify: boolean };
  /** Weekly look-ahead: each day's load, deadlines and weekend asks (notification on this day and time). */
  weekAhead: { notify: boolean; day: Day; at: number };
  /** Nightly news brief: sources, time, notification (built by the cloud job). */
  brief: BriefSettings;
  planAt: number; // nightly plan time (22:00)
  /** Show times on a 24-hour clock (14:30) instead of 12-hour (2:30 pm). */
  clock24: boolean;
  /** When a task has a due date but no time, it's due at this time that day (23:59 = midnight). */
  defaultDueMin: number;
  // The Mac menu bar helper ("ECON 100A in 25m")
  menubar: MenubarSettings;
}

export interface MenubarSettings {
  enabled: boolean;
  key: string | null; // secret the Mac helper uses to read your day; a new one disconnects the old
  kinds: CalendarKind[]; // which calendars count as "next up"
  lookaheadMin: number; // (no longer used: the next item today always shows)
  doneText: string; // shown once nothing else is left today
  maxChars: number; // longest title in the menu bar before it's cut with …
  showLeft: boolean; // while something is on, show the time left
  appUrl: string | null; // where "Open Planner" goes
}
