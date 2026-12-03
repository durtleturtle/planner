import { useEffect, useState } from 'react';
import { outlineWeek, type WeekOutline } from '../core/outline';
import type { Snapshot } from '../core/recurrence';
import type { ISODate } from '../core/types';

// One shared copy of the outline, so the Calendar and Tasks pages don't each
// work it out again. It's redone a moment after your data changes, so taps and
// typing never wait on it (a month takes a fraction of a second).
let cache: { snap: Snapshot; through: ISODate; date: ISODate; out: WeekOutline } | null = null;

const fresh = (snap: Snapshot, date: ISODate, through: ISODate) =>
  !!cache && cache.snap === snap && cache.date === date && cache.through === through;

function compute(snap: Snapshot, now: { date: ISODate; minute: number }, through: ISODate): WeekOutline {
  const out = outlineWeek(snap, now, through);
  cache = { snap, through, date: now.date, out };
  return out;
}

/** The outline from tomorrow through `through` (null = none wanted). */
export function useOutline(snap: Snapshot, now: { date: ISODate; minute: number }, through: ISODate | null): WeekOutline | null {
  const [out, setOut] = useState<WeekOutline | null>(() => {
    if (!through || through <= now.date) return null;
    if (fresh(snap, now.date, through)) return cache!.out;
    // Same days as what's cached (data changed): show that until the new one is ready.
    if (cache && cache.date === now.date && cache.through === through) return cache.out;
    return compute(snap, now, through);
  });
  useEffect(() => {
    if (!through || through <= now.date) {
      setOut(null);
      return;
    }
    if (fresh(snap, now.date, through)) {
      setOut(cache!.out);
      return;
    }
    const id = setTimeout(() => setOut(compute(snap, now, through)), 60);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, now.date, through]);
  return out;
}
