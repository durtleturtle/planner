import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { patch, remove, save } from '../src/lib/repo';
import { canUndo, onUndo, redo, resetUndo, undo, undoable } from '../src/lib/undo';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const task = (id: string, title: string) => ({ id, title, type: 'assignment', status: 'todo', difficulty: 3 });
const live = async (id: string) => {
  const r = await db.tasks.get(id);
  return r && !r.deleted ? r : undefined;
};

describe('undo', () => {
  beforeEach(async () => {
    await Promise.all([db.tasks.clear(), db.events.clear(), db.settings.clear()]);
    resetUndo();
  });

  it('undoes and redoes an add, an edit and a delete', async () => {
    await save('tasks', task('a', 'Problem set 2'));
    await wait(900);
    await patch('tasks', 'a', { title: 'Problem set 2 (revised)' });
    await wait(900);
    await remove('tasks', 'a');
    await wait(900);

    expect(await undo()).toBe('Deleted “Problem set 2 (revised)”');
    expect((await live('a'))?.title).toBe('Problem set 2 (revised)');
    expect(await undo()).toBe('Edited “Problem set 2 (revised)”');
    expect((await live('a'))?.title).toBe('Problem set 2');
    expect(await undo()).toBe('Added “Problem set 2”');
    expect(await live('a')).toBeUndefined();
    expect(canUndo()).toBe(false);

    expect(await redo()).toBe('Added “Problem set 2”');
    expect((await live('a'))?.title).toBe('Problem set 2');
    // Undone rows are marked to sync, like any edit.
    expect((await db.tasks.get('a'))?._dirty).toBe(1);
  });

  it('counts changes made together as one step', async () => {
    await save('tasks', task('a', 'Essay'));
    await save('events', { id: 'e', title: 'Essay', calendar: 'work', date: '2027-01-12', source: 'planner' });
    await wait(900);
    expect(await undo()).toBe('Added “Essay”');
    expect(await live('a')).toBeUndefined();
    expect((await db.events.get('e'))?.deleted).toBe(true);
  });

  it('names the common actions and pops a notice', async () => {
    const seen: string[] = [];
    const off = onUndo((e) => e.kind === 'did' && !e.quiet && seen.push(e.label));
    await save('tasks', task('a', 'Reading'));
    await wait(900);
    await patch('tasks', 'a', { status: 'done' });
    await wait(900);
    await save('tasks', [task('b', 'One'), task('c', 'Two')]);
    await wait(900);
    await save('settings', { id: 'settings', data: {} });
    await wait(900);
    off();
    expect(seen).toEqual(['Added “Reading”', 'Marked “Reading” done', 'Added 2 tasks']);
    expect(canUndo()).toBe(true); // settings changes are still undoable, just quiet
  });

  it('background planning is not an undo step, but a re-plan you ask for is', async () => {
    await save('events', { id: 'p1', title: 'Block', calendar: 'work', date: '2027-01-12', source: 'planner' }, true);
    await wait(900);
    expect(canUndo()).toBe(false);
    await undoable('Re-planned tomorrow', async () => {
      await remove('events', 'p1', true);
      await save('events', { id: 'p2', title: 'New block', calendar: 'work', date: '2027-01-12', source: 'planner' }, true);
    });
    expect(await undo()).toBe('Re-planned tomorrow');
    expect((await db.events.get('p1'))?.deleted).toBeFalsy();
    expect((await db.events.get('p2'))?.deleted).toBe(true);
  });
});

describe('sync', () => {
  it('always tells the server whether a row is deleted (so re-created rows come back)', async () => {
    const { toServerRow } = await import('../src/lib/sync');
    const lunch = { id: 'm', title: 'Lunch', calendar: 'meal', _dirty: 1, _local_at: 5 };
    expect(toServerRow(lunch, 'u')).toMatchObject({ id: 'm', deleted: false, user_id: 'u' });
    expect(toServerRow({ ...lunch, deleted: true }, 'u').deleted).toBe(true);
    expect(toServerRow(lunch, 'u')).not.toHaveProperty('_dirty');
  });
});
