import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToolCallContext } from 'cortico/core/types.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { KeepsakeJournalConfigSection } from '../src/config.ts';
import { KEEPSAKE_JOURNAL } from '../src/definition.ts';
import { KeepsakeJournalWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';

let directory: string;
let worlds: KeepsakeJournalWorld[];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'kj-receipt-'));
  worlds = [];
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
    { now: () => new Date('2026-12-03T01:30:00Z') }, // 09:30 Asia/Shanghai
  );
  worlds.push(world);
  return world;
}

async function callTool(world: KeepsakeJournalWorld, name: string, args: Record<string, unknown> = {}) {
  const tool = world.tools().find((t) => t.name === name);
  if (!tool) throw new Error('Tool not found: ' + name);
  const res = await tool.handler(args, {} as ToolCallContext);
  const text = typeof res === 'string' ? res : res.text;
  return { text, json: JSON.parse(text) as Record<string, unknown>, failed: typeof res === 'object' ? Boolean(res.failed) : false };
}

it('strips internal/UI/zero-default bloat from moment & todo receipts while preserving actionable IDs and facts', async () => {
  const mdPath = join(directory, 'todo.md');
  await writeFile(mdPath, '# 待办\n\n## 2026-12-03\n- [ ] 带学生证\n', 'utf8');
  const world = makeWorld((cfg) => { cfg.todoFilePath = mdPath; });
  await world.start(new FakeHost());

  // Empty list returns explicit four-state empty
  expect((await callTool(world, 'kj_moment_list')).json).toEqual({ status: 'empty' });

  // Add moment with UI sticker via panel (must NEVER leak icon/anchorDay/revision/updatedAt/empty progress to bot)
  const added = await world.execute('moment_add', {
    kind: 'countdown',
    title: '《大学物理》期末考试',
    date: '2026-12-16',
    tag: '考试',
    pinned: true,
    icon: 'exam',
    note: '第16周周三 7-8节',
  }, 'panel') as { record: { id: string } };

  const list = await callTool(world, 'kj_moment_list', { from: '2026-12-16', to: '2026-12-16' });
  expect(list.text).not.toContain('anchorDay');
  expect(list.text).not.toContain('updatedAt');
  expect(list.text).not.toContain('revision');
  expect(list.text).not.toContain('leadDays');
  expect(list.text).not.toContain('progress');
  expect(list.text).not.toContain('milestones');
  expect(list.text).not.toContain('"icon"');
  expect(list.text).not.toContain('archived');
  expect(list.json).toEqual({
    items: [{
      id: added.record.id,
      kind: 'countdown',
      date: '2026-12-16',
      title: '《大学物理》期末考试',
      label: 'D-13',
      tag: '考试',
      pinned: true,
      note: '第16周周三 7-8节',
    }],
  });

  // Todo linked to moment adds compact "0/1" progress and omits default priority/done/sync/revision/updatedAt
  const todoAdd = await callTool(world, 'kj_todo_write', {
    action: 'add',
    title: '整理名词解释',
    linkedMomentId: added.record.id,
  });
  expect(todoAdd.text).not.toContain('updatedAt');
  expect(todoAdd.text).not.toContain('revision');
  expect(todoAdd.text).not.toContain('"sync":"local"');
  expect(todoAdd.text).not.toContain('"priority":"normal"');
  expect(todoAdd.json).toMatchObject({
    title: '整理名词解释',
    done: false,
    linkedMomentId: added.record.id,
  });

  const listWithProgress = await callTool(world, 'kj_moment_list', { from: '2026-12-16', to: '2026-12-16' });
  expect((listWithProgress.json.items as Array<Record<string, unknown>>)[0].progress).toBe('0/1');

  // External todo.md toggle must NEVER leak local filesystem sourcePath or lineIndex
  const fileTodos = await callTool(world, 'kj_todo_list', { source: 'file' });
  const mdId = (fileTodos.json.items as Array<{ id: string }>)[0].id;
  const toggled = await callTool(world, 'kj_todo_write', { action: 'toggle', id: mdId, done: true });
  expect(toggled.text).not.toContain(mdPath);
  expect(toggled.text).not.toContain('sourcePath');
  expect(toggled.text).not.toContain('lineIndex');
  expect(toggled.json).toEqual({ id: mdId, title: '带学生证', done: true, source: 'file' });
});

it('returns ultra-compact timetable receipts for empty dates, busy days, weeks, courses, term_set, and deep-dive courseId', async () => {
  const world = makeWorld();
  await world.start(new FakeHost());

  const termRes = await callTool(world, 'kj_timetable_write', {
    action: 'term',
    name: '2026秋',
    startDate: '2026-08-31',
    totalWeeks: 20,
    confirmDefaultSlots: true,
  });
  expect(termRes.text).not.toContain('updatedAt');
  expect(termRes.text).not.toContain('"index":1');
  expect(termRes.json).toMatchObject({
    name: '2026秋',
    startDate: '2026-08-31',
    totalWeeks: 20,
    profile: 'summer',
  });
  expect(typeof termRes.json.slots).toBe('string');

  await callTool(world, 'kj_timetable_write', {
    action: 'upsert',
    compact: '高等数学|张教授|1/1-2/1-16/教A-201;4/1-2/1-16/教A-201|4',
  });

  // Empty date (Wednesday Week 16, 2026-12-16) must be tiny and free of zero/false noise
  const emptyDay = await callTool(world, 'kj_timetable_get', { view: 'date', date: '2026-12-16' });
  expect(emptyDay.json).toEqual({
    status: 'empty',
    date: '2026-12-16',
    dow: 3,
    week: '16/20',
  });
  expect(emptyDay.text.length).toBeLessThan(80);

  // Busy day (Thursday Week 14, 2026-12-03 = today) keeps actionable courseId/time/slots/loc/teacher and strips UI/false flags
  const todayRes = await callTool(world, 'kj_timetable_get', { view: 'today' });
  expect(todayRes.text).not.toContain('color');
  expect(todayRes.text).not.toContain('isModified');
  expect(todayRes.text).not.toContain('isCustomTime');
  expect(todayRes.text).not.toContain('wholeDayCancelled');
  expect(todayRes.text).not.toContain('cancelledCount');
  expect(todayRes.text).not.toContain('conflicts');
  const todayItem = (todayRes.json.items as Array<Record<string, unknown>>)[0];
  expect(todayItem).toMatchObject({
    title: '高等数学',
    time: '08:00-09:40',
    slots: '1-2',
    loc: '教A-201',
    teacher: '张教授',
    live: 'in_progress',
  });
  expect(typeof todayItem.courseId).toBe('string');

  // Courses list compacts sessions into readable single-line strings (no raw 16-element number arrays!)
  const coursesRes = await callTool(world, 'kj_timetable_get', { view: 'courses' });
  expect(coursesRes.text).not.toContain('[1,2,3,4');
  expect(coursesRes.text).not.toContain('color');
  const firstCourse = (coursesRes.json.items as Array<{ id: string; sessions: string[] }>)[0];
  expect(firstCourse.sessions[0]).toContain('周1 1-2节 1-16周 教A-201');

  // Deep-dive by courseId still provides exact session IDs for targeted override mutations
  const detail = await callTool(world, 'kj_timetable_get', { courseId: firstCourse.id });
  expect(detail.text).not.toContain('color');
  expect(detail.text).not.toContain('updatedAt');
  expect((detail.json.sessions as Array<{ id: string }>)[0].id).toBeTruthy();

  // Week view omits completely empty days
  const weekRes = await callTool(world, 'kj_timetable_get', { view: 'week', week: 14 });
  expect(weekRes.json.week).toBe('14/20');
  expect((weekRes.json.days as unknown[]).length).toBe(2);

  // Verify consolidated write actions (override, moment update/delete, course delete, invalid action guardrail)
  const ovRes = await callTool(world, 'kj_timetable_override', {
    action: 'upsert',
    date: '2026-12-03',
    kind: 'cancel',
    courseId: firstCourse.id,
    note: '停课一次',
  });
  expect(ovRes.failed).toBe(false);
  expect(ovRes.json.action).toBe('upserted');

  const delCourse = await callTool(world, 'kj_timetable_write', { action: 'delete', id: firstCourse.id });
  expect(delCourse.failed).toBe(false);
  expect(delCourse.json.deleted).toBe(firstCourse.id);

  const mAdd = await callTool(world, 'kj_moment_write', { action: 'add', kind: 'event', title: '看展', date: '2026-12-20' });
  const mId = String(mAdd.json.id);
  const mUpd = await callTool(world, 'kj_moment_write', { action: 'update', id: mId, title: '周末看展' });
  expect(mUpd.json.title).toBe('周末看展');
  const mDel = await callTool(world, 'kj_moment_write', { action: 'delete', id: mId });
  expect(mDel.json.deleted).toBe(mId);

  const badAction = await world.tools().find((t) => t.name === 'kj_todo_write')!.handler({ action: 'invalid' }, {} as ToolCallContext);
  expect(typeof badAction === 'object' && badAction.failed).toBe(true);
});

it('supports explicit complete/reopen, batch ids, title fallback, default all-source list, keyword search, and doneAt receipts', async () => {
  const mdPath = join(directory, 'todo.md');
  await writeFile(mdPath, '# 待办\n\n## 2026-12-03\n- [ ] 带学生证\n- [ ] 打印准考证\n', 'utf8');
  const world = makeWorld((cfg) => { cfg.todoFilePath = mdPath; });
  await world.start(new FakeHost());

  const t1 = await callTool(world, 'kj_todo_write', { action: 'add', title: '交物理作业', priority: 'high' });
  const t2 = await callTool(world, 'kj_todo_write', { action: 'add', title: '买牛奶' });
  const t1Id = String(t1.json.id);
  const t2Id = String(t2.json.id);

  // Default kj_todo_list() returns BOTH journal todos and active todo.md items
  const allOpen = await callTool(world, 'kj_todo_list', { done: false });
  const allItems = allOpen.json.items as Array<{ id: string; title: string; source?: string }>;
  expect(allItems.map((i) => i.title)).toEqual(expect.arrayContaining(['交物理作业', '买牛奶', '带学生证', '打印准考证']));
  const mdId = allItems.find((i) => i.title === '带学生证')!.id;
  const mdId2 = allItems.find((i) => i.title === '打印准考证')!.id;

  // Keyword filter works across both sources
  const kw = await callTool(world, 'kj_todo_list', { keyword: '准考证' });
  expect((kw.json.items as Array<{ id: string }>).map((i) => i.id)).toEqual([mdId2]);

  // Explicit complete by id keeps original title intact even if caller echoes a shorter title, and accepts optional note
  const done1 = await callTool(world, 'kj_todo_write', {
    action: 'complete',
    id: t1Id,
    title: '物理',
    note: '已线上提交',
  });
  expect(done1.failed).toBe(false);
  expect(done1.json).toMatchObject({ id: t1Id, title: '交物理作业', done: true, note: '已线上提交' });

  // Completed list exposes compact doneAt (YYYY-MM-DD)
  const doneList = await callTool(world, 'kj_todo_list', { done: true });
  expect(doneList.json.items).toEqual([
    expect.objectContaining({ id: t1Id, title: '交物理作业', done: true, doneAt: '2026-12-03' }),
  ]);

  // Explicit reopen clears done status
  const reopened1 = await callTool(world, 'kj_todo_write', { action: 'reopen', id: t1Id });
  expect(reopened1.failed).toBe(false);
  expect(reopened1.json).toMatchObject({ id: t1Id, done: false });

  // Unambiguous title fallback works for both journal and todo.md items when id is omitted
  const byTitle = await callTool(world, 'kj_todo_write', { action: 'complete', title: '带学生证' });
  expect(byTitle.failed).toBe(false);
  expect(byTitle.json).toEqual({ id: mdId, title: '带学生证', done: true, source: 'file' });

  // Duplicate titles fail cleanly instead of guessing
  await callTool(world, 'kj_todo_write', { action: 'add', title: '买牛奶' });
  const todoWriteTool = world.tools().find((t) => t.name === 'kj_todo_write')!;
  const ambig = await todoWriteTool.handler({ action: 'complete', title: '买牛奶' }, {} as ToolCallContext);
  expect(typeof ambig === 'object' && ambig.failed).toBe(true);
  expect(typeof ambig === 'object' && ambig.text).toContain('多条同名');

  // Batch complete across mixed journal + md-* ids succeeds atomically
  const batchDone = await callTool(world, 'kj_todo_write', {
    action: 'complete',
    ids: [t1Id, t2Id, mdId2],
  });
  expect(batchDone.failed).toBe(false);
  expect(batchDone.json.count).toBe(3);
  expect((batchDone.json.items as Array<{ done: boolean }>).every((i) => i.done)).toBe(true);

  // Batch with any missing id fails atomically without mutating valid ids
  const batchBad = await todoWriteTool.handler({
    action: 'reopen',
    ids: [t1Id, 'non-existent-id'],
  }, {} as ToolCallContext);
  expect(typeof batchBad === 'object' && batchBad.failed).toBe(true);
  expect(world.store.snapshot.todos[t1Id].done).toBe(true);
});
