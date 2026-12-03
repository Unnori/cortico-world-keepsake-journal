import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_HOLIDAY_SOURCE } from './config.ts';
import type { HolidaysConfig } from './config.ts';
import { isCivilDate } from './date-calc.ts';
import type { CivilDate, HolidayDay } from './model.ts';

const FALLBACK_TEMPLATE = 'https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/{year}.json';
const DAY_MS = 86_400_000;
const HOLIDAY_FILE_RE = /^holidays-(\d{4})\.json$/;

interface CachedYearFile {
  year: number;
  fetchedAt: string;
  source: string;
  days: Record<CivilDate, HolidayDay>;
}

export interface HolidayStatus {
  enabled: boolean;
  loadedYears: number[];
  lastFetchedAt: string;
  error: string;
}

function validateUrl(raw: string): URL {
  const url = new URL(raw);
  const ok = url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  if (!ok || url.username || url.password || url.hash) {
    throw new Error('Holiday source URL must use HTTPS (or loopback HTTP).');
  }
  return url;
}

function parseHolidayPayload(year: number, payload: unknown): Record<CivilDate, HolidayDay> {
  if (!payload || typeof payload !== 'object') throw new Error('Invalid holiday payload.');
  const days = (payload as { days?: unknown }).days;
  if (!Array.isArray(days)) throw new Error('Holiday payload missing days array.');
  const out: Record<CivilDate, HolidayDay> = {};
  for (const item of days) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as { date?: unknown; name?: unknown; isOffDay?: unknown };
    if (!isCivilDate(entry.date) || typeof entry.name !== 'string' || typeof entry.isOffDay !== 'boolean') continue;
    if (Number(entry.date.slice(0, 4)) !== year) continue;
    out[entry.date] = { date: entry.date, name: entry.name.trim().slice(0, 40), isOffDay: entry.isOffDay };
  }
  return out;
}

export class HolidayCache {
  private readonly cache = new Map<number, CachedYearFile>();
  private readonly inflight = new Map<number, Promise<boolean>>();
  private lastFetchedAt = '';
  private lastError = '';

  constructor(
    private readonly directory: string,
    private readonly getConfig: () => HolidaysConfig,
    private readonly now: () => Date = () => new Date(),
    private readonly request: typeof fetch = fetch,
  ) {}

  private filePath(year: number) {
    return join(this.directory, `holidays-${year}.json`);
  }

  get(date: CivilDate): HolidayDay | undefined {
    const year = Number(date.slice(0, 4));
    return this.cache.get(year)?.days[date];
  }

  status(): HolidayStatus {
    return {
      enabled: this.getConfig().enabled,
      loadedYears: [...this.cache.keys()].sort((a, b) => a - b),
      lastFetchedAt: this.lastFetchedAt,
      error: this.lastError,
    };
  }

  diskYears(): number[] {
    if (!existsSync(this.directory)) return [];
    try {
      const years: number[] = [];
      for (const name of readdirSync(this.directory)) {
        const m = HOLIDAY_FILE_RE.exec(name);
        if (m) years.push(Number(m[1]));
      }
      return years.sort((a, b) => a - b);
    } catch {
      return [];
    }
  }

  async clearCache(): Promise<number> {
    this.cache.clear();
    this.lastFetchedAt = '';
    this.lastError = '';
    if (!existsSync(this.directory)) return 0;
    let removed = 0;
    const entries = await readdir(this.directory).catch(() => [] as string[]);
    for (const name of entries) {
      if (!HOLIDAY_FILE_RE.test(name)) continue;
      const target = join(this.directory, name);
      if (!existsSync(target)) continue;
      await rm(target, { force: true });
      removed++;
    }
    return removed;
  }

  async loadDisk(years: number[]): Promise<void> {
    await Promise.all(years.map((year) => this.readYearFromDisk(year)));
  }

  private async readYearFromDisk(year: number): Promise<CachedYearFile | undefined> {
    if (this.cache.has(year)) return this.cache.get(year);
    try {
      const raw = JSON.parse(await readFile(this.filePath(year), 'utf8')) as CachedYearFile;
      if (raw && raw.year === year && raw.days && typeof raw.days === 'object') {
        this.cache.set(year, raw);
        if (raw.fetchedAt && raw.fetchedAt > this.lastFetchedAt) this.lastFetchedAt = raw.fetchedAt;
        return raw;
      }
    } catch {
      // Missing or corrupted cache file; will fetch on demand.
    }
    return undefined;
  }

  private isFresh(entry: CachedYearFile, currentYear: number): boolean {
    const fetchedMs = Date.parse(entry.fetchedAt);
    if (!Number.isFinite(fetchedMs)) return false;
    const ttlDays = entry.year < currentYear ? 90 : 7;
    return this.now().getTime() - fetchedMs < ttlDays * DAY_MS;
  }

  async ensureYear(year: number, opts: { force?: boolean; signal?: AbortSignal } = {}): Promise<boolean> {
    if (!Number.isInteger(year) || year < 2007 || year > 2100) return false;
    const existing = await this.readYearFromDisk(year);
    const cfg = this.getConfig();
    if (!cfg.enabled) return Boolean(existing);
    const currentYear = this.now().getUTCFullYear();
    if (!opts.force && existing && this.isFresh(existing, currentYear)) return true;

    const pending = this.inflight.get(year);
    if (pending) return pending;

    const task = this.fetchAndSave(year, cfg, opts.signal).finally(() => {
      this.inflight.delete(year);
    });
    this.inflight.set(year, task);
    return task;
  }

  private async fetchAndSave(year: number, cfg: HolidaysConfig, signal?: AbortSignal): Promise<boolean> {
    const template = (cfg.sourceTemplate || DEFAULT_HOLIDAY_SOURCE).trim();
    const candidates = [template];
    if (template === DEFAULT_HOLIDAY_SOURCE) candidates.push(FALLBACK_TEMPLATE);

    let lastErr = '';
    for (const tpl of candidates) {
      const target = tpl.replaceAll('{year}', String(year));
      try {
        const url = validateUrl(target);
        const timeout = AbortSignal.timeout(10_000);
        const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
        const response = await this.request(url, { signal: combined, headers: { Accept: 'application/json' } });
        if (!response.ok) {
          lastErr = `HTTP ${response.status} (${url.hostname})`;
          continue;
        }
        const days = parseHolidayPayload(year, await response.json());
        const record: CachedYearFile = {
          year,
          fetchedAt: this.now().toISOString(),
          source: url.hostname,
          days,
        };
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        const file = this.filePath(year);
        const tmp = file + '.tmp';
        try {
          await writeFile(tmp, JSON.stringify(record) + '\n', { mode: 0o600 });
          await rename(tmp, file);
        } catch (err) {
          await rm(tmp, { force: true }).catch(() => undefined);
          throw err;
        }
        this.cache.set(year, record);
        this.lastFetchedAt = record.fetchedAt;
        this.lastError = '';
        return true;
      } catch (error) {
        if (signal?.aborted) return false;
        lastErr = error instanceof Error ? error.message : String(error);
      }
    }
    this.lastError = lastErr.slice(0, 200);
    return false;
  }
}
