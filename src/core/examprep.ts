// Exams and quizzes on your calendar get review sessions planned before them.
// Any event (not a planner block) whose title says exam, midterm, final, test
// or quiz becomes a "Review: …" task due at the event, unless you already have
// an exam or quiz task for that class on that day. The task is a normal task:
// change its estimate to add more time, or delete it if you don't want reviews
// (a deleted one isn't made again).

import { classify } from './estimate';
import { stableId } from './ids';
import type { Snapshot } from './recurrence';
import type { ISODate, Task } from './types';

const EXAM_WORD = /\b(exam|midterm|final|test|quiz)\b/i;
const NOT_EXAM = /\bfinal\s+(draft|paper|project|application|essay|report|presentation|version|submission|portfolio|copy|deadline|day)\b|\b(test drive|drug test|covid test|test run)\b/i;

export const examPrepId = (eventId: string) => stableId('examprep:' + eventId);
export const EXAM_PREP_NOTE = 'Made from the calendar event. Change the estimate for more or less review time.';

/**
 * Review tasks whose exam or quiz is gone: the event was deleted or skipped for
 * that day. They're removed (Refresh, deleting the event) and the planner never
 * plans or warns about them.
 */
export function orphanReviewIds(snap: Pick<Snapshot, 'events' | 'tasks'>): string[] {
  const live = new Set(snap.events.filter((e) => !e.deleted && !e.cancelled && e.source !== 'planner').map((e) => examPrepId(e.id)));
  return snap.tasks
    .filter((t) => !t.deleted && t.status !== 'done' && t.title.startsWith('Review: ') && (t.notes ?? '').startsWith('Made from the calendar event') && !live.has(t.id))
    .map((t) => t.id);
}

/** What the name alone would make of an event: 'exam', 'quiz' or null. */
export function examKindFromTitle(title: string): 'exam' | 'quiz' | null {
  if (!EXAM_WORD.test(title) || NOT_EXAM.test(title)) return null;
  return /\bquiz\b/i.test(title) && !/\b(exam|midterm|final|test)\b/i.test(title) ? 'quiz' : 'exam';
}

/** Review tasks to add for exam and quiz events from today on (none if they already exist). */
export function examPrepTasks(snap: Snapshot, today: ISODate): Task[] {
  // Deleted ones too: you said no.
  const known = new Set([...snap.tasks.map((t) => t.id), ...(snap.deletedTaskIds ?? [])]);
  const live = snap.tasks.filter((t) => !t.deleted);
  const out: Task[] = [];
  for (const ev of snap.events) {
    if (ev.deleted || ev.cancelled || ev.source === 'planner' || ev.task_id) continue;
    if (ev.date < today || !EXAM_WORD.test(ev.title) || NOT_EXAM.test(ev.title)) continue;
    const id = examPrepId(ev.id);
    if (known.has(id)) continue;
    const course =
      ev.course_id ??
      snap.courses.find((c) => !c.deleted && c.code && ev.title.toUpperCase().replace(/\s+/g, ' ').includes(c.code.toUpperCase().replace(/\s+/g, ' ')))?.id ??
      null;
    const quiz = /\bquiz\b/i.test(ev.title) && !/\b(exam|midterm|final|test)\b/i.test(ev.title);
    // Already planned for: an exam or quiz task for that class, due that day.
    const dup = live.some((t) => {
      const k = classify(t);
      return (k === 'exam' || k === 'midterm' || k === 'quiz') && t.due_date === ev.date && (t.course_id ?? null) === course;
    });
    if (dup) continue;
    out.push({
      id,
      title: `Review: ${ev.title}`,
      type: quiz ? 'quiz' : 'exam',
      course_id: course,
      area_id: ev.area_id ?? null,
      due_date: ev.date,
      due_min: ev.start_min ?? null,
      status: 'todo',
      notes: EXAM_PREP_NOTE,
    });
  }
  return out;
}
