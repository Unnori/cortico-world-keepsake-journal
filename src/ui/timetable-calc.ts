/**
 * 浏览器端零依赖课表展开器（不引用 node:* 或 lunar-javascript）。
 * 与服务端 src/timetable.ts 保持完全一致的周次、节次、冬夏令时与四类单日调课逻辑。
 */
import type { CivilDate, Course, LocalTime, ScheduleProfile, TermConfig, TimeSlot, TimetableOverride, TimetableTone } from '../model.ts';
import type { ResolvedClassOccurrence, ResolvedDaySchedule, TermDateStatus } from '../timetable.ts';
import { fmtUi } from './i18n.ts';
import type { TimetableSnapshot } from './types.ts';

const DAY_MS = 86_400_000;
const ISO_ZH = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

const dayNumber = (date: CivilDate) => Date.parse(date + 'T00:00:00Z') / DAY_MS;
export const addDaysUi = (date: CivilDate, days: number): CivilDate =>
  new Date((dayNumber(date) + days) * DAY_MS).toISOString().slice(0, 10);
export const daysBetweenUi = (from: CivilDate, to: CivilDate) => dayNumber(to) - dayNumber(from);

export function isoWeekdayUi(date: CivilDate): number {
  const dow = new Date(dayNumber(date) * DAY_MS).getUTCDay();
  return dow === 0 ? 7 : dow;
}

export function isoWeekdayZhUi(dow: number, dict?: Record<string, string>): string {
  return dict?.[`ui.weekday.iso.${dow}`] ?? ISO_ZH[dow] ?? `周${dow}`;
}

export function mondayOfWeekUi(date: CivilDate): CivilDate {
  return addDaysUi(date, -(isoWeekdayUi(date) - 1));
}

export function defaultSlotsUi(dict?: Record<string, string>): ScheduleProfile {
  return {
    id: 'summer',
    name: dict?.['ui.tt.profileSummer'] ?? '夏令时作息',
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
  };
}

export function activeProfileUi(term: TermConfig | null, dict?: Record<string, string>): ScheduleProfile {
  if (!term) return defaultSlotsUi(dict);
  return term.profiles[term.activeProfileId] ?? Object.values(term.profiles)[0] ?? defaultSlotsUi(dict);
}

export function termStatusUi(term: TermConfig | null, date: CivilDate): TermDateStatus {
  if (!term) return { status: 'unconfigured', week: null, totalWeeks: 0, daysUntilStart: null };
  const diff = daysBetweenUi(term.startDate, date);
  if (diff < 0) return { status: 'before_term', week: null, totalWeeks: term.totalWeeks, daysUntilStart: -diff };
  const week = Math.floor(diff / 7) + 1;
  if (week > term.totalWeeks) return { status: 'after_term', week: null, totalWeeks: term.totalWeeks, daysUntilStart: null };
  return { status: 'in_term', week, totalWeeks: term.totalWeeks, daysUntilStart: 0 };
}

export function formatWeeksUi(weeks: readonly number[], dict?: Record<string, string>): string {
  if (!weeks.length) return '';
  const sorted = [...new Set(weeks)].sort((a, b) => a - b);
  if (sorted.length >= 3) {
    const allOdd = sorted.every((w) => w % 2 === 1);
    const allEven = sorted.every((w) => w % 2 === 0);
    if ((allOdd || allEven) && sorted.every((w, i) => i === 0 || w - sorted[i - 1] === 2)) {
      const key = allOdd ? 'ui.tt.weeksOdd' : 'ui.tt.weeksEven';
      if (dict?.[key]) return fmtUi(dict[key], { start: sorted[0], end: sorted[sorted.length - 1] });
      return `${sorted[0]}-${sorted[sorted.length - 1]}周(${allOdd ? '单' : '双'})`;
    }
  }
  const ranges: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === prev + 1) prev = sorted[i];
    else {
      ranges.push(start === prev ? String(start) : `${start}-${prev}`);
      start = prev = sorted[i];
    }
  }
  ranges.push(start === prev ? String(start) : `${start}-${prev}`);
  const joined = ranges.join(',');
  return dict?.['ui.tt.weeksRanges'] ? fmtUi(dict['ui.tt.weeksRanges'], { ranges: joined }) : joined + '周';
}

function resolveSlotTimesUi(
  slotMap: ReadonlyMap<number, TimeSlot>,
  startSlot?: number,
  endSlot?: number,
  customStart?: LocalTime,
  customEnd?: LocalTime,
): { startTime?: LocalTime; endTime?: LocalTime } {
  if (customStart && customEnd) return { startTime: customStart, endTime: customEnd };
  if (startSlot === undefined) return { startTime: customStart, endTime: customEnd };
  return {
    startTime: slotMap.get(startSlot)?.startTime,
    endTime: slotMap.get(endSlot ?? startSlot)?.endTime,
  };
}

export function resolveDayUi(tt: TimetableSnapshot, date: CivilDate, dict?: Record<string, string>): ResolvedDaySchedule {
  const term = tt.term;
  const termStatus = termStatusUi(term, date);
  const activeProfile = activeProfileUi(term, dict);
  const slotMap = new Map(activeProfile.slots.map((s) => [s.index, s]));

  const dayOverrides = tt.overrides.filter((o) => o.date === date);
  const daySwap = dayOverrides.find((o) => o.kind === 'day_swap');
  const wholeDayCancel = dayOverrides.find((o) => o.kind === 'cancel' && !o.courseId && !o.sessionId);

  const effectiveDayOfWeek = daySwap?.followDayOfWeek ?? isoWeekdayUi(date);
  const effectiveWeek = daySwap?.followWeek ?? termStatus.week;

  const activeItems: ResolvedClassOccurrence[] = [];
  const cancelledItems: ResolvedClassOccurrence[] = [];
  const sep = dict?.['ui.cal.semicolonSep'] ?? '；';

  if (effectiveWeek !== null) {
    for (const course of tt.courses) {
      if (course.archived) continue;
      for (const session of course.sessions) {
        if (session.dayOfWeek !== effectiveDayOfWeek) continue;
        if (!session.weeks.includes(effectiveWeek)) continue;

        const cancels = dayOverrides.filter((o) =>
          o.kind === 'cancel' &&
          ((!o.courseId && !o.sessionId) ||
            (o.courseId === course.id && (!o.sessionId || o.sessionId === session.id)) ||
            (!o.courseId && o.sessionId === session.id)));
        const mods = dayOverrides.filter((o) =>
          o.kind === 'modify' &&
          ((o.courseId === course.id && (!o.sessionId || o.sessionId === session.id)) ||
            (!o.courseId && o.sessionId === session.id)));

        let title = course.title;
        let teacher = session.teacher || course.teacher;
        let location = session.location;
        let color: TimetableTone = course.color;
        let startSlot = session.startSlot;
        let endSlot = session.endSlot;
        let customStart = session.startTime;
        let customEnd = session.endTime;
        const notes: string[] = [];
        let lastOverrideId: string | undefined;

        for (const mod of mods) {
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

        const isCancelled = cancels.length > 0;
        if (isCancelled) {
          notes.push(cancels.map((c) => c.note).filter(Boolean).join(sep) || (dict?.['ui.tt.cancelled'] ?? '已停课'));
          lastOverrideId = cancels[cancels.length - 1].id;
        }

        const times = resolveSlotTimesUi(slotMap, startSlot, endSlot, customStart, customEnd);
        const occ: ResolvedClassOccurrence = {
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
          isModified: mods.length > 0,
          isCancelled,
          overrideNote: notes.join(sep),
          note: session.note || course.note,
          hasConflict: false,
        };
        if (isCancelled) cancelledItems.push(occ);
        else activeItems.push(occ);
      }
    }
  }

  for (const extra of dayOverrides.filter((o) => o.kind === 'extra')) {
    const linked = extra.courseId ? tt.courses.find((c) => c.id === extra.courseId) : undefined;
    const times = resolveSlotTimesUi(slotMap, extra.startSlot, extra.endSlot, extra.startTime, extra.endTime);
    activeItems.push({
      uid: `kj-tt-ex-${extra.id}-${date}@keepsake-journal`,
      date,
      ...(extra.courseId ? { courseId: extra.courseId } : {}),
      overrideId: extra.id,
      title: extra.title || linked?.title || (dict?.['ui.tt.extraCourseFallback'] ?? '临时课程'),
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
      overrideNote: extra.note || (dict?.['ui.tt.extraNoteFallback'] ?? '临时加课'),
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

  return {
    date,
    dayOfWeek: isoWeekdayUi(date),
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

export function resolveWeekDaysUi(
  tt: TimetableSnapshot,
  week: number,
  fallbackToday: CivilDate,
  dict?: Record<string, string>,
): ResolvedDaySchedule[] {
  const start = tt.term ? addDaysUi(tt.term.startDate, (week - 1) * 7) : mondayOfWeekUi(fallbackToday);
  return Array.from({ length: 7 }, (_, i) => resolveDayUi(tt, addDaysUi(start, i), dict));
}

export function weekOverridesUi(tt: TimetableSnapshot, weekDays: readonly ResolvedDaySchedule[]): TimetableOverride[] {
  const set = new Set(weekDays.map((d) => d.date));
  return tt.overrides.filter((o) => set.has(o.date));
}

export function courseTitleMapUi(courses: readonly Course[]): Map<string, Course> {
  return new Map(courses.map((c) => [c.id, c]));
}
