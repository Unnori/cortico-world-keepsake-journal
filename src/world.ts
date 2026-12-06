import { existsSync, statSync, watch } from 'node:fs';
import { readFile as readFileAsync, unlink } from 'node:fs/promises';
import type { FSWatcher } from 'node:fs';
import type { Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { baseLanguage, isLanguage } from 'cortico/core/language.ts';
import type { ToolDef, ToolOutcome, World, WorldHost, WorldWebUiDecl } from 'cortico/core/types.ts';
import type { WorldContext } from 'cortico/world.ts';
import { dayCalendarMeta, formatTodaySummary } from './calendar-meta.ts';
import {
  CALDAV_PASSWORD, clampFontScale, KEEPSAKE_JOURNAL_DEFAULTS, kjConfigGroup, normalizeCoverPosition,
} from './config.ts';
import type { CalDavConfig, CalDavDirection, CoverPosition, FontConfig, KeepsakeJournalConfigSection } from './config.ts';
import { addDays, formatBirthdayTitle, isCivilDate, localClock, lunarLabel, monthGridDates } from './date-calc.ts';
import { buildJournalEvent, KJ_EVENTS } from './events.ts';
import type { JournalEventSpec } from './events.ts';
import { FontCache, type FontErrorFormatter } from './fonts.ts';
import { HolidayCache } from './holidays.ts';
import { icsLabelsFromDict } from './ics.ts';
import { dictionary, emptyState, JournalError } from './model.ts';
import type { CalendarDayMeta, CivilDate, Course, FileTodoEntry, Moment, TimetableOverride, Todo } from './model.ts';
import { packBotReceipt } from './receipt.ts';
import { closeJournalServer, loadJournalAssets, startJournalServer } from './server.ts';
import {
  completeRecurringTodo, findRecord, JournalStore, listMoments, listTodos, momentViews, removeMoment,
  rollbackRecurringTodo, saveMoment, saveTodo, updateFileTodoOverlay,
} from './store.ts';
import { createKeepsakeI18n, formatMessage, WORLD_ID } from './strings.ts';
import { applyConflictResolution, CalDavBackend, CalendarSync, collectionUrl } from './sync/caldav.ts';
import type { CalendarSyncBackend } from './sync/caldav.ts';
import {
  bulkUpsertTimetable, detectEarlyClasses, formatTimetablePromptSummary, formatWeeksCompact,
  isoWeekdayZh, removeCourse, resolveDaySchedule, resolveWeekSchedule, saveOverride, saveTermConfig, termStatusForDate,
} from './timetable.ts';
import {
  normalizeSourcePath, parseTodoMarkdown, readTodoFileSnapshot, syncParsedTodoFile, writeBackTodoCheck,
} from './todo-file.ts';
import type { TodoFileSyncSummary } from './todo-file.ts';
import { KJ_TOOL_DECLS } from './tools.ts';

const ENV_PROMPT_FILE = fileURLToPath(new URL('./ENV_PROMPT.md', import.meta.url));
const minute = 60_000;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const COVER_MIME: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const errorText = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  return message.split(/Raw response:|https?:\/\//)[0].trim().slice(0, 300);
};
const singleLine = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, 100);
const bounded = (lines: string[], limit: number) => {
  const preview = lines.slice(0, limit);
  if (lines.length > limit) preview.push('另有 ' + (lines.length - limit) + ' 条可查询');
  return preview.join('；') || '无';
};

interface WorldOptions {
  now?: () => Date;
  backend?: (config: CalDavConfig, password: string, signal: AbortSignal) => CalendarSyncBackend;
  holidayFetch?: typeof fetch;
  fontFetch?: typeof fetch;
}

interface Runtime {
  signal: AbortController;
  port: number;
  bindAddress: KeepsakeJournalConfigSection['bindAddress'];
  syncConfig: CalDavConfig;
  server?: Server;
  scanTimer?: ReturnType<typeof setInterval>;
  syncTimer?: ReturnType<typeof setInterval>;
  syncKick?: ReturnType<typeof setTimeout>;
  panelTimer?: ReturnType<typeof setTimeout>;
  fileWatchTimer?: ReturnType<typeof setTimeout>;
  fileWatcher?: FSWatcher;
  watchedPath?: string;
  sync?: CalendarSync;
}

export class KeepsakeJournalWorld implements World {
  readonly id = WORLD_ID;
  readonly store: JournalStore;
  readonly holidays: HolidayCache;
  readonly fonts: FontCache;
  private readonly i18n: ReturnType<typeof createKeepsakeI18n>;
  private readonly now: () => Date;
  private readonly createBackend: NonNullable<WorldOptions['backend']>;
  private host: WorldHost | null = null;
  private runtime?: Runtime;
  private starting?: Promise<void>;
  private stopping?: Promise<void>;
  private scanning?: Promise<void>;
  private syncing?: Promise<unknown>;
  private fileSyncing?: Promise<void>;
  private lastFileSig = '';
  private fileMeta = { readable: false, lastLoadedAt: '', error: '' };
  private panelQueue = new Map<string, string>();
  private accessQr?: { url: string; data: Promise<string> };
  private httpError = '';
  private syncStatus = { mode: 'local', lastAt: '', error: '', conflicts: 0 };
  private today = '';
  private lunar = '';
  private todayMeta?: CalendarDayMeta;
  private cards: ReturnType<typeof momentViews> = [];
  private todos: Todo[] = [];
  private fileTodos: FileTodoEntry[] = [];
  private activeCourses: Course[] = [];
  private pendingTodos = 0;
  private upcomingAnniversaries = 0;
  private prompt: Record<string, string> | null = null;

  constructor(private readonly ctx: WorldContext<KeepsakeJournalConfigSection>, options: WorldOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.createBackend = options.backend ?? ((cfg, password, signal) => new CalDavBackend(cfg, password, signal));
    this.i18n = createKeepsakeI18n(ctx.dataDir, (msg) => this.host?.log.warn(msg));
    this.store = new JournalStore(ctx.dataDir, () => this.refresh());
    this.holidays = new HolidayCache(
      this.store.directory,
      () => ({ ...KEEPSAKE_JOURNAL_DEFAULTS.holidays, ...this.ctx.cfg.holidays }),
      this.now,
      options.holidayFetch,
    );
    this.fonts = new FontCache(this.store.directory, options.fontFetch);
  }

  start(host: WorldHost): Promise<void> {
    if (this.stopping) return this.stopping.then(() => this.start(host));
    if (this.starting) return this.starting;
    if (this.host) return Promise.resolve();
    this.host = host;
    const { port, bindAddress, caldav } = this.ctx.cfg;
    const runtime: Runtime = {
      signal: new AbortController(),
      port,
      bindAddress,
      syncConfig: { ...KEEPSAKE_JOURNAL_DEFAULTS.caldav, ...caldav },
    };
    this.runtime = runtime;
    this.httpError = '';
    this.syncStatus = { mode: runtime.syncConfig.enabled ? 'pending-sync' : 'local', lastAt: '', error: '', conflicts: 0 };
    this.starting = this.open(runtime).catch((error) => {
      if (!runtime.signal.signal.aborted) {
        this.host = null;
        this.runtime = undefined;
        throw error;
      }
    }).finally(() => { this.starting = undefined; });
    return this.starting;
  }

  private async open(runtime: Runtime) {
    await this.store.load();
    if (runtime.signal.signal.aborted) return;

    const currentYear = Number(this.localDate().slice(0, 4));
    await Promise.all([
      this.holidays.loadDisk([currentYear, currentYear + 1]),
      this.fonts.loadDiskCatalog(),
    ]);
    this.refresh();
    if (runtime.signal.signal.aborted) return;

    // Non-blocking background holiday sync.
    void this.prefetchHolidays(currentYear, runtime.signal.signal);

    // Initial todo.md sync & file watcher setup (non-fatal if file missing).
    await this.syncTodoFile(true);
    this.rebindTodoFileWatcher(runtime);
    if (runtime.signal.signal.aborted) return;

    if (runtime.port) {
      try {
        const assets = await loadJournalAssets();
        if (runtime.signal.signal.aborted) return;
        runtime.server = await startJournalServer({
          store: this.store,
          today: () => this.localDate(),
          timezone: this.ctx.timezone,
          assets,
          read: (lang) => this.journalForMobile(lang),
          calendar: (year, month, lang) => this.calendarMonth(year, month, lang),
          mutate: (method, args) => this.execute(method, args, 'panel'),
          syncNow: (lang) => this.syncNow(lang),
          refreshHolidays: (year) => this.refreshHolidays(year),
          resolveConflict: (id, choice) => this.resolveConflict(id, choice),
          icsLabels: (lang) => icsLabelsFromDict(this.i18n.resolve(lang ?? 'zh')),
          cover: () => this.readCoverImage(),
          font: () => this.fonts.resolveReadyFontFile(this.fontConfig()),
        }, runtime.port, runtime.bindAddress);
      } catch (error) {
        this.httpError = errorText(error);
      }
    }
    if (runtime.signal.signal.aborted) return;

    runtime.scanTimer = setInterval(() => {
      this.tickReminders();
      if (this.runtime) this.rebindTodoFileWatcher(this.runtime);
      void this.syncTodoFile(false);
    }, minute);
    runtime.scanTimer.unref();
    this.tickReminders();

    if (runtime.syncConfig.enabled) {
      try {
        runtime.sync = new CalendarSync(
          this.store,
          this.createBackend(runtime.syncConfig, this.ctx.secret(CALDAV_PASSWORD), runtime.signal.signal),
          collectionUrl(runtime.syncConfig.calendarUrl),
          this.ctx.timezone,
          runtime.signal.signal,
          () => this.caldavPolicy(),
        );
        this.kickSync(runtime);
      } catch (error) {
        this.syncStatus.error = errorText(error);
      }
      runtime.syncTimer = setInterval(() => this.kickSync(runtime),
        Math.max(1, runtime.syncConfig.intervalMinutes) * minute);
      runtime.syncTimer.unref();
    }
  }

  private async prefetchHolidays(year: number, signal: AbortSignal) {
    try {
      const updatedCurr = await this.holidays.ensureYear(year, { signal });
      const month = Number(this.localDate().slice(5, 7));
      let updatedNext = false;
      if (month >= 10) updatedNext = await this.holidays.ensureYear(year + 1, { signal });
      if ((updatedCurr || updatedNext) && !signal.aborted) this.refresh();
    } catch {
      // Offline fallback handled inside HolidayCache.
    }
  }

  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    this.host = null;
    const runtime = this.runtime;
    if (!runtime) return Promise.resolve();
    clearInterval(runtime.scanTimer);
    clearInterval(runtime.syncTimer);
    clearTimeout(runtime.panelTimer);
    clearTimeout(runtime.syncKick);
    clearTimeout(runtime.fileWatchTimer);
    runtime.fileWatcher?.close();
    runtime.signal.abort();
    this.panelQueue.clear();
    const server = runtime.server;
    const starting = this.starting;
    this.stopping = (async () => {
      await closeJournalServer(server);
      await starting;
      if (runtime.server !== server) await closeJournalServer(runtime.server);
      await Promise.allSettled([this.scanning, this.syncing, this.fileSyncing]);
      await this.store.settled();
    })().catch(() => {}).finally(() => {
      this.runtime = undefined;
      this.stopping = undefined;
    });
    return this.stopping;
  }

  private localDate() { return localClock(this.now(), this.ctx.timezone).date; }
  private localTime() { return localClock(this.now(), this.ctx.timezone).time; }

  private refresh() {
    const today = this.localDate();
    this.today = today;
    this.lunar = lunarLabel(today);
    const todayHoliday = this.holidays.get(today);
    this.todayMeta = dayCalendarMeta(today, todayHoliday);

    const state = this.store.snapshot;
    this.cards = momentViews(state, today);
    this.todos = Object.values(state.todos).sort((a, b) =>
      Number(a.done) - Number(b.done) ||
      Number(b.priority === 'high') - Number(a.priority === 'high') ||
      (a.dueDate ?? 'Z').localeCompare(b.dueDate ?? 'Z') ||
      a.title.localeCompare(b.title));

    this.fileTodos = Object.values(state.fileTodos).sort((a, b) => {
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
      const dateCmp = (b.sectionDate ?? '').localeCompare(a.sectionDate ?? '');
      if (dateCmp !== 0) return dateCmp;
      return a.lineIndex - b.lineIndex;
    });

    this.activeCourses = Object.values(state.timetable.courses)
      .filter((c) => !c.archived)
      .sort((a, b) => a.title.localeCompare(b.title));

    const openJournal = this.todos.filter((t) => !t.done).length;
    const openFile = this.fileTodos.filter((t) => t.status === 'active' && !t.done).length;
    this.pendingTodos = openJournal + openFile;

    const relevant = this.cards.filter((card) => !card.archived);
    const countdowns = relevant
      .filter((card) => card.kind === 'countdown' && card.timing.remaining <= 7)
      .map((card) => singleLine(card.title) + ' ' + card.timing.label + (card.progress.total ? ' ' + card.progress.completed + '/' + card.progress.total : ''));

    const milestones = relevant.flatMap((card) => {
      if (card.kind === 'countdown') return [];
      const name = singleLine(card.title);
      if (card.kind === 'event') {
        if (card.timing.remaining < 0 || card.timing.remaining > 3) return [];
        const timePart = card.startTime ? ' ' + card.startTime : '';
        return [name + ' ' + card.date + timePart + (card.timing.remaining === 0 ? ' 今天' : ' ' + card.timing.remaining + '天后')];
      }
      const items = card.timing.milestones
        .filter((item) => item.remaining <= 3)
        .map((item) => name + ' ' + item.label + ' ' + item.date);
      if (card.kind === 'recurring' && card.timing.remaining <= 3) {
        const displayName = card.isBirthday ? singleLine(formatBirthdayTitle(card, card.timing.date)) : name;
        items.push(displayName + ' ' + card.timing.label + ' ' + card.timing.date);
      }
      if (card.kind === 'anniversary' && card.timing.label === 'Day 1') items.push(name + ' Day 1 ' + today);
      if (card.kind === 'anniversary' && card.date > today && card.timing.remaining <= 3) items.push(name + ' ' + card.date + ' 开始');
      return items;
    });

    this.upcomingAnniversaries = relevant.filter((card) => card.kind === 'anniversary' && card.timing.remaining <= 7).length;
    const conflictCount = Object.keys(state.sync.conflicts).length;
    this.syncStatus = { ...this.syncStatus, conflicts: conflictCount };

    const todosToShow: string[] = [];
    for (const todo of this.todos) {
      if (todo.done) continue;
      if (todo.priority === 'high' || todo.dueDate === today) {
        const courseTag = todo.linkedCourseId && state.timetable.courses[todo.linkedCourseId]
          ? ` [${singleLine(state.timetable.courses[todo.linkedCourseId].title)}]`
          : '';
        todosToShow.push(singleLine(todo.title) + (todo.dueDate ? ' ' + todo.dueDate : '') + (todo.priority === 'high' ? ' 高优先' : '') + courseTag);
      }
    }
    for (const entry of this.fileTodos) {
      if (entry.status !== 'active' || entry.done) continue;
      if (entry.priority === 'high' || entry.dueDate === today) {
        todosToShow.push(singleLine(entry.title) + (entry.dueDate ? ' ' + entry.dueDate : '') + (entry.priority === 'high' ? ' 高优先' : '') + ' [todo.md]');
      }
    }

    this.prompt = {
      'keepsake_journal.today': formatTodaySummary(today, todayHoliday),
      'keepsake_journal.countdowns': bounded(countdowns, 8),
      'keepsake_journal.milestones': bounded(milestones, 8),
      'keepsake_journal.todos': bounded(todosToShow, 8),
      'keepsake_journal.timetable': formatTimetablePromptSummary(state.timetable, today),
    };
  }

  envPromptVars() {
    if (this.prompt && this.localDate() !== this.today) this.refresh();
    return this.prompt;
  }

  private todoFileSummary(maskFullPath: boolean): TodoFileSyncSummary {
    const rawPath = this.ctx.cfg.todoFilePath?.trim() ?? '';
    const normalized = normalizeSourcePath(rawPath);
    const activeCount = this.fileTodos.filter((e) => e.status === 'active').length;
    const traceCount = this.fileTodos.filter((e) => e.status === 'removed_from_file').length;
    return {
      configured: Boolean(normalized),
      path: maskFullPath ? (normalized ? basename(normalized) : '') : normalized,
      readable: Boolean(normalized) && this.fileMeta.readable,
      activeCount,
      traceCount,
      writeBack: Boolean(this.ctx.cfg.todoFileWriteBack),
      lastLoadedAt: this.fileMeta.lastLoadedAt,
      error: this.fileMeta.error,
    };
  }

  private resolveCoverAsset(): { filePath: string; mime: string; rev: string } | null {
    const candidates: string[] = [];
    const configured = this.ctx.cfg.coverImagePath?.trim();
    if (configured) candidates.push(resolve(configured));
    const assetsDir = join(this.store.directory, 'assets');
    for (const ext of ['.webp', '.png', '.jpg', '.jpeg', '.svg']) {
      candidates.push(join(assetsDir, 'cover' + ext));
    }
    for (const filePath of candidates) {
      const mime = COVER_MIME[extname(filePath).toLowerCase()];
      if (!mime || !existsSync(filePath)) continue;
      try {
        const st = statSync(filePath);
        if (!st.isFile() || st.size <= 0 || st.size > MAX_COVER_BYTES) continue;
        return { filePath, mime, rev: `${Math.trunc(st.mtimeMs)}-${st.size}` };
      } catch {
        continue;
      }
    }
    return null;
  }

  private async readCoverImage(): Promise<{ mime: string; data: Buffer; rev: string } | null> {
    const meta = this.resolveCoverAsset();
    if (!meta) return null;
    try {
      const data = await readFileAsync(meta.filePath);
      if (data.byteLength <= 0 || data.byteLength > MAX_COVER_BYTES) return null;
      return { mime: meta.mime, data, rev: meta.rev };
    } catch {
      return null;
    }
  }

  private fontConfig(): FontConfig {
    const merged = { ...KEEPSAKE_JOURNAL_DEFAULTS.font, ...this.ctx.cfg.font };
    return { ...merged, scale: clampFontScale(merged.scale, 1) };
  }

  private coverPosition(): CoverPosition {
    return normalizeCoverPosition(this.ctx.cfg.coverPosition, KEEPSAKE_JOURNAL_DEFAULTS.coverPosition);
  }

  private uiPrefs() {
    return {
      timetableGridLines: this.ctx.cfg.timetableGridLines !== false,
    };
  }

  private caldavPolicy(): { direction: CalDavDirection; allowRemoteDelete: boolean; allowLocalDelete: boolean } {
    const cfg = { ...KEEPSAKE_JOURNAL_DEFAULTS.caldav, ...this.ctx.cfg.caldav };
    const direction: CalDavDirection =
      cfg.direction === 'pull_only' || cfg.direction === 'two_way' ? cfg.direction : 'push_only';
    return {
      direction,
      allowRemoteDelete: cfg.allowRemoteDelete === true,
      allowLocalDelete: cfg.allowLocalDelete === true,
    };
  }

  private fontSummary(maskFullPath: boolean) {
    const fCfg = this.fontConfig();
    const ready = this.fonts.peekReadyFont(fCfg);
    const dropIn = this.fonts.detectLocalDropIn();
    const stats = this.fonts.cacheStats();
    return {
      enabled: Boolean(fCfg.enabled),
      source: fCfg.source === 'local' ? 'local' as const : 'r2' as const,
      // Always apply full-page inside the journal WebUI (auto-upgrades any legacy persisted 'display' setting)
      scope: 'all' as const,
      scale: fCfg.scale,
      r2CatalogUrl: fCfg.r2CatalogUrl,
      r2FontId: fCfg.r2FontId,
      localPath: maskFullPath ? (fCfg.localPath ? basename(fCfg.localPath) : '') : fCfg.localPath,
      localDropInName: dropIn ? basename(dropIn) : '',
      ready: ready.ready,
      activeLabel: ready.label,
      rev: ready.rev,
      license: ready.license,
      licenseUrl: ready.licenseUrl,
      sourceUrl: ready.sourceUrl,
      cachedCount: stats.count,
      cachedBytes: stats.totalBytes,
    };
  }

  private journalBase(maskFullPath: boolean, language = 'zh') {
    if (this.localDate() !== this.today) this.refresh();
    const state = this.store.snapshot;
    const today = this.today;
    const tomorrow = addDays(today, 1);
    const todaySchedule = resolveDaySchedule(state.timetable, today, { currentTime: this.localTime() });
    const tomorrowEarly = detectEarlyClasses(state.timetable, tomorrow);
    const coverAsset = this.resolveCoverAsset();

    return {
      today,
      lunar: this.lunar,
      todayMeta: this.todayMeta ?? dayCalendarMeta(today, this.holidays.get(today)),
      moments: this.cards,
      todos: this.todos,
      fileTodos: this.fileTodos,
      conflicts: Object.values(state.sync.conflicts),
      sync: this.syncStatus,
      holidays: this.holidays.status(),
      todoFile: this.todoFileSummary(maskFullPath),
      cover: {
        hasCustom: Boolean(coverAsset),
        path: coverAsset ? (maskFullPath ? basename(coverAsset.filePath) : coverAsset.filePath) : '',
        rev: coverAsset?.rev ?? '',
        pos: this.coverPosition(),
      },
      font: this.fontSummary(maskFullPath),
      uiPrefs: this.uiPrefs(),
      timetable: {
        term: state.timetable.term,
        termStatus: termStatusForDate(state.timetable.term, today),
        courses: Object.values(state.timetable.courses).sort((a, b) =>
          Number(a.archived) - Number(b.archived) || a.title.localeCompare(b.title)),
        overrides: Object.values(state.timetable.overrides).sort((a, b) =>
          a.date.localeCompare(b.date) || a.updatedAt.localeCompare(b.updatedAt)),
        todaySchedule,
        tomorrowEarly,
      },
      localeOverlay: this.i18n.clientOverlay(language, 'ui.'),
      caldavConfigured: Boolean(this.ctx.cfg.caldav?.enabled),
      caldavPolicy: this.caldavPolicy(),
      caldavSummary: maskFullPath ? undefined : {
        enabled: Boolean(this.ctx.cfg.caldav?.enabled),
        serverUrl: this.ctx.cfg.caldav?.serverUrl ?? '',
        username: this.ctx.cfg.caldav?.username ?? '',
        calendarUrl: this.ctx.cfg.caldav?.calendarUrl ?? '',
        ...this.caldavPolicy(),
      },
    };
  }

  private journalForHost(language = 'zh') { return this.journalBase(false, language); }
  private journalForMobile(language = 'zh') { return this.journalBase(true, language); }

  async calendarMonth(year: number, month: number, language = 'zh') {
    if (!Number.isInteger(year) || year < 1900 || year > 9997 || !Number.isInteger(month) || month < 1 || month > 12) {
      throw new JournalError(this.i18n.t(language, 'err.invalidYearMonth'));
    }
    const grid = monthGridDates(year, month);
    const years = [...new Set(grid.map((d) => Number(d.slice(0, 4))))];
    await this.holidays.loadDisk(years);
    const signal = this.runtime?.signal.signal;
    for (const y of years) {
      if (!this.holidays.status().loadedYears.includes(y)) {
        void this.holidays.ensureYear(y, { signal }).then((updated) => { if (updated) this.refresh(); });
      }
    }
    const days = grid.map((date) => dayCalendarMeta(date, this.holidays.get(date)));
    return { year, month, today: this.localDate(), days, holidays: this.holidays.status() };
  }

  async refreshHolidays(year?: number) {
    const targetYear = year ?? Number(this.localDate().slice(0, 4));
    const signal = this.runtime?.signal.signal;
    await this.holidays.ensureYear(targetYear, { force: true, signal });
    await this.holidays.ensureYear(targetYear + 1, { force: true, signal });
    this.refresh();
    return this.holidays.status();
  }

  private rebindTodoFileWatcher(runtime: Runtime) {
    const target = normalizeSourcePath(this.ctx.cfg.todoFilePath ?? '');
    if (target === runtime.watchedPath) return;
    runtime.fileWatcher?.close();
    runtime.fileWatcher = undefined;
    runtime.watchedPath = target || undefined;
    if (!target) return;
    try {
      const dir = dirname(target);
      const name = basename(target).toLowerCase();
      runtime.fileWatcher = watch(dir, { persistent: false }, (_eventType, filename) => {
        if (filename && basename(String(filename)).toLowerCase() !== name) return;
        clearTimeout(runtime.fileWatchTimer);
        runtime.fileWatchTimer = setTimeout(() => { void this.syncTodoFile(false); }, 400);
        runtime.fileWatchTimer.unref();
      });
      runtime.fileWatcher.on('error', () => {
        runtime.fileWatcher?.close();
        runtime.fileWatcher = undefined;
        runtime.watchedPath = undefined;
      });
    } catch {
      // Directory may not exist yet; periodic scan will re-try.
    }
  }

  syncTodoFile(force = false): Promise<void> {
    if (this.fileSyncing && !force) return this.fileSyncing;
    const task = (async () => {
      const target = normalizeSourcePath(this.ctx.cfg.todoFilePath ?? '');
      if (!target) {
        this.lastFileSig = '';
        this.fileMeta = { readable: false, lastLoadedAt: '', error: '' };
        return;
      }
      try {
        const snap = await readTodoFileSnapshot(target);
        const sig = `${target}|${snap.mtimeMs}|${snap.size}`;
        if (!force && sig === this.lastFileSig) return;
        const { items } = parseTodoMarkdown(snap.content);
        await this.store.transaction((draft) => {
          syncParsedTodoFile(draft, target, items, this.now());
        });
        this.lastFileSig = sig;
        this.fileMeta = { readable: true, lastLoadedAt: this.now().toISOString(), error: '' };
      } catch (error) {
        this.fileMeta = {
          readable: false,
          lastLoadedAt: this.fileMeta.lastLoadedAt,
          error: errorText(error),
        };
      }
    })().finally(() => {
      if (this.fileSyncing === task) this.fileSyncing = undefined;
    });
    this.fileSyncing = task;
    return task;
  }

  private dispatchBotTool(toolName: string, rawArgs: Record<string, unknown>): { method: string; args: Record<string, unknown> } {
    const args = { ...rawArgs };
    switch (toolName) {
      case 'kj_moment_write': {
        const action = String(args.action ?? '');
        delete args.action;
        if (action === 'add') return { method: 'moment_add', args };
        if (action === 'update') return { method: 'moment_update', args };
        if (action === 'delete') return { method: 'moment_delete', args };
        throw new JournalError('action 须为 add、update 或 delete。');
      }
      case 'kj_todo_write': {
        const action = String(args.action ?? '');
        delete args.action;
        if (action === 'add') return { method: 'todo_add', args };
        if (action === 'update') return { method: 'todo_update', args };
        if (action === 'complete') return { method: 'todo_complete', args };
        if (action === 'reopen') return { method: 'todo_reopen', args };
        if (action === 'toggle') return { method: 'todo_toggle', args };
        if (action === 'delete') return { method: 'todo_delete', args };
        throw new JournalError('action 须为 add、update、complete、reopen、toggle 或 delete。');
      }
      case 'kj_timetable_write': {
        const action = String(args.action ?? '');
        delete args.action;
        if (action === 'term') return { method: 'timetable_term_set', args };
        if (action === 'delete') return { method: 'timetable_course_delete', args };
        if (action === 'upsert') {
          const termKeys = [
            'name', 'startDate', 'totalWeeks', 'activeProfileId',
            'earlyClassCutoff', 'slotsText', 'confirmDefaultSlots', 'profiles',
          ] as const;
          const lifted: Record<string, unknown> = {};
          for (const key of termKeys) {
            if (args[key] !== undefined) {
              lifted[key] = args[key];
              delete args[key];
            }
          }
          if (Object.keys(lifted).length > 0) {
            const existing = args.term && typeof args.term === 'object' ? (args.term as Record<string, unknown>) : {};
            args.term = { ...existing, ...lifted };
          }
          return { method: 'timetable_bulk_upsert', args };
        }
        throw new JournalError('action 须为 term、upsert 或 delete。');
      }
      case 'kj_timetable_override':
        return { method: 'timetable_override_set', args };
      default:
        return { method: toolName.slice(3), args };
    }
  }

  tools(): ToolDef[] {
    return KJ_TOOL_DECLS.map((tool) => ({
      ...tool,
      handler: async (args): Promise<ToolOutcome> => {
        try {
          const { method, args: innerArgs } = this.dispatchBotTool(tool.name, args);
          const result = await this.execute(method, innerArgs, 'bot');
          return { text: packBotReceipt(method, result) };
        } catch (error) {
          return { text: errorText(error), failed: true };
        }
      },
    }));
  }

  private queryTimetable(args: Record<string, unknown>) {
    const state = this.store.snapshot;
    const tt = state.timetable;
    const today = this.localDate();
    const currentTime = this.localTime();

    if (typeof args.courseId === 'string' && args.courseId.trim()) {
      const course = findRecord(tt.courses, args.courseId.trim());
      const linkedTodos = Object.values(state.todos)
        .filter((t) => t.linkedCourseId === course.id)
        .map((t) => ({ id: t.id, title: t.title, done: t.done, dueDate: t.dueDate, priority: t.priority }));
      const linkedFileTodos = Object.values(state.fileTodos)
        .filter((f) => f.status === 'active' && f.linkedCourseId === course.id)
        .map((f) => ({ id: f.id, title: f.title, done: f.done, dueDate: f.dueDate, priority: f.priority, source: 'file' }));
      const overrides = Object.values(tt.overrides).filter((o) => o.courseId === course.id);
      return {
        status: 'ok',
        course: {
          ...course,
          sessions: course.sessions.map((s) => ({ ...s, weeksLabel: formatWeeksCompact(s.weeks) })),
        },
        linkedTodos: [...linkedTodos, ...linkedFileTodos],
        overrides,
      };
    }

    const view = typeof args.view === 'string' ? args.view : 'today';
    const includeCancelled = args.includeCancelled === true;
    const includeArchived = args.includeArchived === true;
    const offset = typeof args.offset === 'number' && Number.isInteger(args.offset) && args.offset >= 0 ? args.offset : 0;
    const limit = typeof args.limit === 'number' && Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 100 ? args.limit : 30;

    if (view === 'courses') {
      const all = Object.values(tt.courses)
        .filter((c) => includeArchived || !c.archived)
        .sort((a, b) => a.title.localeCompare(b.title))
        .map((c) => {
          const openTodos = Object.values(state.todos).filter((t) => !t.done && t.linkedCourseId === c.id).length;
          return {
            id: c.id,
            title: c.title,
            teacher: c.teacher,
            color: c.color,
            credits: c.credits,
            archived: c.archived,
            openTodos,
            sessions: c.sessions.map((s) => ({
              id: s.id,
              dayOfWeek: s.dayOfWeek,
              weeksLabel: formatWeeksCompact(s.weeks),
              weeks: s.weeks,
              startSlot: s.startSlot,
              endSlot: s.endSlot,
              startTime: s.startTime,
              endTime: s.endTime,
              location: s.location,
            })),
          };
        });
      return {
        status: all.length ? 'ok' : 'empty',
        term: tt.term ? { name: tt.term.name, startDate: tt.term.startDate, totalWeeks: tt.term.totalWeeks, activeProfileId: tt.term.activeProfileId } : null,
        total: all.length,
        offset,
        hasMore: offset + limit < all.length,
        items: all.slice(offset, offset + limit),
      };
    }

    if (view === 'overrides') {
      const all = Object.values(tt.overrides).sort((a, b) => a.date.localeCompare(b.date));
      return {
        status: all.length ? 'ok' : 'empty',
        total: all.length,
        offset,
        hasMore: offset + limit < all.length,
        items: all.slice(offset, offset + limit),
      };
    }

    if (view === 'summary') {
      const termStatus = termStatusForDate(tt.term, today);
      return {
        status: tt.term || Object.keys(tt.courses).length ? 'ok' : 'empty',
        today,
        termStatus,
        term: tt.term,
        courseCount: Object.values(tt.courses).filter((c) => !c.archived).length,
        overrideCount: Object.keys(tt.overrides).length,
        promptSummary: formatTimetablePromptSummary(tt, today),
      };
    }

    if (view === 'week') {
      if (!tt.term) {
        return { status: 'empty', reason: '尚未配置学期（请先调用 kj_timetable_write(action="term") 或在 action="upsert" 中传入 startDate）。' };
      }
      const todayStatus = termStatusForDate(tt.term, today);
      const targetWeek = typeof args.week === 'number'
        ? args.week
        : (todayStatus.week ?? 1);
      const resolved = resolveWeekSchedule(tt, targetWeek);
      return {
        status: 'ok',
        week: resolved.week,
        totalWeeks: resolved.term.totalWeeks,
        activeProfile: resolved.term.activeProfileId,
        days: resolved.days.map((d) => ({
          date: d.date,
          dayOfWeek: d.dayOfWeek,
          daySwap: d.daySwap ? { followDayOfWeek: d.daySwap.followDayOfWeek, followWeek: d.daySwap.followWeek, note: d.daySwap.note } : undefined,
          wholeDayCancelled: Boolean(d.wholeDayCancel),
          items: d.items,
          ...(includeCancelled ? { cancelledItems: d.cancelledItems } : {}),
        })),
      };
    }

    // 'today' or 'date'
    const targetDate = view === 'date' && args.date !== undefined ? String(args.date) : today;
    if (!isCivilDate(targetDate)) throw new JournalError('date 须为有效的 YYYY-MM-DD。');
    const resolved = resolveDaySchedule(tt, targetDate, targetDate === today ? { currentTime } : {});
    const tomorrowEarly = targetDate === today ? detectEarlyClasses(tt, addDays(today, 1)) : undefined;
    return {
      status: resolved.items.length || resolved.cancelledItems.length || tt.term ? 'ok' : 'empty',
      date: resolved.date,
      dayOfWeek: resolved.dayOfWeek,
      currentTime: targetDate === today ? currentTime : undefined,
      termStatus: resolved.termStatus,
      activeProfile: { id: resolved.activeProfile.id, name: resolved.activeProfile.name },
      daySwap: resolved.daySwap ? { id: resolved.daySwap.id, followDayOfWeek: resolved.daySwap.followDayOfWeek, followWeek: resolved.daySwap.followWeek, note: resolved.daySwap.note } : undefined,
      wholeDayCancelled: Boolean(resolved.wholeDayCancel),
      items: resolved.items,
      ...(includeCancelled ? { cancelledItems: resolved.cancelledItems } : { cancelledCount: resolved.cancelledItems.length }),
      conflicts: resolved.conflicts,
      ...(tomorrowEarly ? {
        tomorrowEarly: {
          cutoff: tomorrowEarly.earlyCutoff,
          hasEarlyClass: tomorrowEarly.earlyClasses.length > 0,
          earlyClasses: tomorrowEarly.earlyClasses.map((c) => ({ title: c.title, startTime: c.startTime, location: c.location })),
        },
      } : {}),
    };
  }

  async execute(method: string, args: Record<string, unknown>, origin: 'bot' | 'panel' = 'bot'): Promise<unknown> {
    const now = this.now();
    if (method === 'moment_list') return listMoments(this.store.snapshot, this.localDate(), args);
    if (method === 'todo_list') {
      await this.syncTodoFile(false);
      return listTodos(this.store.snapshot, args);
    }
    if (method === 'timetable_get') return this.queryTimetable(args);
    if (method === 'sync_now') return this.syncNow();
    if (!this.host) throw new JournalError('拾光手账 World 当前未启动。', 503);

    const isTodoStatusMethod = method === 'todo_toggle' || method === 'todo_complete' || method === 'todo_reopen';
    if (args.ids !== undefined) {
      if (!isTodoStatusMethod) {
        throw new JournalError('ids 仅支持 complete、reopen 或 toggle 批量操作。', 400);
      }
      return this.executeTodoBatch(method, args, origin, now);
    }

    let resolvedArgs = args;
    if (isTodoStatusMethod) {
      const rawId = typeof args.id === 'string' ? args.id.trim() : '';
      if (!rawId) {
        // fallback: allow unambiguous exact title lookup when caller omits id (e.g. from ENV_PROMPT snapshot)
        if (typeof args.title === 'string' && args.title.trim()) {
          await this.syncTodoFile(false);
          const matchedId = this.resolveTodoIdByTitle(args.title, method);
          resolvedArgs = { ...args, id: matchedId };
          delete resolvedArgs.title;
        } else {
          throw new JournalError('请传入待办 id（或批量 ids），可先调用 kj_todo_list 查询。', 400);
        }
      } else if (rawId !== args.id) {
        resolvedArgs = { ...args, id: rawId };
      }
    } else if (method === 'todo_update' || method === 'todo_delete') {
      const rawId = typeof args.id === 'string' ? args.id.trim() : '';
      if (!rawId) throw new JournalError('请传入待办 id，可先调用 kj_todo_list 查询。', 400);
      if (rawId !== args.id) resolvedArgs = { ...args, id: rawId };
    }

    // Handle linked external todo.md operations cleanly.
    if ((isTodoStatusMethod || method === 'todo_update' || method === 'todo_delete') &&
      typeof resolvedArgs.id === 'string' && resolvedArgs.id.startsWith('md-')) {
      if (!Object.hasOwn(this.store.snapshot.fileTodos, resolvedArgs.id)) {
        await this.syncTodoFile(false);
      }
      return this.executeFileTodo(method, resolvedArgs, origin, now);
    }

    if (method === 'timetable_term_set' || method === 'timetable_bulk_upsert' ||
      method === 'timetable_course_delete' || method === 'timetable_override_set') {
      return this.executeTimetableMutation(method, resolvedArgs, origin, now);
    }

    const today = this.localDate();
    const change = await this.store.transaction((draft): {
      record: Moment | Todo;
      affected: number;
      doneChanged: boolean;
      repeated?: boolean;
      completedDate?: CivilDate;
      nextDueDate?: CivilDate;
      rolledBack?: boolean;
    } => {
      switch (method) {
        case 'moment_add':
        case 'moment_update': {
          const previous = method === 'moment_add' ? undefined : findRecord(draft.moments, resolvedArgs.id);
          const moment = saveMoment(resolvedArgs, now, previous);
          if (moment.pinned) {
            const isAnnSlot = moment.kind === 'anniversary';
            const ts = now.toISOString();
            for (const other of Object.values(draft.moments)) {
              if (other.id !== moment.id && other.pinned && (other.kind === 'anniversary') === isAnnSlot) {
                draft.moments[other.id] = { ...other, pinned: false, updatedAt: ts, revision: other.revision + 1 };
              }
            }
          }
          draft.moments[moment.id] = moment;
          return { record: moment, affected: 0, doneChanged: false };
        }
        case 'moment_delete': {
          const record = findRecord(draft.moments, resolvedArgs.id);
          const affected = removeMoment(draft, record.id, resolvedArgs.cascadeTodos === true);
          return { record, affected, doneChanged: false };
        }
        case 'todo_add':
        case 'todo_update':
        case 'todo_toggle':
        case 'todo_complete':
        case 'todo_reopen': {
          const previous = method === 'todo_add' ? undefined : findRecord(draft.todos, resolvedArgs.id);
          if (previous?.repeat && (method === 'todo_complete' || method === 'todo_reopen' || method === 'todo_toggle')) {
            if (method === 'todo_toggle' && resolvedArgs.done !== undefined && typeof resolvedArgs.done !== 'boolean') {
              throw new JournalError('done must be a boolean.');
            }
            if (method === 'todo_reopen' || (method === 'todo_toggle' && resolvedArgs.done === false)) {
              const rolled = rollbackRecurringTodo(previous, now);
              draft.todos[rolled.record.id] = rolled.record;
              return { record: rolled.record, affected: 0, doneChanged: true, rolledBack: true };
            }
            const note = typeof resolvedArgs.note === 'string' ? resolvedArgs.note : undefined;
            const advanced = completeRecurringTodo(previous, today, now, note);
            draft.todos[advanced.record.id] = advanced.record;
            return {
              record: advanced.record,
              affected: 0,
              doneChanged: true,
              repeated: true,
              completedDate: advanced.completedDate,
              nextDueDate: advanced.nextDueDate,
            };
          }
          const extraNote = resolvedArgs.note !== undefined ? { note: resolvedArgs.note } : {};
          const input = method === 'todo_complete'
            ? { ...extraNote, done: true }
            : method === 'todo_reopen'
              ? { ...extraNote, done: false }
              : method === 'todo_toggle'
                ? { ...extraNote, done: resolvedArgs.done ?? !previous!.done }
                : resolvedArgs;
          const record = saveTodo(input, draft, now, previous, today);
          draft.todos[record.id] = record;
          return { record, affected: 0, doneChanged: previous ? record.done !== previous.done : false };
        }
        case 'todo_delete': {
          const record = findRecord(draft.todos, resolvedArgs.id);
          delete draft.todos[record.id];
          return { record, affected: 0, doneChanged: false };
        }
        default: throw new JournalError('未知的手账操作。', 404);
      }
    });

    const runtime = this.runtime;
    if (runtime && !runtime.signal.signal.aborted) {
      if (origin === 'panel') {
        this.queuePanel(runtime, method, change.record, {
          doneChanged: change.doneChanged,
          repeated: change.repeated,
          nextDueDate: change.nextDueDate,
          rolledBack: change.rolledBack,
        });
      }
      if (runtime.syncConfig.enabled && ('kind' in change.record || change.record.dueDate || method !== 'todo_add')) {
        this.syncStatus = { ...this.syncStatus, mode: 'pending-sync' };
        this.kickSync(runtime);
      }
    }
    return {
      record: change.record,
      affected: change.affected,
      sync: this.syncStatus.mode,
      ...(change.repeated ? { repeated: true, completedDate: change.completedDate, nextDueDate: change.nextDueDate } : {}),
      ...(change.rolledBack ? { rolledBack: true } : {}),
    };
  }

  /** fallback: resolve unambiguous exact title match when caller omits id on complete/reopen/toggle. */
  private resolveTodoIdByTitle(title: string, method: 'todo_toggle' | 'todo_complete' | 'todo_reopen'): string {
    const needle = title.trim().toLowerCase();
    const state = this.store.snapshot;
    const all: Array<{ id: string; title: string; done: boolean; hasHistory: boolean }> = [
      ...Object.values(state.todos).map((t) => ({
        id: t.id,
        title: t.title,
        done: t.done,
        hasHistory: Boolean(t.repeat && t.history?.length),
      })),
      ...Object.values(state.fileTodos)
        .filter((f) => f.status === 'active')
        .map((f) => ({ id: f.id, title: f.title, done: f.done, hasHistory: false })),
    ];
    let matches = all.filter((item) => item.title.trim().toLowerCase() === needle);
    if (matches.length > 1) {
      const preferred = method === 'todo_complete'
        ? matches.filter((m) => !m.done)
        : method === 'todo_reopen'
          ? matches.filter((m) => m.done || m.hasHistory)
          : matches;
      if (preferred.length === 1) matches = preferred;
    }
    if (matches.length === 1) return matches[0].id;
    if (matches.length > 1) {
      const hint = matches.slice(0, 5).map((m) => `${m.id}(${singleLine(m.title)})`).join('、');
      throw new JournalError(`匹配到多条同名待办，请传入明确 id：${hint}`, 400);
    }
    throw new JournalError('未找到同名待办，请先调用 kj_todo_list 查询 id。', 404);
  }

  private async executeTodoBatch(
    method: 'todo_toggle' | 'todo_complete' | 'todo_reopen',
    args: Record<string, unknown>,
    origin: 'bot' | 'panel',
    now: Date,
  ) {
    if (!Array.isArray(args.ids)) throw new JournalError('ids 须为待办 ID 字符串数组。', 400);
    const idList: string[] = [];
    if (args.id !== undefined) {
      if (typeof args.id !== 'string' || !args.id.trim()) throw new JournalError('id 须为非空字符串。', 400);
      idList.push(args.id.trim());
    }
    for (const raw of args.ids) {
      if (typeof raw !== 'string' || !raw.trim()) throw new JournalError('ids 内每项须为非空字符串。', 400);
      idList.push(raw.trim());
    }
    const uniqueIds = [...new Set(idList)];
    if (!uniqueIds.length || uniqueIds.length > 50) {
      throw new JournalError('ids 需包含 1–50 个待办 ID。', 400);
    }
    if (method === 'todo_toggle' && args.done !== undefined && typeof args.done !== 'boolean') {
      throw new JournalError('done must be a boolean.', 400);
    }
    if (uniqueIds.some((item) => item.startsWith('md-'))) {
      await this.syncTodoFile(false);
    }

    const today = this.localDate();
    const updated = await this.store.transaction((draft) => {
      const missing = uniqueIds.filter((item) =>
        item.startsWith('md-') ? !Object.hasOwn(draft.fileTodos, item) : !Object.hasOwn(draft.todos, item));
      if (missing.length) {
        throw new JournalError(`未找到待办 id：${missing.slice(0, 5).join('、')}`, 404);
      }
      const items: Array<{
        record: Todo | FileTodoEntry;
        source: 'journal' | 'file';
        repeated?: boolean;
        completedDate?: CivilDate;
        nextDueDate?: CivilDate;
        rolledBack?: boolean;
      }> = [];
      for (const item of uniqueIds) {
        if (item.startsWith('md-')) {
          const prev = draft.fileTodos[item];
          const nextDone = method === 'todo_complete'
            ? true
            : method === 'todo_reopen'
              ? false
              : (typeof args.done === 'boolean' ? args.done : !prev.done);
          const next = updateFileTodoOverlay({ done: nextDone }, draft, now, prev);
          draft.fileTodos[next.id] = next;
          items.push({ record: next, source: 'file' });
        } else {
          const prev = draft.todos[item];
          if (prev.repeat) {
            if (method === 'todo_reopen' || (method === 'todo_toggle' && args.done === false)) {
              const rolled = rollbackRecurringTodo(prev, now);
              draft.todos[rolled.record.id] = rolled.record;
              items.push({ record: rolled.record, source: 'journal', rolledBack: true });
            } else {
              const advanced = completeRecurringTodo(prev, today, now);
              draft.todos[advanced.record.id] = advanced.record;
              items.push({
                record: advanced.record,
                source: 'journal',
                repeated: true,
                completedDate: advanced.completedDate,
                nextDueDate: advanced.nextDueDate,
              });
            }
          } else {
            const nextDone = method === 'todo_complete'
              ? true
              : method === 'todo_reopen'
                ? false
                : (typeof args.done === 'boolean' ? args.done : !prev.done);
            const next = saveTodo({ done: nextDone }, draft, now, prev, today);
            draft.todos[next.id] = next;
            items.push({ record: next, source: 'journal' });
          }
        }
      }
      return items;
    });

    const runtime = this.runtime;
    if (runtime && !runtime.signal.signal.aborted) {
      let touchedJournal = false;
      for (const entry of updated) {
        if (entry.source === 'journal') {
          touchedJournal = true;
          if (origin === 'panel') {
            this.queuePanel(runtime, method, entry.record as Todo, {
              doneChanged: true,
              repeated: entry.repeated,
              nextDueDate: entry.nextDueDate,
              rolledBack: entry.rolledBack,
            });
          }
        } else if (origin === 'panel') {
          this.queueFileTodoPanel(runtime, entry.record as FileTodoEntry, false);
        }
      }
      if (touchedJournal && runtime.syncConfig.enabled) {
        this.syncStatus = { ...this.syncStatus, mode: 'pending-sync' };
        this.kickSync(runtime);
      }
    }
    return { batch: true, count: updated.length, items: updated, sync: this.syncStatus.mode };
  }

  private async executeTimetableMutation(
    method: 'timetable_term_set' | 'timetable_bulk_upsert' | 'timetable_course_delete' | 'timetable_override_set',
    args: Record<string, unknown>,
    origin: 'bot' | 'panel',
    now: Date,
  ) {
    const result = await this.store.transaction((draft) => {
      if (method === 'timetable_term_set') {
        const term = saveTermConfig(args, now, draft.timetable.term);
        draft.timetable.term = term;
        return { status: 'ok', term };
      }
      if (method === 'timetable_bulk_upsert') {
        const res = bulkUpsertTimetable(draft, args, now, { requireTerm: origin === 'bot' });
        return { status: 'ok', ...res };
      }
      if (method === 'timetable_course_delete') {
        const course = findRecord(draft.timetable.courses, args.id);
        const affectedTodos = removeCourse(draft, course.id, args.cascadeTodos === true);
        return { status: 'ok', deletedId: course.id, title: course.title, affectedTodos };
      }
      const res = saveOverride(draft, args, now);
      return { status: 'ok', ...res };
    });

    const runtime = this.runtime;
    if (runtime && !runtime.signal.signal.aborted && origin === 'panel' && this.ctx.cfg.notifyOnPanelChange) {
      if (method === 'timetable_override_set' && 'override' in result) {
        const ov = result.override as TimetableOverride;
        const verb = result.action === 'deleted' ? '删除调课' : '设置调课';
        const detail = ov.kind === 'day_swap'
          ? `${ov.date} 按${isoWeekdayZh(ov.followDayOfWeek ?? 1)}课表`
          : `${ov.date} ${ov.kind}${ov.title ? ' ' + singleLine(ov.title) : ''}${ov.location ? '@' + singleLine(ov.location) : ''}`;
        this.panelQueue.set('tt-ov-' + ov.id, `${verb} ${detail}`);
        this.schedulePanelFlush(runtime);
      } else if (this.ctx.cfg.panelChangePolicy === 'all') {
        if (method === 'timetable_term_set' && 'term' in result && result.term) {
          this.panelQueue.set('tt-term', `更新学期作息 ${singleLine(result.term.name)}`);
          this.schedulePanelFlush(runtime);
        } else if (method === 'timetable_bulk_upsert' && 'totalCourses' in result) {
          this.panelQueue.set('tt-bulk', `更新课表（新增 ${result.created} / 更新 ${result.updated}，共 ${result.totalCourses} 门）`);
          this.schedulePanelFlush(runtime);
        } else if (method === 'timetable_course_delete' && 'title' in result && typeof result.title === 'string') {
          this.panelQueue.set('tt-del-' + result.deletedId, `删除课程 ${singleLine(result.title)}`);
          this.schedulePanelFlush(runtime);
        }
      }
    }
    return result;
  }

  private async executeFileTodo(
    method: 'todo_toggle' | 'todo_complete' | 'todo_reopen' | 'todo_update' | 'todo_delete',
    args: Record<string, unknown>,
    origin: 'bot' | 'panel',
    now: Date,
  ) {
    if (method === 'todo_delete') {
      throw new JournalError('外部 todo.md 条目不会在手账中直接删除；在原文件移除后会自动归入时光留痕。', 400);
    }
    if ((method === 'todo_toggle' || method === 'todo_update') && args.done !== undefined && typeof args.done !== 'boolean') {
      throw new JournalError('done must be a boolean.', 400);
    }
    const existing = findRecord(this.store.snapshot.fileTodos, args.id);
    const nextDone = method === 'todo_complete'
      ? true
      : method === 'todo_reopen'
        ? false
        : method === 'todo_toggle'
          ? (typeof args.done === 'boolean' ? args.done : !existing.done)
          : (typeof args.done === 'boolean' ? args.done : existing.done);
    const doneChanged = nextDone !== existing.done;
    const isCompletionOp = method === 'todo_toggle' || method === 'todo_complete' || method === 'todo_reopen' ||
      (method === 'todo_update' && doneChanged);

    let writeResult: { written: boolean; reason?: string; reasonCode?: 'unconfigured' | 'not_found' } = { written: false };
    if (isCompletionOp && origin === 'panel' && this.ctx.cfg.todoFileWriteBack && existing.status === 'active') {
      const target = normalizeSourcePath(this.ctx.cfg.todoFilePath ?? '');
      if (target && target === existing.sourcePath) {
        writeResult = await writeBackTodoCheck(target, existing, nextDone);
        if (writeResult.written) {
          const snap = await readTodoFileSnapshot(target).catch(() => undefined);
          if (snap) this.lastFileSig = `${target}|${snap.mtimeMs}|${snap.size}`;
        }
      }
    }

    const updated = await this.store.transaction((draft) => {
      const prev = findRecord(draft.fileTodos, args.id);
      const input = method === 'todo_update' ? args : { done: nextDone };
      const next = updateFileTodoOverlay(input, draft, now, prev);
      if (writeResult.written) next.fileChecked = next.done;
      draft.fileTodos[next.id] = next;
      return next;
    });

    const runtime = this.runtime;
    if (runtime && !runtime.signal.signal.aborted && origin === 'panel' && isCompletionOp) {
      this.queueFileTodoPanel(runtime, updated, writeResult.written);
    }
    return {
      record: updated,
      source: 'file',
      fileWritten: writeResult.written,
      fileNote: writeResult.reason,
      fileNoteCode: writeResult.reasonCode,
    };
  }

  private queuePanel(
    runtime: Runtime,
    method: string,
    record: Moment | Todo,
    meta: { doneChanged?: boolean; repeated?: boolean; nextDueDate?: CivilDate; rolledBack?: boolean } = {},
  ) {
    const cfg = this.ctx.cfg;
    if (!cfg.notifyOnPanelChange) return;
    const date = 'kind' in record ? record.date : record.dueDate;
    const toggle = (method === 'todo_toggle' || method === 'todo_complete' || method === 'todo_reopen' ||
      (method === 'todo_update' && meta.doneChanged)) && 'done' in record;
    if (method !== 'moment_add' && cfg.panelChangePolicy !== 'all' && !(toggle && record.priority === 'high')) return;
    if (meta.repeated && 'done' in record) {
      this.panelQueue.set(
        record.id,
        `完成 ${singleLine(record.title)}${meta.nextDueDate ? `（已顺延至 ${meta.nextDueDate}）` : ''}`,
      );
      this.schedulePanelFlush(runtime);
      return;
    }
    if (meta.rolledBack && 'done' in record) {
      this.panelQueue.set(
        record.id,
        `撤销完成 ${singleLine(record.title)}${date ? `（恢复至 ${date}）` : ''}`,
      );
      this.schedulePanelFlush(runtime);
      return;
    }
    const action = toggle ? (record.done ? '完成' : '重新打开')
      : method.endsWith('_add') ? '新增' : method.endsWith('_delete') ? '删除' : '更新';
    this.panelQueue.set(record.id, action + ' ' + singleLine(record.title) + (date ? ' ' + date : ''));
    this.schedulePanelFlush(runtime);
  }

  /** External todo.md UI toggles always notify when notifyOnPanelChange is on, keeping read-only loop intact. */
  private queueFileTodoPanel(runtime: Runtime, entry: FileTodoEntry, fileWritten: boolean) {
    if (!this.ctx.cfg.notifyOnPanelChange) return;
    const verb = entry.done ? '完成' : '重新打开';
    const note = fileWritten ? '（已同步标回 todo.md）' : '（未改 todo.md 原文件）';
    this.panelQueue.set(entry.id, `${verb} todo.md 待办「${singleLine(entry.title)}」${note}`);
    this.schedulePanelFlush(runtime);
  }

  private schedulePanelFlush(runtime: Runtime) {
    if (runtime.panelTimer) return;
    runtime.panelTimer = setTimeout(() => {
      runtime.panelTimer = undefined;
      const text = bounded([...this.panelQueue.values()], 12);
      this.panelQueue.clear();
      if (this.ctx.cfg.notifyOnPanelChange) void this.emit(KJ_EVENTS.panel, text).catch((error) => this.log(error));
    }, 1000);
    runtime.panelTimer.unref();
  }

  private tickReminders() { void this.scanReminders().catch((error) => this.log(error)); }

  scanReminders(): Promise<void> {
    this.scanning ??= this.reminders().finally(() => { this.scanning = undefined; });
    return this.scanning;
  }

  private async reminders() {
    if (!this.host) return;
    const { date, time } = localClock(this.now(), this.ctx.timezone);
    if (date !== this.today) this.refresh();
    const configured = this.ctx.cfg.reminderTime;
    const reminderTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(configured) ? configured : KEEPSAKE_JOURNAL_DEFAULTS.reminderTime;
    if (time < reminderTime) return;
    const due: Array<{ key: string; text: string; id: string; revision: number }> = [];
    for (const card of this.cards) {
      if (card.archived) continue;
      const { date: occurrence, remaining, label, milestones } = card.timing;
      const add = (at: string, stage: string, textLabel: string) => {
        const key = [card.id, at, stage].join('/');
        if (this.store.snapshot.reminders[key]) return;
        due.push({ key, id: card.id, revision: card.revision, text: singleLine(card.title) + ' ' + at + ' ' + textLabel });
      };
      if (card.kind === 'countdown' && card.leadDays.includes(remaining)) add(occurrence, 'lead' + remaining, label);
      if (card.kind === 'event' && card.leadDays.includes(remaining)) {
        add(occurrence, 'event' + remaining, card.startTime ? card.startTime : label);
      }
      if (card.kind === 'recurring' && remaining === 0) add(occurrence, 'recurring', label);
      if (card.kind === 'anniversary') {
        if (card.date === date) add(date, 'day1', 'Day 1');
        for (const item of milestones) if (item.remaining === 0) add(item.date, item.stage, item.label);
      }
    }
    if (!due.length) return;
    const fresh = await this.store.transaction((draft) => {
      const items = due.filter((item) => !draft.reminders[item.key] && draft.moments[item.id]?.revision === item.revision);
      for (const item of items) draft.reminders[item.key] = date;
      const keepSince = addDays(date, -400);
      for (const [key, at] of Object.entries(draft.reminders)) if (at < keepSince) delete draft.reminders[key];
      return items;
    });
    if (fresh.length) await this.emit(KJ_EVENTS.reminder, fresh.map((item) => item.text).join('\n'));
  }

  private kickSync(runtime: Runtime) {
    if (!runtime.sync || runtime.syncKick || runtime.signal.signal.aborted) return;
    runtime.syncKick = setTimeout(() => {
      runtime.syncKick = undefined;
      if (this.syncing) void this.syncing.finally(() => this.kickSync(runtime));
      else void this.syncNow();
    }, 600);
    runtime.syncKick.unref();
  }

  async resolveConflict(conflictId: string, choice: 'keep_local' | 'keep_remote' | 'keep_both') {
    if (!this.host) throw new JournalError('拾光手账 World 当前未启动。', 503);
    if (!['keep_local', 'keep_remote', 'keep_both'].includes(choice)) {
      throw new JournalError('choice 须为 keep_local、keep_remote 或 keep_both。');
    }
    const resolved = await this.store.transaction((draft) =>
      applyConflictResolution(draft, conflictId, choice, this.now(), this.localDate()));
    const runtime = this.runtime;
    if (runtime?.sync && !runtime.signal.signal.aborted) {
      this.syncStatus = { ...this.syncStatus, mode: 'pending-sync' };
      this.kickSync(runtime);
    }
    return { resolved: resolved.id, choice, remainingConflicts: Object.keys(this.store.snapshot.sync.conflicts).length };
  }

  private fontErr(language: string): FontErrorFormatter {
    return (key, vars) => this.i18n.t(language, key, vars);
  }

  private syncNow(language = 'zh') {
    const runtime = this.runtime;
    const sync = runtime?.sync;
    if (!runtime?.syncConfig.enabled) {
      return Promise.resolve({ mode: 'local', conflicts: 0, conflictItems: [], message: this.i18n.t(language, 'sync.localMode') });
    }
    if (!sync || !this.host) return Promise.resolve(this.syncStatus);
    if (this.syncing) return this.syncing;
    this.syncStatus = { ...this.syncStatus, mode: 'syncing' };
    this.syncing = (async () => {
      try {
        const result = await sync.run(this.now());
        const awaitingEtag = Object.keys(this.store.snapshot.sync.writes).length > 0;
        this.syncStatus = {
          mode: awaitingEtag ? 'pending-sync' : result.conflicts > 0 ? 'conflict' : 'synced',
          lastAt: this.now().toISOString(),
          error: '',
          conflicts: result.conflicts,
        };
        if (awaitingEtag) this.kickSync(runtime);
        if (result.changes.length) await this.emit(KJ_EVENTS.caldav, bounded(result.changes, 20)).catch((error) => this.log(error));
        return { ...this.syncStatus, ...result };
      } catch (error) {
        this.syncStatus = { ...this.syncStatus, mode: 'pending-sync', error: errorText(error) };
        return this.syncStatus;
      }
    })().finally(() => { this.syncing = undefined; });
    return this.syncing;
  }

  private async emit(event: JournalEventSpec, text: string) {
    await this.host?.pushEvent(
      buildJournalEvent(event, this.id, this.ctx.timezone, this.now(), text),
      { trigger: event.trigger },
    );
  }

  private log(error: unknown) { this.host?.log.warn(`${this.id}: ` + errorText(error)); }

  private async access(language = 'zh') {
    const runtime = this.runtime;
    const address = runtime?.server?.address();
    const token = this.store.token;
    if (!address || typeof address === 'string' || !token) return { token, error: this.httpError, sync: this.syncStatus };
    const addresses = runtime?.bindAddress === '0.0.0.0'
      ? [...new Set(Object.values(networkInterfaces()).flatMap((interfaces) => (interfaces ?? [])
        .filter((info) => info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.'))
        .map((info) => info.address)))] : [];
    const base = 'http://' + (addresses[0] ?? '127.0.0.1') + ':' + address.port;
    const safeLang = isLanguage(language) ? language : 'zh';
    const langQuery = baseLanguage(safeLang) === 'zh' ? '' : '&lang=' + encodeURIComponent(safeLang);
    const url = base + '/?token=' + token + langQuery;
    if (this.accessQr?.url !== url) {
      this.accessQr = {
        url,
        data: QRCode.toDataURL(url, { margin: 2, width: 220, color: { dark: '#3B2630', light: '#FFFDFC' } }),
      };
    }
    return {
      token,
      url,
      qr: await this.accessQr.data,
      ics: base + '/calendar.ics?token=' + token + langQuery,
      timetableIcs: base + '/timetable.ics?token=' + token + langQuery,
      lan: addresses.length > 0,
      sync: this.syncStatus,
      urls: addresses.slice(1).map((ip) => 'http://' + ip + ':' + address.port + '/?token=' + token + langQuery),
    };
  }

  private async panel(method: string, args: unknown[], language: string) {
    switch (method) {
      case 'access': return this.access(language);
      case 'state': {
        if (this.runtime) this.rebindTodoFileWatcher(this.runtime);
        await this.syncTodoFile(false);
        const reqLang = typeof args[0] === 'string' ? args[0] : language;
        return this.journalForHost(reqLang);
      }
      case 'calendar': return this.calendarMonth(Number(args[0]), Number(args[1]), language);
      case 'sync_status': return this.syncStatus;
      case 'mutate':
        if (!this.host) throw new JournalError(this.i18n.t(language, 'err.notStarted'), 503);
        return this.execute(String(args[0]), dictionary(args[1]), 'panel');
      case 'resolve_conflict':
        if (!this.host) throw new JournalError(this.i18n.t(language, 'err.notStarted'), 503);
        return this.resolveConflict(String(args[0]), String(args[1]) as 'keep_local' | 'keep_remote' | 'keep_both');
      case 'refresh_holidays': return this.refreshHolidays(args[0] === undefined ? undefined : Number(args[0]));
      case 'sync_todo_file': {
        if (this.runtime) this.rebindTodoFileWatcher(this.runtime);
        await this.syncTodoFile(true);
        const reqLang = typeof args[0] === 'string' ? args[0] : language;
        return this.journalForHost(reqLang);
      }
      case 'reset_token':
        if (!this.host) throw new JournalError(this.i18n.t(language, 'err.notStarted'), 503);
        await this.store.resetToken();
        return this.access(language);
      case 'sync_now': return this.syncNow(language);
      case 'test_caldav': {
        const cfg = { ...KEEPSAKE_JOURNAL_DEFAULTS.caldav, ...this.ctx.cfg.caldav };
        const password = this.ctx.secret(CALDAV_PASSWORD);
        const signal = this.runtime?.signal.signal ?? AbortSignal.timeout(30_000);
        try { return { calendars: await this.createBackend(cfg, password, signal).calendars() }; }
        catch (error) { throw new JournalError(errorText(error)); }
      }
      case 'save_password': {
        if (typeof args[0] !== 'string' || !args[0] || /\s/.test(args[0])) {
          throw new JournalError(this.i18n.t(language, 'err.invalidPassword'));
        }
        this.ctx.storeSecret(CALDAV_PASSWORD, args[0]);
        return { saved: true };
      }
      case 'select_calendar': {
        if (typeof args[0] !== 'string') throw new JournalError(this.i18n.t(language, 'err.selectCalendar'));
        this.ctx.persist({ caldav: { calendarUrl: collectionUrl(args[0]) } });
        return { saved: true };
      }
      case 'caldav_policy': {
        const patch = dictionary(args[0]);
        const current = this.caldavPolicy();
        const next = {
          direction: (patch.direction === 'push_only' || patch.direction === 'pull_only' || patch.direction === 'two_way')
            ? patch.direction
            : current.direction,
          allowRemoteDelete: typeof patch.allowRemoteDelete === 'boolean' ? patch.allowRemoteDelete : current.allowRemoteDelete,
          allowLocalDelete: typeof patch.allowLocalDelete === 'boolean' ? patch.allowLocalDelete : current.allowLocalDelete,
        };
        this.ctx.cfg.caldav = { ...KEEPSAKE_JOURNAL_DEFAULTS.caldav, ...this.ctx.cfg.caldav, ...next };
        this.ctx.persist({ caldav: next });
        return { saved: true, policy: next };
      }
      case 'cover_image': {
        const asset = await this.readCoverImage();
        if (!asset) throw new JournalError(this.i18n.t(language, 'err.noCustomCover'), 404);
        return { $binary: { mime: asset.mime, base64: asset.data.toString('base64') } };
      }
      case 'cover_position': {
        const patch = dictionary(args[0]);
        const next = normalizeCoverPosition(patch, this.coverPosition());
        this.ctx.cfg.coverPosition = next;
        this.ctx.persist({ coverPosition: next });
        return { saved: true, pos: next };
      }
      case 'cover_clear': {
        const resetPos = { ...KEEPSAKE_JOURNAL_DEFAULTS.coverPosition };
        this.ctx.cfg.coverImagePath = '';
        this.ctx.cfg.coverPosition = resetPos;
        this.ctx.persist({ coverImagePath: '', coverPosition: resetPos });
        const assetsDir = join(this.store.directory, 'assets');
        for (const ext of Object.keys(COVER_MIME)) {
          const dropIn = join(assetsDir, 'cover' + ext);
          if (existsSync(dropIn)) {
            await unlink(dropIn).catch(() => undefined);
          }
        }
        return { cleared: true, pos: resetPos };
      }
      case 'ui_prefs': {
        const patch = dictionary(args[0]);
        const nextGrid = typeof patch.timetableGridLines === 'boolean'
          ? patch.timetableGridLines
          : this.ctx.cfg.timetableGridLines !== false;
        this.ctx.cfg.timetableGridLines = nextGrid;
        this.ctx.persist({ timetableGridLines: nextGrid });
        return { saved: true, uiPrefs: { timetableGridLines: nextGrid } };
      }
      case 'font_catalog': {
        const mode = args[0];
        const fCfg = this.fontConfig();
        const signal = this.runtime?.signal.signal;
        let catalog = await this.fonts.loadDiskCatalog();
        if (mode === true || (!catalog && mode === 'auto')) {
          catalog = await this.fonts.refreshCatalog(fCfg.r2CatalogUrl, signal, this.fontErr(language));
        }
        return {
          catalog,
          cachedShas: [...this.fonts.cachedShas()],
          stats: this.fonts.cacheStats(),
          font: this.fontSummary(false),
        };
      }
      case 'font_apply': {
        const patch = dictionary(args[0]);
        const current = this.fontConfig();
        const next: FontConfig = {
          enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
          source: patch.source === 'local' ? 'local' : patch.source === 'r2' ? 'r2' : current.source,
          scope: 'all',
          scale: patch.scale !== undefined ? clampFontScale(patch.scale, current.scale) : current.scale,
          r2CatalogUrl: typeof patch.r2CatalogUrl === 'string' && patch.r2CatalogUrl.trim()
            ? patch.r2CatalogUrl.trim()
            : current.r2CatalogUrl,
          r2FontId: typeof patch.r2FontId === 'string' ? patch.r2FontId.trim() : current.r2FontId,
          localPath: typeof patch.localPath === 'string' ? patch.localPath.trim() : current.localPath,
        };
        const sourceFieldsChanged =
          patch.enabled !== undefined ||
          patch.source !== undefined ||
          patch.r2CatalogUrl !== undefined ||
          patch.r2FontId !== undefined ||
          patch.localPath !== undefined;
        const signal = this.runtime?.signal.signal;
        let ready = false;
        let warning = '';

        if (next.enabled) {
          if (!sourceFieldsChanged) {
            ready = this.fonts.peekReadyFont(next).ready;
          } else if (next.source === 'r2') {
            const errFmt = this.fontErr(language);
            const catalog = (await this.fonts.loadDiskCatalog()) ?? (await this.fonts.refreshCatalog(next.r2CatalogUrl, signal, errFmt));
            const entry = this.fonts.pickEntry(catalog, next.r2FontId);
            next.r2FontId = entry.id;
            await this.fonts.ensureR2Font(entry, signal, errFmt);
            ready = true;
          } else {
            const local = await this.fonts.resolveLocalFont(next.localPath);
            ready = Boolean(local);
            if (!ready) warning = this.i18n.t(language, 'err.localFontMissing');
          }
        }

        this.ctx.cfg.font = next;
        this.ctx.persist({ font: next });
        return {
          saved: true,
          ready,
          warning,
          font: this.fontSummary(false),
          cachedShas: [...this.fonts.cachedShas()],
        };
      }
      case 'font_file': {
        const file = await this.fonts.resolveReadyFontFile(this.fontConfig());
        if (!file) throw new JournalError(this.i18n.t(language, 'err.fontNotReady'), 404);
        return {
          $file: {
            mime: file.mime,
            path: file.path,
            bytes: file.bytes,
            sha256: file.sha256,
          },
        };
      }
      case 'font_clear_cache': {
        const cleared = await this.fonts.clearCache();
        return { cleared: cleared.count, bytes: cleared.bytes, font: this.fontSummary(false) };
      }
      default: throw new JournalError(this.i18n.t(language, 'err.unknownMethod'), 404);
    }
  }

  webUi(language = 'zh'): WorldWebUiDecl {
    const dict = this.i18n.resolve(language);
    const local = this.syncStatus.mode === 'local';
    const syncLamp = local || !this.host
      ? 'offline'
      : (this.syncStatus.error || this.syncStatus.conflicts > 0)
        ? 'error'
        : this.syncStatus.mode === 'synced'
          ? 'online'
          : 'loading';
    const syncHint = this.syncStatus.conflicts > 0
      ? formatMessage(dict['sync.hint.conflict'], { count: this.syncStatus.conflicts })
      : this.syncStatus.error;

    return {
      label: dict['world.label'],
      config: [kjConfigGroup(language, this.ctx.dataDir)],
      lamps: [
        {
          label: dict['lamp.server'],
          state: this.httpError ? 'error' : this.runtime?.server?.listening ? 'online' :
            this.starting && this.runtime?.port ? 'loading' : 'offline',
          hint: this.httpError,
        },
        { label: dict['lamp.sync'], state: syncLamp, hint: syncHint },
      ],
      badges: [
        { label: dict['badge.openTodos'], value: this.pendingTodos },
        { label: dict['badge.courses'], value: this.activeCourses.length },
        { label: dict['badge.upcomingAnniversaries'], value: this.upcomingAnniversaries },
        {
          label: dict['badge.sync'],
          value: this.syncStatus.conflicts > 0
            ? formatMessage(dict['badge.conflict'], { count: this.syncStatus.conflicts })
            : (this.syncStatus.mode === 'pending-sync'
              ? dict['badge.syncMode.pending']
              : this.syncStatus.mode === 'synced'
                ? dict['badge.syncMode.synced']
                : this.syncStatus.mode === 'syncing'
                  ? dict['badge.syncMode.syncing']
                  : this.syncStatus.mode === 'conflict'
                    ? dict['badge.syncMode.conflict']
                    : dict['badge.syncMode.local']),
        },
      ],
      panels: [{
        id: 'journal',
        title: dict['panel.title'],
        description: dict['panel.desc'],
        getMethods: ['state', 'calendar', 'access', 'sync_status', 'cover_image', 'font_catalog', 'font_file'],
      }],
      invoke: async (panel, method, args) => {
        if (panel !== 'journal') throw new JournalError(dict['err.unknownPanel'], 404);
        return this.panel(method, args, language);
      },
      promptDocs: [{
        key: `worlds.${WORLD_ID}.envPrompt`,
        title: dict['prompt.title'],
        description: dict['prompt.desc'],
        path: ENV_PROMPT_FILE,
        role: 'envPrompt',
        vars: [
          { name: 'keepsake_journal.today', description: dict['prompt.var.today'] },
          { name: 'keepsake_journal.countdowns', description: dict['prompt.var.countdowns'] },
          { name: 'keepsake_journal.milestones', description: dict['prompt.var.milestones'] },
          { name: 'keepsake_journal.todos', description: dict['prompt.var.todos'] },
          { name: 'keepsake_journal.timetable', description: dict['prompt.var.timetable'] },
        ],
      }],
      storage: [
        {
          key: 'keepsake-journal-data',
          label: dict['storage.data.label'],
          kind: 'disk',
          danger: true,
          location: join(this.store.directory, 'store.json'),
          note: dict['storage.data.note'],
          stat: () => formatMessage(dict['storage.data.stat'], {
            cards: this.cards.length,
            todos: this.todos.length,
            fileTodos: this.fileTodos.length,
            courses: this.activeCourses.length,
          }),
          clear: async () => {
            if (!this.host) throw new JournalError(dict['err.notStarted'], 503);
            await this.syncing;
            await this.store.transaction((draft) => Object.assign(draft, emptyState()));
            this.lastFileSig = '';
            return dict['storage.data.cleared'];
          },
        },
        {
          key: 'keepsake-journal-holidays',
          label: dict['storage.holidays.label'],
          kind: 'disk',
          location: join(this.store.directory, 'holidays-*.json'),
          note: dict['storage.holidays.note'],
          stat: () => {
            const years = this.holidays.diskYears();
            return years.length
              ? formatMessage(dict['storage.holidays.stat'], { count: years.length, years: years.join(', ') })
              : dict['storage.holidays.empty'];
          },
          clear: async () => {
            const removed = await this.holidays.clearCache();
            this.refresh();
            return removed > 0
              ? formatMessage(dict['storage.holidays.cleared'], { count: removed })
              : dict['storage.holidays.nothing'];
          },
        },
        {
          key: 'keepsake-journal-fonts',
          label: dict['storage.fonts.label'],
          kind: 'disk',
          location: this.fonts.cacheDir,
          note: dict['storage.fonts.note'],
          stat: () => {
            const s = this.fonts.cacheStats();
            return s.count > 0
              ? formatMessage(dict['storage.fonts.stat'], { count: s.count, mb: (s.totalBytes / (1024 * 1024)).toFixed(1) })
              : dict['storage.fonts.empty'];
          },
          clear: async () => {
            const res = await this.fonts.clearCache();
            return res.count > 0
              ? formatMessage(dict['storage.fonts.cleared'], { count: res.count })
              : dict['storage.fonts.nothing'];
          },
        },
        {
          key: 'keepsake-journal-auth',
          label: dict['storage.auth.label'],
          kind: 'disk',
          location: join(this.store.directory, 'auth.json'),
          stat: () => this.store.token ? dict['storage.auth.ready'] : dict['storage.auth.empty'],
          clear: async () => {
            if (!this.host) throw new JournalError(dict['err.notStarted'], 503);
            await this.store.resetToken();
            return dict['storage.auth.cleared'];
          },
        },
      ],
    };
  }
}
