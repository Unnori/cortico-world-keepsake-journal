import type { CivilDate, Moment } from '../model.ts';
import { fmtUi } from './i18n.ts';

export type LifeElapsedUnit = 'day' | 'week' | 'month' | 'year';

export interface LifeElapsedValues {
  day: number;
  week: number;
  month: number;
  year: number;
}

const DAY_MS = 86_400_000;

function parseParts(date: CivilDate): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y, m, d];
}

function dayNum(date: CivilDate): number {
  return Date.parse(date + 'T00:00:00Z') / DAY_MS;
}

function daysDiff(from: CivilDate, to: CivilDate): number {
  return dayNum(to) - dayNum(from);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function clampCivil(year: number, month1Based: number, day: number): CivilDate {
  const zeroBased = month1Based - 1;
  const realYear = year + Math.floor(zeroBased / 12);
  const realMonth = ((zeroBased % 12) + 12) % 12 + 1;
  const lastDay = new Date(Date.UTC(realYear, realMonth, 0)).getUTCDate();
  return `${String(realYear).padStart(4, '0')}-${pad2(realMonth)}-${pad2(Math.min(day, lastDay))}`;
}

/**
 * Computes exact elapsed duration from a Gregorian birthDate to `today` (+ live fractional day of `now`).
 * Accounts accurately for 28/29/30/31-day months and 365/366-day leap years.
 */
export function computeBirthElapsed(
  birthDate: CivilDate,
  today: CivilDate,
  now?: Date,
): LifeElapsedValues | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  const wholeDays = daysDiff(birthDate, today);
  if (!Number.isFinite(wholeDays) || wholeDays < 0) return null;

  const dayFraction = now
    ? (now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()) / 86_400
    : 0;

  const exactDays = wholeDays + dayFraction;
  const exactWeeks = exactDays / 7;

  const [by, bm, bd] = parseParts(birthDate);
  const [ty, tm] = parseParts(today);

  // Exact calendar months
  let wholeMonths = (ty - by) * 12 + (tm - bm);
  let monthAnchor = clampCivil(by, bm + wholeMonths, bd);
  if (monthAnchor > today) {
    wholeMonths -= 1;
    monthAnchor = clampCivil(by, bm + wholeMonths, bd);
  }
  const nextMonthAnchor = clampCivil(by, bm + wholeMonths + 1, bd);
  const monthSpan = Math.max(1, daysDiff(monthAnchor, nextMonthAnchor));
  const exactMonths = Math.max(0, wholeMonths + (daysDiff(monthAnchor, today) + dayFraction) / monthSpan);

  // Exact calendar years (handles 365 vs 366 leap years accurately)
  let wholeYears = ty - by;
  let yearAnchor = clampCivil(by + wholeYears, bm, bd);
  if (yearAnchor > today) {
    wholeYears -= 1;
    yearAnchor = clampCivil(by + wholeYears, bm, bd);
  }
  const nextYearAnchor = clampCivil(by + wholeYears + 1, bm, bd);
  const yearSpan = Math.max(1, daysDiff(yearAnchor, nextYearAnchor));
  const exactYears = Math.max(0, wholeYears + (daysDiff(yearAnchor, today) + dayFraction) / yearSpan);

  return {
    day: exactDays,
    week: exactWeeks,
    month: exactMonths,
    year: exactYears,
  };
}

export const LIFE_UNIT_LABELS: Readonly<Record<LifeElapsedUnit, { chip: string; suffix: string }>> = {
  day: { chip: '日', suffix: '天' },
  week: { chip: '周', suffix: '周' },
  month: { chip: '月', suffix: '个月' },
  year: { chip: '年', suffix: '年' },
};

export function getLifeUnitLabel(unit: LifeElapsedUnit, dict?: Record<string, string>): { chip: string; suffix: string } {
  const base = LIFE_UNIT_LABELS[unit];
  if (!dict) return base;
  return {
    chip: dict[`ui.life.chip.${unit}`] ?? base.chip,
    suffix: dict[`ui.life.suffix.${unit}`] ?? base.suffix,
  };
}

export function formatLifeElapsedValue(
  values: LifeElapsedValues,
  unit: LifeElapsedUnit,
  dict?: Record<string, string>,
): string {
  const num = values[unit].toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${num} ${getLifeUnitLabel(unit, dict).suffix}`;
}

/** Browser-safe birthday title formatter (no Node/lunar-javascript dependency). */
export function formatBirthdayDisplayTitle(
  card: Pick<Moment, 'title' | 'isBirthday' | 'birthYear' | 'frequency'> & { birthdayAge?: number },
  targetSolarYear?: number,
  dict?: Record<string, string>,
): string {
  const raw = card.title.trim();
  if (!card.isBirthday) return raw;
  const base = raw
    .replace(/(?:的)?\s*(?:\d+\s*岁)?\s*生日$/, '')
    .replace(/(?:'s)?\s*birthday(?:\s*\(age\s*\d+\))?$/i, '')
    .trim() || raw;
  let age = card.birthdayAge;
  if (targetSolarYear !== undefined && card.birthYear !== undefined && card.frequency !== 'lunar-yearly') {
    const computed = targetSolarYear - card.birthYear;
    age = computed >= 0 ? computed : undefined;
  }
  if (age !== undefined && age > 0) {
    return dict?.['ui.birthday.ageTitle']
      ? fmtUi(dict['ui.birthday.ageTitle'], { name: base, age })
      : `${base}的 ${age} 岁生日`;
  }
  if (age === 0) {
    return dict?.['ui.birthday.birthDateTitle']
      ? fmtUi(dict['ui.birthday.birthDateTitle'], { name: base })
      : `${base}的出生日`;
  }
  if (raw.includes('生日') || /\bbirthday\b/i.test(raw)) return raw;
  return dict?.['ui.birthday.plainTitle']
    ? fmtUi(dict['ui.birthday.plainTitle'], { name: base })
    : `${base}的生日`;
}
