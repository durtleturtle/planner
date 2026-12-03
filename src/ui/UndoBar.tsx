import { useEffect, useState } from 'react';
import { canRedo, canUndo, nextRedoLabel, nextUndoLabel, onUndo, redo, undo } from '../lib/undo';
import { Icon } from './common';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
const KEY = isMac ? '⌘' : 'Ctrl+';

/** Re-renders whenever the undo history changes. */
function useUndoState() {
  const [, setN] = useState(0);
  useEffect(() => onUndo(() => setN((n) => n + 1)), []);
  return { canUndo: canUndo(), canRedo: canRedo(), undoLabel: nextUndoLabel(), redoLabel: nextRedoLabel() };
}

/** ⌘Z undo, ⇧⌘Z (or Ctrl+Y) redo. While you're typing in a box, those keys edit the text instead. */
export function useUndoKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      const isUndo = k === 'z' && !e.shiftKey;
      const isRedo = (k === 'z' && e.shiftKey) || (k === 'y' && e.ctrlKey && !e.metaKey);
      if (!isUndo && !isRedo) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      e.preventDefault();
      void (isUndo ? undo() : redo());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Undo / Redo buttons for the sidebar. */
export function UndoButtons() {
  const st = useUndoState();
  return (
    <div className="undo-nav">
      <button disabled={!st.canUndo} onClick={() => void undo()}
        title={st.undoLabel ? `Undo: ${st.undoLabel} (${KEY}Z)` : `Undo (${KEY}Z)`}>
        <Icon name="undo" size={16} />Undo
      </button>
      <button disabled={!st.canRedo} onClick={() => void redo()}
        title={st.redoLabel ? `Redo: ${st.redoLabel} (${isMac ? '⇧⌘Z' : 'Ctrl+Y'})` : 'Redo'}>
        <Icon name="redo" size={16} />Redo
      </button>
    </div>
  );
}

type Shown = { text: string; action: 'undo' | 'redo'; id: number };

/** The pop-up at the bottom after each change, like Google Calendar's. */
export function UndoBar({ takeRecent }: { takeRecent?: () => string | null }) {
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    let n = 0;
    return onUndo((e) => {
      if (e.kind === 'did') {
        if (!e.quiet) setShown({ text: takeRecent?.() ?? e.label, action: 'undo', id: ++n });
      } else if (e.kind === 'undid') setShown({ text: `Undone: ${e.label}`, action: 'redo', id: ++n });
      else if (e.kind === 'redid') setShown({ text: `Redone: ${e.label}`, action: 'undo', id: ++n });
      else setShown(null);
    });
  }, [takeRecent]);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(null), 7000);
    return () => clearTimeout(t);
  }, [shown]);
  if (!shown) return null;
  return (
    <div className="undo-bar" role="status" key={shown.id}>
      <span className="what">{shown.text}</span>
      <button onClick={() => { setShown(null); void (shown.action === 'undo' ? undo() : redo()); }}>
        {shown.action === 'undo' ? 'Undo' : 'Redo'}
      </button>
      <button className="x" aria-label="Dismiss" onClick={() => setShown(null)}>✕</button>
    </div>
  );
}
