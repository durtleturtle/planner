import { useEffect, useState, type ReactNode } from 'react';
import { fmtDay, fmtDuration, fmtTime, orderedDays } from '../core/dates';
import { appNow, isTestDrive, realUrl, testDriveUrl } from '../lib/clock';
import { COURSE_PALETTE, courseColors, nextCourseColor } from '../core/tags';
import { DEFAULT_SETTINGS, withDefaults } from '../core/defaults';
import { newId } from '../core/ids';
import type { Snapshot } from '../core/recurrence';
import {
  DAYS, type Commitment, type Course, type CourseMeeting, type Day, type MeetingKind, type ProjectCategory,
  type ProjectFocus, type Routine, type RoutineCalendar, type Settings, type Size, type Term, type TimeOfDay, type Workload,
} from '../core/types';
import { FOCUS_LABEL, lowestFirst } from '../core/planner';
import { morningSlots, morningTimes } from '../core/morning';
import { TopBar } from './shell';
import { getConnection, hasCloud, saveConnection } from '../lib/config';
import { db, getMeta, TABLES, tableOf } from '../lib/db';
import { enablePush, pushEnabledHere, pushSupport } from '../lib/push';
import { patch, remove, save } from '../lib/repo';
import { SETTINGS_ID } from '../lib/seed';
import { sb } from '../lib/supabase';
import { appUrl, publishFeed } from '../lib/feed';
import { connectionCode, newMenubarKey } from '../core/feed';
import { defaultTemplateFor } from '../core/templates';
import { StartSheet } from './StartSheet';
import plannerWidgetScript from '../../widgets/Planner.js?raw';
import type { CalendarKind, MenubarSettings, TemplateStep } from '../core/types';
import { getSyncState, onSyncState, resetSyncCursors, syncNow, type SyncState } from '../lib/sync';
import { ImportSheet } from './ImportSheet';
import { STARTER_SOURCES, type BriefSource } from '../core/brief';
import { CAL_LABEL, calClass, Check, ClockInput, COLOR_LABEL, Field, Icon, Seg, Sheet, useToast } from './common';

export type SetupSection =
  | 'courses' | 'terms' | 'routines' | 'commitments' | 'settings' | 'practice' | 'account' | 'notifications' | 'brief' | 'menubar' | 'install' | 'backup' | 'testdrive';

const SECTIONS: { id: SetupSection; label: string; hint: string }[] = [
  { id: 'courses', label: 'Courses', hint: 'Class times, workload' },
  { id: 'terms', label: 'Quarter dates', hint: 'When classes run' },
  { id: 'routines', label: 'Routines', hint: 'Workouts, meals, clubs' },
  { id: 'commitments', label: 'Projects', hint: 'Thesis, writing, clubs, LSAT prep' },
  { id: 'settings', label: 'Planner rules', hint: 'Hours, limits, estimates' },
  { id: 'practice', label: 'Practice app', hint: 'Flashcards and drills, now their own app' },
  { id: 'account', label: 'Sync & account', hint: 'Keep devices in step' },
  { id: 'notifications', label: 'Notifications', hint: 'Nightly plan, morning summary' },
  { id: 'brief', label: 'News brief', hint: 'Nightly stories from your sources' },
  { id: 'menubar', label: 'Menu bar & widgets', hint: 'Mac menu bar, iPhone/iPad widgets' },
  { id: 'testdrive', label: 'Test drive', hint: 'Practice copy: watch it plan and warn' },
  { id: 'install', label: 'Install on your devices', hint: 'iPhone, iPad, Mac' },
  { id: 'backup', label: 'Backup', hint: 'Export or import everything' },
];

const GROUPS: { title: string; ids: SetupSection[]; folded?: boolean }[] = [
  { title: 'School', ids: ['courses', 'terms'] },
  { title: 'Your week', ids: ['routines', 'commitments', 'settings'] },
  { title: 'App', ids: ['practice', 'notifications', 'brief', 'account'] },
  { title: 'Advanced', ids: ['menubar', 'testdrive', 'install', 'backup'], folded: true },
];

export function SetupView({ snap, initial }: { snap: Snapshot; initial?: SetupSection | null }) {
  pickerOrder = orderedDays(withDefaults(snap.settings?.data).weekStart);
  const [sec, setSec] = useState<SetupSection | null>(initial ?? null);
  useEffect(() => {
    setSec(initial ?? null);
  }, [initial]);
  const open = (x: SetupSection | null) => { location.hash = x ? `setup/${x}` : 'setup'; };

  const panel: Record<SetupSection, ReactNode> = {
    courses: <CoursesPanel snap={snap} />,
    terms: <TermsPanel snap={snap} />,
    routines: <RoutinesPanel snap={snap} />,
    commitments: <ProjectsPanel snap={snap} />,
    settings: <SettingsPanel snap={snap} />,
    practice: <PracticePanel />,
    account: <AccountPanel />,
    notifications: <NotificationsPanel snap={snap} />,
    brief: <BriefPanel snap={snap} />,
    menubar: <MenubarPanel snap={snap} />,
    testdrive: <TestDrivePanel />,
    install: <InstallPanel />,
    backup: <BackupPanel />,
  };
  const label = (x: SetupSection) => SECTIONS.find((y) => y.id === x)!.label;

  if (sec) {
    return (
      <div className="page-inner setup">
        <TopBar back={() => open(null)} title={label(sec)} />
        {panel[sec]}
      </div>
    );
  }
  const item = (x: SetupSection) => (
    <button key={x} className="trow plain" onClick={() => open(x)}>
      <span className="grow">{label(x)}</span>
      <Icon name="right" size={15} />
    </button>
  );
  return (
    <div className="page-inner setup">
      <TopBar title="Setup" />
      {GROUPS.map((g) => g.folded ? (
        <details key={g.title} className="adv">
          <summary>{g.title}</summary>
          {g.ids.map(item)}
        </details>
      ) : (
        <section key={g.title} className="sec">
          <h4>{g.title}</h4>
          {g.ids.map(item)}
        </section>
      ))}
    </div>
  );
}

/* ---------------- News brief ---------------- */
function BriefPanel({ snap }: { snap: Snapshot }) {
  const st = withDefaults(snap.settings?.data);
  const b = st.brief;
  const setB = (p: Partial<typeof b>) => patch('settings', SETTINGS_ID, { data: { ...st, brief: { ...b, ...p } } });
  const setSrc = (i: number, p: Partial<BriefSource>) => setB({ sources: b.sources.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  return (
    <div className="col" style={{ gap: 14 }}>
      <PanelHead title="News brief">Each night the cloud job reads your sources, groups articles about the same story, and sends one notification that opens the brief.</PanelHead>
      <div className="card col">
        <label className="row"><Check on={b.enabled} onClick={() => setB({ enabled: !b.enabled })} />
          <span className="grow"><b>Make a brief every night</b></span>
          <span style={{ width: 130 }}><TimeInput value={b.at} onChange={(v) => setB({ at: v })} /></span></label>
        <label className="row"><Check on={b.notify} onClick={() => setB({ notify: !b.notify })} />
          <span className="grow">Send a notification when it's ready</span></label>
        <div className="row">
          <Field label="Stories per topic"><input type="number" min={1} max={10} value={b.perTopic} onChange={(e) => setB({ perTopic: Math.max(1, Number(e.target.value) || 1) })} /></Field>
          <Field label="Stories in all"><input type="number" min={1} max={40} value={b.maxStories} onChange={(e) => setB({ maxStories: Math.max(1, Number(e.target.value) || 1) })} /></Field>
          <Field label="From the last (hours)"><input type="number" min={6} max={72} value={b.hours} onChange={(e) => setB({ hours: Math.max(6, Number(e.target.value) || 24) })} /></Field>
        </div>
      </div>
      <div className="card col">
        <h3>Sources</h3>
        <div className="small muted">Any site's RSS or Atom feed (often the site address plus /feed or /rss). Topics group the stories, in this order.</div>
        {b.sources.map((x, i) => (
          <div key={i} className="col" style={{ gap: 6, paddingBottom: 10, borderBottom: '1px solid var(--line)' }}>
            <div className="row">
              <Field label="Name"><input type="text" value={x.name} onChange={(e) => setSrc(i, { name: e.target.value })} /></Field>
              <Field label="Topic"><input type="text" value={x.topic} onChange={(e) => setSrc(i, { topic: e.target.value })} /></Field>
            </div>
            <Field label="Feed address" wide><input type="url" value={x.url} placeholder="https://…/feed" onChange={(e) => setSrc(i, { url: e.target.value.trim() })} /></Field>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
              <button className="btn sm ghost" disabled={i === 0} onClick={() => { const n = [...b.sources]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; void setB({ sources: n }); }}>Move up</button>
              <button className="btn sm ghost" onClick={() => setB({ sources: b.sources.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          </div>
        ))}
        <div className="row wrap">
          <button className="btn sm" onClick={() => setB({ sources: [...b.sources, { name: '', url: '', topic: b.sources[b.sources.length - 1]?.topic ?? 'News' }] })}>Add a source</button>
          {!b.sources.length && <button className="btn sm" onClick={() => setB({ sources: STARTER_SOURCES })}>Use the starter sources</button>}
        </div>
      </div>
      <div className="card small muted">
        Summaries come from the feeds themselves. For Particle-style written summaries (key points, a simple version, how outlets differ), add an
        Anthropic API key as the <b>ANTHROPIC_API_KEY</b> secret in the GitHub repo (README › News brief). To see a brief now, run the Nightly planner workflow with <b>brief</b>.
      </div>
    </div>
  );
}

/* ---------------- helpers ---------------- */
/** Pick weeks of the quarter; none picked = every week. */
function WeekPicker({ value, onChange }: { value: number[] | null | undefined; onChange: (w: number[] | null) => void }) {
  const on = new Set(value ?? []);
  const toggle = (w: number) => {
    const next = new Set(on);
    if (next.has(w)) next.delete(w);
    else next.add(w);
    onChange(next.size ? [...next].sort((a, b) => a - b) : null);
  };
  const preset = (ws: number[]) => onChange(ws.length ? ws : null);
  return (
    <div className="col" style={{ gap: 6 }}>
      <span className="small muted" style={{ fontWeight: 600 }}>
        Weeks of the quarter {on.size ? '' : <span className="faint" style={{ fontWeight: 400 }}>· every week</span>}
      </span>
      <div className="row wrap" style={{ gap: 4 }}>
        {Array.from({ length: 10 }, (_, i) => i + 1).map((w) => (
          <button key={w} type="button" className={`chip click${on.has(w) ? ' on' : ''}`} onClick={() => toggle(w)}>{w}</button>
        ))}
        <button type="button" className={`chip click${on.has(11) ? ' on' : ''}`} onClick={() => toggle(11)}>Finals</button>
      </div>
      <div className="row wrap" style={{ gap: 4 }}>
        <span className="tiny faint">Quick:</span>
        <button type="button" className="chip click" onClick={() => preset([])}>Every week</button>
        <button type="button" className="chip click" onClick={() => preset([1, 3, 5, 7, 9])}>Odd weeks</button>
        <button type="button" className="chip click" onClick={() => preset([2, 4, 6, 8, 10])}>Even weeks</button>
        <button type="button" className="chip click" onClick={() => preset([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])}>Not finals</button>
      </div>
    </div>
  );
}

let pickerOrder: Day[] = orderedDays('Sun');
function DayPicker({ value, onChange }: { value: Day[]; onChange: (d: Day[]) => void }) {
  return (
    <div className="row wrap" style={{ gap: 4 }}>
      {pickerOrder.map((d) => {
        const on = value.includes(d);
        return (
          <button key={d} type="button" className={`chip click${on ? ' on' : ''}`}
            onClick={() => onChange(on ? value.filter((x) => x !== d) : DAYS.filter((x) => x === d || value.includes(x)))}>
            {d}
          </button>
        );
      })}
    </div>
  );
}

function TimeInput({ value, onChange }: { value: number; onChange: (m: number) => void }) {
  return <ClockInput value={value} onChange={(m) => { if (m != null) onChange(m); }} />;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function PanelHead({ title, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    // The page title is in the top bar; only the panel's buttons show here.
    action ? <div className="row" style={{ marginBottom: 12 }} aria-label={title}><span className="spacer" />{action}</div> : null
  );
}

/* ---------------- Courses ---------------- */
function CoursesPanel({ snap }: { snap: Snapshot }) {
  const [edit, setEdit] = useState<Course | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [importing, setImporting] = useState(false);
  const byTerm = new Map<string, Course[]>();
  for (const c of snap.courses) {
    if (!byTerm.has(c.term)) byTerm.set(c.term, []);
    byTerm.get(c.term)!.push(c);
  }
  const colors = courseColors(snap.courses);
  const defaultTerm = snap.terms.slice().sort((a, b) => a.classes_start.localeCompare(b.classes_start)).at(-2)?.name
    ?? snap.terms[0]?.name ?? 'Winter 2027';
  return (
    <div>
      <PanelHead title="Courses" action={
        <div className="row">
        <button className="btn sm" onClick={() => setImporting(true)}><Icon name="upload" size={16} />Import .ics</button>
        <button className="btn primary sm" onClick={() => {
          setIsNew(true);
          setEdit({
            id: newId(), code: '', term: defaultTerm, workload: 'Average', color: nextCourseColor(snap.courses, defaultTerm),
            area_id: snap.areas.find((a) => a.kind === 'school')?.id,
          });
        }}><Icon name="plus" size={16} />Course</button>
        </div>
      }>
        Import your WebReg schedule (Export to Calendar), or add courses by hand. Lectures, sections and labs appear on your calendar automatically between the quarter's start and end dates,
        skipping holidays and finals week. Workload scales every time estimate for that course.
      </PanelHead>
      {snap.courses.length === 0 && <div className="card soft muted">No courses yet. Add this quarter's classes.</div>}
      {[...byTerm.entries()].map(([term, list]) => (
        <div key={term}>
          <div className="section-title">{term}</div>
          <div className="list card" style={{ padding: '2px 12px' }}>
            {list.map((c) => {
              const ms = snap.meetings.filter((m) => m.course_id === c.id);
              return (
                <button key={c.id} className="item" onClick={() => { setIsNew(false); setEdit(c); }}>
                  <span className={`cdot id-${colors.get(c.id) ?? 'gray'}`} style={{ width: 10, height: 10 }} />
                  <div className="grow">
                    <div style={{ fontWeight: 600 }}>{c.code}{c.title ? <span className="muted"> · {c.title}</span> : null}</div>
                    <div className="tiny muted">
                      {ms.map((m) => `${m.kind} ${m.days.join('/')} ${fmtTime(m.start_min, true)}`).join(' · ') || 'No meeting times yet'}
                    </div>
                  </div>
                  <span className="chip">{c.workload ?? 'Average'}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {edit && <CourseSheet snap={snap} course={edit} isNew={isNew} onClose={() => setEdit(null)} />}
      {importing && <ImportSheet snap={snap} onClose={() => setImporting(false)} />}
    </div>
  );
}

function CourseSheet({ snap, course, isNew, onClose }: { snap: Snapshot; course: Course; isNew: boolean; onClose: () => void }) {
  const toast = useToast();
  const [c, setC] = useState<Course>(course);
  const [meetings, setMeetings] = useState<CourseMeeting[]>(() => snap.meetings.filter((m) => m.course_id === course.id));
  const [removed, setRemoved] = useState<string[]>([]);
  const set = (p: Partial<Course>) => setC((x) => ({ ...x, ...p }));
  const setM = (id: string, p: Partial<CourseMeeting>) => setMeetings((ms) => ms.map((m) => (m.id === id ? { ...m, ...p } : m)));
  const shown = c.color ?? courseColors([...snap.courses.filter((x) => x.id !== c.id), c]).get(c.id);

  async function saveIt() {
    if (!c.code.trim()) return toast('Add the course code, e.g. ECON 181');
    await save('courses', { ...c, color: c.color ?? shown ?? null, code: c.code.trim().toUpperCase().replace(/\s+/g, ' ') });
    await save('meetings', meetings);
    if (removed.length) await remove('meetings', removed);
    toast('Course saved');
    onClose();
  }

  return (
    <Sheet title={isNew ? 'New course' : c.code} onClose={onClose} wide footer={
      <>
        {!isNew && <button className="btn danger ghost" onClick={async () => {
          await remove('courses', c.id);
          await remove('meetings', meetings.map((m) => m.id));
          onClose();
        }}><Icon name="trash" size={16} />Delete</button>}
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={saveIt}>Save</button>
      </>
    }>
      <div className="fields">
        <Field label="Code"><input type="text" value={c.code} placeholder="ECON 181" autoFocus={isNew} onChange={(e) => set({ code: e.target.value })} /></Field>
        <Field label="Name"><input type="text" value={c.title ?? ''} placeholder="Topics in Economics" onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label="Quarter">
          <select value={c.term} onChange={(e) => set({ term: e.target.value })}>
            {snap.terms.map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="Instructor"><input type="text" value={c.instructor ?? ''} onChange={(e) => set({ instructor: e.target.value })} /></Field>
        <Field label="Instructor email"><input type="email" value={c.instructor_email ?? ''} onChange={(e) => set({ instructor_email: e.target.value })} /></Field>
        <Field label="Office hours"><input type="text" value={c.office_hours ?? ''} onChange={(e) => set({ office_hours: e.target.value })} /></Field>
        <Field label="Course site" wide><input type="url" value={c.site ?? ''} placeholder="https://canvas.ucsd.edu/…" onChange={(e) => set({ site: e.target.value })} /></Field>
      </div>
      <div className="col" style={{ gap: 4 }}>
        <span className="small muted" style={{ fontWeight: 600 }}>Workload: how heavy this course is for you</span>
        <Seg<Workload> value={c.workload ?? 'Average'} onChange={(v) => set({ workload: v })}
          options={[{ value: 'Light', label: 'Light ×0.75' }, { value: 'Average', label: 'Average' }, { value: 'Heavy', label: 'Heavy ×1.4' }]} />
      </div>
      <div className="col" style={{ gap: 6 }}>
        <span className="small muted" style={{ fontWeight: 600 }}>
          Color: marks this course's classes, tasks and work blocks
        </span>
        <div className="swatches">
          {COURSE_PALETTE.map((col) => (
            <button key={col} type="button" className={`swatch id-${col}${shown === col ? ' on' : ''}`}
              aria-label={COLOR_LABEL[col]} title={COLOR_LABEL[col]} onClick={() => set({ color: col })} />
          ))}
        </div>
      </div>

      <div>
        <div className="row" style={{ marginBottom: 6 }}>
          <h3 className="grow">Meeting times</h3>
          <button className="btn sm" onClick={() => setMeetings((ms) => [...ms, {
            id: newId(), course_id: c.id, kind: ms.length ? 'Section' : 'Lecture', days: [], start_min: 9 * 60, end_min: 10 * 60 + 20, location: '',
          }])}><Icon name="plus" size={16} />Add</button>
        </div>
        {meetings.length === 0 && <div className="small muted">Add the lecture, plus any section or lab.</div>}
        <div className="col" style={{ gap: 10 }}>
          {meetings.map((m) => (
            <div key={m.id} className="card soft col" style={{ gap: 8 }}>
              <div className="row wrap">
                <select value={m.kind} style={{ width: 150 }} onChange={(e) => setM(m.id, { kind: e.target.value as MeetingKind })}>
                  {(['Lecture', 'Section', 'Discussion', 'Lab', 'Seminar', 'Office Hours'] as MeetingKind[]).map((k) => <option key={k}>{k}</option>)}
                </select>
                <DayPicker value={m.days} onChange={(days) => setM(m.id, { days })} />
                <span className="spacer" />
                <button className="btn icon ghost" aria-label="Remove meeting" onClick={() => {
                  setMeetings((ms) => ms.filter((x) => x.id !== m.id));
                  setRemoved((r) => [...r, m.id]);
                }}><Icon name="trash" size={16} /></button>
              </div>
              <div className="fields">
                <Field label="Starts"><TimeInput value={m.start_min} onChange={(v) => setM(m.id, { start_min: v, end_min: Math.max(m.end_min, v + 30) })} /></Field>
                <Field label="Ends"><TimeInput value={m.end_min} onChange={(v) => setM(m.id, { end_min: v })} /></Field>
                <Field label="Room"><input type="text" value={m.location ?? ''} placeholder="COA 125" onChange={(e) => setM(m.id, { location: e.target.value })} /></Field>
              </div>
            </div>
          ))}
        </div>
      </div>
      <Field label="Notes" wide><textarea value={c.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} /></Field>
    </Sheet>
  );
}

/* ---------------- Terms ---------------- */
function TermsPanel({ snap }: { snap: Snapshot }) {
  const [edit, setEdit] = useState<Term | null>(null);
  const breaks = snap.events.filter((e) => e.calendar === 'holiday' && e.source === 'manual').sort((a, b) => a.date.localeCompare(b.date));
  return (
    <div>
      <PanelHead title="Quarter dates" action={
        <button className="btn sm" onClick={() => setEdit({ id: newId(), name: '', classes_start: '', classes_end: '' })}><Icon name="plus" size={16} />Quarter</button>
      }>
        Classes are generated only between these dates. A course's “Quarter” must match the name here.
      </PanelHead>
      <div className="list card" style={{ padding: '2px 12px' }}>
        {snap.terms.slice().sort((a, b) => a.classes_start.localeCompare(b.classes_start)).map((t) => (
          <button key={t.id} className="item" onClick={() => setEdit(t)}>
            <div className="grow">
              <div style={{ fontWeight: 600 }}>{t.name}</div>
              <div className="tiny muted">
                Classes {t.classes_start && fmtDay(t.classes_start)} – {t.classes_end && fmtDay(t.classes_end)}
                {t.finals_start ? ` · finals ${fmtDay(t.finals_start)} – ${fmtDay(t.finals_end!)}` : ''}
              </div>
            </div>
            <Icon name="right" size={16} />
          </button>
        ))}
      </div>
      <div className="section-title">School breaks</div>
      <div className="small muted" style={{ marginBottom: 6 }}>
        Add breaks as events on the “Holidays & breaks” calendar (Calendar › Event). No classes are generated on them.
      </div>
      <div className="list card" style={{ padding: '2px 12px' }}>
        {breaks.map((b) => (
          <div key={b.id} className="item small">
            <span className="dot c-holiday" />
            <span className="grow">{b.title}</span>
            <span className="muted">{fmtDay(b.date)}{b.end_date ? ` – ${fmtDay(b.end_date)}` : ''}</span>
          </div>
        ))}
      </div>
      {edit && <TermSheet term={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function TermSheet({ term, onClose }: { term: Term; onClose: () => void }) {
  const [t, setT] = useState(term);
  const toast = useToast();
  const set = (p: Partial<Term>) => setT((x) => ({ ...x, ...p }));
  return (
    <Sheet title={term.name || 'New quarter'} onClose={onClose} footer={
      <>
        <button className="btn danger ghost" onClick={async () => { await remove('terms', t.id); onClose(); }}>Delete</button>
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={async () => {
          if (!t.name || !t.classes_start || !t.classes_end) return toast('Name, first and last day of classes are needed');
          await save('terms', t);
          onClose();
        }}>Save</button>
      </>
    }>
      <div className="fields">
        <Field label="Name" wide hint="Must match the Quarter on your courses"><input type="text" value={t.name} placeholder="Spring 2027" onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="First day of classes"><input type="date" value={t.classes_start} onChange={(e) => set({ classes_start: e.target.value })} /></Field>
        <Field label="Last day of classes"><input type="date" value={t.classes_end} onChange={(e) => set({ classes_end: e.target.value })} /></Field>
        <Field label="Finals start"><input type="date" value={t.finals_start ?? ''} onChange={(e) => set({ finals_start: e.target.value || null })} /></Field>
        <Field label="Finals end"><input type="date" value={t.finals_end ?? ''} onChange={(e) => set({ finals_end: e.target.value || null })} /></Field>
      </div>
    </Sheet>
  );
}

/* ---------------- Routines ---------------- */
const ROUTINE_CALS: RoutineCalendar[] = ['workout', 'meal', 'club', 'personal', 'key'];

function RoutinesPanel({ snap }: { snap: Snapshot }) {
  const [edit, setEdit] = useState<Routine | null>(null);
  const st = withDefaults(snap.settings?.data);
  const timed = morningTimes(snap, st, appNow(st.timezone).date)?.times ?? new Map<string, [number, number]>();
  const startOf = (r: Routine) => timed.get(r.id)?.[0] ?? r.start_min;
  const list = snap.routines.slice().sort((a, b) => startOf(a) - startOf(b));
  return (
    <div>
      <PanelHead title="Routines" action={
        <button className="btn primary sm" onClick={() => setEdit({
          id: newId(), name: '', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], start_min: 9 * 60, end_min: 10 * 60, calendar: 'personal', active: true,
        })}><Icon name="plus" size={16} />Routine</button>
      }>
        Things that repeat every week. Fixed routines block their time. Flexible ones (like lunch) are placed
        each night anywhere inside their window, as close to the preferred time as your day allows.
      </PanelHead>
      <div className="list card" style={{ padding: '2px 12px' }}>
        {list.map((r) => (
          <button key={r.id} className="item" onClick={() => setEdit(r)} style={{ opacity: r.active ? 1 : 0.5 }}>
            <span className={`dot ${calClass(r.calendar)}`} />
            <div className="grow">
              <div style={{ fontWeight: 600 }}>{r.name}</div>
              <div className="tiny muted">
                {r.days.length === 7 ? 'Every day' : r.days.join(' ')} ·{' '}
                {r.flexible
                  ? `${r.duration_min} min between ${fmtTime(r.start_min, true)} and ${fmtTime(r.end_min, true)}`
                  : timed.has(r.id)
                    ? `${fmtTime(timed.get(r.id)![0], true)}–${fmtTime(timed.get(r.id)![1], true)} (from your earliest class)`
                    : `${fmtTime(r.start_min, true)}–${fmtTime(r.end_min, true)}`}
                {r.location ? ` · ${r.location}` : ''}
              </div>
            </div>
            {!r.active && <span className="chip">Paused</span>}
          </button>
        ))}
      </div>
      {edit && <RoutineSheet snap={snap} routine={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function RoutineSheet({ snap, routine, onClose }: { snap: Snapshot; routine: Routine; onClose: () => void }) {
  const [r, setR] = useState(routine);
  const toast = useToast();
  const set = (p: Partial<Routine>) => setR((x) => ({ ...x, ...p }));
  const exists = snap.routines.some((x) => x.id === routine.id);
  return (
    <Sheet title={exists ? r.name : 'New routine'} onClose={onClose} footer={
      <>
        {exists && <button className="btn danger ghost" onClick={async () => { await remove('routines', r.id); onClose(); }}>Delete</button>}
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={async () => {
          if (!r.name.trim()) return toast('Name it first');
          if (!r.days.length) return toast('Pick at least one day');
          if (r.end_min <= r.start_min) return toast('End must be after start');
          await save('routines', r);
          toast('Saved');
          onClose();
        }}>Save</button>
      </>
    }>
      <div className="fields">
        <Field label="Name" wide><input type="text" value={r.name} onChange={(e) => set({ name: e.target.value })} placeholder="Guardian: News Meeting" /></Field>
        <Field label="Calendar">
          <select value={r.calendar} onChange={(e) => set({ calendar: e.target.value as RoutineCalendar })}>
            {ROUTINE_CALS.map((c) => <option key={c} value={c}>{CAL_LABEL[c]}</option>)}
          </select>
        </Field>
        <Field label="Area">
          <select value={r.area_id ?? ''} onChange={(e) => set({ area_id: e.target.value || null })}>
            <option value="">None</option>
            {snap.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        <Field label="Location"><input type="text" value={r.location ?? ''} onChange={(e) => set({ location: e.target.value })} /></Field>
      </div>
      {morningTimes(snap, withDefaults(snap.settings?.data), appNow().date)?.times.has(routine.id) && (
        <div className="callout info small">
          A morning routine: it runs at the same time every day, timed from your earliest class (Setup › Planner rules ›
          Mornings). Only its length counts: {fmtDuration(Math.max(0, r.end_min - r.start_min))}.
        </div>
      )}
      <DayPicker value={r.days} onChange={(days) => set({ days })} />
      <label className="row small" style={{ fontWeight: 600 }}>
        <Check on={!!r.flexible} onClick={() => set({ flexible: !r.flexible, duration_min: r.duration_min ?? 40, preferred_min: r.preferred_min ?? r.start_min })} />
        Flexible: place it anywhere in a window (meals)
      </label>
      <div className="fields">
        <Field label={r.flexible ? 'Window opens' : 'Starts'}><TimeInput value={r.start_min} onChange={(v) => set({ start_min: v })} /></Field>
        <Field label={r.flexible ? 'Window closes' : 'Ends'}><TimeInput value={r.end_min} onChange={(v) => set({ end_min: v })} /></Field>
        {r.flexible && (
          <>
            <Field label="Length (min)"><input type="number" min={5} step={5} value={r.duration_min ?? 40} onChange={(e) => set({ duration_min: Number(e.target.value) })} /></Field>
            <Field label="Ideally at"><TimeInput value={r.preferred_min ?? r.start_min} onChange={(v) => set({ preferred_min: v })} /></Field>
          </>
        )}
        <Field label="Starting (optional)"><input type="date" value={r.active_from ?? ''} onChange={(e) => set({ active_from: e.target.value || null })} /></Field>
        <Field label="Until (optional)"><input type="date" value={r.active_until ?? ''} onChange={(e) => set({ active_until: e.target.value || null })} /></Field>
      </div>
      <WeekPicker value={r.weeks} onChange={(weeks) => set({ weeks })} />
      <label className="row small"><Check on={!!r.skip_holidays} onClick={() => set({ skip_holidays: !r.skip_holidays })} />Skip on holidays and school breaks</label>
      <label className="row small"><Check on={r.active} onClick={() => set({ active: !r.active })} />Active</label>
    </Sheet>
  );
}

/* ---------------- Projects ---------------- */
const CATEGORY_LABEL: Record<ProjectCategory, string> = { class: 'Like class work', personal: 'Personal', club: 'Club' };
const CATEGORY_HINT: Record<ProjectCategory, string> = {
  class: 'Counts as school work and stays on weekdays in a tight week; skipped only when its turn in your order comes.',
  personal: 'In a tight week, can move to Saturday before it is skipped (side projects, practice).',
  club: 'Like personal: can move to Saturday in a tight week.',
};

function ProjectsPanel({ snap }: { snap: Snapshot }) {
  const [edit, setEdit] = useState<Commitment | null>(null);
  // Your priority order: classes always come first, then these, top to bottom.
  const list = [...lowestFirst(snap.commitments)].reverse();
  const move = async (i: number, by: -1 | 1) => {
    const j = i + by;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    const changed = next.map((c, k) => ({ ...c, priority: k + 1 })).filter((_c, k) => next[k].priority !== k + 1);
    await save('commitments', changed);
  };
  return (
    <div>
      <PanelHead title="Projects" action={
        <button className="btn primary sm" onClick={() => setEdit({
          id: newId(), name: '', category: 'personal', focus: 'mixed', hours_per_week: 2, max_per_day_min: 120, days: [],
          preferred: 'afternoon', active: true, priority: list.length + 1,
        })}><Icon name="plus" size={16} />Project</button>
      }>
        Ongoing work with a weekly minimum: your thesis, writing, club work, LSAT prep. The planner protects the minimum
        on weekdays, counts any of the project's tasks toward it, and raises it if you're behind a total you set.
        <b> The list is your priority order</b> (classes always come first): deadlines still come first, but when two
        things have the same room before their deadlines, the higher one goes first; in a tight week, minimums give way
        from the bottom up (personal and club ones move to Saturday first), only until the week fits, and you're told.
        Projects with a 0-hour minimum (like Guardian) only get time for their tasks.
      </PanelHead>
      {list.length === 0 && <div className="card soft muted small">None yet.</div>}
      <div className="list card" style={{ padding: '2px 12px', display: list.length ? undefined : 'none' }}>
        {list.map((c, i) => (
          <div key={c.id} className="item" style={{ opacity: c.active ? 1 : 0.5 }}>
            <span className="chip" title="Priority (classes are above everything)">{i + 1}</span>
            <button className="grow" onClick={() => setEdit(c)}
              style={{ background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer', color: 'inherit', font: 'inherit' }}>
              <div style={{ fontWeight: 600 }}>{c.name}</div>
              <div className="tiny muted">
                {CATEGORY_LABEL[c.category ?? 'personal']}
                {' · '}{c.hours_per_week ? `${c.hours_per_week} h/week minimum` : 'tasks only'}
                {c.focus ? ` · ${FOCUS_LABEL[c.focus].toLowerCase()}` : ''}
                {c.end_date ? ` · until ${fmtDay(c.end_date)}` : ''}
                {c.template?.length ? ` · ${c.template.length}-step template` : ''}
                {c.pause_for_articles ? ' · pauses in article weeks' : ''}
                {c.goal_id ? ' · sessions follow a goal' : ''}
                {c.active ? '' : ' · paused'}
              </div>
            </button>
            <button className="btn ghost sm" aria-label={`Move ${c.name} up`} disabled={i === 0} onClick={() => void move(i, -1)}><Icon name="up" size={16} /></button>
            <button className="btn ghost sm" aria-label={`Move ${c.name} down`} disabled={i === list.length - 1} onClick={() => void move(i, 1)}><Icon name="down" size={16} /></button>
          </div>
        ))}
      </div>
      {edit && <ProjectSheet snap={snap} c={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function ProjectSheet({ snap, c: init, onClose }: { snap: Snapshot; c: Commitment; onClose: () => void }) {
  const [c, setC] = useState(init);
  const [starting, setStarting] = useState(false);
  const toast = useToast();
  const set = (p: Partial<Commitment>) => setC((x) => ({ ...x, ...p }));
  const exists = snap.commitments.some((x) => x.id === init.id);
  const cat = c.category ?? 'personal';
  const tasks = snap.tasks.filter((t) => t.project_id === c.id && !t.deleted);
  return (
    <Sheet title={exists ? c.name : 'New project'} onClose={onClose} footer={
      <>
        {exists && <button className="btn danger ghost" onClick={async () => { await remove('commitments', c.id); onClose(); }}>Delete</button>}
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={async () => {
          if (!c.name.trim()) return toast('Name it first');
          await save('commitments', { ...c, name: c.name.trim() });
          onClose();
        }}>Save</button>
      </>
    }>
      <input type="text" value={c.name} placeholder="e.g. Thesis" autoFocus={!exists}
        onChange={(e) => set({ name: e.target.value })} style={{ fontSize: 18, fontWeight: 600 }} />
      <div className="col" style={{ gap: 4 }}>
        <span className="small muted" style={{ fontWeight: 600 }}>Kind</span>
        <Seg<ProjectCategory> value={cat} onChange={(v) => set({ category: v })}
          options={(['class', 'personal', 'club'] as ProjectCategory[]).map((k) => ({ value: k, label: CATEGORY_LABEL[k] }))} />
        <span className="tiny faint">{CATEGORY_HINT[cat]}</span>
      </div>
      <div className="col" style={{ gap: 4 }}>
        <span className="small muted" style={{ fontWeight: 600 }}>Sessions right now are mostly</span>
        <Seg<ProjectFocus> value={c.focus ?? 'mixed'} onChange={(v) => set({ focus: v })}
          options={(['research', 'drafting', 'editing', 'mixed', 'practice'] as ProjectFocus[]).map((k) => ({ value: k, label: FOCUS_LABEL[k] }))} />
        <span className="tiny faint">
          Sets how hard sessions count: drafting is hard work (afternoons), research is medium, editing and practice are light (mornings are fine).
          Pick days (weekends too) for a daily habit; with a short "most per day", it gets one short session each of those days.
          Switch it as the project moves along.
        </span>
      </div>
      <div className="fields">
        <Field label="Weekly minimum (hours)" hint="0 = only its tasks are scheduled">
          <input type="number" min={0} step={0.5} value={c.hours_per_week} onChange={(e) => set({ hours_per_week: Number(e.target.value) })} />
        </Field>
        <Field label="Hours of work left in all (optional)" hint="With a due date, raises the weekly time if you're behind">
          <input type="number" min={0} step={1} value={c.total_hours ?? ''} placeholder="Not sure"
            onChange={(e) => set({ total_hours: e.target.value ? Number(e.target.value) : null })} />
        </Field>
        <Field label="Due / ends"><input type="date" value={c.end_date ?? ''} onChange={(e) => set({ end_date: e.target.value || null })} /></Field>
        <Field label="Starts"><input type="date" value={c.start_date ?? ''} onChange={(e) => set({ start_date: e.target.value || null })} /></Field>
        <Field label="Longest session (min)"><input type="number" min={30} step={15} value={c.max_per_day_min ?? 120} onChange={(e) => set({ max_per_day_min: Number(e.target.value) })} /></Field>
        <Field label="Area">
          <select value={c.area_id ?? ''} onChange={(e) => set({ area_id: e.target.value || null })}>
            <option value="">None</option>
            {snap.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
      </div>
      <div className="col" style={{ gap: 4 }}>
        <span className="small muted" style={{ fontWeight: 600 }}>Weekdays it can use <span className="faint" style={{ fontWeight: 400 }}>· none picked = any weekday</span></span>
        <DayPicker value={c.days} onChange={(days) => set({ days })} />
      </div>
      <div className="row wrap">
        <span className="small muted" style={{ fontWeight: 600 }}>Best time</span>
        <Seg<TimeOfDay> value={c.preferred} onChange={(v) => set({ preferred: v })}
          options={[{ value: 'morning', label: 'Morning' }, { value: 'afternoon', label: 'Afternoon' }, { value: 'evening', label: 'Evening' }, { value: 'any', label: 'Any' }]} />
      </div>
      <WeekPicker value={c.weeks} onChange={(weeks) => set({ weeks })} />
      <label className="row small"><Check on={c.active} onClick={() => set({ active: !c.active })} />Active (untick to pause)</label>
      <label className="row small"><Check on={!!c.pause_for_articles} onClick={() => set({ pause_for_articles: !c.pause_for_articles })} />
        <span>Pause in article weeks <span className="faint">· skips its weekly minimum while an article's main push is on (e.g. Guardian or Prospect drafting)</span></span></label>
      <Field label="Name its sessions after a goal's next step" hint="Check steps off in Goals; the next session moves on to the next one">
        <select value={c.goal_id ?? ''} onChange={(e) => set({ goal_id: e.target.value || null })}>
          <option value="">No: just "{c.name || 'Project'}: {FOCUS_LABEL[c.focus ?? 'mixed']}"</option>
          {(snap.goals ?? []).filter((g) => !g.deleted && !g.done).map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
        </select>
      </Field>
      <TemplateEditor steps={c.template ?? []} name={c.name} onChange={(template) => set({ template })} />
      {exists && (c.template?.length ?? 0) > 0 && (
        <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setStarting(true)}>
          <Icon name="plus" size={16} />Start a new {c.name} piece…
        </button>
      )}
      {starting && <StartSheet snap={snap} today={appNow(withDefaults(snap.settings?.data).timezone).date} projectId={c.id} onClose={() => { setStarting(false); onClose(); }} />}
      {tasks.length > 0 && (
        <div className="col" style={{ gap: 4 }}>
          <span className="small muted" style={{ fontWeight: 600 }}>Milestones and tasks</span>
          {tasks.map((t) => (
            <div key={t.id} className="small row">
              <span className="grow">{t.status === 'done' ? '✓ ' : ''}{t.title}</span>
              <span className="muted">{t.due_date ? fmtDay(t.due_date) : ''}</span>
            </div>
          ))}
        </div>
      )}
      <div className="tiny faint">Add milestones from Tasks and choose this project; their time counts toward the weekly minimum.</div>
      <Field label="Notes" wide><textarea value={c.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} /></Field>
    </Sheet>
  );
}

/** The steps "Start…" turns into dated tasks. */
function TemplateEditor({ steps, name, onChange }: { steps: TemplateStep[]; name: string; onChange: (s: TemplateStep[]) => void }) {
  const upd = (i: number, p: Partial<TemplateStep>) => onChange(steps.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const cell = { padding: '3px 4px' } as const;
  return (
    <div className="col" style={{ gap: 4 }}>
      <span className="small muted" style={{ fontWeight: 600 }}>
        Template <span className="faint" style={{ fontWeight: 400 }}>· steps that "Start a new {name || 'piece'}" turns into dated tasks</span>
      </span>
      {steps.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="small" style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead>
              <tr className="tiny muted" style={{ textAlign: 'left' }}>
                <th style={cell}>Step</th><th style={cell} title="Due this many days after the start">Day</th><th style={cell}>Hours</th>
                <th style={cell}>Difficulty</th><th style={cell} title="The heavy part: pauses projects set to pause">Main push</th>
                <th style={cell} title="Do it right away">Urgent</th><th style={cell} title="Repeats every week until the publish date">Weekly</th><th />
              </tr>
            </thead>
            <tbody>
              {steps.map((st, i) => (
                <tr key={i}>
                  <td style={cell}><input type="text" value={st.title} onChange={(e) => upd(i, { title: e.target.value })} style={{ minWidth: 150 }} /></td>
                  <td style={cell}><input type="number" min={0} value={st.day} onChange={(e) => upd(i, { day: Math.max(0, Number(e.target.value)) })} style={{ width: 54 }} /></td>
                  <td style={cell}><input type="number" min={0.25} step={0.25} value={st.hours} onChange={(e) => upd(i, { hours: Number(e.target.value) })} style={{ width: 62 }} /></td>
                  <td style={cell}>
                    <select value={st.difficulty} onChange={(e) => upd(i, { difficulty: Number(e.target.value) as TemplateStep['difficulty'] })}>
                      {[1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </td>
                  <td style={cell}><Check on={!!st.main_push} onClick={() => upd(i, { main_push: !st.main_push })} /></td>
                  <td style={cell}><Check on={!!st.urgent} onClick={() => upd(i, { urgent: !st.urgent })} /></td>
                  <td style={cell}><Check on={!!st.repeat_weekly_until_end} onClick={() => upd(i, { repeat_weekly_until_end: !st.repeat_weekly_until_end })} /></td>
                  <td style={cell}><button className="btn sm ghost" title="Remove step" onClick={() => onChange(steps.filter((_, j) => j !== i))}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="row wrap" style={{ gap: 6 }}>
        <button className="btn sm" onClick={() => onChange([...steps, { title: '', day: (steps[steps.length - 1]?.day ?? -1) + 1, hours: 1, difficulty: 3 }])}>
          <Icon name="plus" size={16} />Step
        </button>
        {steps.length === 0 && defaultTemplateFor(name) && (
          <button className="btn sm ghost" onClick={() => onChange(defaultTemplateFor(name)!)}>Use the {name} default</button>
        )}
      </div>
    </div>
  );
}

/* ---------------- Planner rules ---------------- */
function SettingsPanel({ snap }: { snap: Snapshot }) {
  const toast = useToast();
  const [st, setSt] = useState<Settings>(() => withDefaults(snap.settings?.data));
  const set = (p: Partial<Settings>) => setSt((x) => ({ ...x, ...p }));
  const setEst = (p: Partial<Settings['est']>) => setSt((x) => ({ ...x, est: { ...x.est, ...p } }));
  const setF = (p: Partial<Settings['formula']>) => setSt((x) => ({ ...x, formula: { ...x.formula, ...p } }));
  const setC = (p: Partial<Settings['campus']>) => setSt((x) => ({ ...x, campus: { ...x.campus, ...p } }));
  const setFo = (p: Partial<Settings['focus']>) => setSt((x) => ({ ...x, focus: { ...x.focus, ...p } }));
  const setM = (p: Partial<Settings['morning']>) => setSt((x) => ({ ...x, morning: { ...x.morning, ...p } }));
  const mt = morningTimes(snap, st, appNow(st.timezone).date);
  const mSlots = morningSlots(st, snap.routines);
  const fnum = (v: number, fn: (n: number) => void, step: number) => (
    <input type="number" step={step} min={0} value={v} onChange={(e) => fn(Number(e.target.value))} />
  );
  const num = (v: number, fn: (n: number) => void, step = 5) => (
    <input type="number" step={step} value={v} onChange={(e) => fn(Number(e.target.value))} />
  );
  async function saveIt() {
    await save('settings', { id: SETTINGS_ID, data: st });
    toast('Planner rules saved. Tonight’s plan will use them.');
  }
  return (
    <div className="col" style={{ gap: 14 }}>
      <PanelHead title="Planner rules" action={
        <div className="row">
          <button className="btn sm ghost" onClick={() => setSt(structuredClone(DEFAULT_SETTINGS))}>Reset</button>
          <button className="btn primary sm" onClick={saveIt}>Save</button>
        </div>
      }>Everything the nightly planner uses. Times are when work may happen; estimates are in minutes, before scaling.</PanelHead>

      <div className="card col">
        <h3>Your day</h3>
        <div className="fields">
          <Field label="Earliest work"><TimeInput value={st.dayStart} onChange={(v) => set({ dayStart: v })} /></Field>
          <Field label="Aim to finish by"><TimeInput value={st.softEnd} onChange={(v) => set({ softEnd: v })} /></Field>
          <Field label="Hard stop" hint="Only used when a deadline needs it"><TimeInput value={st.hardEnd} onChange={(v) => set({ hardEnd: v })} /></Field>
          <Field label="Light work only before"><TimeInput value={st.lightMorningUntil} onChange={(v) => set({ lightMorningUntil: v })} /></Field>
          <Field label="Best focus from"><TimeInput value={st.peakStart} onChange={(v) => set({ peakStart: v })} /></Field>
          <Field label="Best focus until"><TimeInput value={st.peakEnd} onChange={(v) => set({ peakEnd: v })} /></Field>
          <Field label="Most work per weekday (min)" hint={fmtDuration(st.weekdayCapMin)}>{num(st.weekdayCapMin, (n) => set({ weekdayCapMin: n }), 15)}</Field>
          <Field label="Weekends">
            <select value={st.weekendMode} onChange={(e) => set({ weekendMode: e.target.value as Settings['weekendMode'] })}>
              <option value="deadline-only">Only if a deadline needs it</option>
              <option value="half">Half a weekday</option>
              <option value="normal">Like a weekday</option>
            </select>
          </Field>
          <Field label="Longest block (min)">{num(st.maxBlockMin, (n) => set({ maxBlockMin: n }), 15)}</Field>
          <Field label="Shortest block (min)">{num(st.minBlockMin, (n) => set({ minBlockMin: n }))}</Field>
          <Field label="Big tasks per day">{num(st.maxBigTasksPerDay, (n) => set({ maxBigTasksPerDay: n }), 1)}</Field>
          <Field label="“Quick” task is up to (min)" hint="Quick tasks don't count toward the limit">{num(st.smallTaskMin, (n) => set({ smallTaskMin: n }))}</Field>
          <Field label="Plan tomorrow at"><TimeInput value={st.planAt} onChange={(v) => set({ planAt: v })} /></Field>
          <Field label="Tasks with no due time are due at" hint="23:59 = midnight. A task's own due time always wins.">
            <TimeInput value={st.defaultDueMin} onChange={(v) => set({ defaultDueMin: v })} />
          </Field>
        </div>
      </div>

      <div className="card col">
        <h3>Mornings</h3>
        <div className="small muted">
          Your morning routines at the same time every day they run, timed backward from the quarter's earliest class so
          that day still works: {mSlots.map((x) => [...new Set(x.map((r) => r.name))].join(' / ')).join(', then ') || 'no morning routines yet'}
          {st.campus.enabled && st.campus.commuteMin > 0 ? ', then the commute' : ''}. Only each routine's length counts
          (change it in Routines).
        </div>
        <div className="fields">
          <Field label="Same time every morning">
            <Seg<string> value={st.morning.enabled ? 'on' : 'off'} onChange={(v) => setM({ enabled: v === 'on' })}
              options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
          </Field>
          <Field label="On class days, leave" hint="Right after breakfast: same time every day, early on days with later classes">
            <Seg<string> value={st.morning.commuteSameTime ? 'same' : 'late'} onChange={(v) => setM({ commuteSameTime: v === 'same' })}
              options={[{ value: 'same', label: 'After breakfast' }, { value: 'late', label: 'Just before class' }]} />
          </Field>
        </div>
        {st.morning.enabled && (mt ? (
          <div className="small">
            <div className="muted">{mt.term.name}: earliest class {mt.earliest.day} {fmtTime(mt.earliest.start, true)}</div>
            {mt.slots.map((x) => (
              <div key={x.names.join()}>{fmtTime(x.start, true)}–{fmtTime(x.end, true)} · {x.names.join(' / ')}</div>
            ))}
            {st.campus.enabled && st.campus.commuteMin > 0 && (
              <div>{fmtTime(mt.leave, true)}–{fmtTime(mt.leave + st.campus.commuteMin, true)} · Commute to campus (class days)</div>
            )}
          </div>
        ) : (
          <div className="small muted">No classes found for this quarter yet, so the times in Routines are used.</div>
        ))}
      </div>

      <div className="card col">
        <h3>Class days</h3>
        <div className="small muted">
          On days with class: commute in so you're seated a few minutes early, stay on campus between classes, head
          home after the last one, then some time to decompress before any work.
        </div>
        <div className="fields">
          <Field label="Plan commutes">
            <Seg<string> value={st.campus.enabled ? 'on' : 'off'} onChange={(v) => setC({ enabled: v === 'on' })}
              options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
          </Field>
          <Field label="Commute each way (min)" hint="Door to classroom">{fnum(st.campus.commuteMin, (n) => setC({ commuteMin: n }), 5)}</Field>
          <Field label="Arrive early (min)">{fnum(st.campus.arriveEarlyMin, (n) => setC({ arriveEarlyMin: n }), 5)}</Field>
          <Field label="Walk after class (min)" hint="Before the next thing on campus">{fnum(st.campus.walkMin, (n) => setC({ walkMin: n }), 5)}</Field>
          <Field label="Decompress after getting home (min)">{fnum(st.campus.decompressMin, (n) => setC({ decompressMin: n }), 5)}</Field>
          <Field label="Hard work in gaps of at least (min)" hint={`Shorter gaps between classes get light work only · ${fmtDuration(st.campus.hardGapMin)}`}>
            {fnum(st.campus.hardGapMin, (n) => setC({ hardGapMin: n }), 15)}
          </Field>
        </div>
      </div>

      <div className="card col">
        <h3>Breaks</h3>
        <div className="fields">
          <Field label="Short break between blocks (min)">{num(st.breakMin, (n) => set({ breakMin: n }), 5)}</Field>
          <Field label="Longer break after hard work of (min)" hint={fmtDuration(st.focus.longBreakAfterMin) + ' in a row'}>
            {fnum(st.focus.longBreakAfterMin, (n) => setFo({ longBreakAfterMin: n }), 15)}
          </Field>
          <Field label="Longer break length (min)">{fnum(st.focus.longBreakMin, (n) => setFo({ longBreakMin: n }), 5)}</Field>
        </div>
      </div>

      <details className="adv">
        <summary>Advanced</summary>
      <div className="card col">
        <h3>Display</h3>
        <div className="fields">
          <Field label="Weeks start on">
            <Seg<'Sun' | 'Mon'> value={st.weekStart} onChange={(v) => set({ weekStart: v })}
              options={[{ value: 'Sun', label: 'Sunday' }, { value: 'Mon', label: 'Monday' }]} />
          </Field>
          <Field label="Clock" hint="Every time in the app, the notifications, widgets and menu bar">
            <Seg<'24' | '12'> value={st.clock24 ? '24' : '12'} onChange={(v) => set({ clock24: v === '24' })}
              options={[{ value: '24', label: '24-hour' }, { value: '12', label: '12-hour' }]} />
          </Field>
          <Field label="Tag on class blocks" hint="Highlighted before the class name">
            <Seg<'location' | 'code'> value={st.classTag} onChange={(v) => set({ classTag: v })}
              options={[{ value: 'location', label: 'Room' }, { value: 'code', label: 'Course code' }]} />
          </Field>
          <Field label="Outline on the calendar reaches (weeks)" hint="Faded blocks showing how the coming days would go if every plan is met. The real plan is still made one day at a time.">
            <Seg<string> value={String(st.outlineWeeks)} onChange={(v) => set({ outlineWeeks: Number(v) })}
              options={['1', '2', '3', '4', '6'].map((w) => ({ value: w, label: w }))} />
          </Field>
          <Field label="Suggest difficulty" hint="From your past tasks in the same course and type">
            <Seg<string> value={st.rememberDifficulty ? 'on' : 'off'} onChange={(v) => set({ rememberDifficulty: v === 'on' })}
              options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
          </Field>
        </div>
      </div>

      <div className="card col">
        <h3>When you're behind</h3>
        <div className="small muted">
          In order: weekend days up to your limits (Saturday first, then Sunday), then weeknight evenings until your hard stop, then more weekend
          time, but only on days you say yes to (Today asks, and the nightly notification mentions it). Once evenings are
          needed, personal and club project minimums move to the weekend; if that still isn't enough, that week's minimums
          are skipped. Anything still short is shown on Today with fixes. Nothing is ever planned past {fmtTime(st.hardEnd, true)}.
        </div>
        <div className="fields">
          <Field label="Saturday work before asking (hours)" hint="Used before evenings; more needs your OK">
            {num(st.weekendSoftMin / 60, (n) => set({ weekendSoftMin: Math.round(n * 60) }), 0.5)}
          </Field>
          <Field label="Sunday work before asking (hours)" hint="0 keeps Sunday free; Saturday always fills first. Habit days (LSAT) don't count">
            {num((st.sundaySoftMin ?? 0) / 60, (n) => set({ sundaySoftMin: Math.round(n * 60) }), 0.5)}
          </Field>
          <Field label="Weekend work starts at" hint="Fills the morning first (hard work too), lunch after; extra goes after lunch">
            <TimeInput value={st.weekendStartMin} onChange={(v) => set({ weekendStartMin: v })} />
          </Field>
          <Field label="Hard work before noon in a crunch" hint="Off: you get a warning instead">
            <Seg<string> value={st.crunchHardMorning ? 'on' : 'off'} onChange={(v) => set({ crunchHardMorning: v === 'on' })}
              options={[{ value: 'off', label: 'Off' }, { value: 'on', label: 'Allowed' }]} />
          </Field>
        </div>
        {([['weekendOk', 'Weekend days you OK\'d for more'], ['weekendNo', 'Weekend days kept to the limit']] as const).map(([k, label]) =>
          st[k].length > 0 && (
            <div key={k} className="col" style={{ gap: 4 }}>
              <span className="small muted" style={{ fontWeight: 600 }}>{label}</span>
              <div className="row wrap" style={{ gap: 4 }}>
                {st[k].map((d) => (
                  <button key={d} type="button" className="chip click" title="Remove (it will ask again)" onClick={() => set({ [k]: st[k].filter((x) => x !== d) } as Partial<typeof st>)}>
                    {fmtDay(d)} ✕
                  </button>
                ))}
              </div>
            </div>
          ))}
        {st.daysOff.length > 0 && (
          <div className="col" style={{ gap: 4 }}>
            <span className="small muted" style={{ fontWeight: 600 }}>Days off</span>
            <div className="row wrap" style={{ gap: 4 }}>
              {st.daysOff.map((d) => (
                <button key={d} type="button" className="chip click" title="Remove" onClick={() => set({ daysOff: st.daysOff.filter((x) => x !== d) })}>
                  {fmtDay(d)} ✕
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="card col">
        <h3>How long things take you</h3>
        <div className="fields">
          <Field label="Short response (1 page)">{num(st.est.shortWriting, (n) => setEst({ shortWriting: n }))}</Field>
          <Field label="Paragraph / post">{num(st.est.paragraph, (n) => setEst({ paragraph: n }))}</Field>
          <Field label="Paper (no page count)">{num(st.est.paper, (n) => setEst({ paper: n }), 15)}</Field>
          <Field label="Paper, per page">{num(st.est.paperPerPage, (n) => setEst({ paperPerPage: n }))}</Field>
          <Field label="Reading, pages per hour">{num(st.est.pagesPerHour, (n) => setEst({ pagesPerHour: n }), 1)}</Field>
          <Field label="Reading (no page count)">{num(st.est.readingDefault, (n) => setEst({ readingDefault: n }))}</Field>
          <Field label="Problem set">{num(st.est.problemSet, (n) => setEst({ problemSet: n }), 15)}</Field>
          <Field label="Quiz review (total)" hint="2 sessions if over an hour">{num(st.est.quizPrep, (n) => setEst({ quizPrep: n }), 15)}</Field>
          <Field label="Article (Guardian / Prospect)">{num(st.est.article, (n) => setEst({ article: n }), 15)}</Field>
          <Field label="Presentation / debate">{num(st.est.presentation, (n) => setEst({ presentation: n }), 15)}</Field>
          <Field label="Study session">{num(st.est.studySession, (n) => setEst({ studySession: n }), 15)}</Field>
          <Field label="Admin task">{num(st.est.admin, (n) => setEst({ admin: n }))}</Field>
          <Field label="Errand">{num(st.est.errand, (n) => setEst({ errand: n }))}</Field>
          <Field label="Other assignment">{num(st.est.assignment, (n) => setEst({ assignment: n }), 15)}</Field>
        </div>
        <h3 style={{ marginTop: 6 }}>Exams, midterms & finals</h3>
        <div className="small muted">
          Total review time, in 3 sessions (2 if under 3.5 h): the day before, and about 3 and 5 days out. Quizzes get 2
          one-hour sessions (the day before and 3 days out). Any calendar event named exam, midterm, final, test or quiz
          gets a "Review:" task automatically; change that task's estimate for more or less.
        </div>
        <div className="fields">
          {(['Light', 'Average', 'Heavy'] as Workload[]).map((w) => (
            <Field key={w} label={`${w} course: review minutes`}>{num(st.est.examPrep[w], (n) => setEst({ examPrep: { ...st.est.examPrep, [w]: n } }), 30)}</Field>
          ))}
          <Field label="Midterm vs final" hint="1 = same as a final">{num(st.est.midtermRatio, (n) => setEst({ midtermRatio: n }), 0.1)}</Field>
        </div>
      </div>

      <div className="card col">
        <h3>Scaling & lead time</h3>
        <div className="fields">
          <Field label="Usual overrun" hint="1.25 = things take 25% longer than you think">{num(st.overrun, (n) => set({ overrun: n }), 0.05)}</Field>
          {(['Light', 'Average', 'Heavy'] as Workload[]).map((w) => (
            <Field key={w} label={`${w} course ×`}>{num(st.workloadScale[w], (n) => set({ workloadScale: { ...st.workloadScale, [w]: n } }), 0.05)}</Field>
          ))}
          {(['S', 'M', 'L', 'XL'] as Size[]).map((z) => (
            <Field key={z} label={`Size ${z} ×`}>{num(st.sizeScale[z], (n) => set({ sizeScale: { ...st.sizeScale, [z]: n } }), 0.1)}</Field>
          ))}
          {(['S', 'M', 'L', 'XL'] as Size[]).map((z) => (
            <Field key={z + 'l'} label={`Size ${z}: finish days early`}>{num(st.leadDays[z], (n) => set({ leadDays: { ...st.leadDays, [z]: n } }), 1)}</Field>
          ))}
        </div>
      </div>
      <div className="card col">
        <h3>Scheduling formula</h3>
        <div className="small muted">
          How difficulty, dread and size push work earlier than the due date. Start date = finish-by date minus
          (sessions needed × runway) workdays.
        </div>
        <div className="fields">
          <Field label="Extra time per difficulty point above 3" hint="0.08 = +8%">{fnum(st.formula.difficultyPad, (n) => setF({ difficultyPad: n }), 0.01)}</Field>
          <Field label="Extra finish-early days at difficulty 4–5">{fnum(st.formula.hardExtraLeadDays, (n) => setF({ hardExtraLeadDays: n }), 1)}</Field>
          <Field label="Most per day on one task, easiest (min)">{fnum(st.formula.perTaskDayEasy, (n) => setF({ perTaskDayEasy: n }), 15)}</Field>
          <Field label="Most per day on one task, hardest (min)">{fnum(st.formula.perTaskDayHard, (n) => setF({ perTaskDayHard: n }), 15)}</Field>
          <Field label="Runway at difficulty 3, no dread" hint="1.5 = allow 1.5× the sessions needed">{fnum(st.formula.runwayBase, (n) => setF({ runwayBase: n }), 0.25)}</Field>
          <Field label="Runway added per difficulty point">{fnum(st.formula.runwayPerDifficulty, (n) => setF({ runwayPerDifficulty: n }), 0.05)}</Field>
          <Field label="Runway added per dread point">{fnum(st.formula.runwayPerDread, (n) => setF({ runwayPerDread: n }), 0.05)}</Field>
          <Field label="“Get started” block from dread">{fnum(st.formula.starterDreadAt, (n) => setF({ starterDreadAt: n }), 1)}</Field>
          <Field label="“Get started” block length (min)">{fnum(st.formula.starterMin, (n) => setF({ starterMin: n }), 5)}</Field>
          <Field label="Protected personal time per week (min)" hint={fmtDuration(st.formula.personalMinPerWeek)}>{fnum(st.formula.personalMinPerWeek, (n) => setF({ personalMinPerWeek: n }), 30)}</Field>
          <Field label="School takes it if due within (days)">{fnum(st.formula.personalYieldDays, (n) => setF({ personalYieldDays: n }), 1)}</Field>
          <Field label="Priority decides when deadlines are this close" hint="Room = days left ÷ days of work needed. 0 = only when they have the same room; higher lets your project order beat a slightly tighter deadline (a winter test found that adds warnings)">{fnum(st.formula.priorityTieRoom, (n) => setF({ priorityTieRoom: n }), 0.25)}</Field>
          <Field label="Split papers into stages above (min)">{fnum(st.formula.splitPapersOverMin, (n) => setF({ splitPapersOverMin: n }), 30)}</Field>
          <Field label="Paper “Messy start” block (min)" hint="First block of a paper: open one source and write rough paragraphs as you read. No quality bar">{fnum(st.formula.paperStartMin, (n) => setF({ paperStartMin: n }), 5)}</Field>
          <Field label="Messy start at least this many days before due" hint="Fixed to the due date, so skipping it doesn't push it back">{fnum(st.formula.paperStartDaysBefore, (n) => setF({ paperStartDaysBefore: n }), 1)}</Field>
          <Field label="Paper share: rough draft (write as you read)">{fnum(st.formula.paperRoughShare, (n) => setF({ paperRoughShare: n }), 0.05)}</Field>
          <Field label="Paper share: shape the argument" hint="Polish gets what's left">{fnum(st.formula.paperShapeShare, (n) => setF({ paperShapeShare: n }), 0.05)}</Field>
        </div>
      </div>
      <div className="card col">
        <h3>Grade weight, deadlines and day shape</h3>
        <div className="fields">
          <Field label="Heavy at (% of grade)">{fnum(st.formula.weightHighAt, (n) => setF({ weightHighAt: n }), 5)}</Field>
          <Field label="Light at (% of grade or less)">{fnum(st.formula.weightLowAt, (n) => setF({ weightLowAt: n }), 1)}</Field>
          <Field label="Runway added for a heavy task">{fnum(st.formula.weightRunway, (n) => setF({ weightRunway: n }), 0.05)}</Field>
          <Field label="Extra finish-early days, heavy task">{fnum(st.formula.weightLeadDays, (n) => setF({ weightLeadDays: n }), 1)}</Field>
          <Field label="Flexible deadline may slip (days)">{fnum(st.formula.flexSlipDays, (n) => setF({ flexSlipDays: n }), 1)}</Field>
          <Field label="Daily slack (% of each weekday left free)">{fnum(st.formula.slackPct, (n) => setF({ slackPct: Math.max(0, Math.min(50, n)) }), 5)}</Field>
          <Field label="Batch small tasks up to (min, 0 = off)">{fnum(st.formula.batchSmallMin, (n) => setF({ batchSmallMin: n }), 5)}</Field>
          <Field label="Day after an exam or big paper (% of limit, 100 = off)">{fnum(st.formula.afterExamPct, (n) => setF({ afterExamPct: Math.max(0, Math.min(100, n)) }), 10)}</Field>
        </div>
      </div>
      </details>
      <div className="row"><span className="spacer" /><button className="btn primary" onClick={saveIt}>Save rules</button></div>
    </div>
  );
}

/* ---------------- Account & sync ---------------- */
function useSyncState() {
  const [st, setSt] = useState<SyncState>(getSyncState());
  useEffect(() => onSyncState(setSt), []);
  return st;
}

function AccountPanel() {
  const toast = useToast();
  const sync = useSyncState();
  const [conn, setConn] = useState(getConnection());
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [user, setUser] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cloud = hasCloud();

  useEffect(() => {
    const c = sb();
    if (!c) return;
    c.auth.getSession().then(({ data }) => setUser(data.session?.user.email ?? null));
    const { data } = c.auth.onAuthStateChange((_e, session) => setUser(session?.user.email ?? null));
    return () => data.subscription.unsubscribe();
  }, [cloud]);

  async function signIn(create: boolean) {
    const c = sb();
    if (!c) return;
    setBusy(true);
    try {
      const fn = create ? c.auth.signUp({ email, password: pw }) : c.auth.signInWithPassword({ email, password: pw });
      const { error, data } = await fn;
      if (error) throw error;
      if (create && !data.session) {
        toast('Check your email to confirm, then sign in');
        return;
      }
      await resetSyncCursors();
      await syncNow();
      toast('Signed in and synced');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const status =
    sync.kind === 'ok' ? `Synced ${new Date(sync.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      : sync.kind === 'syncing' ? 'Syncing…'
        : sync.kind === 'offline' ? 'Offline: changes are saved here and will sync later'
          : sync.kind === 'error' ? `Sync problem: ${sync.message}`
            : sync.kind === 'signed-out' ? 'Signed out' : 'This device only (no cloud connected)';

  // New fields whose SQL hasn't been run in Supabase yet (they stay on this device until it is).
  const [missingCols, setMissingCols] = useState<string[]>([]);
  useEffect(() => {
    void Promise.all(TABLES.map((t) => getMeta<string[]>(`missingCols:${t}`, []))).then((xs) => setMissingCols([...new Set(xs.flat())]));
  }, [sync.kind]);

  return (
    <div className="col" style={{ gap: 14 }}>
      {missingCols.length > 0 && (
        <div className="callout warn small">
          Not syncing yet: {missingCols.join(', ')}. Run the newest block of supabase/schema.sql in Supabase's SQL editor.
        </div>
      )}
      <PanelHead title="Sync & account">
        Everything is stored on this device and works offline. Connect the free cloud database to keep your phone, iPad and
        Mac in step and to let the nightly plan run while your devices are off.
      </PanelHead>
      <div className="card row">
        <span className={`sync-dot ${sync.kind === 'ok' ? 'ok' : sync.kind === 'error' ? 'err' : sync.kind === 'syncing' ? 'busy' : ''}`} />
        <span className="grow small">{status}</span>
        {user && <button className="btn sm" onClick={() => syncNow()}><Icon name="sync" size={16} />Sync now</button>}
      </div>

      {cloud && user && (
        <div className="card row">
          <div className="grow"><div className="small muted">Signed in as</div><b>{user}</b></div>
          <button className="btn sm" onClick={async () => { await sb()!.auth.signOut(); setUser(null); }}>Sign out</button>
        </div>
      )}

      {cloud && !user && (
        <div className="card col">
          <h3>Sign in</h3>
          <div className="fields">
            <Field label="Email"><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field label="Password"><input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          </div>
          <div className="row">
            <button className="btn primary" disabled={busy} onClick={() => signIn(false)}>Sign in</button>
            <button className="btn" disabled={busy} onClick={() => signIn(true)}>Create account</button>
          </div>
          <div className="tiny muted">Create the account once (first device), then sign in on the others.</div>
        </div>
      )}

      <details className="card">
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Cloud connection {cloud ? '(connected)' : '(not set up)'}</summary>
        <div className="col" style={{ marginTop: 10 }}>
          <div className="small muted">Usually filled in automatically by the build. Values come from your Supabase project's API settings.</div>
          <Field label="Supabase project URL"><input type="url" value={conn.supabaseUrl} placeholder="https://xxxx.supabase.co" onChange={(e) => setConn({ ...conn, supabaseUrl: e.target.value.trim() })} /></Field>
          <Field label="Supabase anon (public) key"><input type="text" value={conn.supabaseAnonKey} onChange={(e) => setConn({ ...conn, supabaseAnonKey: e.target.value.trim() })} /></Field>
          <Field label="Push public key (VAPID)"><input type="text" value={conn.vapidPublicKey} onChange={(e) => setConn({ ...conn, vapidPublicKey: e.target.value.trim() })} /></Field>
          <div><button className="btn" onClick={() => { saveConnection(conn); toast('Saved. Reloading…'); setTimeout(() => location.reload(), 600); }}>Save connection</button></div>
        </div>
      </details>
    </div>
  );
}

/* ---------------- Practice (its own app) ---------------- */
function PracticePanel() {
  const url = `${import.meta.env.BASE_URL}practice/`;
  return (
    <div className="col" style={{ gap: 14 }}>
      <PanelHead title="Practice app" action={<a className="btn primary sm" href={url} target="_blank" rel="noreferrer">Open Practice</a>} />
    </div>
  );
}

/* ---------------- Notifications ---------------- */
function NotificationsPanel({ snap }: { snap: Snapshot }) {
  const toast = useToast();
  const st = withDefaults(snap.settings?.data);
  const [here, setHere] = useState(false);
  const support = pushSupport();
  useEffect(() => { void pushEnabledHere().then(setHere); }, []);
  const setS = (p: Partial<Settings>) => patch('settings', SETTINGS_ID, { data: { ...st, ...p } });
  return (
    <div className="col" style={{ gap: 14 }}>
      <PanelHead title="Notifications">Sent by the nightly cloud run, so they arrive even when the app is closed.</PanelHead>
      <div className="card col">
        <label className="row"><Check on={st.nightNotify} onClick={() => setS({ nightNotify: !st.nightNotify })} />
          <span className="grow"><b>Plan ready</b> at {fmtTime(st.planAt, true)}<div className="tiny muted">Tomorrow's first item, total work and any deadline at risk.</div></span></label>
        <label className="row"><Check on={st.morningNotify} onClick={() => setS({ morningNotify: !st.morningNotify })} />
          <span className="grow"><b>Morning summary</b><div className="tiny muted">What today looks like.</div></span>
          <span style={{ width: 130 }}><TimeInput value={st.morningAt} onChange={(v) => setS({ morningAt: v })} /></span></label>
        <label className="row"><Check on={st.checkIn.enabled && st.checkIn.notify} onClick={() => setS({ checkIn: { ...st.checkIn, enabled: true, notify: !(st.checkIn.enabled && st.checkIn.notify) } })} />
          <span className="grow"><b>Evening check-in</b><div className="tiny muted">Unticked blocks: done, partly or not.</div></span>
          <span style={{ width: 130 }}><TimeInput value={st.checkIn.at} onChange={(v) => setS({ checkIn: { ...st.checkIn, at: v } })} /></span></label>
        <label className="row"><Check on={st.weekAhead.notify} onClick={() => setS({ weekAhead: { ...st.weekAhead, notify: !st.weekAhead.notify } })} />
          <span className="grow"><b>Week ahead</b><div className="tiny muted">Each day's load and deadlines.</div></span>
          <select value={st.weekAhead.day} onChange={(e) => setS({ weekAhead: { ...st.weekAhead, day: e.target.value as Settings['weekAhead']['day'] } })} style={{ width: 80 }}>
            {(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const).map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          <span style={{ width: 130 }}><TimeInput value={st.weekAhead.at} onChange={(v) => setS({ weekAhead: { ...st.weekAhead, at: v } })} /></span></label>
      </div>
      <div className="card col">
        <div className="row">
          <Icon name="bell" />
          <span className="grow">{here ? <b>On for this device</b> : 'Not on for this device yet'}</span>
          <button className="btn primary sm" disabled={!support.ok} onClick={async () => {
            try {
              const d = await enablePush();
              setHere(true);
              toast(`Notifications on for this ${d}`);
            } catch (e) {
              toast(e instanceof Error ? e.message : String(e));
            }
          }}>{here ? 'Re-register' : 'Turn on here'}</button>
        </div>
        {!support.ok && <div className="small muted">{support.reason}</div>}
        <div className="tiny muted">Turn this on separately on each device you want to buzz. Usually just your phone.</div>
      </div>
    </div>
  );
}

/* ---------------- Test drive ---------------- */
function TestDrivePanel() {
  return (
    <div className="col" style={{ gap: 14 }}>
      <PanelHead title="Test drive">
        A practice copy of the planner with its own clock, to watch the formula, the warnings and re-planning work before you
        rely on them. It has its own storage and never syncs: nothing you do there reaches your real planner, your other
        devices, the cloud or your notifications.
      </PanelHead>
      <div className="card col">
        <h3>What you can do there</h3>
        <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
          <li>Start from <b>a sample student</b> or <b>a copy of your planner</b> (your real classes, projects and tasks).</li>
          <li>Add a scenario: a normal week, a crunch ("Doesn't fit", "Tight week"), a weekend over 3 hours, overdue and skipped work, or a Guardian article week.</li>
          <li>Move the practice clock: <b>Tonight</b> plans tomorrow and shows the exact notification; <b>Next morning</b> shows that plan on Today.</li>
          <li>Tick blocks off (or skip them), press <b>Re-plan</b>, answer the warnings, and undo, all as usual.</li>
        </ul>
        <div className="row wrap">
          {isTestDrive
            ? <button className="btn primary" onClick={() => { location.href = realUrl(); }}>Leave the test drive</button>
            : <button className="btn primary" onClick={() => { location.href = testDriveUrl(); }}>Open the test drive</button>}
        </div>
        <div className="tiny faint">It opens in this window with an orange bar across the top; <b>Leave</b> brings you back. The practice copy stays until you start it again.</div>
      </div>
    </div>
  );
}

/* ---------------- Mac menu bar ---------------- */
const MENUBAR_KINDS: CalendarKind[] = ['class', 'key', 'work', 'club', 'personal', 'workout', 'travel', 'meal'];

function MenubarPanel({ snap }: { snap: Snapshot }) {
  const toast = useToast();
  const st = withDefaults(snap.settings?.data);
  const m = st.menubar;
  const conn = getConnection();
  const cloud = hasCloud();
  const [sentAt, setSentAt] = useState<number | null>(null);
  useEffect(() => { void getMeta<number | null>('menubar:sentAt', null).then(setSentAt); }, [m]);
  const setM = async (p: Partial<MenubarSettings>) => {
    await patch('settings', SETTINGS_ID, { data: { ...st, menubar: { ...m, ...p } } });
  };
  // Settings sync first, then the feed goes up with the new choices.
  const pushSoon = () => setTimeout(async () => {
    await syncNow();
    const r = await publishFeed(true);
    if (r === 'sent') setSentAt(Date.now());
    else if (r === 'error') toast("Couldn't update the menu bar copy. Is the database set up? (README › Menu bar & widgets)");
  }, 300);
  const code = cloud && m.key ? connectionCode(conn.supabaseUrl, conn.supabaseAnonKey, m.key) : '';

  async function makeKey(replace: boolean) {
    if (replace && !confirm('Make a new code? The Mac using the old one stops updating until you paste the new code there.')) return;
    await setM({ key: newMenubarKey(), enabled: true, appUrl: appUrl() });
    pushSoon();
  }
  async function turnOff() {
    await setM({ enabled: false });
    const client = sb();
    if (client) await client.from('menubar_feed').delete().neq('key', ''); // your row only (row-level security)
    toast('Menu bar turned off. The Mac shows "Not connected" at its next check.');
  }

  return (
    <div className="col" style={{ gap: 14 }}>
      <PanelHead title="Menu bar & widgets">Shows what's on now with the time left, or the next thing today however far off ("ECON 100A in 2h 10m"), in your Mac's top bar, and your day and tasks in iPhone and iPad widgets.</PanelHead>
      {!cloud && (
        <div className="card small">The Mac helper and widgets read a copy of your week from your cloud database, so <b>sync needs to be on first</b> (Setup › Sync & account).</div>
      )}
      {cloud && (
        <div className="card col">
          <label className="row"><Check on={m.enabled} onClick={() => (m.enabled ? void turnOff() : m.key ? (void setM({ enabled: true }), pushSoon()) : void makeKey(false))} />
            <span className="grow"><b>Share my day with the Mac menu bar and widgets</b>
              <div className="tiny muted">{m.enabled ? (sentAt ? `Up to date as of ${new Date(sentAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. Updates after each sync and every hour from the cloud.` : 'Updates after each sync and every hour from the cloud.') : 'Off'}</div></span></label>
          {m.enabled && m.key && (
            <>
              <Field label="Connection code (paste into the Mac helper, the Scriptable widget and Planner for Firefox)">
                <input type="text" readOnly value={code} onFocus={(e) => e.target.select()} style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12 }} />
              </Field>
              <div className="row wrap">
                <button className="btn primary sm" onClick={async () => { await navigator.clipboard.writeText(code); toast('Copied. Paste it into Planner Menu or the Scriptable widget'); }}>Copy code</button>
                <button className="btn sm" onClick={() => void makeKey(true)}>Make a new code</button>
              </div>
              <div className="tiny muted">The code only lets them read your next 7 days of times and titles and your next 15 tasks, and lets Planner for Firefox add a task. Making a new code disconnects everything using the old one.</div>
            </>
          )}
        </div>
      )}
      <div className="card col">
        <h3>What the menu bar shows</h3>
        <div className="small muted">Which calendars count as "now" or "next":</div>
        <div className="row wrap" style={{ gap: 6 }}>
          {MENUBAR_KINDS.map((k) => {
            const on = m.kinds.includes(k);
            return (
              <button key={k} className={`chip click ${calClass(k)}`} style={{ background: 'var(--c-bg)', color: 'var(--c-ink)', opacity: on ? 1 : 0.4 }}
                onClick={async () => { await setM({ kinds: on ? m.kinds.filter((x) => x !== k) : [...m.kinds, k] }); pushSoon(); }}>
                {on ? '✓ ' : ''}{CAL_LABEL[k]}
              </button>
            );
          })}
        </div>
        <Field label="Once nothing else is left today, show">
          <input type="text" value={m.doneText} maxLength={30} placeholder="Done for the day"
            onChange={(e) => void setM({ doneText: e.target.value })} onBlur={() => pushSoon()} />
        </Field>
        <Field label="Longest title before it's cut short (characters)">
          <input type="number" min={6} max={60} step={1} value={m.maxChars} onChange={async (e) => { await setM({ maxChars: Math.min(60, Math.max(6, Number(e.target.value))) }); pushSoon(); }} />
        </Field>
        <label className="row"><Check on={m.showLeft} onClick={async () => { await setM({ showLeft: !m.showLeft }); pushSoon(); }} />
          <span className="grow">While something is on, show the time left<div className="tiny muted">Off: just the title.</div></span></label>
        <div className="tiny muted">Done work blocks drop off. After midnight it moves on to the new day's first item.</div>
      </div>
      <div className="card"><h3>Install the helper on your Mac (once)</h3><ol className="small" style={{ paddingLeft: 18, margin: '6px 0 0' }}>
        <li>Open <b>Terminal</b>. If you've never used developer tools, run <code>xcode-select --install</code> first (free, from Apple).</li>
        <li>Go to the planner folder's <code>mac</code> folder and run <code>./build.sh</code>. It builds <b>Planner Menu</b>, puts it in your Applications folder and opens it.</li>
        <li>Click the calendar icon in the menu bar › <b>Paste Connection Code…</b> (copy the code above first).</li>
        <li>In the same menu, tick <b>Open at Login</b>.</li></ol>
        <div className="tiny muted" style={{ marginTop: 6 }}>Settings on this page reach the Mac within 5 minutes, or right away with <b>Refresh Now</b>.</div></div>
      <WidgetCard />
    </div>
  );
}

/** iPhone and iPad widgets, through the free Scriptable app. */
function WidgetCard() {
  const toast = useToast();
  return (
    <div className="card">
      <h3>iPhone & iPad widgets (once per device)</h3>
      <div className="small muted" style={{ margin: '4px 0 8px' }}>
        Two widgets: <b>Day</b> (today's timeline; agenda in small and medium) and <b>Tasks</b> (in the order the planner will get to them), plus a Lock Screen one. They use <b>Scriptable</b>, a free app made for custom widgets, so nothing expires.
      </div>
      <ol className="small" style={{ paddingLeft: 18, margin: 0 }}>
        <li>Install <b>Scriptable</b> from the App Store (free).</li>
        <li>Tap <button className="btn sm" onClick={async () => { await navigator.clipboard.writeText(plannerWidgetScript); toast('Widget script copied'); }}>Copy widget script</button>, open Scriptable, tap <b>+</b>, paste, and name it <b>Planner</b> (tap the title at the top).</li>
        <li>Tap ▶︎ to run it once and paste your connection code (copy it above first). It then offers previews.</li>
        <li>On the Home Screen: long-press › <b>Edit › Add Widget</b> › Scriptable › pick a size › add it. Long-press the new widget › <b>Edit Widget</b>: Script <b>Planner</b>, Parameter <b>day</b> or <b>tasks</b>.</li>
        <li>Optional, so tapping opens the app (not Safari): in <b>Shortcuts</b>, make a shortcut named <b>Open Planner</b> with one action, <b>Open URLs</b> → <code>webapp://durtleturtle.github.io/planner/</code>. Then in each widget's settings: When Interacting <b>Open URL</b>, URL <code>shortcuts://run-shortcut?name=Open%20Planner</code>. It flicks through Scriptable and Shortcuts for a second on the way.</li>
      </ol>
      <div className="tiny muted" style={{ marginTop: 6 }}>
        Widgets refresh when iOS allows (about every 15 minutes, and at the start and end of each block). Tapping one opens the planner. To update the script later, copy it again and paste over the old one.
      </div>
    </div>
  );
}

/* ---------------- Install ---------------- */
function InstallPanel() {
  return (
    <div className="col" style={{ gap: 12 }}>
      <PanelHead title="Install on your devices">Once installed, it opens like an app and works with no internet.</PanelHead>
      <div className="card"><h3>iPhone & iPad</h3><ol className="small" style={{ paddingLeft: 18, margin: '6px 0 0' }}>
        <li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button, then <b>Add to Home Screen</b>.</li>
        <li>Open it from the Home Screen icon, sign in once, then turn on notifications (Setup › Notifications).</li></ol></div>
      <div className="card"><h3>Mac</h3><ol className="small" style={{ paddingLeft: 18, margin: '6px 0 0' }}>
        <li>In <b>Safari</b>: File › <b>Add to Dock</b>. (In Chrome: the install icon in the address bar.)</li>
        <li>Open it from the Dock and sign in once.</li></ol></div>
      <div className="small muted">Updates install themselves the next time you open the app while online.</div>
    </div>
  );
}

/* ---------------- Backup ---------------- */
function BackupPanel() {
  const toast = useToast();
  async function exportAll() {
    const out: Record<string, unknown[]> = {};
    for (const t of TABLES) out[t] = (await tableOf(t).toArray()).filter((r) => !r.deleted).map(({ _dirty, _local_at, _only, ...r }) => { void _dirty; void _local_at; void _only; return r; });
    const blob = new Blob([JSON.stringify({ app: 'winter-planner', version: 1, exported: new Date().toISOString(), data: out }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `planner-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  async function importFile(f: File) {
    try {
      const json = JSON.parse(await f.text());
      if (json.app !== 'winter-planner') throw new Error('Not a planner backup file');
      for (const t of TABLES) if (Array.isArray(json.data?.[t])) await save(t, json.data[t]);
      toast('Backup imported');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not read that file');
    }
  }
  return (
    <div className="col" style={{ gap: 12 }}>
      <PanelHead title="Backup">A single file with everything: courses, tasks, events, routines and rules.</PanelHead>
      <div className="row wrap">
        <button className="btn" onClick={exportAll}><Icon name="upload" size={16} />Export backup</button>
        <label className="btn">Import backup<input type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} /></label>
      </div>
      <div className="small muted">Importing merges into what's here; nothing is deleted.</div>
      <details>
        <summary className="small muted" style={{ cursor: 'pointer' }}>Danger zone</summary>
        <button className="btn danger" style={{ marginTop: 8 }} onClick={async () => {
          if (!confirm('Erase all data on this device? Synced data stays in the cloud and comes back when you sign in.')) return;
          await db.delete();
          location.reload();
        }}>Erase this device</button>
      </details>
    </div>
  );
}
