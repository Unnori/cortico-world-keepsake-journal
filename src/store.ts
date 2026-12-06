import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  advanceTodoDueDate, anniversaryMilestones, birthdayAgeOn, dateParts, isCivilDate, isLocalTime, lunarAnchor,
  lunarStart, momentTiming, nextRecurring, parseTodoRepeat,
} from './date-calc.ts';
import {
  defaultTimetableProfiles, dictionary, emptyState, emptyTimetable, frequencies, JournalError, momentKinds, momentStickers, priorities,
} from './model.ts';
import type {
  CivilDate, Course, FileTodoEntry, JournalState, LocalTime, LunarAnchor, Moment, MomentSticker, TermConfig,
  TimetableOverride, TimetableState, Todo, TodoCompletionEntry, TodoRepeat,
} from './model.ts';

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function writeJson(path: string, value: unknown) {
  const tmp = path + '.tmp';
  try {
    await writeFile(tmp, JSON.stringify(value) + '\n', { mode: 0o600 });
    await rename(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

function migrateTimetable(raw: unknown): TimetableState {
  if (!raw || typeof raw !== 'object') return emptyTimetable();
  const obj = raw as Record<string, unknown>;
  let term: TermConfig | null = null;
  if (obj.term && typeof obj.term === 'object') {
    const t = obj.term as Record<string, unknown>;
    if (isCivilDate(t.startDate)) {
      const profiles = t.profiles && typeof t.profiles === 'object' && Object.keys(t.profiles as object).length > 0
        ? (t.profiles as TermConfig['profiles'])
        : defaultTimetableProfiles();
      const activeProfileId = typeof t.activeProfileId === 'string' && Object.hasOwn(profiles, t.activeProfileId)
        ? t.activeProfileId
        : Object.keys(profiles)[0];
      term = {
        name: typeof t.name === 'string' && t.name.trim() ? t.name : `${t.startDate.slice(0, 4)} 学期`,
        startDate: t.startDate,
        totalWeeks: typeof t.totalWeeks === 'number' && Number.isInteger(t.totalWeeks) && t.totalWeeks >= 1 && t.totalWeeks <= 30 ? t.totalWeeks : 20,
        activeProfileId,
        profiles,
        earlyClassCutoff: isLocalTime(t.earlyClassCutoff) ? t.earlyClassCutoff : '08:30',
        slotsConfirmed: t.slotsConfirmed === true,
        updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : new Date(0).toISOString(),
      };
    }
  }
  return {
    term,
    courses: (obj.courses && typeof obj.courses === 'object' ? obj.courses : {}) as Record<string, Course>,
    overrides: (obj.overrides && typeof obj.overrides === 'object' ? obj.overrides : {}) as Record<string, TimetableOverride>,
  };
}

function migrateState(raw: unknown): JournalState {
  if (!raw || typeof raw !== 'object') return emptyState();
  const obj = raw as Record<string, unknown>;
  if ((obj.version !== 1 && obj.version !== 2 && obj.version !== 3) || !obj.moments || !obj.todos || !obj.reminders || !obj.sync) {
    throw new Error('Unsupported journal store format.');
  }
  const moments: Record<string, Moment> = {};
  for (const [id, value] of Object.entries(obj.moments as Record<string, Record<string, unknown>>)) {
    moments[id] = {
      id: String(value.id ?? id),
      kind: momentKinds.includes(value.kind as Moment['kind']) ? (value.kind as Moment['kind']) : 'countdown',
      date: String(value.date),
      startTime: isLocalTime(value.startTime) ? value.startTime : undefined,
      endTime: isLocalTime(value.endTime) ? value.endTime : undefined,
      frequency: value.frequency as Moment['frequency'],
      lunar: value.lunar as Moment['lunar'],
      anchorDay: typeof value.anchorDay === 'number' ? value.anchorDay : Number(String(value.date).slice(-2)),
      title: String(value.title ?? ''),
      note: String(value.note ?? ''),
      leadDays: Array.isArray(value.leadDays) ? value.leadDays as number[] : [0],
      pinned: Boolean(value.pinned ?? false),
      tag: typeof value.tag === 'string' ? value.tag.slice(0, 24) : '',
      archived: Boolean(value.archived ?? false),
      updatedAt: String(value.updatedAt ?? new Date(0).toISOString()),
      revision: typeof value.revision === 'number' ? value.revision : 0,
    };
  }
  const rawSync = obj.sync as Record<string, unknown>;
  const sync: JournalState['sync'] = {
    target: typeof rawSync.target === 'string' ? rawSync.target : '',
    ctag: typeof rawSync.ctag === 'string' ? rawSync.ctag : '',
    links: (rawSync.links && typeof rawSync.links === 'object' ? rawSync.links : {}) as JournalState['sync']['links'],
    writes: (rawSync.writes && typeof rawSync.writes === 'object' ? rawSync.writes : {}) as JournalState['sync']['writes'],
    conflicts: (rawSync.conflicts && typeof rawSync.conflicts === 'object' ? rawSync.conflicts : {}) as JournalState['sync']['conflicts'],
  };
  return {
    version: 3,
    moments,
    todos: obj.todos as Record<string, Todo>,
    fileTodos: (obj.fileTodos && typeof obj.fileTodos === 'object' ? obj.fileTodos : {}) as Record<string, FileTodoEntry>,
    reminders: obj.reminders as Record<string, CivilDate>,
    sync,
    hiddenRemote: Array.isArray(obj.hiddenRemote) ? obj.hiddenRemote as string[] : [],
    timetable: migrateTimetable(obj.timetable),
  };
}

export class JournalStore {
  readonly directory: string;
  private state = emptyState();
  private tokenValue = '';
  private tail: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string, private readonly onChange: () => void = () => {}) {
    this.directory = join(dataDir, 'keepsake-journal');
  }

  get snapshot(): Readonly<JournalState> { return this.state; }
  get token() { return this.tokenValue; }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task);
    this.tail = result.catch(() => undefined);
    return result;
  }

  async load(): Promise<void> {
    await this.enqueue(async () => {
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      const path = join(this.directory, 'store.json');
      const stored = await readJson(path);
      // A temporary file from an interrupted write was never committed.
      await rm(path + '.tmp', { force: true });
      this.state = stored ? migrateState(stored) : emptyState();
      const storedVer = stored && typeof stored === 'object' ? (stored as { version?: number }).version : undefined;
      if (storedVer === 1 || storedVer === 2) {
        await writeJson(path, this.state);
      }
      const auth = join(this.directory, 'auth.json');
      const value = (await readJson(auth) as { token?: string } | undefined)?.token;
      await rm(auth + '.tmp', { force: true });
      this.tokenValue = value && /^[a-f0-9]{64}$/.test(value) ? value : await this.writeToken(auth);
      this.onChange();
    });
  }

  private async writeToken(path: string) {
    const token = randomBytes(32).toString('hex');
    await writeJson(path, { token });
    return token;
  }

  async resetToken() {
    return this.enqueue(async () => {
      this.tokenValue = await this.writeToken(join(this.directory, 'auth.json'));
      return this.tokenValue;
    });
  }

  async transaction<T>(change: (draft: JournalState) => T): Promise<T> {
    return this.enqueue(async () => {
      const draft = structuredClone(this.state);
      const result = change(draft);
      await writeJson(join(this.directory, 'store.json'), draft);
      this.state = draft;
      this.onChange();
      return result;
    });
  }

  async settled() { await this.tail; }
}

function text(value: unknown, field: string, max: number, required = false): string {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new JournalError(field + ' must be a ' + (required ? 'nonempty ' : '') + 'string of up to ' + max + ' characters.');
  }
  return value.trim();
}

function localDate(value: unknown, field: string): CivilDate {
  if (!isCivilDate(value)) throw new JournalError(field + ' must be a valid local date (YYYY-MM-DD).');
  return value;
}

function optionalLocalTime(value: unknown, field: string, fallback?: LocalTime): LocalTime | undefined {
  if (value === null || value === '') return undefined;
  if (value === undefined) return fallback;
  if (!isLocalTime(value)) throw new JournalError(field + ' must be a valid local time (HH:mm).');
  return value;
}

function choice<T extends string>(value: unknown, field: string, options: readonly T[]): T {
  if (!options.includes(value as T)) throw new JournalError('Invalid ' + field + '.');
  return value as T;
}

function bool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new JournalError(field + ' must be a boolean.');
  return value;
}

function integer(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new JournalError(field + ' must be an integer between ' + min + ' and ' + max + '.');
  }
  return value;
}

export function findRecord<T>(records: Record<string, T>, id: unknown): T {
  if (typeof id !== 'string' || !Object.hasOwn(records, id)) throw new JournalError('Record not found.', 404);
  return records[id];
}

export function saveMoment(args: Record<string, unknown>, now: Date, previous?: Moment): Moment {
  const kind = choice(args.kind ?? previous?.kind, 'kind', momentKinds);
  const frequency = kind === 'recurring' ? choice(args.frequency ?? previous?.frequency, 'frequency', frequencies) : undefined;
  const lunarFrequency = frequency === 'lunar-yearly' || frequency === 'lunar-monthly';
  let date = args.date === undefined ? previous?.date : localDate(args.date, 'date');
  const startTime = optionalLocalTime(args.startTime, 'startTime', previous?.startTime);
  let endTime = optionalLocalTime(args.endTime, 'endTime', previous?.endTime);
  if (!startTime) endTime = undefined;
  if (startTime && endTime && endTime < startTime) {
    throw new JournalError('endTime must be later than or equal to startTime.');
  }

  let lunar = (kind === 'countdown' || kind === 'event') ? undefined : previous?.lunar;
  if (args.lunar === null || args.lunar === false) {
    lunar = undefined;
  } else if (args.lunar === true) {
    if (kind === 'countdown' || kind === 'event') throw new JournalError('Only anniversary or recurring cards support lunar dates.');
    if (!date) throw new JournalError('Provide date when lunar is true.');
    lunar = lunarAnchor(date);
  } else if (args.lunar !== undefined) {
    if (kind === 'countdown' || kind === 'event') throw new JournalError('Only anniversary or recurring cards support lunar dates.');
    const input = dictionary(args.lunar);
    const anchor: LunarAnchor = {
      month: integer(input.month, 'lunar.month', 1, 12),
      day: integer(input.day, 'lunar.day', 1, 30),
      leap: bool(input.leap ?? false, 'lunar.leap'),
    };
    if (input.year !== undefined) {
      date = lunarStart(integer(input.year, 'lunar.year', 1900, 9996), anchor);
      if (!date || !isCivilDate(date)) throw new JournalError('This lunar date does not exist in the supplied year.');
    }
    if (!date || JSON.stringify(anchor) !== JSON.stringify(lunarAnchor(date))) {
      throw new JournalError('Provide a lunar year or the equivalent Gregorian date.');
    }
    lunar = anchor;
  } else if (args.date !== undefined && lunar) {
    lunar = lunarAnchor(date!);
  }

  if (!date) throw new JournalError('A date or lunar start date is required.');
  if (lunarFrequency || (kind === 'anniversary' && args.useLunar === true)) lunar ??= lunarAnchor(date);
  if (kind === 'recurring' && !lunarFrequency) lunar = undefined;

  let leadDays = previous?.leadDays ?? (kind === 'countdown' ? [7, 3, 1, 0] : [0]);
  if (args.leadDays !== undefined) {
    if (!Array.isArray(args.leadDays) || args.leadDays.length > 32) throw new JournalError('leadDays allows up to 32 integers.');
    leadDays = [...new Set(args.leadDays.map((day) => integer(day, 'leadDays', 0, 3650)))].sort((a, b) => b - a);
  }

  const archived = bool(args.archived ?? previous?.archived ?? false, 'archived');
  const pinned = bool(args.pinned ?? previous?.pinned ?? false, 'pinned');
  const tag = text(args.tag ?? previous?.tag ?? '', 'tag', 24);
  const isBirthday = args.isBirthday !== undefined
    ? bool(args.isBirthday, 'isBirthday')
    : (kind === 'recurring' ? Boolean(previous?.isBirthday) : false);

  let birthYear: number | undefined = isBirthday ? previous?.birthYear : undefined;
  if (!isBirthday) {
    birthYear = undefined;
  } else if (args.birthYear === null || args.birthYear === '') {
    birthYear = undefined;
  } else if (args.birthYear !== undefined) {
    birthYear = integer(args.birthYear, 'birthYear', 1900, 2100);
  }

  let milestoneDays: number[] | undefined = kind === 'anniversary' && !isBirthday ? previous?.milestoneDays : undefined;
  if (kind !== 'anniversary' || isBirthday) {
    milestoneDays = undefined;
  } else if (args.milestoneDays === null) {
    milestoneDays = undefined;
  } else if (args.milestoneDays !== undefined) {
    if (!Array.isArray(args.milestoneDays) || args.milestoneDays.length > 32) {
      throw new JournalError('milestoneDays allows up to 32 positive integers.');
    }
    const parsed = [...new Set(args.milestoneDays.map((day) => integer(day, 'milestoneDays', 1, 36500)))]
      .sort((a, b) => a - b);
    milestoneDays = parsed.length ? parsed : undefined;
  }

  let icon: MomentSticker | undefined = previous?.icon;
  if (args.icon === null || args.icon === '') {
    icon = undefined;
  } else if (args.icon !== undefined) {
    icon = choice(args.icon, 'icon', momentStickers);
  }

  return {
    id: previous?.id ?? randomUUID(),
    kind,
    date,
    startTime,
    endTime,
    frequency,
    lunar,
    anchorDay: kind === 'recurring' && !lunarFrequency && args.anchorDay !== undefined
      ? integer(args.anchorDay, 'anchorDay', Number(date.slice(-2)), 31)
      : (date === previous?.date ? previous.anchorDay : Number(date.slice(-2))),
    title: text(args.title ?? previous?.title, 'title', 240, true),
    note: text(args.note ?? previous?.note ?? '', 'note', 4000),
    leadDays,
    ...(milestoneDays ? { milestoneDays } : {}),
    ...(isBirthday ? { isBirthday: true } : {}),
    ...(birthYear !== undefined ? { birthYear } : {}),
    pinned,
    tag,
    ...(icon ? { icon } : {}),
    archived,
    updatedAt: now.toISOString(),
    revision: (previous?.revision ?? -1) + 1,
  };
}

const MAX_TODO_HISTORY = 60;

export function saveTodo(
  args: Record<string, unknown>,
  draft: JournalState,
  now: Date,
  previous?: Todo,
  today?: CivilDate,
): Todo {
  const linkedMomentId = args.linkedMomentId === null || args.linkedMomentId === ''
    ? undefined
    : args.linkedMomentId ?? previous?.linkedMomentId;
  if (linkedMomentId !== undefined) findRecord(draft.moments, linkedMomentId);

  const linkedCourseId = args.linkedCourseId === null || args.linkedCourseId === ''
    ? undefined
    : args.linkedCourseId ?? previous?.linkedCourseId;
  if (linkedCourseId !== undefined) findRecord(draft.timetable.courses, linkedCourseId);

  let repeat: TodoRepeat | undefined = previous?.repeat;
  if (args.repeat !== undefined) {
    repeat = parseTodoRepeat(args.repeat, args.repeatAnchor);
  } else if (args.repeatAnchor !== undefined) {
    if (!previous?.repeat) throw new JournalError('设置 repeatAnchor 前请先指定 repeat 周期。');
    repeat = parseTodoRepeat(previous.repeat, args.repeatAnchor);
  }

  let dueDate: CivilDate | undefined = args.dueDate === null
    ? undefined
    : args.dueDate === undefined
      ? previous?.dueDate
      : localDate(args.dueDate, 'dueDate');
  if (repeat && !dueDate) {
    dueDate = today ?? now.toISOString().slice(0, 10);
  }
  if (repeat && repeat.unit === 'monthly' && dueDate) {
    const dueChanged = args.dueDate !== undefined && args.dueDate !== null;
    if (dueChanged || repeat.anchorDay === undefined) {
      repeat = { ...repeat, anchorDay: dateParts(dueDate)[2] };
    }
  }

  const done = repeat ? false : bool(args.done ?? previous?.done ?? false, 'done');
  const doneAt = repeat
    ? previous?.doneAt
    : (done ? previous?.doneAt ?? now.toISOString() : undefined);

  return {
    id: previous?.id ?? randomUUID(),
    title: text(args.title ?? previous?.title, 'title', 240, true),
    note: text(args.note ?? previous?.note ?? '', 'note', 4000),
    priority: choice(args.priority ?? previous?.priority ?? 'normal', 'priority', priorities),
    dueDate,
    linkedMomentId: linkedMomentId as string | undefined,
    linkedCourseId: linkedCourseId as string | undefined,
    done,
    doneAt,
    ...(repeat ? { repeat } : {}),
    ...(previous?.completedCount ? { completedCount: previous.completedCount } : {}),
    ...(previous?.history?.length ? { history: previous.history } : {}),
    updatedAt: now.toISOString(),
    revision: (previous?.revision ?? -1) + 1,
  };
}

export function completeRecurringTodo(
  previous: Todo,
  today: CivilDate,
  now: Date,
  note?: string,
): { record: Todo; completedDate: CivilDate; previousDue?: CivilDate; nextDueDate: CivilDate } {
  if (!previous.repeat) throw new JournalError('该待办未配置重复周期。', 400);
  const nextDueDate = advanceTodoDueDate(previous.dueDate, today, previous.repeat);
  const entryNote = note !== undefined ? text(note, 'note', 4000) : '';
  const entry: TodoCompletionEntry = {
    at: now.toISOString(),
    ...(previous.dueDate ? { cycleDue: previous.dueDate } : {}),
    ...(entryNote ? { note: entryNote } : {}),
  };
  const nextHistory = [...(previous.history ?? []), entry].slice(-MAX_TODO_HISTORY);
  const nextRepeat: TodoRepeat = previous.repeat.unit === 'monthly' && previous.repeat.anchor === 'completed'
    ? { ...previous.repeat, anchorDay: dateParts(today)[2] }
    : previous.repeat;
  const record: Todo = {
    ...previous,
    repeat: nextRepeat,
    dueDate: nextDueDate,
    done: false,
    doneAt: entry.at,
    completedCount: (previous.completedCount ?? 0) + 1,
    history: nextHistory,
    updatedAt: entry.at,
    revision: previous.revision + 1,
  };
  return { record, completedDate: today, previousDue: previous.dueDate, nextDueDate };
}

export function rollbackRecurringTodo(
  previous: Todo,
  now: Date,
): { record: Todo; restoredDue?: CivilDate } {
  if (!previous.repeat) throw new JournalError('该待办未配置重复周期。', 400);
  const prevHistory = previous.history ?? [];
  if (!prevHistory.length) {
    throw new JournalError('该周期待办尚无完成记录可撤销。', 400);
  }
  const popped = prevHistory[prevHistory.length - 1];
  const remaining = prevHistory.slice(0, -1);
  const nextCount = Math.max(0, (previous.completedCount ?? prevHistory.length) - 1);
  const restoredDue = popped.cycleDue ?? previous.dueDate;
  const record: Todo = {
    ...previous,
    dueDate: restoredDue,
    done: false,
    doneAt: remaining.length ? remaining[remaining.length - 1].at : undefined,
    updatedAt: now.toISOString(),
    revision: previous.revision + 1,
  };
  if (nextCount > 0) record.completedCount = nextCount;
  else delete record.completedCount;
  if (remaining.length) record.history = remaining;
  else delete record.history;
  return { record, restoredDue };
}

export function updateFileTodoOverlay(
  args: Record<string, unknown>,
  draft: JournalState,
  now: Date,
  previous: FileTodoEntry,
): FileTodoEntry {
  const linkedMomentId = args.linkedMomentId === null || args.linkedMomentId === ''
    ? undefined
    : args.linkedMomentId ?? previous.linkedMomentId;
  if (linkedMomentId !== undefined) findRecord(draft.moments, linkedMomentId);

  const linkedCourseId = args.linkedCourseId === null || args.linkedCourseId === ''
    ? undefined
    : args.linkedCourseId ?? previous.linkedCourseId;
  if (linkedCourseId !== undefined) findRecord(draft.timetable.courses, linkedCourseId);

  const done = bool(args.done ?? previous.done, 'done');
  return {
    ...previous,
    priority: choice(args.priority ?? previous.priority, 'priority', priorities),
    dueDate: args.dueDate === null ? undefined : args.dueDate === undefined ? previous.dueDate : localDate(args.dueDate, 'dueDate'),
    linkedMomentId: linkedMomentId as string | undefined,
    linkedCourseId: linkedCourseId as string | undefined,
    done,
    doneAt: done ? previous.doneAt ?? now.toISOString() : undefined,
    updatedAt: now.toISOString(),
  };
}

export function removeMoment(state: JournalState, id: string, cascadeTodos: boolean) {
  let affected = 0;
  delete state.moments[id];
  for (const todo of Object.values(state.todos)) {
    if (todo.linkedMomentId !== id) continue;
    affected++;
    if (cascadeTodos) delete state.todos[todo.id];
    else delete todo.linkedMomentId;
  }
  for (const entry of Object.values(state.fileTodos)) {
    if (entry.linkedMomentId !== id) continue;
    affected++;
    delete entry.linkedMomentId;
  }
  return affected;
}

function excludedOccurrences(state: Readonly<JournalState>) {
  const byCard = new Map<string, Set<CivilDate>>();
  for (const uid of state.hiddenRemote) {
    const occurrence = /^(?:kj|mt)-l-(.+)-(\d{4}-\d{2}-\d{2})@(?:keepsake-journal|moments-todo)$/.exec(uid);
    if (!occurrence || !isCivilDate(occurrence[2])) continue;
    const [, id, date] = occurrence;
    const dates = byCard.get(id) ?? new Set<CivilDate>();
    dates.add(date);
    byCard.set(id, dates);
  }
  return byCard;
}

export function momentViews(state: Readonly<JournalState>, today: CivilDate) {
  const excluded = excludedOccurrences(state);
  const progress = new Map<string, { completed: number; total: number }>();
  const bump = (momentId: string, done: boolean) => {
    const count = progress.get(momentId) ?? { completed: 0, total: 0 };
    count.total++;
    if (done) count.completed++;
    progress.set(momentId, count);
  };
  for (const todo of Object.values(state.todos)) {
    if (!todo.linkedMomentId) continue;
    const isComplete = todo.repeat
      ? (todo.completedCount ?? 0) > 0 && (!todo.dueDate || todo.dueDate > today)
      : todo.done;
    bump(todo.linkedMomentId, isComplete);
  }
  for (const entry of Object.values(state.fileTodos)) {
    if (!entry.linkedMomentId) continue;
    // Active file todos always count; completed removed_from_file keepsakes preserve progress history.
    if (entry.status === 'active' || entry.done) bump(entry.linkedMomentId, entry.done);
  }
  return Object.values(state.moments).map((moment) => {
    const { completed, total } = progress.get(moment.id) ?? { completed: 0, total: 0 };
    const timing = momentTiming(moment, today, excluded.get(moment.id));
    const birthdayAge = birthdayAgeOn(moment, timing.date);
    return {
      ...moment,
      timing,
      ...(birthdayAge !== undefined ? { birthdayAge } : {}),
      progress: { completed, total, percent: total ? Math.round(completed / total * 100) : 0 },
    };
  }).sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.timing.date.localeCompare(b.timing.date) || a.title.localeCompare(b.title));
}

export type MomentView = ReturnType<typeof momentViews>[number];

export function listMoments(state: Readonly<JournalState>, today: CivilDate, args: Record<string, unknown>) {
  const kind = args.kind === undefined ? undefined : choice(args.kind, 'kind', momentKinds);
  const from = args.from === undefined ? undefined : localDate(args.from, 'from');
  const to = args.to === undefined ? undefined : localDate(args.to, 'to');
  if (from && to && from > to) throw new JournalError('from must precede or equal to.');
  const keyword = args.keyword === undefined ? '' : text(args.keyword, 'keyword', 240).toLowerCase();
  const excluded = excludedOccurrences(state);
  const items = momentViews(state, today).filter((moment) => {
    const timing = moment.timing;
    const reference = from ?? today;
    const dates = moment.kind === 'recurring'
      ? [nextRecurring(moment, reference, excluded.get(moment.id))]
      : moment.kind === 'anniversary'
        ? [moment.date, ...anniversaryMilestones(moment, reference, excluded.get(moment.id)).map((item) => item.date)]
        : [moment.date];
    return (args.includeArchived === true || !moment.archived) &&
      (!kind || kind === moment.kind) &&
      (!args.recent || (timing.remaining >= -30 && timing.remaining <= (moment.kind === 'countdown' ? 7 : 3))) &&
      ((!from && !to) || dates.some((date) => (!from || date >= from) && (!to || date <= to))) &&
      (moment.title + '\n' + moment.note + '\n' + moment.tag).toLowerCase().includes(keyword);
  });
  return paginate(items, args);
}

export interface UnifiedTodoView {
  id: string;
  source: 'journal' | 'file';
  title: string;
  note: string;
  priority: Todo['priority'];
  dueDate?: CivilDate;
  done: boolean;
  doneAt?: string;
  linkedMomentId?: string;
  linkedCourseId?: string;
  repeat?: TodoRepeat;
  completedCount?: number;
  history?: TodoCompletionEntry[];
  section?: string;
  sectionDate?: CivilDate;
  status?: FileTodoEntry['status'];
  removedAt?: string;
  fileChecked?: boolean;
  updatedAt: string;
}

export function listTodos(state: Readonly<JournalState>, args: Record<string, unknown>) {
  const source = args.source === undefined ? 'all' : choice(args.source, 'source', ['all', 'journal', 'file', 'archived'] as const);
  const due = args.dueBefore === undefined ? undefined : localDate(args.dueBefore, 'dueBefore');
  const done = args.done === undefined ? undefined : bool(args.done, 'done');
  const priority = args.priority === undefined ? undefined : choice(args.priority, 'priority', priorities);
  const keyword = args.keyword === undefined ? '' : text(args.keyword, 'keyword', 240).toLowerCase();

  const combined: UnifiedTodoView[] = [];
  if (source === 'journal' || source === 'all') {
    for (const todo of Object.values(state.todos)) {
      combined.push({ ...todo, source: 'journal' });
    }
  }
  if (source === 'file' || source === 'all' || source === 'archived') {
    for (const entry of Object.values(state.fileTodos)) {
      if (source === 'archived' && entry.status !== 'removed_from_file') continue;
      if ((source === 'file' || source === 'all') && entry.status !== 'active') continue;
      combined.push({
        id: entry.id,
        source: 'file',
        title: entry.title,
        note: entry.detail,
        priority: entry.priority,
        dueDate: entry.dueDate,
        done: entry.done,
        doneAt: entry.doneAt,
        linkedMomentId: entry.linkedMomentId,
        linkedCourseId: entry.linkedCourseId,
        section: entry.section,
        sectionDate: entry.sectionDate,
        status: entry.status,
        removedAt: entry.removedAt,
        fileChecked: entry.fileChecked,
        updatedAt: entry.updatedAt,
      });
    }
  }

  const items = combined.filter((todo) => {
    const matchesDone = done === undefined
      ? true
      : done
        ? (todo.done || (Boolean(todo.repeat) && (todo.completedCount ?? 0) > 0))
        : !todo.done;
    return matchesDone &&
      (!priority || todo.priority === priority) &&
      (!keyword || (todo.title + '\n' + todo.note).toLowerCase().includes(keyword)) &&
      (args.linkedMomentId === undefined || todo.linkedMomentId === (args.linkedMomentId ?? undefined)) &&
      (args.linkedCourseId === undefined || todo.linkedCourseId === (args.linkedCourseId ?? undefined)) &&
      (!due || (todo.dueDate && todo.dueDate <= due));
  }).sort((a, b) => {
    if (done === true) {
      return (b.doneAt ?? b.updatedAt).localeCompare(a.doneAt ?? a.updatedAt) || a.title.localeCompare(b.title);
    }
    return Number(a.done) - Number(b.done) ||
      (a.done && b.done ? (b.doneAt ?? b.updatedAt).localeCompare(a.doneAt ?? a.updatedAt) : 0) ||
      priorities.indexOf(a.priority) - priorities.indexOf(b.priority) ||
      (a.dueDate ?? 'Z').localeCompare(b.dueDate ?? 'Z') ||
      a.title.localeCompare(b.title);
  });
  return paginate(items, args);
}

function paginate<T>(items: T[], args: Record<string, unknown>) {
  const offset = integer(args.offset ?? 0, 'offset', 0, Number.MAX_SAFE_INTEGER);
  const limit = integer(args.limit ?? 30, 'limit', 1, 100);
  return { total: items.length, offset, items: items.slice(offset, offset + limit) };
}
