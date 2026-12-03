import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { JournalStore, momentViews, removeMoment, saveMoment, saveTodo } from '../src/store.ts';

let directory: string;
let store: JournalStore;
const now = new Date('2024-01-01T00:00:00Z');
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'mt-store-'));
  store = new JournalStore(directory);
  await store.load();
});
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

it('serializes concurrent read-modify-writes and commits matching disk state', async () => {
  await Promise.all(Array.from({ length: 32 }, (_, i) => store.transaction((state) => {
    const todo = saveTodo({ title: 'Todo ' + i }, state, now);
    state.todos[todo.id] = todo;
  })));
  expect(Object.values(store.snapshot.todos)).toHaveLength(32);
  const file = JSON.parse(await readFile(join(directory, 'keepsake-journal', 'store.json'), 'utf8'));
  expect(file).toEqual(JSON.parse(JSON.stringify(store.snapshot)));
});

it('ignores abandoned temporary writes and recovers after a failed write', async () => {
  await store.transaction((draft) => { draft.reminders.previous = '2024-01-01'; });
  await writeFile(join(store.directory, 'store.json.tmp'), 'partial data');
  const restarted = new JournalStore(directory);
  await restarted.load();
  expect(restarted.snapshot.reminders).toEqual({ previous: '2024-01-01' });
  const blocked = join(store.directory, 'store.json.tmp');
  await mkdir(blocked);
  await expect(restarted.transaction((draft) => { draft.reminders.lost = '2024-01-01'; })).rejects.toThrow();
  expect(restarted.snapshot.reminders).toEqual({ previous: '2024-01-01' });
  await rm(blocked, { recursive: true, force: true });
  await restarted.transaction((draft) => { draft.reminders.recovered = '2024-01-01'; });
  expect(restarted.snapshot.reminders.recovered).toBe('2024-01-01');
});

it('summarizes linked todo progress and detaches todos by default', async () => {
  const card = saveMoment({ kind: 'countdown', title: 'A card', date: '2024-01-01' }, now);
  await store.transaction((draft) => {
    draft.moments[card.id] = card;
    for (const done of [true, false]) {
      const todo = saveTodo({ title: 'Linked', linkedMomentId: card.id, done }, draft, now);
      draft.todos[todo.id] = todo;
    }
  });
  expect(momentViews(store.snapshot, card.date)[0].progress).toEqual({ completed: 1, total: 2, percent: 50 });
  expect(await store.transaction((draft) => removeMoment(draft, card.id, false))).toBe(2);
  expect(Object.values(store.snapshot.todos)).toHaveLength(2);
  expect(Object.values(store.snapshot.todos).every((todo) => !todo.linkedMomentId)).toBe(true);
});

it('persists rotated credentials separately from the journal', async () => {
  const before = store.token;
  const after = await store.resetToken();
  expect(after).toMatch(/^[a-f0-9]{64}$/);
  expect(after).not.toBe(before);
  const restarted = new JournalStore(directory);
  await restarted.load();
  expect(restarted.token).toBe(after);
});
