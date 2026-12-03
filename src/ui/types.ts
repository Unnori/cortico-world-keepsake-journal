import type {
  CalendarDayMeta, CivilDate, Course, FileTodoEntry, Moment, SyncConflict, TermConfig,
  TimetableOverride, Todo,
} from '../model.ts';
import type { HolidayStatus } from '../holidays.ts';
import type { momentViews } from '../store.ts';
import type { ResolvedDaySchedule, TermDateStatus } from '../timetable.ts';
import type { TodoFileSyncSummary } from '../todo-file.ts';

export type MomentCardView = ReturnType<typeof momentViews>[number];

export interface SyncStatusView {
  mode: string;
  lastAt: string;
  error: string;
  conflicts: number;
}

export interface AccessInfo {
  token: string;
  url?: string;
  qr?: string;
  ics?: string;
  timetableIcs?: string;
  lan?: boolean;
  urls?: string[];
  error?: string;
}

export interface TimetableSnapshot {
  term: TermConfig | null;
  termStatus: TermDateStatus;
  courses: Course[];
  overrides: TimetableOverride[];
  todaySchedule: ResolvedDaySchedule;
  tomorrowEarly: {
    earlyCutoff: string;
    earlyClasses: ResolvedDaySchedule['items'];
    firstClass?: ResolvedDaySchedule['items'][number];
    totalClasses: number;
  };
}

export interface CoverPosition {
  x: number;
  y: number;
  zoom: number;
}

export interface UiPrefsSnapshot {
  timetableGridLines: boolean;
}

export interface FontSnapshot {
  enabled: boolean;
  source: 'r2' | 'local';
  scope: 'display' | 'all';
  scale: number;
  r2CatalogUrl: string;
  r2FontId: string;
  localPath: string;
  localDropInName: string;
  ready: boolean;
  activeLabel: string;
  rev: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
  cachedCount: number;
  cachedBytes: number;
}

export interface RemoteFontCatalogItem {
  id: string;
  name: string;
  label: string;
  url: string;
  sha256: string;
  bytes: number;
  license: string;
  source: string;
  licenseUrl: string;
}

export interface FontCatalogResponse {
  catalog: {
    schemaVersion: number;
    baseUrl: string;
    defaultFontId: string;
    revision: string;
    fonts: RemoteFontCatalogItem[];
    fetchedAt?: string;
  } | null;
  cachedShas: string[];
  stats: { count: number; totalBytes: number };
  font: FontSnapshot;
}

export interface FontApplyPatch {
  enabled?: boolean;
  source?: 'r2' | 'local';
  scope?: 'display' | 'all';
  scale?: number;
  r2FontId?: string;
  r2CatalogUrl?: string;
  localPath?: string;
}

export type CalDavDirection = 'push_only' | 'pull_only' | 'two_way';

export interface CalDavPolicySnapshot {
  direction: CalDavDirection;
  allowRemoteDelete: boolean;
  allowLocalDelete: boolean;
}

export interface JournalSnapshot {
  today: CivilDate;
  lunar: string;
  todayMeta: CalendarDayMeta;
  moments: MomentCardView[];
  todos: Todo[];
  fileTodos: FileTodoEntry[];
  conflicts: SyncConflict[];
  sync: SyncStatusView;
  holidays: HolidayStatus;
  todoFile: TodoFileSyncSummary;
  cover?: {
    hasCustom: boolean;
    path: string;
    rev: string;
    pos: CoverPosition;
  };
  font?: FontSnapshot;
  uiPrefs?: UiPrefsSnapshot;
  timetable: TimetableSnapshot;
  localeOverlay?: Record<string, string>;
  caldavConfigured: boolean;
  caldavPolicy?: CalDavPolicySnapshot;
  caldavSummary?: {
    enabled: boolean;
    serverUrl: string;
    username: string;
    calendarUrl: string;
    direction: CalDavDirection;
    allowRemoteDelete: boolean;
    allowLocalDelete: boolean;
  };
}

export interface CalendarMonthPayload {
  year: number;
  month: number;
  today: CivilDate;
  days: CalendarDayMeta[];
  holidays: HolidayStatus;
}

export interface JournalAdapter {
  readonly mode: 'host' | 'mobile';
  readonly language: string;
  readonly signal: AbortSignal;
  getTheme(): 'light' | 'dark';
  setTheme(theme: 'light' | 'dark'): void;
  onHostThemeChange?(cb: (theme: 'light' | 'dark') => void): void;
  getMemo<T>(key: string, fallback: T): T;
  setMemo(key: string, value: unknown): void;
  loadCoverUrl(rev: string): Promise<string | null>;
  loadFontBuffer(rev: string): Promise<ArrayBuffer | null>;
  getState(): Promise<JournalSnapshot>;
  getCalendar(year: number, month: number): Promise<CalendarMonthPayload>;
  mutate(method: string, args: Record<string, unknown>): Promise<unknown>;
  syncNow(): Promise<SyncStatusView & { direction?: CalDavDirection; pulled?: number; pushed?: number; conflicts?: number; message?: string }>;
  refreshHolidays(year?: number): Promise<HolidayStatus>;
  resolveConflict(id: string, choice: 'keep_local' | 'keep_remote' | 'keep_both'): Promise<unknown>;
  toast(message: string, tone?: 'ok' | 'bad'): void;
  confirm(title: string, body: string, danger?: boolean): Promise<boolean>;
  copyText(text: string, okMessage?: string): Promise<void>;
  scheduleRefresh(fn: () => void, ms: number): void;
  // Host-only privileged capabilities (present only inside Cortico WebUI, never on cleartext LAN HTTP)
  admin?: {
    getAccess(): Promise<AccessInfo>;
    resetToken(): Promise<AccessInfo>;
    pickTodoFile(): Promise<string | null>;
    saveTodoFileConfig(values: { path?: string; writeBack?: boolean }): Promise<void>;
    syncTodoFileNow(): Promise<JournalSnapshot>;
    pickCoverImage(): Promise<string | null>;
    saveCoverImageConfig(path: string): Promise<void>;
    clearCoverImage(): Promise<{ cleared: boolean; pos: CoverPosition }>;
    saveCoverPosition(pos: Partial<CoverPosition>): Promise<{ saved: boolean; pos: CoverPosition }>;
    saveUiPrefs(patch: Partial<UiPrefsSnapshot>): Promise<{ saved: boolean; uiPrefs: UiPrefsSnapshot }>;
    getFontCatalog(mode?: boolean | 'auto'): Promise<FontCatalogResponse>;
    applyFontConfig(patch: FontApplyPatch): Promise<{ saved: boolean; ready: boolean; warning?: string; font: FontSnapshot; cachedShas: string[] }>;
    clearFontCache(): Promise<{ cleared: number; bytes: number; font: FontSnapshot }>;
    pickFontFile(): Promise<string | null>;
    saveCaldavPassword(password: string): Promise<void>;
    saveCaldavPolicy(patch: Partial<CalDavPolicySnapshot>): Promise<{ saved: boolean; policy: CalDavPolicySnapshot }>;
    testCaldav(): Promise<{ calendars: Array<{ url: string; name: string }> }>;
    selectCalendar(calendarUrl: string): Promise<void>;
  };
}

export type MomentEditTarget = Moment | undefined;
export type TodoEditTarget = Todo | FileTodoEntry | undefined;
