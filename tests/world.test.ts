import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToolCallContext } from 'cortico/core/types.ts';
import { renderTemplate } from 'cortico/core/template.ts';
import { dryMountWorld, fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { KEEPSAKE_JOURNAL } from '../src/definition.ts';
import { KeepsakeJournalWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';

let directory: string;
let worlds: KeepsakeJournalWorld[];
let time: Date;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'kj-world-'));
  worlds = [];
  time = new Date('2024-01-02T00:00:00Z');
});
afterEach(async () => {
  await Promise.all(worlds.map((world) => world.stop()));
  await rm(directory, { recursive: true, force: true });
});

function context() {
  const original = fakeWorldContext(KEEPSAKE_JOURNAL, { scratchDir: directory });
  original.cfg.port = 0;
  original.cfg.holidays.enabled = false;
  return { ...original, timezone: 'Asia/Hong_Kong' };
}

function makeWorld(cfgPatch?: (cfg: ReturnType<typeof context>['cfg']) => void) {
  const ctx = context();
  cfgPatch?.(ctx.cfg);
  const world = new KeepsakeJournalWorld(ctx, { now: () => time });
  worlds.push(world);
  return { world, ctx };
}

it('dry mounts without network, secrets or state files; serializes start and stop', async () => {
  const ctx = context();
  const world = KEEPSAKE_JOURNAL.create({ ...ctx, secret: () => { throw Error('secret should be lazy'); } });
  expect(KEEPSAKE_JOURNAL.defaults().enabled).toBe(false);
  expect(existsSync(join(ctx.dataDir, 'keepsake-journal'))).toBe(false);
  expect((await dryMountWorld(KEEPSAKE_JOURNAL, { scratchDir: directory, hasWebUiClient: true })).failures).toEqual([]);
  await world.stop();
  const host = new FakeHost();
  await Promise.all([world.start(host), world.start(host)]);
  expect(existsSync(join(ctx.dataDir, 'keepsake-journal', 'auth.json'))).toBe(true);
  await Promise.all([world.stop(), world.stop()]);
});

it('renders ENV_PROMPT.md cleanly through Cortico renderTemplate without leaking raw placeholders and refreshes across midnight', async () => {
  const { world } = makeWorld();
  await world.start(new FakeHost());
  await world.execute('moment_add', { kind: 'countdown', title: 'Exam', date: '2024-01-05' });
  await world.execute('moment_add', { kind: 'anniversary', title: 'Met', date: '2023-10-01' });
  await world.execute('todo_add', { title: 'Review', priority: 'high' });

  const tpl = await readFile(new URL('../src/ENV_PROMPT.md', import.meta.url), 'utf8');
  const vars1 = world.envPromptVars()!;
  const rendered1 = renderTemplate(tpl, vars1);
  expect(rendered1).not.toContain('{{');
  expect(rendered1).not.toContain('}}');
  expect(rendered1).toContain('2024-01-02');
  expect(rendered1).toContain('Exam D-3');
  expect(rendered1).toContain('Review 高优先');

  // Cross midnight without explicit scanReminders call: envPromptVars() must auto-refresh!
  time = new Date('2024-01-03T01:00:00Z');
  const rendered2 = renderTemplate(tpl, world.envPromptVars()!);
  expect(rendered2).toContain('2024-01-03');
  expect(rendered2).toContain('Exam D-2');
});

it('deduplicates reminder stages across restart after the configured local time', async () => {
  const { world: first } = makeWorld();
  const host = new FakeHost();
  await first.start(host);
  const tool = first.tools().find((item) => item.name === 'kj_moment_write')!;
  await tool.handler({ action: 'add', kind: 'countdown', title: 'Departure', date: '2024-01-03', leadDays: [1, 0] }, {} as ToolCallContext);
  await first.scanReminders();
  expect(host.events).toHaveLength(0);
  time = new Date('2024-01-02T00:31:00Z');
  await first.scanReminders();
  expect(host.events).toHaveLength(1);
  expect(host.events[0]).toMatchObject({ type: 'keepsake_journal.reminder', origin: 'external', text: 'Departure 2024-01-03 D-1' });
  expect(host.pushOpts).toEqual([{ trigger: 'flush' }]);
  await first.stop();

  const { world: second } = makeWorld();
  const nextHost = new FakeHost();
  await second.start(nextHost);
  await second.scanReminders();
  expect(nextHost.events).toHaveLength(0);
  time = new Date('2024-01-03T00:31:00Z');
  await second.scanReminders();
  expect(nextHost.events[0].text).toContain('今天');
});

it('caps the current prompt snapshot at eight todos plus a count', async () => {
  const { world } = makeWorld();
  await world.start(new FakeHost());
  await Promise.all(Array.from({ length: 11 }, (_, i) => world.execute('todo_add', { priority: 'high', title: 'Task ' + i })));
  await world.execute('todo_add', { title: 'Unrelated' });
  const vars = world.envPromptVars()!;
  expect(vars['keepsake_journal.today']).toMatch(/^2024-01-02 周二（农历/);
  const snapshot = vars['keepsake_journal.todos'];
  expect(snapshot.match(/Task /g)).toHaveLength(8);
  expect(snapshot).toContain('另有 3 条可查询');
  expect(snapshot).not.toContain('Unrelated');
});

it('batches high-priority toggles into one external debounce event', async () => {
  const { world } = makeWorld();
  const host = new FakeHost();
  await world.start(host);
  const results = await Promise.all(['A', 'B', 'C'].map((title) => world.execute('todo_add', {
    title, priority: title === 'C' ? 'normal' : 'high',
  }) as Promise<{ record: { id: string } }>));
  const invoke = world.webUi().invoke!;
  await Promise.all(results.map(({ record }) => invoke('journal', 'mutate', ['todo_toggle', { id: record.id, done: true }])));
  await new Promise((resolve) => setTimeout(resolve, 1100));
  expect(host.events).toHaveLength(1);
  expect(host.events[0]).toMatchObject({ type: 'keepsake_journal.panel_change', origin: 'external', text: '完成 A；完成 B' });
  expect(host.pushOpts).toEqual([{ trigger: 'debounce' }]);
});

it('links external todo.md read-only by default, notifies companion on UI check, supports opt-in - [x] write-back, and preserves trace after deletion', async () => {
  const mdPath = join(directory, 'todo.md');
  await writeFile(mdPath, '# 待办\n\n## 2024-01-02\n- **买花**：路过花店买一束郁金香\n- [ ] 取快递\n', 'utf8');

  const { world, ctx } = makeWorld((cfg) => {
    cfg.todoFilePath = mdPath;
    cfg.todoFileWriteBack = false;
  });
  const host = new FakeHost();
  await world.start(host);

  const invoke = world.webUi().invoke!;
  const state1 = await invoke('journal', 'state', []) as { fileTodos: Array<{ id: string; title: string; done: boolean; status: string }> };
  expect(state1.fileTodos).toHaveLength(2);
  const flower = state1.fileTodos.find((item) => item.title === '买花')!;
  const parcel = state1.fileTodos.find((item) => item.title === '取快递')!;

  // Read-only UI check: must NOT alter todo.md, MUST emit panel_change bypassing high-priority filter.
  await invoke('journal', 'mutate', ['todo_toggle', { id: flower.id, done: true }]);
  expect(await readFile(mdPath, 'utf8')).toContain('- **买花**：路过花店买一束郁金香');
  await new Promise((r) => setTimeout(r, 1100));
  expect(host.events.some((e) => e.type === 'keepsake_journal.panel_change' && e.text.includes('买花') && e.text.includes('未改'))).toBe(true);

  // Enable opt-in write-back and check second item: marks - [x] in place without deleting!
  ctx.cfg.todoFileWriteBack = true;
  await invoke('journal', 'mutate', ['todo_toggle', { id: parcel.id, done: true }]);
  const diskAfterCheck = await readFile(mdPath, 'utf8');
  expect(diskAfterCheck).toContain('- [x] 取快递');
  expect(diskAfterCheck).toContain('- **买花**：路过花店买一束郁金香');

  // Companion deletes both lines from todo.md: World must keep them as traces without re-writing todo.md!
  await writeFile(mdPath, '# 待办\n', 'utf8');
  await world.syncTodoFile(true);
  const state2 = await invoke('journal', 'state', []) as { fileTodos: Array<{ id: string; status: string; done: boolean }> };
  expect(state2.fileTodos).toHaveLength(2);
  expect(state2.fileTodos.every((item) => item.status === 'removed_from_file' && item.done)).toBe(true);
  expect(await readFile(mdPath, 'utf8')).toBe('# 待办\n');
});

it('serves rich monthly calendar metadata with lunar dates, solar terms, and festivals', async () => {
  const { world } = makeWorld();
  await world.start(new FakeHost());
  const month = await world.calendarMonth(2026, 2);
  expect(month.days.length === 35 || month.days.length === 42).toBe(true);
  const valentines = month.days.find((d) => d.date === '2026-02-14')!;
  expect(valentines.festivals).toContain('情人节');
  const springFestival = month.days.find((d) => d.date === '2026-02-17')!;
  expect(springFestival.festivals).toContain('春节');
});

it('defaults CalDAV sync policy to safe push_only with delete locks off and updates hot via panel', async () => {
  const { world, ctx } = makeWorld();
  await world.start(new FakeHost());
  const invoke = world.webUi('zh').invoke!;
  const initial = await invoke('journal', 'state', ['zh']) as {
    caldavPolicy: { direction: string; allowRemoteDelete: boolean; allowLocalDelete: boolean };
  };
  expect(initial.caldavPolicy).toEqual({
    direction: 'push_only',
    allowRemoteDelete: false,
    allowLocalDelete: false,
  });

  const updated = await invoke('journal', 'caldav_policy', [{
    direction: 'pull_only',
    allowLocalDelete: false,
    allowRemoteDelete: false,
  }]) as { saved: boolean; policy: { direction: string; allowRemoteDelete: boolean; allowLocalDelete: boolean } };
  expect(updated).toEqual({
    saved: true,
    policy: {
      direction: 'pull_only',
      allowRemoteDelete: false,
      allowLocalDelete: false,
    },
  });
  expect(ctx.cfg.caldav.direction).toBe('pull_only');
});

it('auto-unpins previous pinned card in the same hero banner slot when pinning a new birthday or anniversary', async () => {
  const { world } = makeWorld();
  await world.start(new FakeHost());

  const exam = await world.execute('moment_add', {
    kind: 'countdown',
    title: '期末考试',
    date: '2024-01-20',
    pinned: true,
  }) as { record: { id: string } };
  const ann1 = await world.execute('moment_add', {
    kind: 'anniversary',
    title: '恋爱纪念日',
    date: '2023-11-10',
    pinned: true,
  }) as { record: { id: string } };

  // Pinning a birthday replaces the right hero slot (unpins exam) without touching left anniversary slot!
  const bday = await world.execute('moment_add', {
    kind: 'recurring',
    frequency: 'yearly',
    title: '小明',
    date: '2003-10-05',
    isBirthday: true,
    birthYear: 2003,
    pinned: true,
  }) as { record: { id: string } };
  expect(world.store.snapshot.moments[exam.record.id].pinned).toBe(false);
  expect(world.store.snapshot.moments[bday.record.id].pinned).toBe(true);
  expect(world.store.snapshot.moments[ann1.record.id].pinned).toBe(true);

  // Pinning a second anniversary replaces the left hero slot (unpins ann1) without touching birthday!
  const ann2 = await world.execute('moment_add', {
    kind: 'anniversary',
    title: '养猫纪念日',
    date: '2023-05-01',
    pinned: true,
  }) as { record: { id: string } };
  expect(world.store.snapshot.moments[ann1.record.id].pinned).toBe(false);
  expect(world.store.snapshot.moments[ann2.record.id].pinned).toBe(true);
  expect(world.store.snapshot.moments[bday.record.id].pinned).toBe(true);
});

it('clamps and persists inline cover framing, bounded global font scale, and timetable gridlines toggle', async () => {
  const { world, ctx } = makeWorld();
  await world.start(new FakeHost());
  const invoke = world.webUi('zh').invoke!;

  const initial = await invoke('journal', 'state', ['zh']) as {
    cover: { pos: { x: number; y: number; zoom: number } };
    font: { scale: number; enabled: boolean };
    uiPrefs: { timetableGridLines: boolean };
  };
  expect(initial.cover.pos).toEqual({ x: 50, y: 50, zoom: 1 });
  expect(initial.font.scale).toBe(1);
  expect(initial.uiPrefs.timetableGridLines).toBe(true);

  // Cover framing clamps x/y to 0..100 and zoom to 1..2.5
  const posRes = await invoke('journal', 'cover_position', [{ x: -12, y: 145, zoom: 4.2 }]) as {
    saved: boolean;
    pos: { x: number; y: number; zoom: number };
  };
  expect(posRes).toEqual({ saved: true, pos: { x: 0, y: 100, zoom: 2.5 } });
  expect(ctx.cfg.coverPosition).toEqual({ x: 0, y: 100, zoom: 2.5 });

  // Font scale clamps to 0.85..1.30 and persists even while optional custom font is disabled
  const highScale = await invoke('journal', 'font_apply', [{ scale: 2.5 }]) as {
    saved: boolean;
    font: { scale: number; enabled: boolean };
  };
  expect(highScale.saved).toBe(true);
  expect(highScale.font.enabled).toBe(false);
  expect(highScale.font.scale).toBe(1.3);

  const lowScale = await invoke('journal', 'font_apply', [{ scale: 0.4 }]) as {
    saved: boolean;
    font: { scale: number };
  };
  expect(lowScale.font.scale).toBe(0.85);

  // Timetable gridlines toggles hot without restart
  const gridOff = await invoke('journal', 'ui_prefs', [{ timetableGridLines: false }]) as {
    saved: boolean;
    uiPrefs: { timetableGridLines: boolean };
  };
  expect(gridOff).toEqual({ saved: true, uiPrefs: { timetableGridLines: false } });
  expect(ctx.cfg.timetableGridLines).toBe(false);

  const after = await invoke('journal', 'state', ['zh']) as {
    cover: { pos: { x: number; y: number; zoom: number } };
    font: { scale: number };
    uiPrefs: { timetableGridLines: boolean };
  };
  expect(after.cover.pos).toEqual({ x: 0, y: 100, zoom: 2.5 });
  expect(after.font.scale).toBe(0.85);
  expect(after.uiPrefs.timetableGridLines).toBe(false);

  // cover_clear resets config + position and removes drop-in assets/cover.* without deleting external source files
  const externalCover = join(directory, 'external-wallpaper.png');
  const dropInDir = join(world.store.directory, 'assets');
  const dropInCover = join(dropInDir, 'cover.png');
  await mkdir(dropInDir, { recursive: true });
  await writeFile(externalCover, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  await writeFile(dropInCover, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  ctx.cfg.coverImagePath = externalCover;

  const cleared = await invoke('journal', 'cover_clear', []) as { cleared: boolean; pos: { x: number; y: number; zoom: number } };
  expect(cleared).toEqual({ cleared: true, pos: { x: 50, y: 50, zoom: 1 } });
  expect(ctx.cfg.coverImagePath).toBe('');
  expect(ctx.cfg.coverPosition).toEqual({ x: 50, y: 50, zoom: 1 });
  expect(existsSync(dropInCover)).toBe(false);
  expect(existsSync(externalCover)).toBe(true);
});

it('handles done status changes through panel todo_update consistently for journal notifications and todo.md write-back', async () => {
  const mdPath = join(directory, 'todo.md');
  await writeFile(mdPath, '# 待办\n\n## 2024-01-02\n- [ ] 带雨伞\n', 'utf8');

  const { world } = makeWorld((cfg) => {
    cfg.todoFilePath = mdPath;
    cfg.todoFileWriteBack = true;
  });
  const host = new FakeHost();
  await world.start(host);

  const created = await world.execute('todo_add', { title: '交报告', priority: 'high' }) as { record: { id: string } };
  const invoke = world.webUi().invoke!;
  const state = await invoke('journal', 'state', []) as { fileTodos: Array<{ id: string; title: string }> };
  const umbrella = state.fileTodos.find((f) => f.title === '带雨伞')!;

  await invoke('journal', 'mutate', ['todo_update', { id: created.record.id, done: true }]);
  const fileRes = await invoke('journal', 'mutate', ['todo_update', { id: umbrella.id, done: true }]) as { fileWritten: boolean };
  expect(fileRes.fileWritten).toBe(true);
  expect(await readFile(mdPath, 'utf8')).toContain('- [x] 带雨伞');

  await new Promise((r) => setTimeout(r, 1100));
  expect(host.events).toHaveLength(1);
  expect(host.events[0].text).toContain('完成 交报告');
  expect(host.events[0].text).toContain('完成 todo.md 待办「带雨伞」');
});
