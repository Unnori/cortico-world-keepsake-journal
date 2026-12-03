import { randomUUID } from 'node:crypto';
import { addDays, daysBetween, isCivilDate, isLocalTime, weekdayIndex } from './date-calc.ts';
import {
  defaultTimetableProfiles, dictionary, JournalError, overrideKinds, timetableTones,
} from './model.ts';
import type {
  CivilDate, Course, CourseSession, JournalState, LocalTime, OverrideKind, ScheduleProfile,
  TermConfig, TimeSlot, TimetableOverride, TimetableState, TimetableTone,
} from './model.ts';

const ISO_WEEKDAYS_ZH = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

/**
 * Golden-angle maximally separated hue order across all 12 curated tones so consecutive
 * courses never land on visually adjacent hues.
 */
export const SMART_TONE_ORDER: readonly TimetableTone[] = [
  'lavender', 'coral', 'teal', 'amber', 'cobalt', 'sakura',
  'lime', 'orchid', 'sky', 'berry', 'mint', 'slate',
];

export function isoWeekday(date: CivilDate): number {
  const dow = weekdayIndex(date);
  return dow === 0 ? 7 : dow;
}

export function isoWeekdayZh(dayOfWeek: number): string {
  return ISO_WEEKDAYS_ZH[dayOfWeek] ?? `周${dayOfWeek}`;
}

export function mondayOfWeek(date: CivilDate): CivilDate {
  return addDays(date, -(isoWeekday(date) - 1));
}

export interface TermDateStatus {
  status: 'unconfigured' | 'before_term' | 'in_term' | 'after_term';
  week: number | null;
  totalWeeks: number;
  daysUntilStart: number | null;
}

export function termStatusForDate(term: TermConfig | null, date: CivilDate): TermDateStatus {
  if (!term) return { status: 'unconfigured', week: null, totalWeeks: 0, daysUntilStart: null };
  const diff = daysBetween(term.startDate, date);
  if (diff < 0) return { status: 'before_term', week: null, totalWeeks: term.totalWeeks, daysUntilStart: -diff };
  const week = Math.floor(diff / 7) + 1;
  if (week > term.totalWeeks) return { status: 'after_term', week: null, totalWeeks: term.totalWeeks, daysUntilStart: null };
  return { status: 'in_term', week, totalWeeks: term.totalWeeks, daysUntilStart: 0 };
}

export function weekDates(term: TermConfig, week: number): CivilDate[] {
  const start = addDays(term.startDate, (week - 1) * 7);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function getActiveProfile(term: TermConfig | null): ScheduleProfile {
  const defaults = defaultTimetableProfiles();
  if (!term) return defaults.summer;
  return term.profiles[term.activeProfileId] ?? Object.values(term.profiles)[0] ?? defaults.summer;
}

export function formatWeeksCompact(weeks: readonly number[]): string {
  if (!weeks.length) return '';
  const sorted = [...new Set(weeks)].sort((a, b) => a - b);
  if (sorted.length >= 3) {
    const allOdd = sorted.every((w) => w % 2 === 1);
    const allEven = sorted.every((w) => w % 2 === 0);
    if ((allOdd || allEven) && sorted.every((w, i) => i === 0 || w - sorted[i - 1] === 2)) {
      return `${sorted[0]}-${sorted[sorted.length - 1]}周(${allOdd ? '单' : '双'})`;
    }
  }
  const ranges: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i];
    } else {
      ranges.push(start === prev ? String(start) : `${start}-${prev}`);
      start = prev = sorted[i];
    }
  }
  ranges.push(start === prev ? String(start) : `${start}-${prev}`);
  return ranges.join(',') + '周';
}

/**
 * Parses either an explicit discrete `number[]` or a compact week expression string
 * (e.g. "1-16", "1-16单", "2-16双", "1-3,5,8,11", "1-8,10-16(双)") into a sorted unique `number[]`.
 */
export function parseWeeksInput(raw: unknown, maxWeeks = 30): number[] {
  const cap = Math.max(30, maxWeeks);
  if (Array.isArray(raw)) {
    if (raw.length === 0 || raw.length > 30) {
      throw new JournalError('weeks 须包含 1–30 个周次整数，若原课表缺少周次请先向用户核对。');
    }
    return [...new Set(raw.map((w) => cleanInt(w, 'weeks[]', 1, cap)))].sort((a, b) => a - b);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) throw new JournalError('周次不能为空；若原课表未标注起止周或单双周，请先向用户核对。');
    const out = new Set<number>();
    const tokens = trimmed.split(/[,，、;；]+/).map((s) => s.trim()).filter(Boolean);
    if (!tokens.length) throw new JournalError(`周次格式无法解析："${trimmed}"。`);
    for (const token of tokens) {
      const m = /^第?(\d{1,2})(?:\s*[-–~至]\s*(\d{1,2}))?\s*(?:周)?\s*(?:\(?\s*(单|双|odd|even)\s*周?\s*\)?)?\s*周?$/i.exec(token);
      if (!m) {
        throw new JournalError(`周次格式无法解析："${token}"，请使用如 "1-16"、"1-16单"、"2-16双"、"1-3,5,8,11" 或整数数组。`);
      }
      const from = Number(m[1]);
      const to = m[2] ? Number(m[2]) : from;
      if (from < 1 || to < from || to > cap) {
        throw new JournalError(`周次范围越界："${token}"（有效范围 1–${cap}）。`);
      }
      const parity = m[3]?.toLowerCase();
      for (let w = from; w <= to; w++) {
        if ((parity === '单' || parity === 'odd') && w % 2 === 0) continue;
        if ((parity === '双' || parity === 'even') && w % 2 === 1) continue;
        out.add(w);
      }
    }
    if (!out.size) throw new JournalError(`周次表达式 "${trimmed}" 未匹配到任何有效周次。`);
    return [...out].sort((a, b) => a - b);
  }
  throw new JournalError('weeks 须为周次数组（如 [1,2,3]）或紧凑周次串（如 "1-16" / "1-16单" / "1-3,5,8"）。');
}

/**
 * Parses compact bell schedule text such as "08:00-08:45, 08:55-09:40, ..." (or newline-separated)
 * into indexed TimeSlot[]. Cuts tool output tokens by ~10x compared to verbose JSON slot arrays.
 */
export function parseSlotsText(raw: string): TimeSlot[] {
  const parts = raw.split(/[,，;；\r\n]+/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length || parts.length > 20) {
    throw new JournalError('slotsText 须包含 1–20 节起止时刻（格式如 "08:00-08:45,08:55-09:40"）。');
  }
  const slots: TimeSlot[] = [];
  const seen = new Set<number>();
  parts.forEach((part, idx) => {
    const m = /^(?:(\d{1,2})\s*[:：]\s*)?(\d{1,2}:\d{2})\s*[-–~]\s*(\d{1,2}:\d{2})$/.exec(part);
    if (!m) throw new JournalError(`作息时刻格式错误："${part}"，应为 HH:mm-HH:mm。`);
    const index = m[1] ? Number(m[1]) : idx + 1;
    const padTime = (t: string) => (t.length === 4 ? '0' + t : t);
    const startTime = padTime(m[2]);
    const endTime = padTime(m[3]);
    if (!Number.isInteger(index) || index < 1 || index > 20 || seen.has(index)) {
      throw new JournalError(`节次序号无效或重复：${index}。`);
    }
    if (!isLocalTime(startTime) || !isLocalTime(endTime) || endTime <= startTime) {
      throw new JournalError(`第 ${index} 节起止时刻无效（${startTime}-${endTime}）。`);
    }
    seen.add(index);
    slots.push({ index, startTime, endTime });
  });
  return slots.sort((a, b) => a.index - b.index);
}

const WEEKDAY_TOKEN: Readonly<Record<string, number>> = {
  '1': 1, 一: 1, 周一: 1, 星期一: 1, mon: 1,
  '2': 2, 二: 2, 周二: 2, 星期二: 2, tue: 2,
  '3': 3, 三: 3, 周三: 3, 星期三: 3, wed: 3,
  '4': 4, 四: 4, 周四: 4, 星期四: 4, thu: 4,
  '5': 5, 五: 5, 周五: 5, 星期五: 5, fri: 5,
  '6': 6, 六: 6, 周六: 6, 星期六: 6, sat: 6,
  '7': 7, 日: 7, 天: 7, 周日: 7, 周天: 7, 星期日: 7, 星期天: 7, sun: 7,
};

/**
 * Parses ultra-compact multi-line course definitions for low-token AI bulk imports.
 * One course per line:
 *   课程名 | 教师(可空) | 排课1; 排课2 [| 学分或备注] [| 备注]
 * Each session:
 *   周几/节次或时段/周次[/教室]
 * Examples:
 *   高等数学|张教授|1/1-2/1-16/教A-201; 4/5-6/1-16/教A-201|4
 *   物理实验|李老师|5/13:15-15:00/3,5,8,11/实验楼402
 */
export function parseCompactCourses(text: string, maxWeeks = 30): Array<Record<string, unknown>> {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!lines.length) throw new JournalError('compact 课程文本不能为空。');
  if (lines.length > 200) throw new JournalError('单次 compact 导入最多支持 200 门课。');

  return lines.map((line, lineIdx) => {
    const cols = line.split('|').map((c) => c.trim());
    if (cols.length < 3 || !cols[0] || !cols[2]) {
      throw new JournalError(`compact 第 ${lineIdx + 1} 行格式错误（需「课程名|教师|周几/节次或时段/周次/教室」）：${line.slice(0, 40)}`);
    }
    const title = cols[0];
    const teacher = cols[1] ?? '';
    const rawSessions = cols[2].split(/[;；]+/).map((s) => s.trim()).filter(Boolean);
    if (!rawSessions.length) {
      throw new JournalError(`compact 第 ${lineIdx + 1} 行课程「${title}」缺少排课时段。`);
    }

    const sessions = rawSessions.map((seg) => {
      const parts = seg.split('/').map((p) => p.trim());
      if (parts.length < 3) {
        throw new JournalError(`compact 第 ${lineIdx + 1} 行「${title}」时段 "${seg}" 缺少周几/节次/周次（须至少 3 段用 / 分隔）。`);
      }
      const dow = WEEKDAY_TOKEN[parts[0].toLowerCase()];
      if (!dow) throw new JournalError(`compact 第 ${lineIdx + 1} 行「${title}」星期无效："${parts[0]}"。`);

      const timeSpec = parts[1];
      let startSlot: number | undefined;
      let endSlot: number | undefined;
      let startTime: string | undefined;
      let endTime: string | undefined;

      const absMatch = /^(\d{1,2}:\d{2})\s*[-–~]\s*(\d{1,2}:\d{2})$/.exec(timeSpec);
      const slotMatch = /^第?(\d{1,2})(?:\s*[-–~]\s*(\d{1,2}))?节?$/.exec(timeSpec);
      if (absMatch) {
        startTime = absMatch[1].length === 4 ? '0' + absMatch[1] : absMatch[1];
        endTime = absMatch[2].length === 4 ? '0' + absMatch[2] : absMatch[2];
      } else if (slotMatch) {
        startSlot = Number(slotMatch[1]);
        endSlot = slotMatch[2] ? Number(slotMatch[2]) : startSlot;
      } else {
        throw new JournalError(`compact 第 ${lineIdx + 1} 行「${title}」节次/时段格式错误："${timeSpec}"（应如 1-2 或 13:15-15:00）。`);
      }

      const weeks = parseWeeksInput(parts[2], maxWeeks);
      const location = parts.slice(3).join('/').trim();
      return {
        dayOfWeek: dow,
        weeks,
        ...(startSlot !== undefined ? { startSlot, endSlot } : { startTime, endTime }),
        location,
      };
    });

    let credits: number | undefined;
    let note = '';
    if (cols[3]) {
      const creditMatch = /^(\d+(?:\.\d+)?)\s*(?:学分)?$/.exec(cols[3]);
      if (creditMatch) {
        credits = Number(creditMatch[1]);
        note = cols[4] ?? '';
      } else {
        note = cols.slice(3).join(' | ');
      }
    }

    return {
      title,
      teacher,
      ...(credits !== undefined ? { credits } : {}),
      ...(note ? { note } : {}),
      sessions,
    };
  });
}

function cleanText(value: unknown, field: string, max: number, required = false): string {
  if (typeof value !== 'string') {
    if (!required && value === undefined) return '';
    throw new JournalError(`${field} 必须为字符串。`);
  }
  const trimmed = value.trim();
  if (required && !trimmed) throw new JournalError(`${field} 不能为空。`);
  if (trimmed.length > max) throw new JournalError(`${field} 长度不能超过 ${max} 字。`);
  return trimmed;
}

function cleanInt(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new JournalError(`${field} 须为 ${min}–${max} 的整数。`);
  }
  return value;
}

function cleanTone(value: unknown, fallback: TimetableTone): TimetableTone {
  if (value === undefined || value === null || value === '') return fallback;
  if (!timetableTones.includes(value as TimetableTone)) {
    throw new JournalError(`color 须为 ${timetableTones.join('/')} 之一。`);
  }
  return value as TimetableTone;
}

function validateSlots(raw: unknown): TimeSlot[] {
  if (typeof raw === 'string') return parseSlotsText(raw);
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 20) {
    throw new JournalError('slots 须为 1–20 条节次时间数组或紧凑时刻串。');
  }
  const seen = new Set<number>();
  const slots: TimeSlot[] = [];
  for (const item of raw) {
    const obj = dictionary(item);
    const index = cleanInt(obj.index, 'slot.index', 1, 20);
    if (seen.has(index)) throw new JournalError(`节次序号 ${index} 重复。`);
    seen.add(index);
    if (!isLocalTime(obj.startTime) || !isLocalTime(obj.endTime)) {
      throw new JournalError(`第 ${index} 节的 startTime/endTime 须为 HH:mm。`);
    }
    if (obj.endTime <= obj.startTime) {
      throw new JournalError(`第 ${index} 节结束时间须晚于开始时间。`);
    }
    const label = obj.label === undefined ? undefined : cleanText(obj.label, 'slot.label', 20);
    slots.push({ index, startTime: obj.startTime, endTime: obj.endTime, ...(label ? { label } : {}) });
  }
  return slots.sort((a, b) => a.index - b.index);
}

export function saveTermConfig(
  args: Record<string, unknown>,
  now: Date,
  previous: TermConfig | null,
): TermConfig {
  const startDateRaw = args.startDate ?? previous?.startDate;
  if (!isCivilDate(startDateRaw)) {
    throw new JournalError('startDate 须为有效的第 1 周周一日期（YYYY-MM-DD）；若课表未注明开学日期，请先向用户确认。');
  }
  if (isoWeekday(startDateRaw) !== 1) {
    throw new JournalError(`startDate 必须为周一（该日期所在周的周一为 ${mondayOfWeek(startDateRaw)}）。`);
  }

  const name = args.name !== undefined
    ? cleanText(args.name, 'name', 80, true)
    : (previous?.name ?? `${startDateRaw.slice(0, 4)} 学期`);
  const totalWeeks = args.totalWeeks !== undefined
    ? cleanInt(args.totalWeeks, 'totalWeeks', 1, 30)
    : (previous?.totalWeeks ?? 20);
  const earlyRaw = args.earlyClassCutoff ?? previous?.earlyClassCutoff ?? '08:30';
  if (!isLocalTime(earlyRaw)) throw new JournalError('earlyClassCutoff 须为 HH:mm。');

  const profiles: Record<string, ScheduleProfile> = structuredClone(previous?.profiles ?? defaultTimetableProfiles());
  let slotsConfirmed = previous?.slotsConfirmed === true || args.confirmDefaultSlots === true;

  if (args.profiles !== undefined) {
    if (!Array.isArray(args.profiles) || args.profiles.length === 0 || args.profiles.length > 8) {
      throw new JournalError('profiles 须为 1–8 个作息模板数组。');
    }
    for (const rawProfile of args.profiles) {
      const obj = dictionary(rawProfile);
      const id = cleanText(obj.id, 'profile.id', 32, true);
      if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new JournalError('profile.id 仅允许字母、数字、下划线或短横线。');
      const pname = cleanText(obj.name, 'profile.name', 40, true);
      const slots = validateSlots(obj.slots ?? obj.slotsText);
      profiles[id] = { id, name: pname, slots };
    }
    slotsConfirmed = true;
  }

  let requestedProfile = typeof args.activeProfileId === 'string' && args.activeProfileId.trim()
    ? args.activeProfileId.trim()
    : (previous?.activeProfileId ?? (profiles.summer ? 'summer' : Object.keys(profiles)[0]));

  if (typeof args.slotsText === 'string' && args.slotsText.trim()) {
    const customSlots = parseSlotsText(args.slotsText);
    const targetId = typeof args.activeProfileId === 'string' && args.activeProfileId.trim()
      ? args.activeProfileId.trim()
      : (profiles[requestedProfile] ? requestedProfile : 'custom');
    const existingName = profiles[targetId]?.name ?? '本校作息';
    profiles[targetId] = { id: targetId, name: existingName, slots: customSlots };
    requestedProfile = targetId;
    slotsConfirmed = true;
  }

  if (!profiles[requestedProfile]) {
    throw new JournalError(`未找到作息模板 "${requestedProfile}"，可选：${Object.keys(profiles).join(', ')}。`);
  }

  return {
    name,
    startDate: startDateRaw,
    totalWeeks,
    activeProfileId: requestedProfile,
    profiles,
    earlyClassCutoff: earlyRaw,
    slotsConfirmed,
    updatedAt: now.toISOString(),
  };
}

function validateSession(raw: unknown, maxWeeks: number): CourseSession {
  const obj = dictionary(raw);
  const dayOfWeek = cleanInt(obj.dayOfWeek, 'session.dayOfWeek', 1, 7);
  const weeks = parseWeeksInput(obj.weeks, maxWeeks);

  const hasSlot = obj.startSlot !== undefined && obj.startSlot !== null;
  const hasTime = obj.startTime !== undefined && obj.startTime !== null && obj.startTime !== '';
  if (!hasSlot && !hasTime) {
    throw new JournalError('每条排课须提供 startSlot（标准节次）或 startTime/endTime（自定义绝对时间）。');
  }

  let startSlot: number | undefined;
  let endSlot: number | undefined;
  if (hasSlot) {
    startSlot = cleanInt(obj.startSlot, 'session.startSlot', 1, 20);
    endSlot = obj.endSlot !== undefined && obj.endSlot !== null
      ? cleanInt(obj.endSlot, 'session.endSlot', startSlot, 20)
      : startSlot;
  }

  let startTime: LocalTime | undefined;
  let endTime: LocalTime | undefined;
  if (hasTime) {
    if (!isLocalTime(obj.startTime) || !isLocalTime(obj.endTime)) {
      throw new JournalError('自定义时段 startTime 与 endTime 均须为有效的 HH:mm。');
    }
    if (obj.endTime <= obj.startTime) {
      throw new JournalError('session.endTime 须晚于 startTime。');
    }
    startTime = obj.startTime;
    endTime = obj.endTime;
  }

  const location = cleanText(obj.location ?? '', 'session.location', 120);
  const teacher = obj.teacher ? cleanText(obj.teacher, 'session.teacher', 80) : undefined;
  const note = obj.note ? cleanText(obj.note, 'session.note', 400) : undefined;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 64) : randomUUID().slice(0, 12);

  return {
    id,
    dayOfWeek,
    weeks,
    ...(startSlot !== undefined ? { startSlot, endSlot } : {}),
    ...(startTime !== undefined ? { startTime, endTime } : {}),
    location,
    ...(teacher ? { teacher } : {}),
    ...(note ? { note } : {}),
  };
}

/**
 * Picks a curated tone that avoids duplicates up to 12 courses, and beyond 12 courses
 * minimizes same-day and adjacent-slot visual collisions on the weekly timetable grid.
 */
export function pickDistinctTone(
  existingCourses: readonly Course[],
  sessions: readonly CourseSession[],
): TimetableTone {
  const usage = new Map<TimetableTone, number>();
  for (const t of SMART_TONE_ORDER) usage.set(t, 0);
  const dayColors = new Map<number, Set<TimetableTone>>();
  const active = existingCourses.filter((c) => !c.archived);

  for (const c of active) {
    usage.set(c.color, (usage.get(c.color) ?? 0) + 1);
    for (const s of c.sessions) {
      const set = dayColors.get(s.dayOfWeek) ?? new Set<TimetableTone>();
      set.add(c.color);
      dayColors.set(s.dayOfWeek, set);
    }
  }

  const sameDayTones = new Set<TimetableTone>();
  const neighborTones = new Set<TimetableTone>();
  for (const s of sessions) {
    const dc = dayColors.get(s.dayOfWeek);
    if (dc) for (const t of dc) sameDayTones.add(t);
    if (s.startSlot !== undefined) {
      const sStart = s.startSlot;
      const sEnd = s.endSlot ?? s.startSlot;
      for (const c of active) {
        for (const cs of c.sessions) {
          if (cs.dayOfWeek !== s.dayOfWeek || cs.startSlot === undefined) continue;
          const cStart = cs.startSlot;
          const cEnd = cs.endSlot ?? cs.startSlot;
          if (cStart <= sEnd + 2 && cEnd >= sStart - 2) {
            neighborTones.add(c.color);
          }
        }
      }
    }
  }

  let bestTone: TimetableTone = SMART_TONE_ORDER[0];
  let bestScore = Number.POSITIVE_INFINITY;

  SMART_TONE_ORDER.forEach((tone, idx) => {
    const count = usage.get(tone) ?? 0;
    // Unused tones strictly win first; among reused tones, strongly avoid neighbors & same-day collisions.
    const score = (count === 0 ? 0 : 10_000)
      + (neighborTones.has(tone) ? 1_000 : 0)
      + (sameDayTones.has(tone) ? 200 : 0)
      + count * 20
      + idx;
    if (score < bestScore) {
      bestScore = score;
      bestTone = tone;
    }
  });
  return bestTone;
}

function resolveSlotTimes(
  slotMap: ReadonlyMap<number, TimeSlot>,
  startSlot?: number,
  endSlot?: number,
  customStart?: LocalTime,
  customEnd?: LocalTime,
): { startTime?: LocalTime; endTime?: LocalTime; missingSlot?: boolean } {
  if (customStart && customEnd) return { startTime: customStart, endTime: customEnd };
  if (startSlot === undefined) return { startTime: customStart, endTime: customEnd };
  const s = slotMap.get(startSlot);
  const e = slotMap.get(endSlot ?? startSlot);
  if (!s || !e) return { startTime: s?.startTime, endTime: e?.endTime, missingSlot: true };
  return { startTime: s.startTime, endTime: e.endTime };
}

export interface SessionOverlap {
  dayOfWeek: number;
  weeks: number[];
  courseA: string;
  courseB: string;
  timeRange: string;
}

export function detectCourseOverlaps(timetable: Readonly<TimetableState>): SessionOverlap[] {
  const profile = getActiveProfile(timetable.term);
  const slotMap = new Map(profile.slots.map((s) => [s.index, s]));
  const flat: Array<{ courseTitle: string; courseId: string; dayOfWeek: number; weeks: Set<number>; start: string; end: string }> = [];

  for (const course of Object.values(timetable.courses)) {
    if (course.archived) continue;
    for (const s of course.sessions) {
      const times = resolveSlotTimes(slotMap, s.startSlot, s.endSlot, s.startTime, s.endTime);
      if (!times.startTime || !times.endTime) continue;
      flat.push({
        courseTitle: course.title,
        courseId: course.id,
        dayOfWeek: s.dayOfWeek,
        weeks: new Set(s.weeks),
        start: times.startTime,
        end: times.endTime,
      });
    }
  }

  const overlaps: SessionOverlap[] = [];
  for (let i = 0; i < flat.length; i++) {
    for (let j = i + 1; j < flat.length; j++) {
      const a = flat[i];
      const b = flat[j];
      if (a.dayOfWeek !== b.dayOfWeek) continue;
      if (a.start >= b.end || b.start >= a.end) continue;
      const commonWeeks = [...a.weeks].filter((w) => b.weeks.has(w)).sort((x, y) => x - y);
      if (!commonWeeks.length) continue;
      overlaps.push({
        dayOfWeek: a.dayOfWeek,
        weeks: commonWeeks,
        courseA: a.courseTitle,
        courseB: b.courseTitle,
        timeRange: `${a.start}-${a.end} / ${b.start}-${b.end}`,
      });
      if (overlaps.length >= 20) return overlaps;
    }
  }
  return overlaps;
}

export function bulkUpsertTimetable(
  draft: JournalState,
  args: Record<string, unknown>,
  now: Date,
  options: { requireTerm?: boolean } = {},
): {
  created: number;
  updated: number;
  removed: number;
  totalCourses: number;
  totalSessions: number;
  term: { name: string; startDate: CivilDate; totalWeeks: number; activeProfileId: string; slotsConfirmed: boolean } | null;
  conflicts: SessionOverlap[];
  warnings: string[];
  verifyHint: string;
} {
  if (args.term !== undefined) {
    draft.timetable.term = saveTermConfig(dictionary(args.term), now, draft.timetable.term);
  }

  if (options.requireTerm && !draft.timetable.term) {
    throw new JournalError('尚未配置学期第 1 周周一日期（term.startDate）。请先向用户确认开学日期、总周数及本校作息时间后再写入，不要自行猜测。');
  }

  const replaceAll = args.replaceAll === true;
  const matchByTitle = args.matchByTitle !== false;
  const maxWeeks = draft.timetable.term?.totalWeeks ?? 30;

  let rawCourses: unknown[];
  if (typeof args.compact === 'string' && args.compact.trim()) {
    rawCourses = parseCompactCourses(args.compact, maxWeeks);
    if (Array.isArray(args.courses) && args.courses.length > 0) {
      rawCourses = [...rawCourses, ...args.courses];
    }
  } else if (Array.isArray(args.courses)) {
    rawCourses = args.courses;
  } else {
    throw new JournalError('请提供 compact 紧凑课表文本或 courses 数组。');
  }

  if (rawCourses.length > 200) {
    throw new JournalError('单次最多导入 200 门课程。');
  }

  const existingByTitle = new Map<string, Course>();
  for (const c of Object.values(draft.timetable.courses)) {
    if (!c.archived) existingByTitle.set(c.title.trim().toLowerCase(), c);
  }

  let created = 0;
  let updated = 0;
  const keptIds = new Set<string>();
  const nowIso = now.toISOString();

  for (const rawCourse of rawCourses) {
    const obj = dictionary(rawCourse);
    const title = cleanText(obj.title, 'course.title', 120, true);
    let previous: Course | undefined;
    if (typeof obj.id === 'string' && Object.hasOwn(draft.timetable.courses, obj.id)) {
      previous = draft.timetable.courses[obj.id];
    } else if (matchByTitle) {
      previous = existingByTitle.get(title.toLowerCase());
    }

    if (!Array.isArray(obj.sessions) || obj.sessions.length === 0 || obj.sessions.length > 40) {
      throw new JournalError(`课程「${title}」的 sessions 须包含 1–40 条排课记录。`);
    }
    const sessions = obj.sessions.map((s) => validateSession(s, maxWeeks));

    let credits = previous?.credits;
    if (obj.credits === null) {
      credits = undefined;
    } else if (obj.credits !== undefined) {
      if (typeof obj.credits !== 'number' || !Number.isFinite(obj.credits) || obj.credits < 0 || obj.credits > 30) {
        throw new JournalError(`课程「${title}」的 credits 须为 0–30 的有限数字。`);
      }
      credits = Math.round(obj.credits * 10) / 10;
    }

    const otherCourses = Object.values(draft.timetable.courses).filter((c) => c.id !== previous?.id);
    const fallbackTone = previous?.color ?? pickDistinctTone(otherCourses, sessions);

    const course: Course = {
      id: previous?.id ?? randomUUID(),
      title,
      teacher: obj.teacher !== undefined ? cleanText(obj.teacher, 'course.teacher', 80) : (previous?.teacher ?? ''),
      color: cleanTone(obj.color, fallbackTone),
      ...(credits !== undefined ? { credits } : {}),
      note: obj.note !== undefined ? cleanText(obj.note, 'course.note', 1000) : (previous?.note ?? ''),
      archived: typeof obj.archived === 'boolean' ? obj.archived : (previous?.archived ?? false),
      sessions,
      updatedAt: nowIso,
      revision: (previous?.revision ?? -1) + 1,
    };

    draft.timetable.courses[course.id] = course;
    existingByTitle.set(title.toLowerCase(), course);
    keptIds.add(course.id);
    if (previous) updated++;
    else created++;
  }

  let removed = 0;
  if (replaceAll) {
    for (const course of Object.values(draft.timetable.courses)) {
      if (!course.archived && !keptIds.has(course.id)) {
        removeCourse(draft, course.id, false);
        removed++;
      }
    }
  }

  const activeCourses = Object.values(draft.timetable.courses).filter((c) => !c.archived);
  const totalSessions = activeCourses.reduce((sum, c) => sum + c.sessions.length, 0);
  const warnings: string[] = [];
  if (!draft.timetable.term) {
    warnings.push('尚未配置开学日期（第1周周一），课表暂无法按日期展开，请补充 term。');
  } else if (!draft.timetable.term.slotsConfirmed) {
    warnings.push('当前使用内置默认作息时间（夏/冬令时），请提醒用户核对本校节次起止时刻。');
  }
  const conflicts = detectCourseOverlaps(draft.timetable);
  if (conflicts.length > 0) {
    warnings.push(`检测到 ${conflicts.length} 处课程时间重叠，请核对是否属实。`);
  }

  return {
    created,
    updated,
    removed,
    totalCourses: activeCourses.length,
    totalSessions,
    term: draft.timetable.term
      ? {
        name: draft.timetable.term.name,
        startDate: draft.timetable.term.startDate,
        totalWeeks: draft.timetable.term.totalWeeks,
        activeProfileId: draft.timetable.term.activeProfileId,
        slotsConfirmed: draft.timetable.term.slotsConfirmed === true,
      }
      : null,
    conflicts,
    warnings,
    verifyHint: '写入完成，请提示用户打开手账「课表 · 学期」面板核对课程、周次、教室与作息时间是否准确。',
  };
}

export function removeCourse(state: JournalState, id: string, cascadeTodos: boolean): number {
  if (!Object.hasOwn(state.timetable.courses, id)) throw new JournalError('未找到该课程。', 404);
  delete state.timetable.courses[id];
  for (const ov of Object.values(state.timetable.overrides)) {
    if (ov.courseId === id) delete state.timetable.overrides[ov.id];
  }
  let affected = 0;
  for (const todo of Object.values(state.todos)) {
    if (todo.linkedCourseId !== id) continue;
    affected++;
    if (cascadeTodos) delete state.todos[todo.id];
    else delete todo.linkedCourseId;
  }
  for (const entry of Object.values(state.fileTodos)) {
    if (entry.linkedCourseId !== id) continue;
    affected++;
    delete entry.linkedCourseId;
  }
  return affected;
}

function resolveCourseId(
  state: Readonly<JournalState>,
  courseId?: unknown,
  courseTitle?: unknown,
): string | undefined {
  if (typeof courseId === 'string' && courseId.trim()) {
    const id = courseId.trim();
    if (!Object.hasOwn(state.timetable.courses, id)) throw new JournalError('未找到指定的 courseId。', 404);
    return id;
  }
  if (typeof courseTitle === 'string' && courseTitle.trim()) {
    const target = courseTitle.trim().toLowerCase();
    const matches = Object.values(state.timetable.courses).filter((c) => !c.archived && c.title.trim().toLowerCase() === target);
    if (matches.length === 0) throw new JournalError(`未找到名为「${courseTitle.trim()}」的课程。`, 404);
    if (matches.length > 1) throw new JournalError(`存在多门同名课程「${courseTitle.trim()}」，请改传 courseId。`, 400);
    return matches[0].id;
  }
  return undefined;
}

export function saveOverride(
  draft: JournalState,
  args: Record<string, unknown>,
  now: Date,
): { action: 'upserted' | 'deleted'; override: TimetableOverride } {
  const action = args.action === 'delete' ? 'delete' : 'upsert';
  if (action === 'delete') {
    if (typeof args.id !== 'string' || !Object.hasOwn(draft.timetable.overrides, args.id)) {
      throw new JournalError('未找到指定的调课记录。', 404);
    }
    const deleted = draft.timetable.overrides[args.id];
    delete draft.timetable.overrides[args.id];
    return { action: 'deleted', override: deleted };
  }

  let previous: TimetableOverride | undefined;
  if (typeof args.id === 'string' && Object.hasOwn(draft.timetable.overrides, args.id)) {
    previous = draft.timetable.overrides[args.id];
  }
  const dateRaw = args.date ?? previous?.date;
  if (!isCivilDate(dateRaw)) throw new JournalError('date 须为有效的当地日期（YYYY-MM-DD）。');

  const kindRaw = args.kind ?? previous?.kind;
  if (!overrideKinds.includes(kindRaw as OverrideKind)) {
    throw new JournalError(`kind 须为 ${overrideKinds.join('/')} 之一。`);
  }
  const kind = kindRaw as OverrideKind;

  if (kind === 'day_swap' && !previous) {
    previous = Object.values(draft.timetable.overrides).find((o) => o.date === dateRaw && o.kind === 'day_swap');
  }

  const courseId = resolveCourseId(draft, args.courseId, args.courseTitle) ?? previous?.courseId;
  const sessionId = typeof args.sessionId === 'string' && args.sessionId.trim()
    ? args.sessionId.trim()
    : (args.sessionId === null ? undefined : previous?.sessionId);

  let startSlot = previous?.startSlot;
  let endSlot = previous?.endSlot;
  if (args.startSlot === null) {
    startSlot = undefined;
    endSlot = undefined;
  } else if (args.startSlot !== undefined) {
    startSlot = cleanInt(args.startSlot, 'startSlot', 1, 20);
    endSlot = args.endSlot !== undefined && args.endSlot !== null
      ? cleanInt(args.endSlot, 'endSlot', startSlot, 20)
      : startSlot;
  } else if (args.endSlot !== undefined && args.endSlot !== null && startSlot !== undefined) {
    endSlot = cleanInt(args.endSlot, 'endSlot', startSlot, 20);
  }

  let startTime = previous?.startTime;
  let endTime = previous?.endTime;
  if (args.startTime === null || args.startTime === '') {
    startTime = undefined;
    endTime = undefined;
  } else if (args.startTime !== undefined) {
    if (!isLocalTime(args.startTime) || !isLocalTime(args.endTime)) {
      throw new JournalError('startTime 与 endTime 须同时为有效 HH:mm。');
    }
    if (args.endTime <= args.startTime) throw new JournalError('endTime 须晚于 startTime。');
    startTime = args.startTime;
    endTime = args.endTime;
  }

  let followDayOfWeek = previous?.followDayOfWeek;
  let followWeek = previous?.followWeek;
  if (kind === 'day_swap') {
    const dow = args.followDayOfWeek ?? previous?.followDayOfWeek;
    followDayOfWeek = cleanInt(dow, 'followDayOfWeek', 1, 7);
    if (args.followWeek === null) followWeek = undefined;
    else if (args.followWeek !== undefined) followWeek = cleanInt(args.followWeek, 'followWeek', 1, 30);
  } else {
    followDayOfWeek = undefined;
    followWeek = undefined;
  }

  const title = args.title !== undefined ? cleanText(args.title, 'title', 120) : previous?.title;
  const location = args.location !== undefined ? cleanText(args.location, 'location', 120) : previous?.location;
  const teacher = args.teacher !== undefined ? cleanText(args.teacher, 'teacher', 80) : previous?.teacher;
  const note = args.note !== undefined ? cleanText(args.note, 'note', 400) : (previous?.note ?? '');
  const color = args.color !== undefined ? cleanTone(args.color, 'lavender') : previous?.color;

  if (kind === 'extra') {
    if (!title) throw new JournalError('临时加课（extra）须填写 title。');
    if (startSlot === undefined && !startTime) throw new JournalError('临时加课（extra）须填写 startSlot 或 startTime/endTime。');
  }
  if (kind === 'modify') {
    if (!courseId && !sessionId) throw new JournalError('调课修改（modify）须指定 courseId 或 courseTitle。');
    if (location === undefined && teacher === undefined && title === undefined && startSlot === undefined && startTime === undefined && !note) {
      throw new JournalError('调课修改（modify）至少需要提供一项变更字段（如 location、startSlot、startTime 或 note）。');
    }
  }

  const override: TimetableOverride = {
    id: previous?.id ?? randomUUID(),
    date: dateRaw,
    kind,
    ...(courseId ? { courseId } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(title ? { title } : {}),
    ...(location !== undefined ? { location } : {}),
    ...(teacher !== undefined ? { teacher } : {}),
    ...(startSlot !== undefined ? { startSlot, endSlot } : {}),
    ...(startTime !== undefined ? { startTime, endTime } : {}),
    ...(color ? { color } : {}),
    ...(followDayOfWeek !== undefined ? { followDayOfWeek } : {}),
    ...(followWeek !== undefined ? { followWeek } : {}),
    note,
    updatedAt: now.toISOString(),
    revision: (previous?.revision ?? -1) + 1,
  };

  draft.timetable.overrides[override.id] = override;
  return { action: 'upserted', override };
}

export interface ResolvedClassOccurrence {
  uid: string;
  date: CivilDate;
  courseId?: string;
  sessionId?: string;
  overrideId?: string;
  title: string;
  teacher: string;
  location: string;
  color: TimetableTone;
  startSlot?: number;
  endSlot?: number;
  startTime?: LocalTime;
  endTime?: LocalTime;
  isCustomTime: boolean;
  isExtra: boolean;
  isModified: boolean;
  isCancelled: boolean;
  overrideNote: string;
  note: string;
  hasConflict: boolean;
  liveStatus?: 'ended' | 'in_progress' | 'upcoming';
}

export interface ResolvedDaySchedule {
  date: CivilDate;
  dayOfWeek: number;
  termStatus: TermDateStatus;
  effectiveWeek: number | null;
  effectiveDayOfWeek: number;
  daySwap?: TimetableOverride;
  wholeDayCancel?: TimetableOverride;
  activeProfile: ScheduleProfile;
  items: ResolvedClassOccurrence[];
  cancelledItems: ResolvedClassOccurrence[];
  conflicts: number;
}

export function resolveDaySchedule(
  timetable: Readonly<TimetableState>,
  date: CivilDate,
  options: { currentTime?: LocalTime } = {},
): ResolvedDaySchedule {
  const term = timetable.term;
  const termStatus = termStatusForDate(term, date);
  const activeProfile = getActiveProfile(term);
  const slotMap = new Map(activeProfile.slots.map((s) => [s.index, s]));

  const dayOverrides = Object.values(timetable.overrides)
    .filter((o) => o.date === date)
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));

  const daySwap = dayOverrides.find((o) => o.kind === 'day_swap');
  const wholeDayCancel = dayOverrides.find((o) => o.kind === 'cancel' && !o.courseId && !o.sessionId);

  const effectiveDayOfWeek = daySwap?.followDayOfWeek ?? isoWeekday(date);
  const effectiveWeek = daySwap?.followWeek ?? termStatus.week;

  const activeItems: ResolvedClassOccurrence[] = [];
  const cancelledItems: ResolvedClassOccurrence[] = [];

  if (effectiveWeek !== null) {
    for (const course of Object.values(timetable.courses)) {
      if (course.archived) continue;
      for (const session of course.sessions) {
        if (session.dayOfWeek !== effectiveDayOfWeek) continue;
        if (!session.weeks.includes(effectiveWeek)) continue;

        const matchingCancels = dayOverrides.filter((o) =>
          o.kind === 'cancel' &&
          ((!o.courseId && !o.sessionId) ||
            (o.courseId === course.id && (!o.sessionId || o.sessionId === session.id)) ||
            (!o.courseId && o.sessionId === session.id)));

        const matchingModifies = dayOverrides.filter((o) =>
          o.kind === 'modify' &&
          ((o.courseId === course.id && (!o.sessionId || o.sessionId === session.id)) ||
            (!o.courseId && o.sessionId === session.id)));

        let title = course.title;
        let teacher = session.teacher || course.teacher;
        let location = session.location;
        let color = course.color;
        let startSlot = session.startSlot;
        let endSlot = session.endSlot;
        let customStart = session.startTime;
        let customEnd = session.endTime;
        const notes: string[] = [];
        let lastOverrideId: string | undefined;

        for (const mod of matchingModifies) {
          if (mod.title) title = mod.title;
          if (mod.teacher !== undefined) teacher = mod.teacher;
          if (mod.location !== undefined) location = mod.location;
          if (mod.color) color = mod.color;
          if (mod.startTime && mod.endTime) {
            customStart = mod.startTime;
            customEnd = mod.endTime;
            startSlot = mod.startSlot;
            endSlot = mod.endSlot;
          } else if (mod.startSlot !== undefined) {
            startSlot = mod.startSlot;
            endSlot = mod.endSlot ?? mod.startSlot;
            customStart = undefined;
            customEnd = undefined;
          }
          if (mod.note) notes.push(mod.note);
          lastOverrideId = mod.id;
        }

        const isCancelled = matchingCancels.length > 0;
        if (isCancelled) {
          const cancelNote = matchingCancels.map((c) => c.note).filter(Boolean).join('；') || '已停课';
          notes.push(cancelNote);
          lastOverrideId = matchingCancels[matchingCancels.length - 1].id;
        }

        const times = resolveSlotTimes(slotMap, startSlot, endSlot, customStart, customEnd);
        const occurrence: ResolvedClassOccurrence = {
          uid: `kj-tt-${course.id}-${session.id}-${date}@keepsake-journal`,
          date,
          courseId: course.id,
          sessionId: session.id,
          ...(lastOverrideId ? { overrideId: lastOverrideId } : {}),
          title,
          teacher,
          location,
          color,
          ...(startSlot !== undefined ? { startSlot, endSlot: endSlot ?? startSlot } : {}),
          ...(times.startTime ? { startTime: times.startTime } : {}),
          ...(times.endTime ? { endTime: times.endTime } : {}),
          isCustomTime: Boolean(customStart && customEnd && startSlot === undefined),
          isExtra: false,
          isModified: matchingModifies.length > 0,
          isCancelled,
          overrideNote: notes.join('；'),
          note: session.note || course.note,
          hasConflict: false,
        };
        if (isCancelled) cancelledItems.push(occurrence);
        else activeItems.push(occurrence);
      }
    }
  }

  for (const extra of dayOverrides.filter((o) => o.kind === 'extra')) {
    const linked = extra.courseId ? timetable.courses[extra.courseId] : undefined;
    const times = resolveSlotTimes(slotMap, extra.startSlot, extra.endSlot, extra.startTime, extra.endTime);
    activeItems.push({
      uid: `kj-tt-ex-${extra.id}-${date}@keepsake-journal`,
      date,
      ...(extra.courseId ? { courseId: extra.courseId } : {}),
      overrideId: extra.id,
      title: extra.title || linked?.title || '临时课程',
      teacher: extra.teacher ?? linked?.teacher ?? '',
      location: extra.location ?? '',
      color: extra.color ?? linked?.color ?? 'amber',
      ...(extra.startSlot !== undefined ? { startSlot: extra.startSlot, endSlot: extra.endSlot ?? extra.startSlot } : {}),
      ...(times.startTime ? { startTime: times.startTime } : {}),
      ...(times.endTime ? { endTime: times.endTime } : {}),
      isCustomTime: Boolean(extra.startTime && extra.endTime && extra.startSlot === undefined),
      isExtra: true,
      isModified: false,
      isCancelled: false,
      overrideNote: extra.note || '临时加课',
      note: extra.note,
      hasConflict: false,
    });
  }

  const sortByTime = (a: ResolvedClassOccurrence, b: ResolvedClassOccurrence) =>
    (a.startTime ?? '99:99').localeCompare(b.startTime ?? '99:99') ||
    (a.startSlot ?? 99) - (b.startSlot ?? 99) ||
    a.title.localeCompare(b.title);

  activeItems.sort(sortByTime);
  cancelledItems.sort(sortByTime);

  let conflicts = 0;
  for (let i = 0; i < activeItems.length; i++) {
    for (let j = i + 1; j < activeItems.length; j++) {
      const a = activeItems[i];
      const b = activeItems[j];
      if (!a.startTime || !a.endTime || !b.startTime || !b.endTime) continue;
      if (a.startTime < b.endTime && b.startTime < a.endTime) {
        a.hasConflict = true;
        b.hasConflict = true;
        conflicts++;
      }
    }
  }

  if (options.currentTime) {
    const t = options.currentTime;
    for (const item of activeItems) {
      if (!item.startTime || !item.endTime) continue;
      item.liveStatus = t >= item.endTime ? 'ended' : t >= item.startTime ? 'in_progress' : 'upcoming';
    }
  }

  return {
    date,
    dayOfWeek: isoWeekday(date),
    termStatus,
    effectiveWeek,
    effectiveDayOfWeek,
    ...(daySwap ? { daySwap } : {}),
    ...(wholeDayCancel ? { wholeDayCancel } : {}),
    activeProfile,
    items: activeItems,
    cancelledItems,
    conflicts,
  };
}

export function resolveWeekSchedule(
  timetable: Readonly<TimetableState>,
  week: number,
): { week: number; term: TermConfig; days: ResolvedDaySchedule[] } {
  const term = timetable.term;
  if (!term) throw new JournalError('尚未配置学期起止日期。', 400);
  const clamped = cleanInt(week, 'week', 1, term.totalWeeks);
  const days = weekDates(term, clamped).map((date) => resolveDaySchedule(timetable, date));
  return { week: clamped, term, days };
}

export function expandTermOccurrences(timetable: Readonly<TimetableState>): ResolvedClassOccurrence[] {
  const dateSet = new Set<CivilDate>();
  if (timetable.term) {
    const totalDays = timetable.term.totalWeeks * 7;
    for (let i = 0; i < totalDays; i++) {
      dateSet.add(addDays(timetable.term.startDate, i));
    }
  }
  for (const ov of Object.values(timetable.overrides)) {
    dateSet.add(ov.date);
  }
  const dates = [...dateSet].sort();
  const out: ResolvedClassOccurrence[] = [];
  for (const date of dates) {
    const day = resolveDaySchedule(timetable, date);
    out.push(...day.items);
  }
  return out;
}

export function detectEarlyClasses(
  timetable: Readonly<TimetableState>,
  date: CivilDate,
): { earlyCutoff: LocalTime; earlyClasses: ResolvedClassOccurrence[]; firstClass?: ResolvedClassOccurrence; totalClasses: number } {
  const cutoff = timetable.term?.earlyClassCutoff ?? '08:30';
  const day = resolveDaySchedule(timetable, date);
  const earlyClasses = day.items.filter((item) => item.startTime !== undefined && item.startTime <= cutoff);
  return {
    earlyCutoff: cutoff,
    earlyClasses,
    firstClass: day.items[0],
    totalClasses: day.items.length,
  };
}

export function formatTimetablePromptSummary(timetable: Readonly<TimetableState>, today: CivilDate): string {
  const term = timetable.term;
  const activeCourses = Object.values(timetable.courses).filter((c) => !c.archived);
  const hasOverrides = Object.keys(timetable.overrides).length > 0;
  if (!term && activeCourses.length === 0 && !hasOverrides) return '未配置';

  const todaySched = resolveDaySchedule(timetable, today);
  const parts: string[] = [];

  if (term) {
    const profileName = todaySched.activeProfile.name;
    if (todaySched.termStatus.status === 'in_term') {
      parts.push(`第${todaySched.termStatus.week}/${term.totalWeeks}周(${profileName})`);
    } else if (todaySched.termStatus.status === 'before_term') {
      parts.push(`未开学(距第1周${todaySched.termStatus.daysUntilStart}天)`);
    } else if (todaySched.termStatus.status === 'after_term') {
      parts.push(`本学期已结课(${term.name})`);
    }
  } else {
    parts.push(`未设开学日(${activeCourses.length}门课)`);
  }

  const swapTag = todaySched.daySwap ? `[按${isoWeekdayZh(todaySched.daySwap.followDayOfWeek!)}]` : '';
  if (todaySched.wholeDayCancel && todaySched.items.length === 0) {
    parts.push(`今日全天停课(${todaySched.wholeDayCancel.note || '调课'})`);
  } else if (todaySched.items.length === 0) {
    parts.push(`今日${swapTag}无课`);
  } else {
    const preview = todaySched.items.slice(0, 6).map((item) => {
      const time = item.startTime && item.endTime ? `${item.startTime}-${item.endTime} ` : item.startSlot ? `第${item.startSlot}节 ` : '';
      const loc = item.location ? `@${item.location}` : '';
      const flag = item.isExtra ? '[加]' : item.isModified ? '[调]' : '';
      return `${time}${item.title}${loc}${flag}`;
    });
    if (todaySched.items.length > 6) preview.push(`另有${todaySched.items.length - 6}节可查`);
    parts.push(`今日${swapTag}：${preview.join('、')}`);
  }

  const tomorrow = addDays(today, 1);
  const tmr = detectEarlyClasses(timetable, tomorrow);
  if (tmr.earlyClasses.length > 0) {
    const earlyDesc = tmr.earlyClasses.slice(0, 2).map((c) => `${c.startTime} ${c.title}${c.location ? '@' + c.location : ''}`).join('、');
    parts.push(`明日早课：${earlyDesc}`);
  } else if (tmr.totalClasses > 0) {
    parts.push(`明日无早课(首节${tmr.firstClass?.startTime ?? ''})`);
  } else {
    parts.push('明日无课');
  }

  return parts.join('；');
}
