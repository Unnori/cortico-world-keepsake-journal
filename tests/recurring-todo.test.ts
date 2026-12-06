import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToolCallContext } from 'cortico/core/types.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KeepsakeJournalConfigSection } from '../src/config.ts';
import { advanceTodoDueDate, formatTodoRepeatShorthand, parseTodoRepeat } from '../src/date-calc.ts';
import { KEEPSAKE_JOURNAL } from '../src/definition.ts';
import { momentViews } from '../src/store.ts';
import { KeepsakeJournalWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';

let directory: string;
let worlds: KeepsakeJournalWorld[];
let currentNow: Date;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'kj-repeat-'));
  worlds = [];
  currentNow = new Date('2026-12-06T02:00:00Z'); // 2026-12-06 10:00 Asia/Shanghai
});

afterEach(async () => {
  await Promise.all(worlds.map((w) => w.stop()));
  await rm(directory, { recursive: true, force: true });
});

function makeWorld(cfgPatch?: (cfg: KeepsakeJournalConfigSection) => void) {
  const ctx = fakeWorldContext(KEEPSAKE_JOURNAL, { scratchDir: directory });
  ctx.cfg.port = 0;
  ctx.cfg.holidays.enabled = false;
  cfgPatch?.(ctx.cfg);
  const world = new KeepsakeJournalWorld(
    { ...ctx, timezone: 'Asia/Shanghai' },
    { now: () => currentNow },
  );
  worlds.push(world);
  return { world, ctx };
}

async function callTool(world: KeepsakeJournalWorld, name: string, args: Record<string, unknown> = {}) {
  const tool = world.tools().find((t) => t.name === name)!;
  const res = await tool.handler(args, {} as ToolCallContext);
  const text = typeof res === 'string' ? res : res.text;
  const failed = typeof res === 'object' ? Boolean(res.failed) : false;
  return { text, failed, json: failed ? undefined : JSON.parse(text) as Record<string, unknown> };
}

describe('Recurring todo parsing and date advancement', () => {
  it('parses shorthands, custom intervals, objects, and null clearing while rejecting invalid specs', () => {
    expect(parseTodoRepeat('daily')).toEqual({ unit: 'daily', interval: 1, anchor: 'due' });
    expect(parseTodoRepeat('weekly', 'completed')).toEqual({ unit: 'weekly', interval: 1, anchor: 'completed' });
    expect(parseTodoRepeat('3d', 'completed')).toEqual({ unit: 'daily', interval: 3, anchor: 'completed' });
    expect(parseTodoRepeat('2W')).toEqual({ unit: 'weekly', interval: 2, anchor: 'due' });
    expect(parseTodoRepeat('3m')).toEqual({ unit: 'monthly', interval: 3, anchor: 'due' });
    expect(parseTodoRepeat({ unit: 'monthly', interval: 1, anchor: 'due', anchorDay: 31 })).toEqual({
      unit: 'monthly',
      interval: 1,
      anchor: 'due',
      anchorDay: 31,
    });
    expect(parseTodoRepeat(null)).toBeUndefined();
    expect(parseTodoRepeat('')).toBeUndefined();

    expect(formatTodoRepeatShorthand({ unit: 'daily', interval: 1, anchor: 'due' })).toBe('daily');
    expect(formatTodoRepeatShorthand({ unit: 'daily', interval: 3, anchor: 'completed' })).toBe('3d');
    expect(formatTodoRepeatShorthand({ unit: 'weekly', interval: 2, anchor: 'due' })).toBe('2w');
    expect(formatTodoRepeatShorthand({ unit: 'monthly', interval: 3, anchor: 'due' })).toBe('3m');

    expect(() => parseTodoRepeat('every-tuesday')).toThrow();
    expect(() => parseTodoRepeat('0d')).toThrow();
    expect(() => parseTodoRepeat('500d')).toThrow();
    expect(() => parseTodoRepeat('weekly', 'invalid')).toThrow();
  });

  it('advances due-anchored and completed-anchored schedules without month-end drift or overdue cascades', () => {
    // Weekly Tue (2026-12-01) completed on time, early, slightly late (Wed), and 2+ weeks late (Fri 12-18)
    const weekly = parseTodoRepeat('weekly')!;
    expect(advanceTodoDueDate('2026-12-01', '2026-12-01', weekly)).toBe('2026-12-08');
    expect(advanceTodoDueDate('2026-12-08', '2026-12-06', weekly)).toBe('2026-12-15');
    expect(advanceTodoDueDate('2026-12-01', '2026-12-02', weekly)).toBe('2026-12-08');
    expect(advanceTodoDueDate('2026-12-01', '2026-12-18', weekly)).toBe('2026-12-22');

    // Biweekly (2w) overdue catch-up stays on aligned biweekly Tue
    const biweekly = parseTodoRepeat('2w')!;
    expect(advanceTodoDueDate('2026-12-01', '2026-12-20', biweekly)).toBe('2026-12-29');

    // Month-end preservation: Jan 31 -> Feb 28 -> Mar 31
    const monthly31 = { unit: 'monthly' as const, interval: 1, anchor: 'due' as const, anchorDay: 31 };
    const feb = advanceTodoDueDate('2026-01-31', '2026-01-31', monthly31);
    expect(feb).toBe('2026-02-28');
    const mar = advanceTodoDueDate(feb, '2026-02-28', monthly31);
    expect(mar).toBe('2026-03-31');

    // Completed-anchored: every 3 days from actual completion date
    const waterPlants = parseTodoRepeat('3d', 'completed')!;
    expect(advanceTodoDueDate('2026-11-20', '2026-12-06', waterPlants)).toBe('2026-12-09');
  });
});

describe('Recurring todo end-to-end tool, store, and panel flows', () => {
  it('supports creating, advancing, listing done/open traces, rolling back, batching, and clearing repeat', async () => {
    const mdPath = join(directory, 'todo.md');
    await writeFile(mdPath, '# 待办\n\n## 2026-12-06\n- [ ] 取包裹\n', 'utf8');
    const { world } = makeWorld((cfg) => { cfg.todoFilePath = mdPath; });
    await world.start(new FakeHost());

    // 1. Add recurring weekly todo without dueDate -> defaults to today (2026-12-06)
    const created = await callTool(world, 'kj_todo_write', {
      action: 'add',
      title: '交高数作业',
      repeat: 'weekly',
    });
    expect(created.failed).toBe(false);
    expect(created.json).toMatchObject({
      title: '交高数作业',
      done: false,
      dueDate: '2026-12-06',
      repeat: 'weekly',
    });
    const hwId = String(created.json!.id);

    // 2. Add completed-anchored 3-day chore
    const chore = await callTool(world, 'kj_todo_write', {
      action: 'add',
      title: '给植物换水',
      dueDate: '2026-12-01',
      repeat: '3d',
      repeatAnchor: 'completed',
    });
    expect(chore.json).toMatchObject({
      dueDate: '2026-12-01',
      repeat: '3d',
      repeatAnchor: 'completed',
    });
    const choreId = String(chore.json!.id);

    // 3. Complete weekly todo -> rolls dueDate to 2026-12-13, keeps done: false, records history & count
    const step1 = await callTool(world, 'kj_todo_write', {
      action: 'complete',
      id: hwId,
      note: '第14周已提交',
    });
    expect(step1.failed).toBe(false);
    expect(step1.json).toMatchObject({
      id: hwId,
      done: false,
      repeat: 'weekly',
      dueDate: '2026-12-13',
      completedDate: '2026-12-06',
      nextDueDate: '2026-12-13',
      completedCount: 1,
    });
    expect(world.store.snapshot.todos[hwId].history).toHaveLength(1);
    expect(world.store.snapshot.todos[hwId].history![0]).toMatchObject({
      cycleDue: '2026-12-06',
      note: '第14周已提交',
    });

    // 4. kj_todo_list(done=false) has it open for next week; kj_todo_list(done=true) shows its completion trace
    const openList = await callTool(world, 'kj_todo_list', { done: false });
    expect((openList.json!.items as Array<{ id: string }>).some((i) => i.id === hwId)).toBe(true);
    const doneList = await callTool(world, 'kj_todo_list', { done: true });
    expect(doneList.json!.items).toEqual([
      expect.objectContaining({
        id: hwId,
        title: '交高数作业',
        repeat: 'weekly',
        dueDate: '2026-12-13',
        doneAt: '2026-12-06',
        completedCount: 1,
      }),
    ]);

    // 5. Reopen rolls back latest completion and restores 2026-12-06; second reopen fails cleanly
    const undo = await callTool(world, 'kj_todo_write', { action: 'reopen', id: hwId });
    expect(undo.failed).toBe(false);
    expect(undo.json).toMatchObject({
      id: hwId,
      done: false,
      dueDate: '2026-12-06',
      rolledBack: true,
    });
    expect(world.store.snapshot.todos[hwId].completedCount).toBeUndefined();

    const emptyUndo = await callTool(world, 'kj_todo_write', { action: 'reopen', id: hwId });
    expect(emptyUndo.failed).toBe(true);
    expect(emptyUndo.text).toContain('尚无完成记录');

    // 6. Batch complete mixing one-shot, recurring (completed-anchored), and md-* file todo
    const oneShot = await callTool(world, 'kj_todo_write', { action: 'add', title: '寄快递' });
    const oneShotId = String(oneShot.json!.id);
    const mdId = ((await callTool(world, 'kj_todo_list', { source: 'file' })).json!.items as Array<{ id: string }>)[0].id;

    const batch = await callTool(world, 'kj_todo_write', {
      action: 'complete',
      ids: [oneShotId, choreId, mdId],
    });
    expect(batch.failed).toBe(false);
    expect(batch.json!.count).toBe(3);
    const batchItems = batch.json!.items as Array<Record<string, unknown>>;
    expect(batchItems.find((i) => i.id === oneShotId)).toMatchObject({ done: true });
    expect(batchItems.find((i) => i.id === choreId)).toMatchObject({
      done: false,
      repeat: '3d',
      repeatAnchor: 'completed',
      nextDueDate: '2026-12-09',
      completedCount: 1,
    });
    expect(batchItems.find((i) => i.id === mdId)).toMatchObject({ done: true, source: 'file' });

    // 7. Clearing repeat preserves historical completedCount and history
    const cleared = await callTool(world, 'kj_todo_write', {
      action: 'update',
      id: choreId,
      repeat: null,
    });
    expect(cleared.failed).toBe(false);
    expect(cleared.json!.repeat).toBeUndefined();
    expect(world.store.snapshot.todos[choreId].completedCount).toBe(1);
    expect(world.store.snapshot.todos[choreId].history).toHaveLength(1);
  });

  it('caps completion history at 60 entries, updates linked moment progress by cycle, and emits clear panel notifications', async () => {
    const { world } = makeWorld();
    const host = new FakeHost();
    await world.start(host);

    const card = await world.execute('moment_add', {
      kind: 'countdown',
      title: '期末冲刺',
      date: '2026-12-30',
    }) as { record: { id: string } };
    const todo = await world.execute('todo_add', {
      title: '每日背单词',
      priority: 'high',
      dueDate: '2026-12-06',
      repeat: 'daily',
      linkedMomentId: card.record.id,
    }) as { record: { id: string } };

    // Before completing today's cycle -> moment progress is 0/1
    expect(momentViews(world.store.snapshot, '2026-12-06')[0].progress).toEqual({
      completed: 0,
      total: 1,
      percent: 0,
    });

    // Panel check advances to 2026-12-07 and emits panel notification
    const invoke = world.webUi().invoke!;
    const panelRes = await invoke('journal', 'mutate', ['todo_toggle', { id: todo.record.id, done: true }]) as {
      repeated: boolean;
      nextDueDate: string;
    };
    expect(panelRes.repeated).toBe(true);
    expect(panelRes.nextDueDate).toBe('2026-12-07');

    // Today (12-06) progress is 1/1; tomorrow (12-07) resets to 0/1 when next cycle arrives
    expect(momentViews(world.store.snapshot, '2026-12-06')[0].progress.percent).toBe(100);
    expect(momentViews(world.store.snapshot, '2026-12-07')[0].progress.percent).toBe(0);

    await new Promise((r) => setTimeout(r, 1100));
    expect(host.events.some((e) => e.text.includes('完成 每日背单词（已顺延至 2026-12-07）'))).toBe(true);

    // Panel rollback restores 2026-12-06 and notifies
    await invoke('journal', 'mutate', ['todo_toggle', { id: todo.record.id, done: false }]);
    expect(world.store.snapshot.todos[todo.record.id].dueDate).toBe('2026-12-06');
    await new Promise((r) => setTimeout(r, 1100));
    expect(host.events.some((e) => e.text.includes('撤销完成 每日背单词（恢复至 2026-12-06）'))).toBe(true);

    // 65 completions cap history at 60 while keeping completedCount at 65
    for (let i = 0; i < 65; i++) {
      await world.execute('todo_complete', { id: todo.record.id });
    }
    const finalTodo = world.store.snapshot.todos[todo.record.id];
    expect(finalTodo.completedCount).toBe(65);
    expect(finalTodo.history).toHaveLength(60);
  });
});
