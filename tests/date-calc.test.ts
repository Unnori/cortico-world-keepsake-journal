import { describe, expect, it } from 'vitest';
import {
  anniversaryMilestones, birthdayAgeOn, countdownLabel, formatBirthdayTitle,
  localClock, lunarAnchor, lunarStart, momentTiming, nextRecurring,
} from '../src/date-calc.ts';
import { saveMoment } from '../src/store.ts';
import { computeBirthElapsed, formatLifeElapsedValue } from '../src/ui/birthday-calc.ts';

const now = new Date('2024-01-01T00:00:00Z');
const moment = (kind: string, date: string, extra = {}) => saveMoment({ kind, title: 'Example', date, ...extra }, now);

describe('civil dates', () => {
  it('computes both countdown directions', () => {
    expect([3, 0, -2].map(countdownLabel)).toEqual(['D-3', '今天', 'D+2']);
    expect(momentTiming(moment('countdown', '2024-01-01'), '2023-12-31').remaining).toBe(1);
  });

  it('disables milestones by default and computes only user-defined milestoneDays', () => {
    const plain = moment('anniversary', '2024-02-29');
    expect(momentTiming(plain, '2024-02-29').label).toBe('Day 1');
    expect(momentTiming(plain, '2024-06-07').label).toBe('Day 100');
    expect(anniversaryMilestones(plain, '2024-06-07')).toEqual([]);

    const custom = moment('anniversary', '2024-02-29', { milestoneDays: [100, 520] });
    expect(anniversaryMilestones(custom, '2024-06-07')).toEqual([
      expect.objectContaining({ remaining: 0, stage: 'day100', label: 'Day 100' }),
      expect.objectContaining({ stage: 'day520', label: 'Day 520' }),
    ]);
    // Passed milestone is omitted automatically
    expect(anniversaryMilestones(custom, '2024-06-08').map((m) => m.stage)).toEqual(['day520']);
  });

  it.each([29, 30, 31])('clamps anchor %s to short months then restores it', (day) => {
    const monthly = moment('recurring', '2023-01-' + day, { frequency: 'monthly' });
    expect(nextRecurring(monthly, '2023-02-01')).toBe('2023-02-28');
    expect(nextRecurring(monthly, '2023-03-01')).toBe('2023-03-' + day);
  });

  it('handles calendar years, quarter steps and February 29 recovery', () => {
    const yearly = moment('recurring', '2020-02-29', { frequency: 'yearly' });
    expect(nextRecurring(yearly, '2023-01-01')).toBe('2023-02-28');
    expect(nextRecurring(yearly, '2023-12-29')).toBe('2024-02-29');
    const quarter = moment('recurring', '2023-10-31', { frequency: 'quarterly' });
    expect(nextRecurring(quarter, '2023-12-31')).toBe('2024-01-31');
    expect(nextRecurring(quarter, '2024-02-01')).toBe('2024-04-30');
  });

  it('falls back from a leap lunar month to its ordinary month and includes leap months in monthly cycles', () => {
    const anchor = { month: 2, day: 1, leap: true };
    expect(lunarStart(2023, anchor)).toBe('2023-03-22');
    expect(lunarStart(2024, anchor)).toBeUndefined();
    expect(lunarAnchor('2023-03-22')).toEqual(anchor);
    const annual = moment('recurring', '2023-03-22', { frequency: 'lunar-yearly' });
    expect(nextRecurring(annual, '2024-01-01')).toBe('2024-03-10');
    const monthly = moment('recurring', '2023-02-20', { frequency: 'lunar-monthly' });
    expect(nextRecurring(monthly, '2023-02-21')).toBe('2023-03-22');
  });

  it('computes dynamic birthday age with birthYear, omits age without birthYear, disables milestones, and calculates exact 2-decimal life elapsed', () => {
    const withYear = saveMoment({
      kind: 'recurring',
      frequency: 'yearly',
      title: '小明',
      date: '2003-10-05',
      isBirthday: true,
      birthYear: 2003,
    }, now);
    expect(birthdayAgeOn(withYear, '2026-10-05')).toBe(23);
    expect(birthdayAgeOn(withYear, '2027-10-05')).toBe(24);
    expect(formatBirthdayTitle(withYear, '2026-10-05')).toBe('小明的 23 岁生日');
    expect(anniversaryMilestones(withYear, '2026-12-03')).toEqual([]);

    const noYear = saveMoment({
      kind: 'recurring',
      frequency: 'yearly',
      title: '妈妈',
      date: '2000-05-18',
      isBirthday: true,
    }, now);
    expect(birthdayAgeOn(noYear, '2026-05-18')).toBeUndefined();
    expect(formatBirthdayTitle(noYear, '2026-05-18')).toBe('妈妈的生日');

    // Exact elapsed life duration: 2024 is a leap year (366 days from 2024-01-01 to 2025-01-01)
    const elapsed = computeBirthElapsed('2024-01-01', '2025-01-01');
    expect(elapsed).not.toBeNull();
    expect(formatLifeElapsedValue(elapsed!, 'day')).toBe('366.00 天');
    expect(formatLifeElapsedValue(elapsed!, 'week')).toBe('52.29 周');
    expect(formatLifeElapsedValue(elapsed!, 'month')).toBe('12.00 个月');
    expect(formatLifeElapsedValue(elapsed!, 'year')).toBe('1.00 年');
  });

  it('uses deployment civil dates at midnight and across DST', () => {
    const instant = new Date('2024-01-01T16:01:00Z');
    expect(localClock(instant, 'Asia/Hong_Kong')).toEqual({ date: '2024-01-02', time: '00:01' });
    expect(localClock(instant, 'Pacific/Honolulu').date).toBe('2024-01-01');
    expect(momentTiming(moment('countdown', '2024-03-11'), '2024-03-10').remaining).toBe(1);
  });
});
