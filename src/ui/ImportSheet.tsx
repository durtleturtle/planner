import { useState } from 'react';
import { fmtDay, fmtTime } from '../core/dates';
import { suggestDifficulty } from '../core/estimate';
import { organizeIcs, parseIcs, type IcsImport } from '../core/ics';
import { newId } from '../core/ids';
import type { Snapshot } from '../core/recurrence';
import { nextCourseColor } from '../core/tags';
import type { CalEvent, Course, CourseMeeting, Task, Workload } from '../core/types';
import { remove, save } from '../lib/repo';
import { Check, Icon, Seg, Sheet, useToast } from './common';

/**
 * Import a schedule file (WebReg's "Export to Calendar (.ics)", or any
 * calendar file): courses and class times, finals, and other events.
 */
export function ImportSheet({ snap, onClose }: { snap: Snapshot; onClose: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<IcsImport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [workload, setWorkload] = useState<Record<string, Workload>>({});
  const [keepCourse, setKeepCourse] = useState<Record<string, boolean>>({});
  const [examDiff, setExamDiff] = useState<Record<number, Task['difficulty']>>({});
  const [keepExam, setKeepExam] = useState<Record<number, boolean>>({});
  const [keepOther, setKeepOther] = useState<Record<number, boolean>>({});

  async function read(file: File) {
    setError(null);
    try {
      const r = organizeIcs(parseIcs(await file.text()), snap.terms);
      if (!r.courses.length && !r.exams.length && !r.others.length) throw new Error('No events found in that file.');
      setData(r);
      setKeepCourse(Object.fromEntries(r.courses.map((c) => [c.code, true])));
      setWorkload(Object.fromEntries(r.courses.map((c) => [c.code, existing(c.code, c.term)?.workload ?? 'Average'])));
      setKeepExam(Object.fromEntries(r.exams.map((_, i) => [i, true])));
      setExamDiff(Object.fromEntries(r.exams.map((e, i) => {
        const cid = existing(e.code, null)?.id ?? null;
        return [i, suggestDifficulty(snap.tasks, { id: '', course_id: cid, type: 'exam' })];
      })));
      setKeepOther({});
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setData(null);
    }
  }

  const defaultTerm = snap.terms.slice().sort((a, b) => a.classes_start.localeCompare(b.classes_start)).find((t) => t.classes_end >= new Date().toISOString().slice(0, 10))?.name
    ?? snap.terms[0]?.name ?? '';
  const existing = (code: string, term: string | null) =>
    snap.courses.find((c) => c.code.toUpperCase() === code.toUpperCase() && (!term || c.term === term));

  const missingDiff = data ? data.exams.some((_, i) => keepExam[i] && !examDiff[i]) : false;

  async function importAll() {
    if (!data) return;
    if (missingDiff) {
      toast('Rate the difficulty of each exam you’re adding');
      return;
    }
    const courseRows: Course[] = [];
    const meetingRows: CourseMeeting[] = [];
    const dropMeetings: string[] = [];
    const idByCode = new Map<string, string>();
    const allCourses = [...snap.courses];
    for (const c of data.courses) {
      const term = c.term ?? defaultTerm;
      const old = existing(c.code, term);
      if (!keepCourse[c.code]) {
        if (old) idByCode.set(c.code, old.id);
        continue;
      }
      const id = old?.id ?? newId();
      idByCode.set(c.code, id);
      const row: Course = {
        ...(old ?? { id, code: c.code, term, area_id: snap.areas.find((a) => a.kind === 'school')?.id ?? null }),
        workload: workload[c.code] ?? 'Average',
        instructor: old?.instructor || c.instructor,
        color: old?.color ?? nextCourseColor(allCourses, term),
      };
      allCourses.push(row);
      courseRows.push(row);
      if (c.meetings.length) {
        // The file is the source of truth for class times: replace the old ones.
        dropMeetings.push(...snap.meetings.filter((m) => m.course_id === id).map((m) => m.id));
        meetingRows.push(...c.meetings.map((m) => ({ id: newId(), course_id: id, ...m })));
      }
    }
    const taskRows: Task[] = [];
    const eventRows: CalEvent[] = [];
    data.exams.forEach((e, i) => {
      if (!keepExam[i]) return;
      const cid = idByCode.get(e.code) ?? existing(e.code, null)?.id ?? null;
      const title = cid ? e.title : `${e.code}: ${e.title}`;
      taskRows.push({
        id: newId(), title, type: 'exam', status: 'todo', course_id: cid, due_date: e.date, due_min: e.start_min,
        difficulty: examDiff[i] ?? null, progress: null,
      } as Task);
      // The exam itself, so the time is blocked on your calendar.
      eventRows.push({
        id: newId(), title: `${e.code}: ${e.title}`, calendar: 'key', date: e.date, start_min: e.start_min, end_min: e.end_min,
        location: e.location, course_id: cid, source: 'manual',
      });
    });
    data.others.forEach((o, i) => {
      if (!keepOther[i]) return;
      eventRows.push({
        id: newId(), title: o.title, calendar: 'personal', date: o.date, end_date: o.endDate, start_min: o.start_min,
        end_min: o.end_min, location: o.location, source: 'manual',
      });
    });
    await save('courses', courseRows);
    if (dropMeetings.length) await remove('meetings', dropMeetings);
    await save('meetings', meetingRows);
    await save('tasks', taskRows);
    await save('events', eventRows);
    toast(`Imported ${courseRows.length} courses, ${taskRows.length} exams, ${eventRows.length - taskRows.length} other events`);
    onClose();
  }

  return (
    <Sheet title="Import a schedule file" onClose={onClose} wide footer={
      <>
        <span className="small muted grow">{missingDiff ? 'Each exam you add needs a difficulty.' : ''}</span>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!data} onClick={importAll}>Import</button>
      </>
    }>
      <div className="small muted">
        In WebReg, open your schedule and click <b>Export to Calendar (.ics)</b>, then choose that file here. Any calendar
        file works: classes become courses with their meeting times, finals become exams the planner studies for, and
        anything else can be added as an event. Nothing leaves your device.
      </div>
      <label className="btn" style={{ alignSelf: 'flex-start' }}>
        <Icon name="upload" size={16} />Choose .ics file
        <input type="file" accept=".ics,text/calendar" hidden onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} />
      </label>
      {error && <div className="callout danger small">{error}</div>}

      {data && data.courses.length > 0 && (
        <div className="col">
          <h3>Courses</h3>
          {data.courses.map((c) => {
            const old = existing(c.code, c.term ?? defaultTerm);
            return (
              <div key={c.code} className="card soft col" style={{ gap: 6 }}>
                <label className="row">
                  <Check on={!!keepCourse[c.code]} onClick={() => setKeepCourse((k) => ({ ...k, [c.code]: !k[c.code] }))} />
                  <b className="grow">{c.code}</b>
                  <span className="chip">{old ? 'Update existing' : 'New'} · {c.term ?? defaultTerm}</span>
                </label>
                {c.meetings.map((m, i) => (
                  <div key={i} className="small muted" style={{ paddingLeft: 32 }}>
                    {m.kind} · {m.days.join('/')} {fmtTime(m.start_min, true)}–{fmtTime(m.end_min, true)}{m.location ? ` · ${m.location}` : ''}
                  </div>
                ))}
                {c.instructor && <div className="tiny faint" style={{ paddingLeft: 32 }}>{c.instructor}</div>}
                {keepCourse[c.code] && (
                  <div style={{ paddingLeft: 32 }}>
                    <Seg<Workload> value={workload[c.code] ?? 'Average'} onChange={(v) => setWorkload((w) => ({ ...w, [c.code]: v }))}
                      options={[{ value: 'Light', label: 'Light' }, { value: 'Average', label: 'Average' }, { value: 'Heavy', label: 'Heavy' }]} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {data && data.exams.length > 0 && (
        <div className="col">
          <h3>Exams</h3>
          {data.exams.map((e, i) => (
            <div key={i} className="card soft col" style={{ gap: 6 }}>
              <label className="row">
                <Check on={!!keepExam[i]} onClick={() => setKeepExam((k) => ({ ...k, [i]: !k[i] }))} />
                <span className="grow"><b>{e.code}</b> {e.title}</span>
                <span className="small muted">{fmtDay(e.date)}{e.start_min != null ? ` ${fmtTime(e.start_min, true)}` : ''}</span>
              </label>
              {keepExam[i] && (
                <div className="row wrap" style={{ paddingLeft: 32 }}>
                  <span className="small muted">Difficulty</span>
                  <Seg<string> value={String(examDiff[i] ?? '')} onChange={(v) => setExamDiff((d) => ({ ...d, [i]: Number(v) as Task['difficulty'] }))}
                    options={['1', '2', '3', '4', '5'].map((d) => ({ value: d, label: d }))} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {data && data.others.length > 0 && (
        <div className="col">
          <h3>Other events <span className="small muted" style={{ fontWeight: 400 }}>· not added unless ticked</span></h3>
          <div className="list card" style={{ padding: '2px 12px' }}>
            {data.others.map((o, i) => (
              <label key={i} className="item small">
                <Check on={!!keepOther[i]} onClick={() => setKeepOther((k) => ({ ...k, [i]: !k[i] }))} />
                <span className="grow ellipsis">{o.title}</span>
                <span className="muted">{fmtDay(o.date)}{o.start_min != null ? ` ${fmtTime(o.start_min, true)}` : ''}</span>
              </label>
            ))}
          </div>
        </div>
      )}
      {data && <div className="tiny faint">Importing the same file again later updates class times instead of making duplicates.</div>}
    </Sheet>
  );
}
