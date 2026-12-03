import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { languageOfLocale } from 'cortico/core/language.ts';
import { calendarEvents, icsLabelsFromDict, renderCalendar, timetableCalendarEvents, type IcsLabels } from './ics.ts';
import { dictionary, JournalError } from './model.ts';
import type { JournalStore } from './store.ts';
import { createKeepsakeI18n } from './strings.ts';

const fallbackI18n = createKeepsakeI18n();

export interface JournalHttpOptions {
  store: JournalStore;
  today: () => string;
  timezone?: string;
  read: (lang?: string) => unknown;
  calendar?: (year: number, month: number, lang?: string) => Promise<unknown>;
  mutate: (method: string, args: Record<string, unknown>) => Promise<unknown>;
  syncNow?: (lang?: string) => Promise<unknown>;
  refreshHolidays?: (year?: number) => Promise<unknown>;
  resolveConflict?: (id: string, choice: 'keep_local' | 'keep_remote' | 'keep_both') => Promise<unknown>;
  icsLabels?: (lang?: string) => IcsLabels;
  cover?: () => Promise<{ mime: string; data: Buffer } | null>;
  font?: () => Promise<{ path: string; mime: string; bytes: number } | null>;
  assets?: { script: string; style: string };
}

export async function loadJournalAssets() {
  const read = async (file: string) => (await readFile(fileURLToPath(new URL(file, import.meta.url)), 'utf8')).replace(/\r\n?/g, '\n');
  const [script, style] = await Promise.all([read('../dist/journal.js'), read('../dist/journal.css')]);
  return { script, style };
}

const COOKIE = 'kj_session';
const MAX_BODY_BYTES = 131072; // 128 KiB to accommodate full-semester bulk timetable upsert

function matches(a: string | undefined, b: string): boolean {
  if (!a || !b) return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function html(script: string, style: string) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark"><title>拾光手账 · Keepsake Journal</title><style>${style}</style></head><body><div id="app"></div><script>${script}</script></body></html>`;
}

function send(res: ServerResponse, status: number, body: string, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type });
  res.end(body);
}

async function body(req: IncomingMessage, optional = false) {
  const contentType = req.headers['content-type'] ?? '';
  if (!contentType && optional) return {};
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    throw new JournalError('Content-Type must be application/json.', 415);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      req.resume();
      throw new JournalError('Request body exceeds 128 KiB.', 413);
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw && optional) return {};
  try { return dictionary(JSON.parse(raw)); }
  catch (error) {
    if (error instanceof JournalError) throw error;
    throw new JournalError('Invalid JSON.');
  }
}

export function journalHandler(options: JournalHttpOptions) {
  const hash = (value: string) => "'sha256-" + createHash('sha256').update(value).digest('base64') + "'";
  const page = options.assets ? html(options.assets.script, options.assets.style) : undefined;
  const csp = options.assets ? 'script-src ' + hash(options.assets.script) + '; style-src ' + hash(options.assets.style) + '; ' : '';
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; " + csp + "img-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const url = new URL(req.url ?? '/', 'http://journal.invalid');
      const token = options.store.token;
      const query = matches(url.searchParams.get('token') ?? undefined, token);
      const bearer = matches(/^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1], token);
      const cookie = matches(/(?:^|;\s*)kj_session=([^;]+)/.exec(req.headers.cookie ?? '')?.[1], token);
      if (!query && !bearer && !cookie) throw new JournalError('Token required.', 401);
      const method = req.method;

      if (method === 'GET' && url.pathname === '/') {
        if (query) {
          res.setHeader('Set-Cookie', COOKIE + '=' + token + '; Path=/; HttpOnly; SameSite=Strict');
          res.setHeader('Location', '/');
          return send(res, 303, '');
        }
        if (bearer && !cookie) res.setHeader('Set-Cookie', COOKIE + '=' + token + '; Path=/; HttpOnly; SameSite=Strict');
        if (!page) throw new JournalError('Journal assets are unavailable. Run pnpm run build:webui.', 503);
        return send(res, 200, page, 'text/html; charset=utf-8');
      }

      const reqLang = (): string | undefined => {
        const raw = url.searchParams.get('lang') ?? req.headers['accept-language']?.split(',')[0];
        return raw ? (languageOfLocale(raw) ?? raw) : undefined;
      };
      const resolveIcsLabels = (lang?: string): IcsLabels =>
        options.icsLabels ? options.icsLabels(lang) : icsLabelsFromDict(fallbackI18n.resolve(lang ?? 'zh'));

      if (method === 'GET' && url.pathname === '/calendar.ics') {
        if (url.searchParams.get('download') === '1') {
          res.setHeader('Content-Disposition', 'attachment; filename="keepsake-journal.ics"');
        }
        const includeTimetable = url.searchParams.get('includeTimetable') !== '0';
        const labels = resolveIcsLabels(reqLang());
        const events = calendarEvents(options.store.snapshot, options.today(), false, {
          includeFileTodos: true,
          includeTimetable,
          labels,
        });
        return send(res, 200, renderCalendar(events, options.timezone ?? 'UTC', labels.calName), 'text/calendar; charset=utf-8');
      }

      if (method === 'GET' && url.pathname === '/timetable.ics') {
        if (url.searchParams.get('download') === '1') {
          res.setHeader('Content-Disposition', 'attachment; filename="keepsake-timetable.ics"');
        }
        const labels = resolveIcsLabels(reqLang());
        const events = timetableCalendarEvents(options.store.snapshot, labels);
        return send(res, 200, renderCalendar(events, options.timezone ?? 'UTC', labels.timetableCalName), 'text/calendar; charset=utf-8');
      }

      if (method === 'GET' && url.pathname === '/api/journal') {
        return send(res, 200, JSON.stringify(options.read(reqLang())));
      }

      if (method === 'GET' && url.pathname === '/api/cover' && options.cover) {
        const asset = await options.cover();
        if (!asset) throw new JournalError('No custom cover image configured.', 404);
        res.writeHead(200, { 'Content-Type': asset.mime, 'Content-Length': String(asset.data.byteLength) });
        res.end(asset.data);
        return;
      }

      if (method === 'GET' && url.pathname === '/api/font' && options.font) {
        const asset = await options.font();
        if (!asset) throw new JournalError('No optional journal font ready.', 404);
        const headers: Record<string, string> = {
          'Content-Type': asset.mime,
          'Content-Length': String(asset.bytes),
        };
        if (url.searchParams.get('v')) {
          headers['Cache-Control'] = 'private, max-age=31536000, immutable';
        }
        res.writeHead(200, headers);
        await pipeline(createReadStream(asset.path), res);
        return;
      }

      if (method === 'GET' && url.pathname === '/api/calendar' && options.calendar) {
        const today = options.today();
        const year = Number(url.searchParams.get('year') ?? today.slice(0, 4));
        const month = Number(url.searchParams.get('month') ?? today.slice(5, 7));
        return send(res, 200, JSON.stringify(await options.calendar(year, month, reqLang())));
      }

      if (method === 'POST' && url.pathname === '/api/sync' && options.syncNow) {
        return send(res, 200, JSON.stringify(await options.syncNow(reqLang())));
      }

      if (method === 'POST' && url.pathname === '/api/holidays/refresh' && options.refreshHolidays) {
        const payload = await body(req, true);
        const year = typeof payload.year === 'number' ? payload.year : undefined;
        return send(res, 200, JSON.stringify(await options.refreshHolidays(year)));
      }

      const conflictRoute = /^\/api\/conflicts\/([a-zA-Z0-9-]+)\/resolve$/.exec(url.pathname);
      if (conflictRoute && method === 'POST' && options.resolveConflict) {
        const payload = await body(req);
        const choice = String(payload.choice ?? '') as 'keep_local' | 'keep_remote' | 'keep_both';
        return send(res, 200, JSON.stringify(await options.resolveConflict(conflictRoute[1], choice)));
      }

      // Timetable routes
      if (method === 'POST' && url.pathname === '/api/timetable/term') {
        const payload = await body(req);
        return send(res, 200, JSON.stringify(await options.mutate('timetable_term_set', payload)));
      }
      if (method === 'POST' && url.pathname === '/api/timetable/bulk') {
        const payload = await body(req);
        return send(res, 200, JSON.stringify(await options.mutate('timetable_bulk_upsert', payload)));
      }
      const courseDel = /^\/api\/timetable\/courses\/([a-zA-Z0-9_-]+)$/.exec(url.pathname);
      if (courseDel && method === 'DELETE') {
        const payload = await body(req, true);
        return send(res, 200, JSON.stringify(await options.mutate('timetable_course_delete', { ...payload, id: courseDel[1] })));
      }
      if (method === 'POST' && url.pathname === '/api/timetable/overrides') {
        const payload = await body(req);
        return send(res, 200, JSON.stringify(await options.mutate('timetable_override_set', { ...payload, action: 'upsert' })));
      }
      const ovDel = /^\/api\/timetable\/overrides\/([a-zA-Z0-9_-]+)$/.exec(url.pathname);
      if (ovDel && method === 'DELETE') {
        return send(res, 200, JSON.stringify(await options.mutate('timetable_override_set', { action: 'delete', id: ovDel[1] })));
      }

      const route = /^\/api\/(moments|todos)(?:\/([a-zA-Z0-9_-]+)(\/toggle)?)?$/.exec(url.pathname);
      if (route) {
        const group = route[1] === 'moments' ? 'moment' : 'todo';
        const id = route[2];
        const toggle = route[3];
        const action = method === 'POST' && !id ? 'add'
          : method === 'POST' && toggle && group === 'todo' ? 'toggle'
            : method === 'PATCH' && id && !toggle ? 'update'
              : method === 'DELETE' && id && !toggle ? 'delete' : '';
        if (!action) throw new JournalError('Method not allowed.', 405);
        const args = await body(req);
        const result = await options.mutate(group + '_' + action, id ? { ...args, id } : args);
        return send(res, action === 'add' ? 201 : 200, JSON.stringify(result));
      }

      throw new JournalError('Route not found.', 404);
    } catch (error) {
      if (error instanceof JournalError) send(res, error.status, JSON.stringify({ error: error.message }));
      else send(res, 500, JSON.stringify({ error: 'Journal operation failed.' }));
    }
  };
}

export async function startJournalServer(options: JournalHttpOptions, port: number, address: string): Promise<Server> {
  const server = createServer(journalHandler(options));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, address, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  return server;
}

export async function closeJournalServer(server: Server | undefined) {
  if (!server) return;
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}
