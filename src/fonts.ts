import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import type { FontConfig } from './config.ts';
import { JournalError } from './model.ts';
import { formatMessage, ZH_LOCALE } from './strings.ts';

export type FontErrorKey =
  | 'font.err.catalogInvalid'
  | 'font.err.catalogEmpty'
  | 'font.err.catalogUrl'
  | 'font.err.catalogHttp'
  | 'font.err.catalogTooLarge'
  | 'font.err.downloadUrl'
  | 'font.err.downloadHttp'
  | 'font.err.downloadTooLarge'
  | 'font.err.downloadSizeMismatch'
  | 'font.err.downloadHashMismatch';

export type FontErrorFormatter = (key: FontErrorKey, vars?: Record<string, string | number>) => string;

const defaultFontErr: FontErrorFormatter = (key, vars) => formatMessage(ZH_LOCALE[key], vars);

export const DEFAULT_FONT_CATALOG_URL = 'https://fontsforletters.sqnori.com/catalog.json';
export const MAX_FONT_BYTES = 30 * 1024 * 1024; // 30 MiB hard ceiling

const FONT_MIME: Readonly<Record<string, string>> = {
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

const DROPIN_NAMES = ['font.woff2', 'font.ttf', 'font.otf', 'font.woff'] as const;

export interface RemoteFontEntry {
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

export interface FontCatalog {
  schemaVersion: number;
  baseUrl: string;
  defaultFontId: string;
  revision: string;
  fonts: RemoteFontEntry[];
  fetchedAt?: string;
}

export interface ResolvedFontFile {
  path: string;
  mime: string;
  bytes: number;
  sha256: string;
  rev: string;
  label: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
}

export type FetchLike = typeof fetch;

export function isAllowedFontUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch {
    return false;
  }
}

function isHex64(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

export function parseFontCatalog(raw: unknown, catalogUrl: string, err: FontErrorFormatter = defaultFontErr): FontCatalog {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new JournalError(err('font.err.catalogInvalid'));
  }
  const obj = raw as Record<string, unknown>;
  const catalogOrigin = new URL(catalogUrl).origin;
  const rawFonts = Array.isArray(obj.fonts) ? obj.fonts : [];
  const fonts: RemoteFontEntry[] = [];

  for (const item of rawFonts) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const f = item as Record<string, unknown>;
    if (f.enabled === false) continue;
    const id = typeof f.id === 'string' ? f.id.trim() : '';
    const name = typeof f.name === 'string' ? f.name.trim() : '';
    const label = typeof f.label === 'string' && f.label.trim() ? f.label.trim() : name;
    const url = typeof f.url === 'string' ? f.url.trim() : '';
    const sha256 = typeof f.sha256 === 'string' ? f.sha256.trim().toLowerCase() : '';
    const bytes = typeof f.bytes === 'number' ? f.bytes : 0;
    if (!id || !url || !isHex64(sha256) || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_FONT_BYTES) {
      continue;
    }
    if (!isAllowedFontUrl(url)) continue;
    try {
      if (new URL(url).origin !== catalogOrigin) continue;
    } catch {
      continue;
    }
    const license = typeof f.license === 'string' ? f.license.trim() : '';
    const source = typeof f.source === 'string' && isAllowedFontUrl(f.source.trim()) ? f.source.trim() : '';
    const licenseUrl = typeof f.licenseUrl === 'string' && isAllowedFontUrl(f.licenseUrl.trim())
      ? f.licenseUrl.trim()
      : '';
    fonts.push({ id, name, label, url, sha256, bytes, license, source, licenseUrl });
  }

  if (!fonts.length) {
    throw new JournalError(err('font.err.catalogEmpty'));
  }

  const defaultFontId = typeof obj.defaultFontId === 'string' && fonts.some((f) => f.id === obj.defaultFontId)
    ? obj.defaultFontId
    : fonts[0].id;

  return {
    schemaVersion: typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 1,
    baseUrl: typeof obj.baseUrl === 'string' ? obj.baseUrl : catalogOrigin + '/',
    defaultFontId,
    revision: typeof obj.revision === 'string' ? obj.revision : '',
    fonts,
    fetchedAt: typeof obj.fetchedAt === 'string' ? obj.fetchedAt : undefined,
  };
}

function sha256Buffer(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export class FontCache {
  readonly cacheDir: string;
  readonly assetsDir: string;
  private catalog: FontCatalog | null = null;
  private readonly inFlight = new Map<string, Promise<ResolvedFontFile>>();
  private readonly localHashMemo = new Map<string, { sig: string; sha256: string }>();

  constructor(
    storeDir: string,
    private readonly fetchFn: FetchLike = fetch,
  ) {
    this.cacheDir = join(storeDir, 'fonts');
    this.assetsDir = join(storeDir, 'assets');
  }

  private get catalogFile(): string {
    return join(this.cacheDir, 'catalog.json');
  }

  private fontFilePath(sha256: string): string {
    return join(this.cacheDir, `${sha256}.woff2`);
  }

  get cachedCatalog(): FontCatalog | null {
    return this.catalog;
  }

  async loadDiskCatalog(): Promise<FontCatalog | null> {
    if (this.catalog) return this.catalog;
    if (!existsSync(this.catalogFile)) return null;
    try {
      const raw = JSON.parse(await readFile(this.catalogFile, 'utf8')) as Record<string, unknown>;
      const base = typeof raw.baseUrl === 'string' && isAllowedFontUrl(raw.baseUrl)
        ? raw.baseUrl
        : DEFAULT_FONT_CATALOG_URL;
      this.catalog = parseFontCatalog(raw, base);
      return this.catalog;
    } catch {
      return null;
    }
  }

  async refreshCatalog(
    catalogUrl: string,
    signal?: AbortSignal,
    err: FontErrorFormatter = defaultFontErr,
  ): Promise<FontCatalog> {
    const cleanUrl = catalogUrl.trim() || DEFAULT_FONT_CATALOG_URL;
    if (!isAllowedFontUrl(cleanUrl)) {
      throw new JournalError(err('font.err.catalogUrl'));
    }
    const timeout = AbortSignal.timeout(15_000);
    const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const res = await this.fetchFn(cleanUrl, {
      headers: { accept: 'application/json' },
      signal: mergedSignal,
    });
    if (!res.ok) {
      throw new JournalError(err('font.err.catalogHttp', { status: res.status }));
    }
    const text = await res.text();
    if (text.length > 512 * 1024) {
      throw new JournalError(err('font.err.catalogTooLarge'));
    }
    const parsed = parseFontCatalog(JSON.parse(text), cleanUrl, err);
    parsed.fetchedAt = new Date().toISOString();
    this.catalog = parsed;
    await mkdir(this.cacheDir, { recursive: true });
    const tmp = `${this.catalogFile}.tmp-${process.pid}-${Date.now()}`;
    await writeFile(tmp, JSON.stringify(parsed, null, 2), 'utf8');
    await rename(tmp, this.catalogFile);
    return parsed;
  }

  cachedShas(): Set<string> {
    const out = new Set<string>();
    if (!existsSync(this.cacheDir)) return out;
    try {
      for (const name of readdirSync(this.cacheDir)) {
        const m = /^([0-9a-f]{64})\.woff2$/.exec(name);
        if (m) out.add(m[1]);
      }
    } catch {
      // Ignore unreadable directory
    }
    return out;
  }

  cacheStats(): { count: number; totalBytes: number } {
    if (!existsSync(this.cacheDir)) return { count: 0, totalBytes: 0 };
    let count = 0;
    let totalBytes = 0;
    try {
      for (const name of readdirSync(this.cacheDir)) {
        if (!/^[0-9a-f]{64}\.woff2$/.test(name)) continue;
        try {
          const st = statSync(join(this.cacheDir, name));
          if (st.isFile()) {
            count++;
            totalBytes += st.size;
          }
        } catch {
          // Ignore transient entry
        }
      }
    } catch {
      // Ignore
    }
    return { count, totalBytes };
  }

  pickEntry(catalog: FontCatalog, requestedId: string): RemoteFontEntry {
    const clean = requestedId.trim();
    if (clean) {
      const exact = catalog.fonts.find((f) => f.id === clean || f.name === clean || f.label === clean);
      if (exact) return exact;
    }
    // Prefer LXGW WenKai if present when user hasn't picked a specific font yet, else catalog default
    const wenkai = catalog.fonts.find((f) => /wenkai|文楷/i.test(f.name) || /文楷/.test(f.label));
    return wenkai ?? catalog.fonts.find((f) => f.id === catalog.defaultFontId) ?? catalog.fonts[0];
  }

  async ensureR2Font(
    entry: RemoteFontEntry,
    signal?: AbortSignal,
    err: FontErrorFormatter = defaultFontErr,
  ): Promise<ResolvedFontFile> {
    const targetPath = this.fontFilePath(entry.sha256);
    if (existsSync(targetPath)) {
      try {
        const st = statSync(targetPath);
        if (st.isFile() && st.size === entry.bytes) {
          const buf = await readFile(targetPath);
          if (sha256Buffer(buf) === entry.sha256) {
            return {
              path: targetPath,
              mime: 'font/woff2',
              bytes: entry.bytes,
              sha256: entry.sha256,
              rev: entry.sha256.slice(0, 16),
              label: entry.label,
              license: entry.license,
              licenseUrl: entry.licenseUrl,
              sourceUrl: entry.source,
            };
          }
        }
      } catch {
        // Re-download corrupted cache file
      }
    }

    const existing = this.inFlight.get(entry.sha256);
    if (existing) return existing;

    const job = (async (): Promise<ResolvedFontFile> => {
      if (!isAllowedFontUrl(entry.url)) {
        throw new JournalError(err('font.err.downloadUrl'));
      }
      const timeout = AbortSignal.timeout(60_000);
      const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
      const res = await this.fetchFn(entry.url, { signal: mergedSignal });
      if (!res.ok) {
        throw new JournalError(err('font.err.downloadHttp', { label: entry.label, status: res.status }));
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength <= 0 || buf.byteLength > MAX_FONT_BYTES) {
        throw new JournalError(err('font.err.downloadTooLarge', { label: entry.label }));
      }
      if (buf.byteLength !== entry.bytes) {
        throw new JournalError(err('font.err.downloadSizeMismatch', {
          label: entry.label,
          expected: entry.bytes,
          actual: buf.byteLength,
        }));
      }
      const actualHash = sha256Buffer(buf);
      if (actualHash !== entry.sha256) {
        throw new JournalError(err('font.err.downloadHashMismatch', { label: entry.label }));
      }
      await mkdir(this.cacheDir, { recursive: true });
      const tmp = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
      await writeFile(tmp, buf);
      await rename(tmp, targetPath);
      return {
        path: targetPath,
        mime: 'font/woff2',
        bytes: buf.byteLength,
        sha256: actualHash,
        rev: actualHash.slice(0, 16),
        label: entry.label,
        license: entry.license,
        licenseUrl: entry.licenseUrl,
        sourceUrl: entry.source,
      };
    })().finally(() => {
      this.inFlight.delete(entry.sha256);
    });

    this.inFlight.set(entry.sha256, job);
    return job;
  }

  detectLocalDropIn(): string {
    for (const name of DROPIN_NAMES) {
      const candidate = join(this.assetsDir, name);
      if (existsSync(candidate)) {
        try {
          const st = statSync(candidate);
          if (st.isFile() && st.size > 0 && st.size <= MAX_FONT_BYTES) return candidate;
        } catch {
          continue;
        }
      }
    }
    return '';
  }

  async resolveLocalFont(explicitPath: string): Promise<ResolvedFontFile | null> {
    const candidates: string[] = [];
    const clean = explicitPath.trim();
    if (clean) candidates.push(resolve(clean));
    for (const name of DROPIN_NAMES) {
      candidates.push(join(this.assetsDir, name));
    }
    for (const filePath of candidates) {
      const mime = FONT_MIME[extname(filePath).toLowerCase()];
      if (!mime || !existsSync(filePath)) continue;
      try {
        const st = statSync(filePath);
        if (!st.isFile() || st.size <= 0 || st.size > MAX_FONT_BYTES) continue;
        const sig = `${Math.trunc(st.mtimeMs)}-${st.size}`;
        let cached = this.localHashMemo.get(filePath);
        if (!cached || cached.sig !== sig) {
          const buf = await readFile(filePath);
          cached = { sig, sha256: sha256Buffer(buf) };
          this.localHashMemo.set(filePath, cached);
        }
        return {
          path: filePath,
          mime,
          bytes: st.size,
          sha256: cached.sha256,
          rev: cached.sha256.slice(0, 16),
          label: basename(filePath, extname(filePath)),
          license: 'Local',
          licenseUrl: '',
          sourceUrl: '',
        };
      } catch {
        continue;
      }
    }
    return null;
  }

  /**
   * Synchronously inspects whether a font is ready on disk without triggering network I/O.
   */
  peekReadyFont(cfg: FontConfig): {
    ready: boolean;
    label: string;
    rev: string;
    license: string;
    licenseUrl: string;
    sourceUrl: string;
  } {
    if (!cfg.enabled) {
      return { ready: false, label: '', rev: '', license: '', licenseUrl: '', sourceUrl: '' };
    }
    if (cfg.source === 'local') {
      const target = cfg.localPath.trim() ? resolve(cfg.localPath.trim()) : this.detectLocalDropIn();
      if (!target || !existsSync(target)) {
        return { ready: false, label: '', rev: '', license: '', licenseUrl: '', sourceUrl: '' };
      }
      const mime = FONT_MIME[extname(target).toLowerCase()];
      if (!mime) return { ready: false, label: '', rev: '', license: '', licenseUrl: '', sourceUrl: '' };
      try {
        const st = statSync(target);
        if (!st.isFile() || st.size <= 0 || st.size > MAX_FONT_BYTES) {
          return { ready: false, label: '', rev: '', license: '', licenseUrl: '', sourceUrl: '' };
        }
        return {
          ready: true,
          label: basename(target, extname(target)),
          rev: `local-${Math.trunc(st.mtimeMs)}-${st.size}`,
          license: 'Local',
          licenseUrl: '',
          sourceUrl: '',
        };
      } catch {
        return { ready: false, label: '', rev: '', license: '', licenseUrl: '', sourceUrl: '' };
      }
    }

    if (!this.catalog) {
      return { ready: false, label: '', rev: '', license: '', licenseUrl: '', sourceUrl: '' };
    }
    const entry = this.pickEntry(this.catalog, cfg.r2FontId);
    const filePath = this.fontFilePath(entry.sha256);
    if (!existsSync(filePath)) {
      return {
        ready: false,
        label: entry.label,
        rev: '',
        license: entry.license,
        licenseUrl: entry.licenseUrl,
        sourceUrl: entry.source,
      };
    }
    try {
      const st = statSync(filePath);
      if (st.isFile() && st.size === entry.bytes) {
        return {
          ready: true,
          label: entry.label,
          rev: entry.sha256.slice(0, 16),
          license: entry.license,
          licenseUrl: entry.licenseUrl,
          sourceUrl: entry.source,
        };
      }
    } catch {
      // Fall through
    }
    return { ready: false, label: entry.label, rev: '', license: entry.license, licenseUrl: entry.licenseUrl, sourceUrl: entry.source };
  }

  async resolveReadyFontFile(cfg: FontConfig): Promise<ResolvedFontFile | null> {
    if (!cfg.enabled) return null;
    if (cfg.source === 'local') {
      return this.resolveLocalFont(cfg.localPath);
    }
    const catalog = await this.loadDiskCatalog();
    if (!catalog) return null;
    const entry = this.pickEntry(catalog, cfg.r2FontId);
    const targetPath = this.fontFilePath(entry.sha256);
    if (!existsSync(targetPath)) return null;
    try {
      const st = statSync(targetPath);
      if (!st.isFile() || st.size !== entry.bytes) return null;
      return {
        path: targetPath,
        mime: 'font/woff2',
        bytes: entry.bytes,
        sha256: entry.sha256,
        rev: entry.sha256.slice(0, 16),
        label: entry.label,
        license: entry.license,
        licenseUrl: entry.licenseUrl,
        sourceUrl: entry.source,
      };
    } catch {
      return null;
    }
  }

  async clearCache(): Promise<{ count: number; bytes: number }> {
    const stats = this.cacheStats();
    this.catalog = null;
    if (!existsSync(this.cacheDir)) return { count: 0, bytes: 0 };
    try {
      for (const name of readdirSync(this.cacheDir)) {
        if (name.endsWith('.woff2') || name.endsWith('.tmp') || name === 'catalog.json' || name.includes('.tmp-')) {
          await unlink(join(this.cacheDir, name)).catch(() => {});
        }
      }
      await rm(this.cacheDir, { recursive: false }).catch(() => {});
    } catch {
      // Ignore cleanup errors
    }
    return { count: stats.count, bytes: stats.totalBytes };
  }
}
