import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { dayCalendarMeta, formatTodaySummary } from '../src/calendar-meta.ts';
import { HolidayCache } from '../src/holidays.ts';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'mt-holidays-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

it('fetches, caches on disk, serves statutory off/work badges, and degrades gracefully offline', async () => {
  let hits = 0;
  const mockFetch: typeof fetch = async () => {
    hits++;
    return new Response(JSON.stringify({
      year: 2026,
      days: [
        { name: '国庆节', date: '2026-10-01', isOffDay: true },
        { name: '国庆节', date: '2026-10-10', isOffDay: false },
      ],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const now = () => new Date('2026-09-20T00:00:00Z');
  const cache1 = new HolidayCache(dir, () => ({ enabled: true, sourceTemplate: 'https://holidays.example.test/{year}.json' }), now, mockFetch);
  expect(await cache1.ensureYear(2026)).toBe(true);
  expect(hits).toBe(1);

  const offMeta = dayCalendarMeta('2026-10-01', cache1.get('2026-10-01'));
  expect(offMeta.holiday).toEqual({ name: '国庆节', kind: 'off' });
  expect(formatTodaySummary('2026-10-01', cache1.get('2026-10-01'))).toContain('国庆节·休');

  const workMeta = dayCalendarMeta('2026-10-10', cache1.get('2026-10-10'));
  expect(workMeta.holiday).toEqual({ name: '国庆节', kind: 'work' });

  // Second instance reads warm disk cache offline without hitting network.
  const offlineFetch: typeof fetch = async () => { throw new Error('network down'); };
  const cache2 = new HolidayCache(dir, () => ({ enabled: true, sourceTemplate: 'https://holidays.example.test/{year}.json' }), now, offlineFetch);
  expect(await cache2.ensureYear(2026)).toBe(true);
  expect(cache2.get('2026-10-01')?.isOffDay).toBe(true);

  // Missing year offline degrades cleanly with error message and no exception.
  expect(await cache2.ensureYear(2027)).toBe(false);
  expect(cache2.status().error).toContain('network down');
});
