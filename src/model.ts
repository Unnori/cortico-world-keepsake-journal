export const momentKinds = ['countdown', 'anniversary', 'recurring', 'event'] as const;
export const momentStickers = ['cake', 'heart', 'hourglass', 'exam', 'travel', 'coffee', 'gift', 'music', 'health', 'star'] as const;
export const frequencies = ['monthly', 'quarterly', 'yearly', 'lunar-yearly', 'lunar-monthly'] as const;
export const priorities = ['high', 'normal', 'low'] as const;
export const todoRepeatUnits = ['daily', 'weekly', 'monthly'] as const;
export const todoRepeatAnchors = ['due', 'completed'] as const;
// I6 Override (User-requested timetable palette expansion):
// Expanded from Unnori's 5-tone baseline to 12 curated high-contrast Morandi stationery tones
// so dense 10-20 course university schedules avoid adjacent color collisions in both light and dark modes.
export const timetableTones = [
  'lavender', 'sakura', 'mint', 'sky', 'amber',
  'coral', 'teal', 'cobalt', 'orchid', 'lime', 'berry', 'slate',
] as const;
export const overrideKinds = ['cancel', 'modify', 'extra', 'day_swap'] as const;

export type MomentKind = typeof momentKinds[number];
export type MomentSticker = typeof momentStickers[number];
export type Frequency = typeof frequencies[number];
export type Priority = typeof priorities[number];
export type TodoRepeatUnit = typeof todoRepeatUnits[number];
export type TodoRepeatAnchor = typeof todoRepeatAnchors[number];
export type TimetableTone = typeof timetableTones[number];
export type OverrideKind = typeof overrideKinds[number];
export type CivilDate = string;
export type LocalTime = string; // HH:mm
export const lunarUid = (id: string, date: CivilDate) => 'kj-l-' + id + '-' + date + '@keepsake-journal';

export interface LunarAnchor {
  month: number;
  day: number;
  leap: boolean;
}

export interface RecordBase {
  id: string;
  title: string;
  note: string;
  updatedAt: string;
  revision: number;
}

export interface Moment extends RecordBase {
  kind: MomentKind;
  date: CivilDate;
  startTime?: LocalTime;
  endTime?: LocalTime;
  frequency?: Frequency;
  lunar?: LunarAnchor;
  anchorDay: number;
  leadDays: number[];
  /** Optional user-defined milestone day counts (e.g. [100, 365, 520]). Omitted/empty disables milestones. */
  milestoneDays?: number[];
  /** True when this card represents a birthday (title holds the honoree's nickname). */
  isBirthday?: boolean;
  /** Optional 4-digit birth year (1900..2100); when omitted, age & elapsed-life stats stay hidden. */
  birthYear?: number;
  pinned: boolean;
  tag: string;
  /** Optional user-selected UI stationery sticker; ignored by model prompt to save tokens. */
  icon?: MomentSticker;
  archived: boolean;
}

export interface TodoRepeat {
  unit: TodoRepeatUnit;
  /** Positive integer interval (daily 1..365, weekly 1..52, monthly 1..24). */
  interval: number;
  /** 'due' advances from scheduled dueDate; 'completed' advances from completion local date. */
  anchor: TodoRepeatAnchor;
  /** Preserved day-of-month (1..31) for monthly schedules to prevent month-end drift. */
  anchorDay?: number;
}

export interface TodoCompletionEntry {
  at: string;
  cycleDue?: CivilDate;
  note?: string;
}

export interface Todo extends RecordBase {
  priority: Priority;
  dueDate?: CivilDate;
  done: boolean;
  doneAt?: string;
  linkedMomentId?: string;
  linkedCourseId?: string;
  repeat?: TodoRepeat;
  completedCount?: number;
  history?: TodoCompletionEntry[];
}

export type FileTodoStatus = 'active' | 'removed_from_file';

export interface FileTodoEntry {
  id: string;
  sourcePath: string;
  section: string;
  sectionDate?: CivilDate;
  title: string;
  detail: string;
  rawText: string;
  fingerprint: string;
  done: boolean;
  doneAt?: string;
  fileChecked: boolean;
  status: FileTodoStatus;
  removedAt?: string;
  priority: Priority;
  dueDate?: CivilDate;
  linkedMomentId?: string;
  linkedCourseId?: string;
  lineIndex: number;
  updatedAt: string;
}

export interface TimeSlot {
  index: number; // 1..20
  startTime: LocalTime;
  endTime: LocalTime;
  label?: string;
}

export interface ScheduleProfile {
  id: string;
  name: string;
  slots: TimeSlot[];
}

export interface TermConfig {
  name: string;
  /** Monday of Week 1 (YYYY-MM-DD). */
  startDate: CivilDate;
  totalWeeks: number;
  activeProfileId: string;
  profiles: Record<string, ScheduleProfile>;
  /** Local HH:mm threshold used to detect morning early classes ("早八"). */
  earlyClassCutoff: LocalTime;
  /** True once custom slots or built-in defaults have been explicitly confirmed. */
  slotsConfirmed?: boolean;
  updatedAt: string;
}

export interface CourseSession {
  id: string;
  /** ISO weekday: 1 = Monday .. 7 = Sunday. */
  dayOfWeek: number;
  /** Explicit discrete 1-based week numbers (e.g. [1,2,3,5,8,11]). */
  weeks: number[];
  startSlot?: number;
  endSlot?: number;
  /** Absolute time fallback for non-standard labs or lectures. */
  startTime?: LocalTime;
  endTime?: LocalTime;
  location: string;
  teacher?: string;
  note?: string;
}

export interface Course extends RecordBase {
  teacher: string;
  color: TimetableTone;
  credits?: number;
  archived: boolean;
  sessions: CourseSession[];
}

export interface TimetableOverride {
  id: string;
  date: CivilDate;
  kind: OverrideKind;
  courseId?: string;
  sessionId?: string;
  title?: string;
  location?: string;
  teacher?: string;
  startSlot?: number;
  endSlot?: number;
  startTime?: LocalTime;
  endTime?: LocalTime;
  color?: TimetableTone;
  /** For day_swap: follow another weekday (1..7) on this date. */
  followDayOfWeek?: number;
  /** For day_swap: optional target week number (defaults to this date's week). */
  followWeek?: number;
  note: string;
  updatedAt: string;
  revision: number;
}

export interface TimetableState {
  term: TermConfig | null;
  courses: Record<string, Course>;
  overrides: Record<string, TimetableOverride>;
}

export interface CalendarLink {
  id: string;
  uid: string;
  url: string;
  etag: string;
  fingerprint: string;
  /** Imported events keep their original UID when the corresponding local card is edited. */
  owned: boolean;
  body?: string;
  expanded?: boolean;
  date?: CivilDate;
  /** Preserves one-sided deletions without resurrecting records when delete-sync locks are off. */
  detached?: 'local_deleted' | 'remote_deleted';
}

export interface ConflictSnapshot {
  title: string;
  date: CivilDate;
  startTime?: LocalTime;
  endTime?: LocalTime;
  note: string;
}

export interface SyncConflict {
  id: string;
  url: string;
  etag: string;
  recordId: string;
  recordType: 'moment' | 'todo';
  kind: 'edit' | 'remote_delete';
  detectedAt: string;
  local: ConflictSnapshot;
  remote?: ConflictSnapshot & { uid: string; rawBody: string };
}

export interface SyncState {
  target: string;
  ctag: string;
  links: Record<string, CalendarLink>;
  /** Conditional PUT/DELETE intents also survive a lost HTTP response. */
  writes: Record<string, { id: string; uid: string; body: string | null; fingerprint: string; expanded?: boolean; date?: CivilDate }>;
  conflicts: Record<string, SyncConflict>;
}

export interface JournalState {
  version: 3;
  moments: Record<string, Moment>;
  todos: Record<string, Todo>;
  fileTodos: Record<string, FileTodoEntry>;
  reminders: Record<string, CivilDate>;
  sync: SyncState;
  hiddenRemote: string[];
  timetable: TimetableState;
}

export interface HolidayDay {
  date: CivilDate;
  name: string;
  isOffDay: boolean;
}

export interface CalendarDayMeta {
  date: CivilDate;
  lunarDay: string;
  lunarFull: string;
  jieQi?: string;
  festivals: string[];
  holiday?: { name: string; kind: 'off' | 'work' };
  badge: string;
  badgeTone: 'holiday' | 'festival' | 'solar-term' | 'lunar';
}

export function defaultTimetableProfiles(): Record<string, ScheduleProfile> {
  return {
    summer: {
      id: 'summer',
      name: '夏令时作息',
      slots: [
        { index: 1, startTime: '08:00', endTime: '08:45' },
        { index: 2, startTime: '08:55', endTime: '09:40' },
        { index: 3, startTime: '10:00', endTime: '10:45' },
        { index: 4, startTime: '10:55', endTime: '11:40' },
        { index: 5, startTime: '14:30', endTime: '15:15' },
        { index: 6, startTime: '15:25', endTime: '16:10' },
        { index: 7, startTime: '16:30', endTime: '17:15' },
        { index: 8, startTime: '17:25', endTime: '18:10' },
        { index: 9, startTime: '19:30', endTime: '20:15' },
        { index: 10, startTime: '20:25', endTime: '21:10' },
        { index: 11, startTime: '21:20', endTime: '22:05' },
        { index: 12, startTime: '22:15', endTime: '23:00' },
      ],
    },
    winter: {
      id: 'winter',
      name: '冬令时作息',
      slots: [
        { index: 1, startTime: '08:00', endTime: '08:45' },
        { index: 2, startTime: '08:55', endTime: '09:40' },
        { index: 3, startTime: '10:00', endTime: '10:45' },
        { index: 4, startTime: '10:55', endTime: '11:40' },
        { index: 5, startTime: '14:00', endTime: '14:45' },
        { index: 6, startTime: '14:55', endTime: '15:40' },
        { index: 7, startTime: '16:00', endTime: '16:45' },
        { index: 8, startTime: '16:55', endTime: '17:40' },
        { index: 9, startTime: '19:00', endTime: '19:45' },
        { index: 10, startTime: '19:55', endTime: '20:40' },
        { index: 11, startTime: '20:50', endTime: '21:35' },
        { index: 12, startTime: '21:45', endTime: '22:30' },
      ],
    },
  };
}

export function emptyTimetable(): TimetableState {
  return {
    term: null,
    courses: {},
    overrides: {},
  };
}

export function emptyState(): JournalState {
  return {
    version: 3,
    moments: {},
    todos: {},
    fileTodos: {},
    reminders: {},
    sync: { target: '', ctag: '', links: {}, writes: {}, conflicts: {} },
    hiddenRemote: [],
    timetable: emptyTimetable(),
  };
}

export class JournalError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function dictionary(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new JournalError('参数须为 JSON 对象。');
  return value as Record<string, unknown>;
}
