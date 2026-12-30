// Block timer: time what you actually spend on a work block. Stopping it adds the minutes to
// the block (they count instead of its planned length) and to the task (once it's done, how
// long it really took tunes future estimates). One timer at a time, kept on this device.

import { useEffect, useState } from 'react';
import { db } from './db';
import { patch } from './repo';

export interface RunningTimer {
  eventId: string;
  taskId: string | null;
  title: string;
  startedAt: number;
}

const KEY = 'wp.timer';
const listeners = new Set<() => void>();

export function runningTimer(): RunningTimer | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
}

function set(t: RunningTimer | null) {
  try {
    if (t) localStorage.setItem(KEY, JSON.stringify(t));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: the timer just won't survive a reload */
  }
  listeners.forEach((fn) => fn());
}

/** Minutes timed so far (whole minutes, at least 1 once started). */
export const elapsedMin = (t: RunningTimer, now = Date.now()) => Math.max(1, Math.round((now - t.startedAt) / 60_000));

/** Start timing a block (a timer already running on another block is stopped and saved first). */
export async function startTimer(ev: { eventId: string; taskId?: string | null; title: string }): Promise<void> {
  if (runningTimer()) await stopTimer();
  set({ eventId: ev.eventId, taskId: ev.taskId ?? null, title: ev.title, startedAt: Date.now() });
}

/** Stop and save: returns the minutes added. */
export async function stopTimer(): Promise<number> {
  const t = runningTimer();
  if (!t) return 0;
  set(null);
  const mins = elapsedMin(t);
  const ev = await db.events.get(t.eventId);
  if (ev) await patch('events', t.eventId, { actual_min: (ev.actual_min ?? 0) + mins });
  if (t.taskId) {
    const task = await db.tasks.get(t.taskId);
    if (task) await patch('tasks', t.taskId, { timed_min: (task.timed_min ?? 0) + mins });
  }
  return mins;
}

/** The running timer, re-rendering every 15 seconds while one runs. */
export function useTimer(): RunningTimer | null {
  const [t, setT] = useState(runningTimer);
  const [, tick] = useState(0);
  useEffect(() => {
    const fn = () => setT(runningTimer());
    listeners.add(fn);
    window.addEventListener('storage', fn);
    return () => {
      listeners.delete(fn);
      window.removeEventListener('storage', fn);
    };
  }, []);
  useEffect(() => {
    if (!t) return;
    const id = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(id);
  }, [t]);
  return t;
}
