import { Lunar, LunarYear, Solar } from 'lunar-javascript';
import type { CivilDate, LocalTime, LunarAnchor, Moment } from './model.ts';

const DAY_MS = 86_400_000;
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;
const pad = (n: number) => String(n).padStart(2, '0');
export const dateParts = (date: CivilDate) => date.split('-').map(Number) as [number, number, number];
export const toCivilDate = (year: number, month: number, day: number): CivilDate =>
  [String(year).padStart(4, '0'), pad(month), pad(day)].join('-');
const dayNumber = (date: CivilDate) => Date.parse(date + 'T00:00:00Z') / DAY_MS;

export function isCivilDate(value: unknown): value is CivilDate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = dayNumber(value);
  return Number.isFinite(day) && new Date(day * DAY_MS).toISOString().slice(0, 10) === value &&
    value >= '1900-01-01' && value <= '9997-12-31';
}

export function isLocalTime(value: unknown): value is LocalTime {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function localClock(now: Date, timezone: string) {
  const fields = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map(({ type, value }) => [type, value]));
  return { date: [fields.year, fields.month, fields.day].join('-'), time: fields.hour + ':' + fields.minute };
}

export function weekdayIndex(date: CivilDate): number {
  return new Date(dayNumber(date) * DAY_MS).getUTCDay();
}

export function weekdayZh(date: CivilDate): string {
  return WEEKDAYS[weekdayIndex(date)];
}

/** Returns 35 or 42 civil dates covering the Monday-first calendar grid for a given year and month (1-12). */
export function monthGridDates(year: number, month: number): CivilDate[] {
  const first = toCivilDate(year, month, 1);
  const firstDow = (weekdayIndex(first) + 6) % 7; // 0 = Monday .. 6 = Sunday
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const totalCells = firstDow + daysInMonth > 35 ? 42 : 35;
  const start = addDays(first, -firstDow);
  return Array.from({ length: totalCells }, (_, i) => addDays(start, i));
}

export const daysBetween = (from: CivilDate, to: CivilDate) => dayNumber(to) - dayNumber(from);

// UTC here represents an integer civil day, independent of the deployment timezone.
export function addDays(date: CivilDate, days: number): CivilDate {
  return new Date((dayNumber(date) + days) * DAY_MS).toISOString().slice(0, 10);
}

export function clampDate(year: number, month: number, day: number): CivilDate {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return toCivilDate(year, month, Math.min(day, last));
}

export function addYears(date: CivilDate, years: number): CivilDate {
  const [year, month, day] = dateParts(date);
  return clampDate(year + years, month, day);
}

const lunarDate = (date: CivilDate) => {
  const [year, month, day] = dateParts(date);
  return Solar.fromYmd(year, month, day).getLunar();
};

export function lunarAnchor(date: CivilDate): LunarAnchor {
  const lunar = lunarDate(date);
  return { month: Math.abs(lunar.getMonth()), day: lunar.getDay(), leap: lunar.getMonth() < 0 };
}

export function lunarLabel(date: CivilDate): string {
  const lunar = lunarDate(date);
  return lunar.getMonthInChinese() + '月' + lunar.getDayInChinese();
}

function lunarInYear(year: number, anchor: LunarAnchor, fallback: boolean): CivilDate | undefined {
  const months = LunarYear.fromYear(year).getMonthsInYear();
  const signedMonth = anchor.leap ? -anchor.month : anchor.month;
  const month = months.find((entry) => entry.getMonth() === signedMonth) ??
    (fallback ? months.find((entry) => entry.getMonth() === anchor.month) : undefined);
  if (!month || (!fallback && anchor.day > month.getDayCount())) return undefined;
  return Lunar.fromYmd(year, month.getMonth(), Math.min(anchor.day, month.getDayCount())).getSolar().toYmd();
}

export function lunarStart(year: number, anchor: LunarAnchor): CivilDate | undefined {
  return lunarInYear(year, anchor, false);
}

function firstLunar(moment: Moment, from: CivilDate, monthly: boolean): CivilDate {
  const anchor = moment.lunar ?? lunarAnchor(moment.date);
  const year = lunarDate(from).getYear();
  for (let y = year; y <= year + 1; y++) {
    const dates = monthly
      ? LunarYear.fromYear(y).getMonthsInYear().map((month) =>
        Lunar.fromYmd(y, month.getMonth(), Math.min(anchor.day, month.getDayCount())).getSolar().toYmd())
      : [lunarInYear(y, anchor, true)!];
    const next = dates.find((date) => date >= from);
    if (next) return next;
  }
  throw new RangeError('Lunar occurrence unavailable.');
}

export function nextRecurring(moment: Moment, today: CivilDate, excluded: ReadonlySet<CivilDate> = new Set()): CivilDate {
  const from = today < moment.date ? moment.date : today;
  if (moment.frequency === 'lunar-monthly' || moment.frequency === 'lunar-yearly') {
    return visibleLunar(moment, from, moment.frequency === 'lunar-monthly', excluded);
  }
  const [year, month] = dateParts(moment.date);
  const [nextYear, nextMonth] = dateParts(from);
  const step = moment.frequency === 'monthly' ? 1 : moment.frequency === 'quarterly' ? 3 : 12;
  const anchor = year * 12 + month - 1;
  const distance = nextYear * 12 + nextMonth - 1 - anchor;
  let index = anchor + Math.floor(distance / step) * step;
  if (clampDate(Math.floor(index / 12), index % 12 + 1, moment.anchorDay) < from) index += step;
  return clampDate(Math.floor(index / 12), index % 12 + 1, moment.anchorDay);
}

function visibleLunar(moment: Moment, from: CivilDate, monthly: boolean, excluded: ReadonlySet<CivilDate>) {
  let date = firstLunar(moment, from, monthly);
  while (excluded.has(date)) date = firstLunar(moment, addDays(date, 1), monthly);
  return date;
}

export interface Milestone {
  date: CivilDate;
  stage: string;
  label: string;
  remaining: number;
}

export function birthdayAgeOn(
  moment: Pick<Moment, 'date' | 'isBirthday' | 'birthYear' | 'frequency' | 'lunar'>,
  occurrenceDate: CivilDate,
): number | undefined {
  if (!moment.isBirthday || moment.birthYear === undefined) return undefined;
  const targetYear = moment.frequency === 'lunar-yearly'
    ? lunarDate(occurrenceDate).getYear()
    : dateParts(occurrenceDate)[0];
  const age = targetYear - moment.birthYear;
  return age >= 0 ? age : undefined;
}

export function formatBirthdayTitle(
  moment: Pick<Moment, 'title' | 'date' | 'isBirthday' | 'birthYear' | 'frequency' | 'lunar'>,
  occurrenceDate?: CivilDate,
): string {
  const raw = moment.title.trim();
  if (!moment.isBirthday) return raw;
  const base = raw.replace(/(?:的)?\s*(?:\d+\s*岁)?\s*生日$/, '').trim() || raw;
  const age = occurrenceDate ? birthdayAgeOn(moment, occurrenceDate) : undefined;
  if (age !== undefined && age > 0) return `${base}的 ${age} 岁生日`;
  if (age === 0) return `${base}的出生日`;
  return raw.includes('生日') ? raw : `${base}的生日`;
}

/**
 * Computes upcoming user-defined milestones only.
 * Built-in automatic 100-day / annual milestones are intentionally removed so the user decides.
 */
export function anniversaryMilestones(moment: Moment, today: CivilDate, _excluded: ReadonlySet<CivilDate> = new Set()): Milestone[] {
  if (moment.isBirthday) return [];
  const custom = moment.milestoneDays;
  if (!custom || custom.length === 0) return [];
  const milestones: Milestone[] = [];
  for (const dayCount of custom) {
    if (!Number.isInteger(dayCount) || dayCount < 1) continue;
    const date = addDays(moment.date, dayCount - 1);
    const remaining = daysBetween(today, date);
    if (remaining < 0) continue;
    milestones.push({ date, stage: 'day' + dayCount, label: 'Day ' + dayCount, remaining });
  }
  return milestones.sort((a, b) => a.remaining - b.remaining);
}

export function momentTiming(moment: Moment, today: CivilDate, excluded?: ReadonlySet<CivilDate>) {
  if (moment.kind === 'anniversary') {
    const day = daysBetween(moment.date, today) + 1;
    const milestones = anniversaryMilestones(moment, today, excluded);
    const date = day > 0 ? (milestones[0]?.date ?? moment.date) : moment.date;
    const remaining = daysBetween(today, date);
    return { date, remaining, label: day > 0 ? 'Day ' + day : countdownLabel(remaining), milestones };
  }
  if (moment.kind === 'event') {
    const remaining = daysBetween(today, moment.date);
    const label = remaining === 0
      ? (moment.startTime ?? '今天')
      : remaining > 0
        ? remaining + ' 天后'
        : Math.abs(remaining) + ' 天前';
    return { date: moment.date, remaining, label, milestones: [] as Milestone[] };
  }
  const date = moment.kind === 'recurring' ? nextRecurring(moment, today, excluded) : moment.date;
  const remaining = daysBetween(today, date);
  return { date, remaining, label: countdownLabel(remaining), milestones: [] as Milestone[] };
}

export function countdownLabel(remaining: number): string {
  if (remaining === 0) return '今天';
  return remaining > 0 ? 'D-' + remaining : 'D+' + Math.abs(remaining);
}

export function lunarOccurrences(moment: Moment, start: CivilDate, end: CivilDate): CivilDate[] {
  const dates: CivilDate[] = [];
  for (let cursor = start < moment.date ? moment.date : start; cursor <= end;) {
    const date = firstLunar(moment, cursor, moment.frequency === 'lunar-monthly');
    if (date > end) break;
    dates.push(date);
    cursor = addDays(date, 1);
  }
  return dates;
}

/** Converts a local civil date + HH:mm in the given IANA timezone to a UTC Date. */
export function localDateTimeToUtc(date: CivilDate, time: LocalTime, timezone: string): Date {
  const [y, m, d] = dateParts(date);
  const [hh, mm] = time.split(':').map(Number);
  // Start with UTC guess and refine by comparing formatted local clock in target timezone.
  let guess = Date.UTC(y, m - 1, d, hh, mm, 0);
  for (let i = 0; i < 2; i++) {
    const actual = localClock(new Date(guess), timezone);
    const [ay, am, ad] = dateParts(actual.date);
    const [ah, amin] = actual.time.split(':').map(Number);
    const actualAsUtc = Date.UTC(ay, am - 1, ad, ah, amin, 0);
    const targetAsUtc = Date.UTC(y, m - 1, d, hh, mm, 0);
    const delta = targetAsUtc - actualAsUtc;
    if (delta === 0) break;
    guess += delta;
  }
  return new Date(guess);
}
