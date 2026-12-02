import {
  DEFAULT_AREAS, DEFAULT_BREAKS, DEFAULT_ROUTINES, DEFAULT_SETTINGS, DEFAULT_TERMS,
} from '../core/defaults';
import { db } from './db';
import { save } from './repo';

export const SETTINGS_ID = 'settings';

/** First run: fill in your areas, quarter dates, routines and planner settings. */
export async function seedIfEmpty(): Promise<boolean> {
  const existing = await db.settings.get(SETTINGS_ID);
  if (existing) return false;
  await save('areas', DEFAULT_AREAS, true);
  await save('terms', DEFAULT_TERMS, true);
  await save('events', DEFAULT_BREAKS, true);
  await save('routines', DEFAULT_ROUTINES, true);
  await save('settings', { id: SETTINGS_ID, data: structuredClone(DEFAULT_SETTINGS) }, true);
  return true;
}
