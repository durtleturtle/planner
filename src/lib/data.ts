import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { withDefaults } from '../core/defaults';
import { nowIn } from '../core/dates';
import type { Snapshot } from '../core/recurrence';
import type { Settings } from '../core/types';
import { db } from './db';
import { SETTINGS_ID } from './seed';

const live = <T extends { deleted?: boolean }>(xs: T[]) => xs.filter((x) => !x.deleted);

export async function loadSnapshot(): Promise<Snapshot> {
  const [areas, terms, courses, meetings, events, tasks, routines, commitments, plans, settings, goals] = await Promise.all([
    db.areas.toArray(),
    db.terms.toArray(),
    db.courses.toArray(),
    db.meetings.toArray(),
    db.events.toArray(),
    db.tasks.toArray(),
    db.routines.toArray(),
    db.commitments.toArray(),
    db.plans.toArray(),
    db.settings.get(SETTINGS_ID),
    db.goals.toArray(),
  ]);
  return {
    areas: live(areas).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)),
    terms: live(terms),
    courses: live(courses).sort((a, b) => a.code.localeCompare(b.code)),
    meetings: live(meetings),
    events: live(events),
    tasks: live(tasks),
    routines: live(routines),
    commitments: live(commitments),
    plans: live(plans),
    goals: live(goals).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)),
    settings: settings ?? null,
  };
}

/** The whole data set, kept live: re-renders whenever anything changes. */
export function useSnapshot(): Snapshot | undefined {
  return useLiveQuery(loadSnapshot, []);
}

export function settingsOf(snap: Snapshot | undefined): Settings {
  return withDefaults(snap?.settings?.data);
}

/** Current local date and minute; ticks every 30 seconds. */
export function useNow(tz = 'America/Los_Angeles') {
  const [now, setNow] = useState(() => nowIn(tz));
  useEffect(() => {
    const id = setInterval(() => setNow(nowIn(tz)), 30_000);
    const onVis = () => setNow(nowIn(tz));
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [tz]);
  return now;
}
