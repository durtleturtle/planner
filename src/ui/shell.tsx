// The quiet shell: a top bar with the page title, a ⋯ menu for the page's
// less-used actions and ☰ for the app menu; a drawer; one + button; a sheet you
// pull up from the bottom; and swipe gestures. Nothing else is on screen.

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './common';

/* ---------- App menu (☰) ---------- */
const MenuCtx = createContext<(() => void) | null>(null);
export const MenuProvider = MenuCtx.Provider;
export const useOpenMenu = () => useContext(MenuCtx);

export interface MoreAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Draw a line above this one. */
  divider?: boolean;
}

/** Page title on the left; ⋯ (if there are actions) and ☰ on the right. */
export function TopBar({ title, sub, actions, back }: {
  title: ReactNode; sub?: ReactNode; actions?: (MoreAction | false | null | undefined)[]; back?: () => void;
}) {
  const openMenu = useOpenMenu();
  const list = (actions ?? []).filter(Boolean) as MoreAction[];
  return (
    <header className="topbar">
      {back && <button className="icon-btn" onClick={back} aria-label="Back"><Icon name="left" /></button>}
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="topbar-title ellipsis">{title}</div>
        {sub && <div className="topbar-sub ellipsis">{sub}</div>}
      </div>
      {list.length > 0 && <MoreMenu actions={list} />}
      {openMenu && <button className="icon-btn" onClick={openMenu} aria-label="Menu"><Icon name="menu" /></button>}
    </header>
  );
}

export function MoreMenu({ actions, label = 'More' }: { actions: MoreAction[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent | TouchEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('touchstart', away);
    window.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('touchstart', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div className="more" ref={ref}>
      <button className="icon-btn" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="more" /></button>
      {open && (
        <div className="more-pop" role="menu">
          {actions.map((a) => (
            <button key={a.label} role="menuitem" disabled={a.disabled} className={`${a.danger ? 'danger' : ''}${a.divider ? ' divider' : ''}`}
              onClick={() => { setOpen(false); a.onClick(); }}>{a.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export interface DrawerItem { id: string; label: string }

export function Drawer({ open, items, current, onGo, onClose, footer }: {
  open: boolean; items: DrawerItem[]; current: string; onGo: (id: string) => void; onClose: () => void; footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open, onClose]);
  return (
    <div className={`drawer-wrap${open ? ' open' : ''}`} aria-hidden={!open}>
      <div className="drawer-scrim" onClick={onClose} />
      <nav className="drawer" aria-label="Menu">
        {items.map((x, i) => (
          <button key={x.id} className={`${current === x.id ? 'on' : ''}${i === items.length - 1 ? ' last' : ''}`}
            tabIndex={open ? 0 : -1} onClick={() => { onGo(x.id); onClose(); }}>{x.label}</button>
        ))}
        <div className="drawer-foot">{footer}</div>
      </nav>
    </div>
  );
}

/** The one + button. */
export function AddButton({ onClick }: { onClick: () => void }) {
  return <button className="fab" onClick={onClick} aria-label="Add"><Icon name="plus" size={24} stroke={2} /></button>;
}

/* ---------- Pull-up sheet ---------- */
/** A handle at the bottom; drag it up (or tap it) to see what's inside. */
export function PullSheet({ label, open, onOpen, children }: {
  label: ReactNode; open: boolean; onOpen: (open: boolean) => void; children: ReactNode;
}) {
  const start = useRef<number | null>(null);
  const [drag, setDrag] = useState(0);
  const down = (y: number) => { start.current = y; };
  const move = (y: number) => { if (start.current != null) setDrag(y - start.current); };
  const up = () => {
    if (start.current == null) return;
    const dy = drag;
    start.current = null;
    setDrag(0);
    if (Math.abs(dy) < 6) onOpen(!open);
    else if (!open && dy < -40) onOpen(true);
    else if (open && dy > 60) onOpen(false);
  };
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open, onOpen]);
  const offset = open ? Math.max(0, drag) : Math.min(0, drag);
  return (
    <>
      {open && <div className="pull-scrim" onClick={() => onOpen(false)} />}
      <section className={`pull${open ? ' open' : ''}${start.current != null ? ' dragging' : ''}`}
        onTouchStart={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()}
        style={offset ? { transform: open ? `translateY(${offset}px)` : `translateY(calc(100% - var(--pull-peek) + ${offset}px))` } : undefined}>
        <div className="pull-handle" role="button" tabIndex={0} aria-expanded={open}
          onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); down(e.clientY); }}
          onPointerMove={(e) => move(e.clientY)} onPointerUp={up} onPointerCancel={up}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onOpen(!open)}>
          <span className="grip" />
          <span className="pull-label">{label}</span>
        </div>
        <div className="pull-body">{open && children}</div>
      </section>
    </>
  );
}

/* ---------- Gestures ---------- */
export const isTouch = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/** Horizontal swipe on an element (touch): left or right, past ~70 px, mostly sideways. */
export function useSwipe(onLeft: () => void, onRight: () => void) {
  const s = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart: (e: React.TouchEvent) => { s.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; },
    onTouchEnd: (e: React.TouchEvent) => {
      if (!s.current) return;
      const dx = e.changedTouches[0].clientX - s.current.x;
      const dy = e.changedTouches[0].clientY - s.current.y;
      s.current = null;
      if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.8) (dx < 0 ? onLeft : onRight)();
    },
  };
}

/**
 * A row you swipe right to mark done (phone and iPad). On a computer the small
 * check shows instead (`check`), only when hovering or already done.
 */
export function SwipeRow({ done, onDone, check, children, className, onOpen }: {
  done: boolean; onDone: () => void; check?: boolean; children: ReactNode; className?: string; onOpen?: () => void;
}) {
  const s = useRef<{ x: number; y: number; dx: number; locked: boolean | null } | null>(null);
  const [dx, setDx] = useState(0);
  const moved = useRef(false);
  const end = () => {
    const d = s.current?.dx ?? 0;
    s.current = null;
    setDx(0);
    if (d > 80) onDone();
  };
  return (
    <div className={`swipe${dx > 0 ? ' moving' : ''}${dx > 80 ? ' armed' : ''}`}>
      <div className="swipe-under" aria-hidden="true"><Icon name="check" size={18} stroke={2.4} />{done ? 'Not done' : 'Done'}</div>
      <div className={`swipe-top ${className ?? ''}`} style={dx ? { transform: `translateX(${dx}px)` } : undefined}
        role={onOpen ? 'button' : undefined} tabIndex={onOpen ? 0 : undefined}
        onClick={() => { if (!moved.current) onOpen?.(); moved.current = false; }}
        onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen?.()}
        // A row's own swipe marks it done; it never changes the day underneath.
        onTouchStart={(e) => { e.stopPropagation(); s.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, locked: null }; moved.current = false; }}
        onTouchMove={(e) => {
          const c = s.current;
          if (!c) return;
          const x = e.touches[0].clientX - c.x;
          const y = e.touches[0].clientY - c.y;
          if (c.locked == null && (Math.abs(x) > 8 || Math.abs(y) > 8)) c.locked = Math.abs(x) > Math.abs(y) * 1.4 && x > 0;
          if (c.locked) {
            moved.current = true;
            c.dx = Math.max(0, Math.min(140, x));
            setDx(c.dx);
          }
        }}
        onTouchEnd={(e) => { e.stopPropagation(); end(); }} onTouchCancel={end}>
        {children}
        {check && (
          <button className={`mini-check${done ? ' on' : ''}`} aria-pressed={done} aria-label={done ? 'Mark not done' : 'Mark done'}
            onClick={(e) => { e.stopPropagation(); onDone(); }}>
            {done && <Icon name="check" size={12} stroke={3} />}
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------- Keyboard shortcuts ---------- */
const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

/** Single-key shortcuts (no modifier, not while typing). Listed in the cheat sheet. */
export function useShortcuts(map: Record<string, () => void>) {
  const ref = useRef(map);
  ref.current = map;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      if (document.querySelector('.scrim, .pr-session')) return; // a sheet or practice session is open
      const fn = ref.current[e.key] ?? ref.current[e.key.toLowerCase()];
      if (fn) { e.preventDefault(); fn(); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
}
