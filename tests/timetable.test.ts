import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ICAL from 'ical.js';
import type { ToolCallContext } from 'cortico/core/types.ts';
import { renderTemplate } from 'cortico/core/template.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { KEEPSAKE_JOURNAL } from '../src/definition.ts';
import { calendarEvents, renderCalendar, timetableCalendarEvents } from '../src/ics.ts';
import { journalHandler } from '../src/server.ts';
import { JournalStore } from '../src/store.ts';
import { formatTimetablePromptSummary, formatWeeksCompact, resolveDaySchedule } from '../src/timetable.ts';
import { KeepsakeJournalWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';

let directory: string;
let worlds: KeepsakeJournalWorld[];
let time: Date;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'kj-timetable-'));
  worlds = [];
  // 2026-09-14 is Monday (Week 3 when startDate is 2026-08-31 Monday)
  time = new Date('2026-09-14T01:30:00Z'); // 09:30 Asia/Shanghai
});

afterEach(async () => {
  await Promise.all(worlds.map((w) => w.stop()));
  await rm(directory, { recursive: true, force: true });
});

function makeWorld() {
  const ctx = fakeWorldContext(KEEPSAKE_JOURNAL, { scratchDir: directory });
  ctx.cfg.port = 0;
  ctx.cfg.holidays.enabled = false;
  const world = new KeepsakeJournalWorld({ ...ctx, timezone: 'Asia/Shanghai' }, { now: () => time });
  worlds.push(world);
  return { world, ctx };
}

it('validates Monday term startDate, supports summer/winter profiles, discrete weeks, custom-time fallback, and bulk upsert', async () => {
  const { world } = makeWorld();
  const host = new FakeHost();
  await world.start(host);

  const ttWrite = world.tools().find((t) => t.name === 'kj_timetable_write')!;
  // Reject non-Monday startDate honestly with suggestion
  const badRes = await ttWrite.handler({ action: 'term', name: '2026秋', startDate: '2026-09-01', totalWeeks: 18 }, {} as ToolCallContext);
  expect(typeof badRes === 'object' && badRes.failed).toBe(true);
  expect(typeof badRes === 'object' && badRes.text).toContain('2026-08-31');

  // Bulk upsert term + multiple courses (discrete weeks + custom absolute time lab) in 1 call via top-level term fields
  const bulkOut = await ttWrite.handler({
    action: 'upsert',
    name: '2026-2027 第一学期',
    startDate: '2026-08-31',
    totalWeeks: 18,
    activeProfileId: 'summer',
    courses: [
      {
        title: '高等数学',
        teacher: '张教授',
        color: 'lavender',
        credits: 4,
        sessions: [
          { dayOfWeek: 1, weeks: [1, 2, 3, 4, 5, 6, 7, 8], startSlot: 1, endSlot: 2, location: '教A-201' },
          { dayOfWeek: 4, weeks: [1, 2, 3, 4, 5, 6, 7, 8], startSlot: 5, endSlot: 6, location: '教A-201' },
        ],
      },
      {
        title: '物理实验',
        teacher: '李老师',
        color: 'mint',
        sessions: [
          // Irregular discrete weeks + custom absolute time fallback (not bound to slot bell times!)
          { dayOfWeek: 1, weeks: [3, 5, 8, 11], startTime: '13:15', endTime: '15:00', location: '实验楼402' },
        ],
      },
      {
        title: '线性代数',
        teacher: '王老师',
        color: 'sky',
        sessions: [
          { dayOfWeek: 2, weeks: [1, 2, 3, 4, 5, 6, 7, 8], startSlot: 1, endSlot: 2, location: '教B-108' },
        ],
      },
    ],
  }, {} as ToolCallContext);

  const parsedBulk = JSON.parse(typeof bulkOut === 'string' ? bulkOut : bulkOut.text);
  expect(parsedBulk.created).toBe(3);
  expect(parsedBulk.totalCourses).toBe(3);

  // Check Week 3 Monday (2026-09-14): both 高等数学 (08:00-09:40) and 物理实验 (13:15-15:00) appear!
  const dayW3 = resolveDaySchedule(world.store.snapshot.timetable, '2026-09-14', { currentTime: '09:30' });
  expect(dayW3.termStatus).toMatchObject({ status: 'in_term', week: 3, totalWeeks: 18 });
  expect(dayW3.items).toHaveLength(2);
  expect(dayW3.items[0]).toMatchObject({ title: '高等数学', startTime: '08:00', endTime: '09:40', liveStatus: 'in_progress' });
  expect(dayW3.items[1]).toMatchObject({ title: '物理实验', startTime: '13:15', endTime: '15:00', isCustomTime: true, liveStatus: 'upcoming' });

  // Week 4 Monday (2026-09-21): 物理实验 is NOT in week 4 ([3,5,8,11])
  const dayW4 = resolveDaySchedule(world.store.snapshot.timetable, '2026-09-21');
  expect(dayW4.items.map((i) => i.title)).toEqual(['高等数学']);

  // Switch to winter profile: Thursday afternoon slot 5-6 shifts from 14:30-16:10 -> 14:00-15:40, while custom lab stays 13:15-15:00!
  const thuSummer = resolveDaySchedule(world.store.snapshot.timetable, '2026-09-17');
  expect(thuSummer.items[0]).toMatchObject({ title: '高等数学', startTime: '14:30', endTime: '16:10' });

  await world.execute('timetable_term_set', { activeProfileId: 'winter' });
  const thuWinter = resolveDaySchedule(world.store.snapshot.timetable, '2026-09-17');
  expect(thuWinter.items[0]).toMatchObject({ title: '高等数学', startTime: '14:00', endTime: '15:40' });
  const monWinter = resolveDaySchedule(world.store.snapshot.timetable, '2026-09-14');
  expect(monWinter.items[1]).toMatchObject({ title: '物理实验', startTime: '13:15', endTime: '15:00' });

  // ENV_PROMPT summary includes week, today's classes, and tomorrow's early-8am class!
  const summary = formatTimetablePromptSummary(world.store.snapshot.timetable, '2026-09-14');
  expect(summary).toContain('第3/18周(冬令时作息)');
  expect(summary).toContain('08:00-09:40 高等数学@教A-201');
  expect(summary).toContain('13:15-15:00 物理实验@实验楼402');
  expect(summary).toContain('明日早课：08:00 线性代数@教B-108');

  // Verify ENV_PROMPT renders cleanly without raw placeholders
  const vars = world.envPromptVars()!;
  const rendered = renderTemplate('{{keepsake_journal.timetable}}', vars);
  expect(rendered).toContain('第3/18周');
  expect(formatWeeksCompact([1, 2, 3, 5, 8, 11])).toBe('1-3,5,8,11周');
  expect(formatWeeksCompact([1, 3, 5, 7])).toBe('1-7周(单)');
});

it('applies all four single-day override types cleanly without mutating main courses, links todos to courses, and expands ICS feeds', async () => {
  const { world } = makeWorld();
  await world.start(new FakeHost());

  await world.execute('timetable_bulk_upsert', {
    term: { name: '2026秋', startDate: '2026-08-31', totalWeeks: 18 },
    courses: [
      {
        title: '机械设计',
        teacher: '周老师',
        sessions: [
          { dayOfWeek: 3, weeks: [1, 2, 3, 4, 5, 6], startSlot: 3, endSlot: 4, location: '1-101' },
          { dayOfWeek: 4, weeks: [1, 2, 3, 4, 5, 6], startSlot: 1, endSlot: 2, location: '1-102' },
        ],
      },
    ],
  });
  const course = Object.values(world.store.snapshot.timetable.courses)[0];

  // 1. Modify classroom on Wed 2026-09-16 (by courseTitle lookup!)
  await world.execute('timetable_override_set', {
    date: '2026-09-16',
    kind: 'modify',
    courseTitle: '机械设计',
    location: '3-204',
    note: '群通知换教室',
  });
  const wed = resolveDaySchedule(world.store.snapshot.timetable, '2026-09-16');
  expect(wed.items[0]).toMatchObject({ title: '机械设计', location: '3-204', isModified: true, overrideNote: '群通知换教室' });
  // Main course location stays untouched!
  expect(course.sessions[0].location).toBe('1-101');

  // 2. Day swap: Sun 2026-09-20 follows Thursday (day 4) schedule!
  await world.execute('timetable_override_set', {
    date: '2026-09-20',
    kind: 'day_swap',
    followDayOfWeek: 4,
    note: '调休补周四课',
  });
  const sun = resolveDaySchedule(world.store.snapshot.timetable, '2026-09-20');
  expect(sun.daySwap?.followDayOfWeek).toBe(4);
  expect(sun.items).toHaveLength(1);
  expect(sun.items[0]).toMatchObject({ title: '机械设计', location: '1-102', startTime: '08:00', endTime: '09:40' });

  // 3. Cancel specific class on Thu 2026-09-17
  await world.execute('timetable_override_set', {
    date: '2026-09-17',
    kind: 'cancel',
    courseId: course.id,
    note: '老师出差停课',
  });
  const thu = resolveDaySchedule(world.store.snapshot.timetable, '2026-09-17');
  expect(thu.items).toHaveLength(0);
  expect(thu.cancelledItems).toHaveLength(1);

  // 4. Extra temporary class on Fri 2026-09-18
  await world.execute('timetable_override_set', {
    date: '2026-09-18',
    kind: 'extra',
    title: '学科前沿讲座',
    startTime: '19:00',
    endTime: '20:30',
    location: '报告厅',
    note: '临时加课',
  });
  const fri = resolveDaySchedule(world.store.snapshot.timetable, '2026-09-18');
  expect(fri.items).toHaveLength(1);
  expect(fri.items[0]).toMatchObject({ title: '学科前沿讲座', isExtra: true, location: '报告厅' });

  // 5. Link a Todo to the course and query via kj_todo_list & kj_timetable_get(courseId)
  const todoRes = await world.execute('todo_add', {
    title: '提交机械设计齿轮作业',
    dueDate: '2026-09-18',
    priority: 'high',
    linkedCourseId: course.id,
  }) as { record: { id: string } };
  const filteredTodos = await world.execute('todo_list', { linkedCourseId: course.id }) as { total: number; items: Array<{ id: string }> };
  expect(filteredTodos.total).toBe(1);
  expect(filteredTodos.items[0].id).toBe(todoRes.record.id);

  const courseDetail = await world.execute('timetable_get', { courseId: course.id }) as { linkedTodos: Array<{ title: string }> };
  expect(courseDetail.linkedTodos[0].title).toBe('提交机械设计齿轮作业');

  // 6. ICS generation: dedicated timetable.ics & unified calendar.ics reflect overrides accurately
  const ttEvents = timetableCalendarEvents(world.store.snapshot);
  // Cancelled 2026-09-17 omitted; swapped 2026-09-20 included; modified 2026-09-16 has LOCATION 3-204; extra 2026-09-18 included
  expect(ttEvents.some((e) => e.date === '2026-09-17')).toBe(false);
  expect(ttEvents.some((e) => e.date === '2026-09-20' && e.title === '机械设计')).toBe(true);
  expect(ttEvents.some((e) => e.date === '2026-09-16' && e.location === '3-204')).toBe(true);
  expect(ttEvents.some((e) => e.date === '2026-09-18' && e.title.includes('学科前沿讲座'))).toBe(true);

  const icsText = renderCalendar(ttEvents, 'Asia/Shanghai', '拾光手账 · 课程表');
  expect(icsText).toContain('LOCATION:3-204');
  expect(icsText).toContain('TRIGGER:-PT15M');
  expect(new ICAL.Component(ICAL.parse(icsText)).getAllSubcomponents('vevent').length).toBe(ttEvents.length);

  // Unified calendarEvents with includeTimetable=true includes both todo & timetable events
  const unified = calendarEvents(world.store.snapshot, '2026-09-14', false, { includeFileTodos: true, includeTimetable: true });
  expect(unified.length).toBe(ttEvents.length + 1);

  // Deleting course detaches linked todo by default
  await world.execute('timetable_course_delete', { id: course.id, cascadeTodos: false });
  expect(world.store.snapshot.todos[todoRes.record.id].linkedCourseId).toBeUndefined();
});

it('serves /timetable.ics and timetable REST routes and migrates v2 store.json cleanly to v3', async () => {
  // Pre-seed a v2 store.json (without timetable field) to test backward-compatible migration
  const storeDir = join(directory, 'keepsake-journal');
  await mkdir(storeDir, { recursive: true });
  await writeFile(join(storeDir, 'store.json'), JSON.stringify({
    version: 2,
    moments: {},
    todos: {},
    fileTodos: {},
    reminders: {},
    sync: { target: '', ctag: '', links: {}, writes: {}, conflicts: {} },
    hiddenRemote: [],
  }), 'utf8');

  const store = new JournalStore(directory);
  await store.load();
  expect(store.snapshot.version).toBe(3);
  expect(store.snapshot.timetable).toEqual({ term: null, courses: {}, overrides: {} });

  // Verify HTTP server routes for timetable
  const { world } = makeWorld();
  await world.start(new FakeHost());
  const handler = journalHandler({
    store: world.store,
    today: () => '2026-09-14',
    timezone: 'Asia/Shanghai',
    read: () => ({ ok: true }),
    mutate: (action, args) => world.execute(action, args, 'panel'),
  });
  const dispatch = async (path: string, method = 'GET', body?: unknown) => {
    const auth: Record<string, string> = { authorization: 'Bearer ' + world.store.token };
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), {
      url: path,
      method,
      headers: body === undefined ? auth : { 'content-type': 'application/json', ...auth },
    });
    let status = 0;
    let content = '';
    const headers: Record<string, string> = {};
    const res = {
      setHeader(k: string, v: string) { headers[k.toLowerCase()] = v; },
      writeHead(code: number, h: Record<string, string>) {
        status = code;
        for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
      },
      end(s: string) { content = s; },
    };
    await handler(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    return { status, content, headers };
  };

  expect((await dispatch('/api/timetable/term', 'POST', { name: '2026秋', startDate: '2026-08-31', totalWeeks: 16 })).status).toBe(200);
  expect((await dispatch('/api/timetable/bulk', 'POST', {
    courses: [{ title: '数据结构', sessions: [{ dayOfWeek: 1, weeks: [1, 2, 3], startSlot: 1, endSlot: 2, location: '计-101' }] }],
  })).status).toBe(200);

  const feed = await dispatch('/timetable.ics?download=1');
  expect(feed.status).toBe(200);
  expect(feed.headers['content-disposition']).toContain('keepsake-timetable.ics');
  expect(feed.content).toContain('SUMMARY:数据结构');
  expect(feed.content).toContain('LOCATION:计-101');
});

it('supports ultra-compact bulk import, slotsText, string weeks, and pre-write missing-info guardrails', async () => {
  const { world } = makeWorld();
  await world.start(new FakeHost());
  const ttWrite = world.tools().find((t) => t.name === 'kj_timetable_write')!;

  // Guardrail 1: bot cannot bulk import courses without configuring term.startDate first
  const missingTermRes = await ttWrite.handler({
    action: 'upsert',
    compact: '高等数学|张教授|1/1-2/1-16/教A-201',
  }, {} as ToolCallContext);
  expect(typeof missingTermRes === 'object' && missingTermRes.failed).toBe(true);
  expect(typeof missingTermRes === 'object' && missingTermRes.text).toContain('term.startDate');

  // Guardrail 2: importing with default bell times emits an explicit warning + verifyHint
  const unconfirmedOut = await ttWrite.handler({
    action: 'upsert',
    name: '2026秋',
    startDate: '2026-08-31',
    totalWeeks: 18,
    compact: [
      '# 注释行会被自动忽略',
      '高等数学|张教授|1/1-2/1-16/教A-201; 4/5-6/1-16单/教A-201|4',
      '物理实验|李老师|5/13:15-15:00/1-3,5,8,11/实验楼402|1.5|提前10分钟到',
      '体育||2/3-4/2-16双/操场',
    ].join('\n'),
  }, {} as ToolCallContext);
  const unconfirmed = JSON.parse(typeof unconfirmedOut === 'string' ? unconfirmedOut : unconfirmedOut.text);
  expect(unconfirmed.created).toBe(3);
  expect(unconfirmed.term.slotsConfirmed).toBe(false);
  expect(unconfirmed.warnings.some((w: string) => w.includes('默认作息时间'))).toBe(true);
  expect(unconfirmed.verifyHint).toContain('核对');

  // Verify canonical discrete number[] storage for all compact weeks expressions
  const courses = Object.values(world.store.snapshot.timetable.courses);
  const math = courses.find((c) => c.title === '高等数学')!;
  expect(math.credits).toBe(4);
  expect(math.sessions[0].weeks).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
  expect(math.sessions[1].weeks).toEqual([1, 3, 5, 7, 9, 11, 13, 15]);

  const lab = courses.find((c) => c.title === '物理实验')!;
  expect(lab.credits).toBe(1.5);
  expect(lab.note).toBe('提前10分钟到');
  expect(lab.sessions[0]).toMatchObject({
    dayOfWeek: 5,
    startTime: '13:15',
    endTime: '15:00',
    weeks: [1, 2, 3, 5, 8, 11],
    location: '实验楼402',
  });

  const pe = courses.find((c) => c.title === '体育')!;
  expect(pe.sessions[0].weeks).toEqual([2, 4, 6, 8, 10, 12, 14, 16]);

  // Guardrail 3: providing slotsText confirms school bell schedule and clears default-slot warning
  const confirmedOut = await ttWrite.handler({
    action: 'upsert',
    name: '2026秋',
    startDate: '2026-08-31',
    totalWeeks: 18,
    slotsText: '08:20-09:05,09:15-10:00,10:20-11:05,11:15-12:00,14:00-14:45,14:55-15:40',
    courses: [
      { title: '概率论', sessions: [{ dayOfWeek: 3, weeks: '1-12', startSlot: 1, endSlot: 2, location: '教C-301' }] },
    ],
  }, {} as ToolCallContext);
  const confirmed = JSON.parse(typeof confirmedOut === 'string' ? confirmedOut : confirmedOut.text);
  expect(confirmed.term.slotsConfirmed).toBe(true);
  expect(confirmed.warnings).toEqual([]);
  const wed = resolveDaySchedule(world.store.snapshot.timetable, '2026-09-16');
  expect(wed.items[0]).toMatchObject({ title: '概率论', startTime: '08:20', endTime: '10:00' });
});

it('assigns 12 distinct curated tones and avoids adjacent-slot color collisions on dense schedules', async () => {
  const { world } = makeWorld();
  await world.start(new FakeHost());

  // 15 courses packed sequentially across Monday–Wednesday
  const lines = Array.from({ length: 15 }, (_, idx) => {
    const day = Math.floor(idx / 5) + 1; // 1, 2, 3
    const slotStart = (idx % 5) * 2 + 1; // 1-2, 3-4, 5-6, 7-8, 9-10
    return `课程${idx + 1}|老师${idx + 1}|${day}/${slotStart}-${slotStart + 1}/1-16/教-${idx + 1}`;
  }).join('\n');

  await world.execute('timetable_bulk_upsert', {
    term: { name: '满课学期', startDate: '2026-08-31', totalWeeks: 16, confirmDefaultSlots: true },
    compact: lines,
  });

  const list = Object.values(world.store.snapshot.timetable.courses);
  expect(list).toHaveLength(15);
  // All 12 curated tones must be utilized before any color repeats
  const first12Tones = new Set(list.slice(0, 12).map((c) => c.color));
  expect(first12Tones.size).toBe(12);

  // No two adjacent slots on the same day should share a color
  for (let day = 1; day <= 3; day++) {
    const dayCourses = list
      .filter((c) => c.sessions[0].dayOfWeek === day)
      .sort((a, b) => (a.sessions[0].startSlot ?? 0) - (b.sessions[0].startSlot ?? 0));
    for (let i = 1; i < dayCourses.length; i++) {
      expect(dayCourses[i].color).not.toBe(dayCourses[i - 1].color);
    }
  }
});

it('serves custom cover image via panel binary invoke and mobile /api/cover endpoint', async () => {
  const { world } = makeWorld();
  await world.start(new FakeHost());

  // Drop a minimal valid 1x1 PNG into <dataDir>/keepsake-journal/assets/cover.png
  const assetsDir = join(world.store.directory, 'assets');
  await mkdir(assetsDir, { recursive: true });
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  await writeFile(join(assetsDir, 'cover.png'), tinyPng);

  const panelInvoke = world.webUi('zh').invoke!;
  const hostState = await panelInvoke('journal', 'state', ['zh']) as { cover: { hasCustom: boolean; rev: string } };
  expect(hostState.cover.hasCustom).toBe(true);
  expect(hostState.cover.rev).not.toBe('');

  const bin = await panelInvoke('journal', 'cover_image', []) as { $binary: { mime: string; base64: string } };
  expect(bin.$binary.mime).toBe('image/png');
  expect(Buffer.from(bin.$binary.base64, 'base64').equals(tinyPng)).toBe(true);

  // Mobile HTTP /api/cover endpoint returns 200 image/png
  const handler = journalHandler({
    store: world.store,
    today: () => '2026-09-14',
    timezone: 'Asia/Shanghai',
    read: () => ({ ok: true }),
    mutate: (action, args) => world.execute(action, args, 'panel'),
    cover: async () => ({ mime: 'image/png', data: tinyPng, mtimeMs: 12345 }),
  });
  const req = Object.assign(Readable.from([]), {
    url: '/api/cover',
    method: 'GET',
    headers: { authorization: 'Bearer ' + world.store.token },
  });
  let status = 0;
  let body: Buffer | string = '';
  const headers: Record<string, string> = {};
  const res = {
    setHeader(k: string, v: string) { headers[k.toLowerCase()] = v; },
    writeHead(code: number, h: Record<string, string>) {
      status = code;
      for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
    },
    end(chunk: Buffer | string) { body = chunk; },
  };
  await handler(req as unknown as IncomingMessage, res as unknown as ServerResponse);
  expect(status).toBe(200);
  expect(headers['content-type']).toBe('image/png');
  expect(Buffer.isBuffer(body) && body.equals(tinyPng)).toBe(true);
});
