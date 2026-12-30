import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { courseColors, splitTag } from '../core/tags';
import { isClock24, parseTime, toHHMM } from '../core/dates';
import type { CalendarKind, ColorName, Course, Task, TaskType } from '../core/types';

/* ---------- Icons (inline, 20px) ---------- */
const paths: Record<string, ReactNode> = {
  today: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  calendar: <><rect x="3" y="4.5" width="18" height="16" rx="3" /><path d="M3 9.5h18M8 2.5v4M16 2.5v4" /></>,
  tasks: <><path d="M9 6h11M9 12h11M9 18h11" /><path d="m3.5 6 1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11M3.5 18l1.5 1.5L7.5 17" /></>,
  setup: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  left: <path d="m15 18-6-6 6-6" />,
  right: <path d="m9 18 6-6-6-6" />,
  play: <path d="M8 5.5v13l10.5-6.5z" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  trash: <><path d="M4 7h16M10 11v6M14 11v6" /><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></>,
  sync: <><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" /><path d="M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16" /><path d="M20 20v-4h-4" /></>,
  warn: <><path d="M12 3 2 20h20L12 3z" /><path d="M12 10v4M12 17.5v.5" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  undo: <><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></>,
  redo: <><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></>,
  sparkle: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />,
  bell: <><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></>,
  upload: <><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></>,
  list: <path d="M4 6h16M4 12h16M4 18h10" />,
  edit: <path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" />,
  skip: <><circle cx="12" cy="12" r="9" /><path d="m6 6 12 12" /></>,
  target: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /></>,
  up: <path d="m18 15-6-6-6 6" />,
  repeat: <><path d="M17 2l3 3-3 3" /><path d="M4 11V9a4 4 0 0 1 4-4h12" /><path d="M7 22l-3-3 3-3" /><path d="M20 13v2a4 4 0 0 1-4 4H4" /></>,
  down: <path d="m6 9 6 6 6-6" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  more: <><circle cx="5.5" cy="12" r="1.3" fill="currentColor" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /><circle cx="18.5" cy="12" r="1.3" fill="currentColor" /></>,
  practice: <><rect x="3" y="7" width="14" height="14" rx="2.5" /><path d="M7 3.5h11.5A2.5 2.5 0 0 1 21 6v11.5" /><path d="M7 12h6M7 16h4" /></>,
};

export function Icon({ name, size = 20, stroke = 1.8 }: { name: keyof typeof paths | string; size?: number; stroke?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

/* ---------- Labels ---------- */
export const CAL_LABEL: Record<CalendarKind, string> = {
  key: 'Key dates',
  class: 'Classes',
  club: 'Clubs & social',
  holiday: 'Holidays & breaks',
  work: 'Work blocks',
  personal: 'Personal',
  meal: 'Meals',
  workout: 'Workouts',
  travel: 'Commutes',
};
export const calClass = (c: CalendarKind | string) => `c-${c}`;

export const TYPE_LABEL: Record<TaskType, string> = {
  assignment: 'Assignment',
  exam: 'Exam',
  quiz: 'Quiz',
  reading: 'Reading',
  study: 'Study session',
  writing: 'Writing / article',
  task: 'Task / admin',
  errand: 'Errand',
};
export const TYPE_EMOJI: Record<TaskType, string> = {
  assignment: '📝', exam: '🧪', quiz: '❓', reading: '📖', study: '🧠', writing: '✍️', task: '✅', errand: '🛒',
};

export function courseLabel(courses: Course[], id?: string | null): string | null {
  if (!id) return null;
  return courses.find((c) => c.id === id)?.code ?? null;
}

/* ---------- Small components ---------- */
export function Seg<T extends string>({ value, options, onChange }: {
  value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="seg" role="tablist">
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)} role="tab"
          aria-selected={o.value === value}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Check({ on, onClick, round, label }: { on: boolean; onClick: () => void; round?: boolean; label?: string }) {
  return (
    <button className={`check${round ? ' round' : ''}${on ? ' on' : ''}`} aria-pressed={on} aria-label={label ?? 'Done'}
      onClick={(e) => { e.stopPropagation(); onClick(); }}>
      {on && <Icon name="check" size={14} stroke={3} />}
    </button>
  );
}

export function Sheet({ title, onClose, children, footer, wide }: {
  title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" style={wide ? { width: 'min(760px, 100%)' } : undefined} role="dialog" aria-modal="true">
        <div className="sheet-head">
          <h3 className="grow">{title}</h3>
          <button className="btn icon ghost" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function Field({ label, children, wide, hint: _hint }: { label: string; children: ReactNode; wide?: boolean; hint?: string }) {
  return (
    <label className={`field${wide ? ' wide' : ''}`}>
      {label}
      {children}
      {/* Hints live in the cheat sheet, not on screen. */}
    </label>
  );
}

/* ---------- Toasts ---------- */
const ToastCtx = createContext<(msg: string, opts?: { alone?: boolean }) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastHost({ children, extra }: { children: ReactNode; extra?: (takeRecent: () => string | null) => ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const recent = useRef<{ text: string; at: number } | null>(null);
  useEffect(() => {
    if (!msg) return;
    const id = setTimeout(() => setMsg(null), 2600);
    return () => clearTimeout(id);
  }, [msg]);
  // alone: a message about something that isn't undoable (the undo pop-up won't borrow it).
  const show = useCallback((m: string | null, opts?: { alone?: boolean }) => {
    recent.current = m && !opts?.alone ? { text: m, at: Date.now() } : null;
    setMsg(m);
  }, []);
  // When a change can be undone, its message moves into the undo pop-up instead of showing twice.
  const takeRecent = useCallback(() => {
    const r = recent.current;
    recent.current = null;
    if (!r || Date.now() - r.at > 2500) return null;
    setMsg(null);
    return r.text;
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div className="snacks">
        {msg && <div className="toast" role="status">{msg}</div>}
        {extra?.(takeRecent)}
      </div>
    </ToastCtx.Provider>
  );
}

export function useMedia(query: string): boolean {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const fn = () => setM(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, [query]);
  return m;
}

/* ---------- Course identifier colors + colon tags ---------- */
interface IdCtx {
  /** Identifier color for anything tied to a course (directly or through its task). */
  colorOf: (o: { course_id?: string | null; task_id?: string | null }) => ColorName | null;
  colorOfCode: (code: string) => ColorName | null;
}
const IdColors = createContext<IdCtx>({ colorOf: () => null, colorOfCode: () => null });
export const useIdColors = () => useContext(IdColors);

export function IdColorProvider({ courses, tasks, children }: { courses: Course[]; tasks: Task[]; children: ReactNode }) {
  const value = useMemo<IdCtx>(() => {
    const colors = courseColors(courses);
    const taskCourse = new Map(tasks.map((t) => [t.id, t.course_id]));
    const norm = (x: string) => x.toUpperCase().replace(/\s+/g, '');
    const byCode = new Map(courses.map((c) => [norm(c.code), colors.get(c.id) ?? null]));
    return {
      colorOf: (o) => {
        const cid = o.course_id ?? (o.task_id ? taskCourse.get(o.task_id) : null);
        return cid ? colors.get(cid) ?? null : null;
      },
      colorOfCode: (code) => byCode.get(norm(code)) ?? null,
    };
  }, [courses, tasks]);
  return <IdColors.Provider value={value}>{children}</IdColors.Provider>;
}

/** CSS classes for an item's identifier color ('' when it isn't tied to a course). */
export const idClass = (c: ColorName | null | undefined) => (c ? ` has-id id-${c}` : '');

/**
 * A title with its tag highlighted. The tag is the text before a colon (or a
 * class's location); it takes the course's color when it names a course.
 */
export function Tagged({ title, tag, label, color }: {
  title: string; tag?: string | null; label?: string; color?: ColorName | null;
}) {
  const ids = useIdColors();
  const split = tag !== undefined && tag !== null ? { tag, rest: label ?? title } : splitTag(title);
  if (!split.tag) return <>{title}</>;
  const c = ids.colorOfCode(split.tag) ?? color ?? null;
  return (
    <>
      <span className={`tag${c ? ` id-${c}` : ''}`}>{split.tag}</span>
      {split.rest}
    </>
  );
}

export const COLOR_LABEL: Record<ColorName, string> = {
  red: 'Red', orange: 'Orange', yellow: 'Yellow', green: 'Green', teal: 'Teal', blue: 'Blue',
  purple: 'Purple', pink: 'Pink', gray: 'Gray', brown: 'Brown',
};

/**
 * A time field that follows your clock setting. The browser's own time picker
 * uses the device's 12/24-hour format, so on the 24-hour clock this is a text
 * field: type 15:30, 1530 or 3pm; it's read when you leave the field.
 */
export function ClockInput({ value, onChange, allowEmpty, placeholder }: {
  value: number | null; onChange: (m: number | null) => void; allowEmpty?: boolean; placeholder?: string;
}) {
  const shown = value != null ? toHHMM(value) : '';
  const [text, setText] = useState(shown);
  const editing = useRef(false);
  // Follow outside changes (start moved → end moves), but never while you're typing in it.
  useEffect(() => { if (!editing.current) setText(shown); }, [shown]);
  if (!isClock24()) {
    return (
      <input type="time" step={60} value={shown} placeholder={placeholder} onChange={(e) => {
        if (!e.target.value) { if (allowEmpty) onChange(null); return; }
        const m = parseTime(e.target.value);
        if (m != null) onChange(m);
      }} />
    );
  }
  const commit = () => {
    editing.current = false;
    const raw = text.trim();
    if (!raw) { if (allowEmpty) onChange(null); else setText(shown); return; }
    const digits = raw.match(/^(\d{1,2})(\d{2})$/); // 1530, 930
    const m = digits ? parseTime(`${digits[1]}:${digits[2]}`) : parseTime(raw.replace('.', ':'));
    if (m == null) { setText(shown); return; }
    setText(toHHMM(m));
    if (m !== value) onChange(m);
  };
  return (
    <input type="text" inputMode="numeric" className="clock-input" value={text} placeholder={placeholder ?? 'HH:MM'} maxLength={8}
      onFocus={() => { editing.current = true; }} onChange={(e) => { editing.current = true; setText(e.target.value); }} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
  );
}
